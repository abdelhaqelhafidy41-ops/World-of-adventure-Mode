import {
  CURRENT_GAME_VERSION,
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  DEFAULT_GAME_VERSION,
  MIN_SUPPORTED_GAME_VERSION,
  SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS,
  WOA_MOD_API_VERSION,
  WOA_PACKAGE_FORMAT_VERSION,
  compareGameVersionTuples,
  compareGameVersions,
  enumeratePatchVersionsInRange,
  evaluateModCompatibility,
  incrementPatchVersion,
  isGameVersionInCompatibilityRange,
  isSupportedContentSchemaVersion,
  normalizeCanonicalContentType,
  parseGameVersion,
  parseModApiVersion,
  parseSchemaVersionNumber,
  parseSupportedGameVersionInput,
  resolveModGameVersionRange,
  validateMaxGameVersion,
  validateMinGameVersion,
  validateSupportedGameVersion,
  assessManifestCompatibilityAndMigration,
  migrateManifestGameCompatibility,
  type GameVersionValidationResult,
  type ManifestCompatibilityAssessment,
  type ParsedGameVersion,
} from '@/src/core/api/woaModApiSpec';
import {
  deriveAssetModCategoryFromContext,
  serializeWoa3dAsset,
} from '@/src/core/assets/assetPipeline';
import {
  createProceduralGlbBytes,
  createValidPngBytes,
  createValidWavBytes,
  type ProceduralGlbVariant,
  type ProceduralTextureVariant,
} from '@/src/core/assets/proceduralAssets';
import {
  createEmptyContentDatabase,
  createSampleContentDatabase,
  syncContentFilesInProject,
} from '@/src/core/content/contentRegistry';
import { applyTemplateToProject } from '@/src/core/project/modTemplates';
import { saveAssetBlob } from '@/src/core/storage/modRepository';
import { buildLocalizedExportMap, t } from '@/src/i18n';
import {
  AssetPresetKind,
  CreateModInput,
  ModAsset,
  ModCategory,
  ModFileNode,
  ModManifest,
  ModProject,
} from '@/src/types/mod';

export {
  CURRENT_GAME_VERSION,
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  MIN_SUPPORTED_GAME_VERSION,
  DEFAULT_GAME_VERSION,
  SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS,
  parseGameVersion,
  compareGameVersionTuples,
  compareGameVersions,
  incrementPatchVersion,
  enumeratePatchVersionsInRange,
  parseSupportedGameVersionInput,
  resolveModGameVersionRange,
  isGameVersionInCompatibilityRange,
  evaluateModCompatibility,
  isSupportedContentSchemaVersion,
  parseSchemaVersionNumber,
  validateMaxGameVersion,
  validateMinGameVersion,
  validateSupportedGameVersion,
  assessManifestCompatibilityAndMigration,
  migrateManifestGameCompatibility,
  type GameVersionValidationResult,
  type ManifestCompatibilityAssessment,
  type ParsedGameVersion,
};

export const MOD_CATEGORIES: ModCategory[] = [
  'Items',
  'Weapons',
  'Biomes',
  'Entities',
  'Blocks',
  'Quests',
  'Audio',
  'UI',
];

export const SUPPORTED_GAME_VERSIONS: string[] = enumeratePatchVersionsInRange(
  MIN_SUPPORTED_GAME_VERSION,
  CURRENT_GAME_VERSION
);

export function suggestModId(name: string, author = 'creator'): string {
  const cleanAuthor = author
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 16) || 'studio';
  const cleanName = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28) || 'new_mod';
  return `com.${cleanAuthor}.${cleanName}`;
}

export function validateModId(modId: string): string | null {
  if (!modId.trim()) return t('val.modIdRequired');
  if (modId.length < 3 || modId.length > 64) {
    return t('val.modIdLength');
  }
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(modId)) {
    return t('val.modIdPattern');
  }
  return null;
}

export function validateSemver(version: string): string | null {
  if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(version.trim())) {
    return t('val.semverInvalid');
  }
  return null;
}

function pickPrimaryAssetForCategories(categories: ModCategory[]): {
  name: string;
  fileName: string;
  preset: AssetPresetKind;
  color: string;
  accentColor: string;
  roughness: number;
  metalness: number;
  triangles: number;
} {
  if (categories.includes('Weapons')) {
    return {
      name: 'Relic Broadsword',
      fileName: 'relic_broadsword.woa3d',
      preset: 'relic-sword',
      color: '#64748B',
      accentColor: '#F59E0B',
      roughness: 0.28,
      metalness: 0.85,
      triangles: 1420,
    };
  }
  if (categories.includes('Biomes')) {
    return {
      name: 'Aether Crystal Obelisk',
      fileName: 'aether_obelisk.woa3d',
      preset: 'crystal-obelisk',
      color: '#334155',
      accentColor: '#38BDF8',
      roughness: 0.22,
      metalness: 0.35,
      triangles: 980,
    };
  }
  if (categories.includes('Entities')) {
    return {
      name: 'Clockwork Sentinel',
      fileName: 'clockwork_sentinel.woa3d',
      preset: 'clockwork-sentinel',
      color: '#475569',
      accentColor: '#F59E0B',
      roughness: 0.35,
      metalness: 0.78,
      triangles: 2140,
    };
  }
  if (categories.includes('Blocks')) {
    return {
      name: 'Frontier Supply Crate',
      fileName: 'frontier_crate.woa3d',
      preset: 'frontier-crate',
      color: '#78563A',
      accentColor: '#94A3B8',
      roughness: 0.68,
      metalness: 0.25,
      triangles: 640,
    };
  }
  return {
    name: 'Wayfarer Beacon Pedestal',
    fileName: 'wayfarer_beacon.woa3d',
    preset: 'beacon-pedestal',
    color: '#3B4A62',
    accentColor: '#3B82F6',
    roughness: 0.32,
    metalness: 0.65,
    triangles: 1180,
  };
}

export function serializeManifest(manifest: ModManifest): string {
  return JSON.stringify(manifest, null, 2);
}

export function createModProject(input: CreateModInput): ModProject {
  const now = new Date().toISOString();
  const modId = input.modId.trim();
  const categories: ModCategory[] =
    input.categories.length > 0 ? input.categories : ['Items'];

  const templateId = input.templateId ?? 'blank';
  const version = input.version.trim() || '0.1.0';
  const nameEn = input.name.trim();
  const descEn =
    input.description.trim() ||
    'Custom modification package for World of Adventure.';
  const nameAr = input.nameAr?.trim() ?? '';
  const descAr = input.descriptionAr?.trim() ?? '';
  const localizedName = buildLocalizedExportMap(nameEn, nameAr ? { ar: nameAr } : undefined);
  const localizedDesc = buildLocalizedExportMap(descEn, descAr ? { ar: descAr } : undefined);

  const resolvedGameVersion =
    input.supportedGameVersion?.trim() || DEFAULT_GAME_VERSION;
  const resolvedMinGameVersion =
    input.minGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION;
  const resolvedMaxGameVersion =
    input.maxGameVersion?.trim() || DEFAULT_GAME_VERSION;
  const parsedMinModApi =
    input.minModApiVersion !== undefined
      ? parseModApiVersion(input.minModApiVersion)
      : null;
  const resolvedMinModApiVersion =
    parsedMinModApi?.status === 'valid' && parsedMinModApi.version !== undefined
      ? parsedMinModApi.version
      : undefined;
  const resolvedCapabilities = input.requiredCapabilities
    ?.map((c) => c.trim())
    .filter(Boolean);

  const manifest: ModManifest = {
    modId,
    name: nameEn,
    version,
    author: input.author.trim() || 'Unknown Author',
    description: descEn,
    ...(nameAr || descAr
      ? {
          translations: {
            ...(localizedName ? { name: localizedName } : {}),
            ...(localizedDesc ? { description: localizedDesc } : {}),
          },
        }
      : {}),
    supportedGameVersion: resolvedGameVersion,
    minGameVersion: resolvedMinGameVersion,
    maxGameVersion: resolvedMaxGameVersion,
    modApiVersion: WOA_MOD_API_VERSION,
    ...(resolvedMinModApiVersion !== undefined
      ? { minModApiVersion: resolvedMinModApiVersion }
      : {}),
    ...(resolvedCapabilities && resolvedCapabilities.length > 0
      ? { requiredCapabilities: Array.from(new Set(resolvedCapabilities)) }
      : {}),
    packageFormatVersion: WOA_PACKAGE_FORMAT_VERSION,
    categories,
    entryPoint: 'scripts/main.ts',
    targetPlatforms: input.targetPlatforms ?? ['universal', 'windows', 'android'],
    dependencies: [],
    loadOrder: {
      priority: 100,
      loadAfter: ['woa.core'],
      loadBefore: [],
    },
    changelog: [
      {
        id: 'chg_init',
        version,
        date: now.slice(0, 10),
        summary:
          templateId === 'blank'
            ? 'Initial project scaffold'
            : `Initialized from ${templateId} template`,
      },
    ],
    templateId,
    createdAt: now,
    updatedAt: now,
  };

  const starterSpec = pickPrimaryAssetForCategories(categories);
  const primaryAssetId = `asset_${Date.now()}_primary`;

  const primaryModCategory = deriveAssetModCategoryFromContext({
    preset: starterSpec.preset,
    modCategories: categories,
  });
  const primaryContentType =
    normalizeCanonicalContentType(primaryModCategory) ?? 'models_3d';

  const primaryAsset: ModAsset = {
    id: primaryAssetId,
    name: starterSpec.name,
    path: `assets/models/${starterSpec.fileName}`,
    type: '3d-model',
    contentType: primaryContentType,
    modCategory: primaryModCategory,
    preset: starterSpec.preset,
    format: 'WOA3D',
    sizeBytes: 24800,
    triangleEstimate: starterSpec.triangles,
    pivotMode: 'bottom-center',
    collision: { shape: 'box', scale: 1, offsetY: 0 },
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: {
      color: starterSpec.color,
      accentColor: starterSpec.accentColor,
      roughness: starterSpec.roughness,
      metalness: starterSpec.metalness,
      emissiveIntensity: 0.35,
      wireframe: false,
    },
    metadata: {
      lodLevels: 3,
      collisionShape: 'convex-hull',
      castShadows: true,
    },
    createdAt: now,
  };

  const starterEntryId = `${modId}:${starterSpec.fileName.replace('.woa3d', '')}`;
  const registryJson = JSON.stringify(
    {
      $schema: 'woa.registry.v2',
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      format: 'woa.registry.v2',
      recordType: 'package_registry',
      role: 'package_metadata',
      modId: manifest.modId,
      categories: manifest.categories,
      assets: [
        {
          id: primaryAsset.id,
          assetType: 'model3d',
          contentType: primaryContentType,
          modCategory: primaryModCategory,
          path: primaryAsset.path,
          ownerId: starterEntryId,
        },
      ],
      entries: [
        {
          id: starterEntryId,
          type: 'asset',
          contentType: primaryContentType,
          assetType: 'model3d',
          name: starterSpec.name,
          nameEn: starterSpec.name,
          displayName: starterSpec.name,
          category: primaryModCategory,
          path: primaryAsset.path,
          model: primaryAsset.path,
          modelAsset: primaryAsset.path,
          enabled: true,
        },
      ],
    },
    null,
    2
  );

  const entryScript = `// World of Adventure Mod Entry Point
// Mod ID: ${manifest.modId}

export interface ModContext {
  registerAsset(path: string): void;
  log(message: string): void;
}

export function onModLoad(ctx: ModContext): void {
  ctx.log('Loaded ${manifest.name} v${manifest.version}');
  ctx.registerAsset('${primaryAsset.path}');
}

export function onModUnload(): void {
  // Release runtime hooks and custom resources
}
`;

  const readmeContent = `# ${manifest.name}

- **Mod ID**: \`${manifest.modId}\`
- **Version**: ${manifest.version}
- **Author**: ${manifest.author}
- **Supported World of Adventure**: ${manifest.supportedGameVersion}
- **Categories**: ${manifest.categories.join(', ')}

## Description

${manifest.description}

## Standard Structure

- \`mod.manifest.json\` — Core mod descriptor and compatibility flags
- \`assets/models/\` — 3D geometry and material definitions
- \`assets/textures/\` — Surface albedo and PBR texture maps
- \`assets/audio/\` — Spatial sound effects and ambience
- \`scripts/main.ts\` — Lifecycle entry hooks
- \`data/registry.json\` — Item, biome, and entity definitions
`;

  const files: ModFileNode[] = [
    {
      id: 'dir_assets',
      name: 'assets',
      path: 'assets',
      parentPath: null,
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'dir_assets_models',
      name: 'models',
      path: 'assets/models',
      parentPath: 'assets',
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'dir_assets_textures',
      name: 'textures',
      path: 'assets/textures',
      parentPath: 'assets',
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'dir_assets_audio',
      name: 'audio',
      path: 'assets/audio',
      parentPath: 'assets',
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'dir_scripts',
      name: 'scripts',
      path: 'scripts',
      parentPath: null,
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'dir_data',
      name: 'data',
      path: 'data',
      parentPath: null,
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'file_manifest',
      name: 'mod.manifest.json',
      path: 'mod.manifest.json',
      parentPath: null,
      type: 'manifest',
      content: serializeManifest(manifest),
      updatedAt: now,
    },
    {
      id: 'file_primary_model',
      name: starterSpec.fileName,
      path: primaryAsset.path,
      parentPath: 'assets/models',
      type: 'asset-3d',
      assetId: primaryAsset.id,
      content: serializeWoa3dAsset({
        ...primaryAsset,
        contentType: primaryContentType,
        schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      }),
      updatedAt: now,
    },
    {
      id: 'file_main_script',
      name: 'main.ts',
      path: 'scripts/main.ts',
      parentPath: 'scripts',
      type: 'script',
      content: entryScript,
      updatedAt: now,
    },
    {
      id: 'file_registry',
      name: 'registry.json',
      path: 'data/registry.json',
      parentPath: 'data',
      type: 'data',
      content: registryJson,
      updatedAt: now,
    },
    {
      id: 'dir_localization',
      name: 'localization',
      path: 'localization',
      parentPath: null,
      type: 'folder',
      updatedAt: now,
    },
    {
      id: 'file_localization_en',
      name: 'en.json',
      path: 'localization/en.json',
      parentPath: 'localization',
      type: 'data',
      content: JSON.stringify(
        {
          $schema: 'woa.localization.v1',
          modId: manifest.modId,
          locale: 'en',
          strings: {
            [`mod.${manifest.modId}.name`]: manifest.name,
            [`mod.${manifest.modId}.description`]: manifest.description,
          },
        },
        null,
        2
      ),
      updatedAt: now,
    },
    ...(nameAr || descAr
      ? [
          {
            id: 'file_localization_ar',
            name: 'ar.json',
            path: 'localization/ar.json',
            parentPath: 'localization',
            type: 'data' as const,
            content: JSON.stringify(
              {
                $schema: 'woa.localization.v1',
                modId: manifest.modId,
                locale: 'ar',
                strings: {
                  ...(nameAr ? { [`mod.${manifest.modId}.name`]: nameAr } : {}),
                  ...(descAr
                    ? { [`mod.${manifest.modId}.description`]: descAr }
                    : {}),
                },
              },
              null,
              2
            ),
            updatedAt: now,
          },
        ]
      : []),
    {
      id: 'file_readme',
      name: 'README.md',
      path: 'README.md',
      parentPath: null,
      type: 'doc',
      content: readmeContent,
      updatedAt: now,
    },
  ];

  const baseProject: ModProject = {
    id: manifest.modId,
    manifest,
    files,
    assets: [primaryAsset],
    contents: createEmptyContentDatabase(),
    activeAssetId: primaryAsset.id,
    lastOpenedAt: now,
  };

  const synced = syncContentFilesInProject(baseProject, baseProject.contents!);
  return applyTemplateToProject(synced, templateId);
}

export function createStarterSampleProject(): ModProject {
  const project = createModProject({
    modId: 'com.adventureforge.skyreach_relics',
    name: 'Skyreach Relics',
    version: '1.2.0',
    author: 'AdventureForge',
    description:
      'Adds ancient astral weaponry, beacon shrines, and frontier supply props for high-altitude exploration.',
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Weapons', 'Items', 'Biomes'],
    targetPlatforms: ['universal', 'windows', 'android'],
  });

  const now = project.manifest.createdAt;
  const secondAsset: ModAsset = {
    id: 'asset_sample_obelisk',
    name: 'Skyreach Waystone',
    path: 'assets/models/skyreach_waystone.woa3d',
    type: '3d-model',
    contentType: 'buildings',
    modCategory: 'buildings',
    preset: 'crystal-obelisk',
    format: 'WOA3D',
    sizeBytes: 18400,
    triangleEstimate: 980,
    pivotMode: 'bottom-center',
    collision: { shape: 'capsule', scale: 1, offsetY: 0 },
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 24, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: {
      color: '#334155',
      accentColor: '#38BDF8',
      roughness: 0.24,
      metalness: 0.42,
      emissiveIntensity: 0.45,
      wireframe: false,
    },
    metadata: {
      lodLevels: 2,
      collisionShape: 'capsule',
      castShadows: true,
    },
    createdAt: now,
  };

  const thirdAsset: ModAsset = {
    id: 'asset_sample_crate',
    name: 'Expedition Supply Crate',
    path: 'assets/models/expedition_crate.woa3d',
    type: '3d-model',
    contentType: 'decorations',
    modCategory: 'decorations',
    preset: 'frontier-crate',
    format: 'WOA3D',
    sizeBytes: 12100,
    triangleEstimate: 640,
    pivotMode: 'bottom-center',
    collision: { shape: 'box', scale: 1, offsetY: 0 },
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: {
      color: '#7C5A3B',
      accentColor: '#94A3B8',
      roughness: 0.65,
      metalness: 0.3,
      emissiveIntensity: 0.1,
      wireframe: false,
    },
    metadata: {
      lodLevels: 2,
      collisionShape: 'box',
      castShadows: true,
    },
    createdAt: now,
  };

  project.assets.push(secondAsset, thirdAsset);
  project.files.push(
    {
      id: 'file_sample_obelisk',
      name: 'skyreach_waystone.woa3d',
      path: secondAsset.path,
      parentPath: 'assets/models',
      type: 'asset-3d',
      assetId: secondAsset.id,
      content: serializeWoa3dAsset({
        ...secondAsset,
        schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      }),
      updatedAt: now,
    },
    {
      id: 'file_sample_crate',
      name: 'expedition_crate.woa3d',
      path: thirdAsset.path,
      parentPath: 'assets/models',
      type: 'asset-3d',
      assetId: thirdAsset.id,
      content: serializeWoa3dAsset({
        ...thirdAsset,
        schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      }),
      updatedAt: now,
    }
  );

  // Add nested asset folders so FileExplorer displays sub-collections cleanly
  const extraFolders: Array<{ id: string; name: string; path: string; parentPath: string }> = [
    { id: 'dir_assets_models_monsters', name: 'monsters', path: 'assets/models/monsters', parentPath: 'assets/models' },
    { id: 'dir_assets_models_npc', name: 'npc', path: 'assets/models/npc', parentPath: 'assets/models' },
    { id: 'dir_assets_models_armor', name: 'armor', path: 'assets/models/armor', parentPath: 'assets/models' },
    { id: 'dir_assets_textures_icons', name: 'icons', path: 'assets/textures/icons', parentPath: 'assets/textures' },
  ];
  for (const folder of extraFolders) {
    if (!project.files.some((f) => f.path === folder.path)) {
      project.files.push({
        id: folder.id,
        name: folder.name,
        path: folder.path,
        parentPath: folder.parentPath,
        type: 'folder',
        updatedAt: now,
      });
    }
  }

  const registerSampleGlb = (spec: {
    id: string;
    name: string;
    path: string;
    variant: ProceduralGlbVariant;
    modCategory: ModAsset['modCategory'];
    contentType: ModAsset['contentType'];
    ownerId?: string;
    triangleEstimate: number;
    dimensions: { width: number; height: number; depth: number };
    color: string;
    accentColor: string;
  }) => {
    const bytes = createProceduralGlbBytes(spec.variant);
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blobKey = `${project.manifest.modId}/${spec.id}`;
    void saveAssetBlob(blobKey, buf, 'model/gltf-binary');
    const fileName = spec.path.split('/').pop() ?? spec.path;
    const parentPath = spec.path.split('/').slice(0, -1).join('/');
    project.assets.push({
      id: spec.id,
      name: spec.name,
      path: spec.path,
      type: '3d-model',
      contentType: spec.contentType,
      modCategory: spec.modCategory,
      ...(spec.contentType ? { supportedContentReferences: [spec.contentType] } : {}),
      blobKey,
      mimeType: 'model/gltf-binary',
      originalFileName: fileName,
      isImported: true,
      format: 'GLB',
      sizeBytes: bytes.byteLength,
      triangleEstimate: spec.triangleEstimate,
      dimensions: spec.dimensions,
      pivotMode: 'bottom-center',
      collision: { shape: 'box', scale: 1, offsetY: 0 },
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
      material: {
        color: spec.color,
        accentColor: spec.accentColor,
        roughness: 0.35,
        metalness: 0.65,
        emissiveIntensity: 0.25,
        wireframe: false,
      },
      metadata: {
        source: 'sample-glb',
        ...(spec.ownerId ? { ownerId: spec.ownerId } : {}),
      },
      createdAt: now,
    });
    project.files.push({
      id: `file_${spec.id}`,
      name: fileName,
      path: spec.path,
      parentPath,
      type: 'asset-3d',
      assetId: spec.id,
      updatedAt: now,
    });
  };

  registerSampleGlb({
    id: 'asset_sample_clockwork_sentinel',
    name: 'Clockwork Sentinel',
    path: 'assets/models/monsters/clockwork_sentinel.glb',
    variant: 'clockwork_sentinel',
    modCategory: 'monsters',
    contentType: 'monsters',
    ownerId: `${project.manifest.modId}:clockwork_sentinel`,
    triangleEstimate: 120,
    dimensions: { width: 1.68, height: 2.01, depth: 0.6 },
    color: '#C78E3D',
    accentColor: '#38BDF8',
  });
  registerSampleGlb({
    id: 'asset_sample_warden_kael',
    name: 'Warden Kael',
    path: 'assets/models/npc/warden_kael.glb',
    variant: 'warden_kael',
    modCategory: 'npcs',
    contentType: 'npcs',
    ownerId: `${project.manifest.modId}:warden_kael`,
    triangleEstimate: 84,
    dimensions: { width: 1.0, height: 1.98, depth: 0.5 },
    color: '#304A70',
    accentColor: '#F59E0B',
  });
  registerSampleGlb({
    id: 'asset_sample_skyguard_cuirass',
    name: 'Skyguard Cuirass',
    path: 'assets/models/armor/skyguard_cuirass.glb',
    variant: 'skyguard_cuirass',
    modCategory: 'armor',
    contentType: 'armor',
    ownerId: `${project.manifest.modId}:skyguard_cuirass`,
    triangleEstimate: 60,
    dimensions: { width: 1.2, height: 1.19, depth: 0.44 },
    color: '#8FA3BD',
    accentColor: '#38BDF8',
  });
  registerSampleGlb({
    id: 'asset_sample_iron_gate',
    name: 'Sanctum Iron Gate',
    path: 'assets/models/iron_gate.glb',
    variant: 'iron_gate',
    modCategory: 'buildings',
    contentType: 'buildings',
    ownerId: `${project.manifest.modId}:skyreach_waystone_shrine`,
    triangleEstimate: 72,
    dimensions: { width: 1.64, height: 2.4, depth: 0.14 },
    color: '#3D4552',
    accentColor: '#94A3B8',
  });
  registerSampleGlb({
    id: 'asset_sample_lancet_window',
    name: 'Astral Lancet Window',
    path: 'assets/models/lancet_window.glb',
    variant: 'lancet_window',
    modCategory: 'buildings',
    contentType: 'buildings',
    ownerId: `${project.manifest.modId}:skyreach_waystone_shrine`,
    triangleEstimate: 48,
    dimensions: { width: 0.94, height: 1.8, depth: 0.18 },
    color: '#4D596B',
    accentColor: '#38BDF8',
  });

  const registerSamplePng = (spec: {
    id: string;
    name: string;
    path: string;
    variant: ProceduralTextureVariant;
    contentType: ModAsset['contentType'];
    primaryHex?: string;
    accentHex?: string;
  }) => {
    const bytes = createValidPngBytes({
      width: 32,
      height: 32,
      variant: spec.variant,
      primaryHex: spec.primaryHex,
      accentHex: spec.accentHex,
    });
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blobKey = `${project.manifest.modId}/${spec.id}`;
    void saveAssetBlob(blobKey, buf, 'image/png');
    const fileName = spec.path.split('/').pop() ?? spec.path;
    const parentPath = spec.path.split('/').slice(0, -1).join('/');
    project.assets.push({
      id: spec.id,
      name: spec.name,
      path: spec.path,
      type: 'texture',
      contentType: spec.contentType,
      blobKey,
      mimeType: 'image/png',
      originalFileName: fileName,
      isImported: true,
      format: 'PNG',
      sizeBytes: bytes.byteLength,
      triangleEstimate: 0,
      resolution: { width: 32, height: 32 },
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
      material: {
        color: spec.primaryHex ?? '#334155',
        accentColor: spec.accentHex ?? '#38BDF8',
        roughness: 0.5,
        metalness: 0.1,
        emissiveIntensity: 0,
        wireframe: false,
      },
      metadata: { source: 'sample-png' },
      createdAt: now,
    });
    project.files.push({
      id: `file_${spec.id}`,
      name: fileName,
      path: spec.path,
      parentPath,
      type: 'texture',
      assetId: spec.id,
      updatedAt: now,
    });
  };

  registerSamplePng({
    id: 'asset_sample_slate_albedo',
    name: 'Stone Slate Albedo',
    path: 'assets/textures/stone_slate_albedo.png',
    variant: 'slate_albedo',
    contentType: 'textures',
    primaryHex: '#334155',
    accentHex: '#38BDF8',
  });
  registerSamplePng({
    id: 'asset_sample_slate_normal',
    name: 'Stone Slate Normal',
    path: 'assets/textures/stone_slate_normal.png',
    variant: 'slate_normal',
    contentType: 'textures',
    primaryHex: '#8080F8',
    accentHex: '#A0A0FF',
  });
  registerSamplePng({
    id: 'asset_sample_icon_aether_shard',
    name: 'Aether Shard Icon',
    path: 'assets/textures/icons/aether_shard.png',
    variant: 'aether_shard_icon',
    contentType: 'textures',
  });
  registerSamplePng({
    id: 'asset_sample_icon_tonic_blue',
    name: 'Skyreach Tonic Icon',
    path: 'assets/textures/icons/tonic_blue.png',
    variant: 'sky_tonic_icon',
    contentType: 'textures',
  });
  registerSamplePng({
    id: 'asset_sample_icon_relic_broadsword',
    name: 'Relic Broadsword Icon',
    path: 'assets/textures/icons/relic_broadsword.png',
    variant: 'relic_broadsword_icon',
    contentType: 'textures',
  });
  registerSamplePng({
    id: 'asset_sample_icon_skyguard_cuirass',
    name: 'Skyguard Cuirass Icon',
    path: 'assets/textures/icons/skyguard_cuirass.png',
    variant: 'skyguard_cuirass_icon',
    contentType: 'textures',
  });

  // Packaged WAV audio asset for sfx_astral_slash / relic_broadsword
  {
    const wavBytes = createValidWavBytes({
      durationSeconds: 0.45,
      sampleRate: 22050,
      baseFreqHz: 540,
      overtoneFreqHz: 1080,
    });
    const wavBuf = wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength) as ArrayBuffer;
    const wavId = 'asset_sample_sword_resonance';
    const wavPath = 'assets/audio/sword_resonance.wav';
    const wavBlobKey = `${project.manifest.modId}/${wavId}`;
    void saveAssetBlob(wavBlobKey, wavBuf, 'audio/wav');
    project.assets.push({
      id: wavId,
      name: 'Sword Resonance SFX',
      path: wavPath,
      type: 'audio',
      contentType: 'sounds',
      blobKey: wavBlobKey,
      mimeType: 'audio/wav',
      originalFileName: 'sword_resonance.wav',
      isImported: true,
      format: 'WAV',
      sizeBytes: wavBytes.byteLength,
      triangleEstimate: 0,
      durationSeconds: 0.45,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
      material: {
        color: '#38BDF8',
        accentColor: '#38BDF8',
        roughness: 0.5,
        metalness: 0.1,
        emissiveIntensity: 0,
        wireframe: false,
      },
      metadata: {
        source: 'sample-wav',
        ownerId: `${project.manifest.modId}:sfx_astral_slash`,
      },
      createdAt: now,
    });
    project.files.push({
      id: `file_${wavId}`,
      name: 'sword_resonance.wav',
      path: wavPath,
      parentPath: 'assets/audio',
      type: 'audio',
      assetId: wavId,
      updatedAt: now,
    });
  }

  const sampleContents = createSampleContentDatabase(project.manifest.modId, now);
  return syncContentFilesInProject(project, sampleContents);
}
