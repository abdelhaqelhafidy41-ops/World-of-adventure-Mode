import JSZip from 'jszip';
import {
  areSemanticContentTypesCompatible,
  CanonicalContentType,
  CURRENT_GAME_VERSION,
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  DEFAULT_GAME_VERSION,
  evaluateModCompatibility,
  getSemanticContentTypeForFilePath,
  isDisallowedGenericDataCategory,
  isPackageMetadataFilePath,
  MAX_SUPPORTED_MOD_API_VERSION,
  MIN_SUPPORTED_GAME_VERSION,
  normalizeCanonicalContentType,
  normalizeModManifest,
  RUNTIME_CAPABILITY_MANIFEST,
  WOA_COMPATIBLE_PACKAGE_FORMATS,
  WOA_MOD_API_SCHEMA,
  WOA_MOD_API_VERSION,
  WOA_PACKAGE_FORMAT_VERSION,
  buildModCompatibilityInfo,
  compareGameVersions,
  enumeratePatchVersionsInRange,
  isSupportedContentSchemaVersion,
  parseModApiVersion,
  parseSchemaVersionNumber,
  parseSupportedGameVersionInput,
  resolveModGameVersionRange,
  validateMaxGameVersion,
} from '@/src/core/api/woaModApiSpec';
import { APP_VERSION, getBuildMetadata } from '@/src/core/version';
import {
  computeSha256Hex,
  extractGltfAssetDependencies,
  getAssetFormatSpec,
  getExpectedAssetCategoryForPath,
  inspect3DBuffer,
  inspectAudioBlob,
  inspectImageBlob,
  isSupportedAssetPath,
  normalizeAssetModCategory,
  parseAndValidateWoa3dContent,
  serializeWoa3dAsset,
} from '@/src/core/assets/assetPipeline';
import {
  extractGlbAssetDependencies,
  inspectGlbBinary,
  lookupExactOrCaseMismatch,
  normalizeRelativeAssetPath,
  parseCanonicalAssetUri,
} from '@/src/core/assets/canonicalAssetUri';
import {
  CONTENT_FILE_PATHS,
  EXTENDED_CONFIG_FILE_PATHS,
  SDK_CONFIG_FILE_PATHS,
  buildStandardRegistryJson,
  collectCompiledWorldSpawnRules,
  extractObjectPart,
  isUnsafeOsPathOrFileUrl,
  normalizeContentSpawnConfig,
  resolveProjectContents,
  serializeContentEntryForExport,
  serializeContentFile,
  serializeExtendedConfigFile,
  serializeLoadOrderFile,
  serializeSdkConfigFile,
  serializeSpawnsFile,
  syncContentFilesInProject,
} from '@/src/core/content/contentRegistry';
import {
  buildLocalizedExportMap,
  type LocalizedTextMap,
  mergeLocalizedField,
  t,
} from '@/src/i18n';
import {
  createModProject,
  serializeManifest,
} from '@/src/core/project/modScaffolder';
import {
  getAssetBlobRecord,
  saveAssetBlob,
} from '@/src/core/storage/modRepository';
import {
  analyzeArchivePath,
  validateModProject,
} from '@/src/core/validation/modValidator';
import {
  assertSafeArchiveEntryPath,
  assertSafeFileSize,
  assertSafeWoamodPackageLimits,
  isAllowedWoamodPackagePath,
  isDisallowedModPackageFile,
  MAX_ARCHIVE_BYTES,
  MAX_JSON_IMPORT_BYTES,
  readZipEntryBufferBounded,
  readZipEntryTextBounded,
  safeJsonParse,
  sanitizeManifestEntryPoint,
  sanitizeSafeModId,
  stripPrototypePollution,
  validateZipArchiveLimits,
} from '@/src/core/security/importGuard';
import { getPlatformAdapter, type SaveExportResult } from '@/src/platform';
import {
  AssetModCategory,
  BuildDiagnostic,
  BuildPipelineStep,
  BuildReport,
  ContentSpawnConfig,
  ModAsset,
  ModCompatibilityInfo,
  ModContentDatabase,
  ModFileNode,
  ModManifest,
  ModProject,
  ProjectBackupRecord,
  PrunedBuildFile,
  SpawnLocationConditions,
  TargetPlatform,
  WoamodAssetManifestEntry,
  WoamodAssetManifestFile,
  WoamodPackageContentCounts,
  WoamodPackageDiagnostics,
  WoamodSpawnArchiveDiagnostics,
  WoamodSpawnDiagnosticRule,
  WorldSpawnContentKind,
} from '@/src/types/mod';
import {
  CANONICAL_SPAWN_TARGET_SET,
  normalizeSpawnTargetContentType,
  parseAndValidateWoamodArchive,
  resolveCanonicalSpawnTargetContentType,
  validateCanonicalRegistryDocument,
} from '@/src/core/schema/woamodCanonicalSchema';

export class ExportBlockedError extends Error {
  report: BuildReport;
  constructor(report: BuildReport) {
    const verificationFailure = report.diagnostics?.find(
      (d) =>
        d.level === 'error' &&
        (d.code === 'EXPORT_SPAWN_VERIFICATION_FAILED' ||
          d.code === 'EXPORT_PACKAGE_VERIFICATION_FAILED')
    );
    const errorCount = report.validationReport?.errorCount ?? 0;
    super(
      errorCount > 0
        ? t('builder.errBlocked', { errors: errorCount })
        : verificationFailure?.message ?? t('builder.errBlocked', { errors: 1 })
    );
    this.name = 'ExportBlockedError';
    this.report = report;
  }
}

export class ExportWarningsConfirmationError extends Error {
  report: BuildReport;
  constructor(report: BuildReport) {
    super(
      t('builder.errWarningsConfirm', {
        warnings: report.validationReport?.warningCount ?? 1,
      })
    );
    this.name = 'ExportWarningsConfirmationError';
    this.report = report;
  }
}

const REQUIRED_ARCHIVE_DIRECTORIES = [
  'assets',
  'assets/models',
  'assets/textures',
  'assets/sounds',
  'data',
  'localization',
];

export function formatWoamodFilename(modName: string, modId: string): string {
  const cleaned = modName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned) {
    return `${cleaned}.woamod`;
  }
  const fallback = modId.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'world-of-adventure-mod';
  return `${fallback}.woamod`;
}

export function isDevelopmentOnlyPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const lower = normalized.toLowerCase();
  const baseName = lower.split('/').pop() ?? lower;

  if (
    lower === 'mod.manifest.json' ||
    lower === 'build-metadata.json' ||
    lower === 'woa-project.json' ||
    lower === 'package.json' ||
    lower === 'package-lock.json' ||
    lower === 'bun.lock' ||
    lower === 'yarn.lock' ||
    lower === 'pnpm-lock.yaml' ||
    lower === 'index.html' ||
    lower === 'metadata.json' ||
    lower === 'version.json' ||
    /^tsconfig(\.[^/]+)?\.json$/i.test(baseName) ||
    /^(vite|vitest|eslint|prettier|capacitor|electron-builder)\.config\.[^/]+$/i.test(baseName)
  ) {
    return true;
  }
  if (
    baseName === '.ds_store' ||
    baseName === 'thumbs.db' ||
    baseName === 'desktop.ini' ||
    baseName === '.gitignore' ||
    baseName === '.gitattributes' ||
    baseName === '.npmignore' ||
    baseName.startsWith('.env') ||
    baseName.startsWith('.eslint') ||
    baseName.startsWith('.prettier')
  ) {
    return true;
  }
  if (
    lower.startsWith('scripts/') ||
    lower.startsWith('src/') ||
    lower.startsWith('app/') ||
    lower.startsWith('electron/') ||
    lower.startsWith('android/') ||
    lower.startsWith('ios/') ||
    lower.startsWith('build/') ||
    lower.startsWith('dist/') ||
    lower.startsWith('dev-dist/') ||
    lower.startsWith('out/') ||
    lower.startsWith('coverage/') ||
    lower.startsWith('public/') ||
    lower.startsWith('docs/') ||
    lower.startsWith('doc/') ||
    lower.startsWith('test/') ||
    lower.startsWith('tests/') ||
    lower.startsWith('__tests__/') ||
    lower.startsWith('node_modules/') ||
    lower.startsWith('.git/') ||
    lower.startsWith('.github/') ||
    lower.startsWith('.vscode/') ||
    lower.startsWith('.idea/') ||
    lower.startsWith('.husky/') ||
    lower.startsWith('.aistudio/') ||
    lower.startsWith('.woa-blobs/')
  ) {
    return true;
  }
  if (isDisallowedModPackageFile(lower)) {
    return true;
  }
  if (
    baseName.endsWith('.md') ||
    baseName.endsWith('.markdown') ||
    baseName.endsWith('.txt') ||
    baseName.endsWith('.html') ||
    baseName.endsWith('.htm') ||
    baseName.endsWith('.css') ||
    baseName.endsWith('.scss') ||
    baseName.endsWith('.sass') ||
    baseName.endsWith('.less') ||
    baseName.endsWith('.bak') ||
    baseName.endsWith('.tmp') ||
    baseName.endsWith('.log') ||
    baseName.endsWith('.map') ||
    baseName.endsWith('.lock')
  ) {
    return true;
  }
  return false;
}

function mapAssetArchivePath(workspacePath: string): string {
  if (workspacePath.startsWith('assets/audio/')) {
    return `assets/sounds/${workspacePath.slice('assets/audio/'.length)}`;
  }
  return workspacePath;
}

function rewriteAudioRefsToSounds(text: string): string {
  return text.replace(/assets\/audio\//g, 'assets/sounds/');
}

function normalizeRelativeRef(baseDir: string, uri: string): string {
  const rawParts = [...(baseDir ? baseDir.split('/') : []), ...uri.split('/')];
  const out: string[] = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

async function collectRequiredWorkspaceAssetPaths(
  project: ModProject,
  contents: ModContentDatabase
): Promise<Set<string>> {
  const refs = new Set<string>();
  const assetById = new Map(project.assets.map((a) => [a.id, a]));
  const assetByPath = new Map<string, ModAsset>();
  const assetByArchivePath = new Map<string, ModAsset>();
  for (const a of project.assets) {
    assetByPath.set(a.path, a);
    assetByArchivePath.set(mapAssetArchivePath(a.path), a);
  }
  const knownFilePaths = new Set(project.files.filter((f) => f.type !== 'folder').map((f) => f.path));

  const addRef = (raw: string | undefined | null) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const byId = assetById.get(trimmed);
    if (byId) {
      refs.add(byId.path);
      return;
    }
    const parsed = parseCanonicalAssetUri(trimmed, project.manifest.modId);
    if (parsed.isExternalOrUnsafe || parsed.isVerifiedBuiltin) return;

    const candidates = [
      parsed.workspaceRelativePath,
      parsed.packageRelativePath,
      ...parsed.alternateWorkspacePaths,
      ...parsed.alternatePackagePaths,
    ].filter(Boolean);

    for (const candidate of candidates) {
      const byExact = assetByPath.get(candidate) ?? assetByArchivePath.get(candidate);
      if (byExact) {
        refs.add(byExact.path);
        return;
      }
      if (knownFilePaths.has(candidate)) {
        refs.add(candidate);
        return;
      }
    }

    if (parsed.workspaceRelativePath) {
      refs.add(parsed.workspaceRelativePath);
    }
  };

  const scanValueForAssetRefs = (val: unknown, depth = 0) => {
    if (depth > 14 || val === null || val === undefined) return;
    if (typeof val === 'string') {
      const trimmed = val.trim().replace(/^\.\//, '');
      if (!trimmed) return;
      if (trimmed.startsWith('assets/') || assetById.has(trimmed)) {
        addRef(trimmed);
        return;
      }
      const parsed = parseCanonicalAssetUri(trimmed, project.manifest.modId);
      if (
        !parsed.isExternalOrUnsafe &&
        !parsed.isVerifiedBuiltin &&
        (Boolean(parsed.modNamespace) || (parsed.isWoaScheme && parsed.categoryHint !== 'unknown'))
      ) {
        addRef(trimmed);
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        scanValueForAssetRefs(item, depth + 1);
      }
      return;
    }
    if (typeof val === 'object') {
      for (const child of Object.values(val as Record<string, unknown>)) {
        scanValueForAssetRefs(child, depth + 1);
      }
    }
  };

  contents.items.forEach((item) => addRef(item.icon));
  contents.weapons.forEach((w) => {
    addRef(w.model);
    addRef(w.icon);
    addRef(w.sound);
  });
  contents.armor.forEach((a) => {
    addRef(a.model);
    addRef(a.icon);
  });
  contents.npcs.forEach((n) => addRef(n.model));
  contents.monsters.forEach((m) => addRef(m.model));
  contents.buildings.forEach((b) => {
    addRef(b.model);
    b.pieces.forEach((p) => addRef(p.model));
    b.doors.forEach((d) => addRef(d.model));
    b.windows.forEach((w) => addRef(w.model));
  });
  (contents.audioCues ?? []).forEach((c) => addRef(c.assetPath));
  (contents.materials ?? []).forEach((m) => {
    addRef(m.albedoTexture);
    addRef(m.normalTexture);
    addRef(m.aoTexture);
  });
  (contents.worldObjects ?? []).forEach((wo) => addRef(wo.model));
  (contents.prefabs ?? []).forEach((p) => {
    if (p.sourceAssetId) addRef(p.sourceAssetId);
    p.textures.forEach((tPath) => addRef(tPath));
    p.nodes.forEach((n) => {
      addRef(n.texturePath);
      addRef(n.modelPath);
    });
    p.references.assetPaths.forEach((ap) => addRef(ap));
  });
  // Generic deep scan catches customProperties, extensions, events, scenes, and any future fields
  scanValueForAssetRefs(contents);
  if (project.manifest.hubMetadata?.iconAssetPath) {
    addRef(project.manifest.hubMetadata.iconAssetPath);
  }
  (project.manifest.hubMetadata?.screenshotAssetPaths ?? []).forEach((sp) => addRef(sp));
  scanValueForAssetRefs(project.manifest.extensions);

  // Collect asset references declared in data/registry.json (e.g. scaffolded modelAsset entries)
  const registryNode = project.files.find((f) => f.path === 'data/registry.json');
  if (registryNode?.content) {
    try {
      const regParsed = JSON.parse(registryNode.content) as {
        content?: Array<{ modelAsset?: unknown; model?: unknown }>;
        entries?: Array<{ modelAsset?: unknown; model?: unknown }>;
        assets?: Array<{ path?: unknown }>;
      };
      for (const entry of [...(regParsed.content ?? []), ...(regParsed.entries ?? [])]) {
        if (typeof entry?.modelAsset === 'string') addRef(entry.modelAsset);
        if (typeof entry?.model === 'string') addRef(entry.model);
      }
      for (const assetRec of regParsed.assets ?? []) {
        if (typeof assetRec?.path === 'string') addRef(assetRec.path);
      }
    } catch {
      // validation reports malformed registry.json
    }
  }

  // Collect asset references inside scripts (e.g. ctx.registerAsset('assets/models/foo.woa3d'))
  for (const file of project.files) {
    if (file.type === 'script' && file.content) {
      const regex = /['"`](assets\/[^'"`\s]+)['"`]/g;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(file.content)) !== null) {
        addRef(m[1]);
      }
    }
  }

  // Fixed-point expansion: referenced assets' sceneState textures/dependencies + GLTF/GLB external URIs
  let expanded = true;
  while (expanded) {
    expanded = false;
    const beforeCount = refs.size;
    for (const asset of project.assets) {
      if (!refs.has(asset.path)) continue;
      if (asset.dependencies) {
        asset.dependencies.forEach((dep) => addRef(dep));
      }
      if (asset.sceneState) {
        Object.values(asset.sceneState.nodeSnapshots ?? {}).forEach((snap) => {
          addRef(snap.materialOverride?.textureAssetId);
          addRef(snap.materialOverride?.normalTextureAssetId);
          addRef(snap.materialOverride?.aoTextureAssetId);
        });
        scanValueForAssetRefs(asset.sceneState);
      }
      if (asset.extensions) {
        scanValueForAssetRefs(asset.extensions);
      }
      const lowerAssetPath = asset.path.toLowerCase();
      if (lowerAssetPath.endsWith('.gltf') && asset.blobKey) {
        const rec = await getAssetBlobRecord(asset.blobKey);
        if (rec) {
          const baseDir = asset.path.split('/').slice(0, -1).join('/');
          const gltfDeps = extractGltfAssetDependencies(
            new TextDecoder().decode(rec.data),
            baseDir,
            knownFilePaths
          );
          gltfDeps.forEach((depPath) => addRef(depPath));
        }
      } else if (lowerAssetPath.endsWith('.glb') && asset.blobKey) {
        const rec = await getAssetBlobRecord(asset.blobKey);
        if (rec) {
          const baseDir = asset.path.split('/').slice(0, -1).join('/');
          const glbDeps = extractGlbAssetDependencies(rec.data, baseDir, knownFilePaths);
          glbDeps.forEach((depPath) => addRef(depPath));
        }
      }
    }
    if (refs.size > beforeCount) {
      expanded = true;
    }
  }

  return refs;
}

function buildLocalizationJson(
  manifest: ModManifest,
  contents: ModContentDatabase,
  existingEnJson?: string
): string {
  const strings: Record<string, string> = {};

  if (existingEnJson) {
    try {
      const parsed = JSON.parse(existingEnJson) as {
        strings?: Record<string, string>;
      };
      if (parsed.strings && typeof parsed.strings === 'object') {
        Object.assign(strings, parsed.strings);
      }
    } catch {
      // ignore invalid existing localization override
    }
  }

  const setIfMissing = (key: string, value: string) => {
    if (strings[key] === undefined) {
      strings[key] = value;
    }
  };

  const nsKey = manifest.modId;
  setIfMissing(`mod.${nsKey}.name`, manifest.name);
  setIfMissing(`mod.${nsKey}.description`, manifest.description);

  const slug = (id: string, fallback: string) => extractObjectPart(id) || fallback;

  contents.items.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`item.${k}.name`] = e.name;
    strings[`item.${k}.description`] = e.description;
  });
  contents.weapons.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`weapon.${k}.name`] = e.name;
    strings[`weapon.${k}.description`] = e.description;
  });
  contents.armor.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`armor.${k}.name`] = e.name;
    strings[`armor.${k}.description`] = e.description;
  });
  contents.npcs.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`character.${k}.name`] = e.name;
    strings[`character.${k}.description`] = e.description;
    strings[`npc.${k}.name`] = e.name;
    strings[`npc.${k}.description`] = e.description;
    e.dialogue.forEach((d, idx) => {
      strings[`npc.${k}.dialogue.${idx}`] = d.text;
    });
  });
  contents.monsters.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`creature.${k}.name`] = e.name;
    strings[`creature.${k}.description`] = e.description;
  });
  contents.buildings.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`building.${k}.name`] = e.name;
    strings[`building.${k}.description`] = e.description;
    e.interactiveObjects.forEach((io, idx) => {
      if (io.interactionPrompt?.trim()) {
        strings[`building.${k}.interactive.${io.id || idx}.prompt`] = io.interactionPrompt;
      }
    });
  });
  contents.quests.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`quest.${k}.name`] = e.name;
    strings[`quest.${k}.description`] = e.description;
    e.objectives.forEach((obj, idx) => {
      strings[`quest.${k}.objective.${idx}`] = obj.summary;
    });
    e.dialogue.forEach((dlg) => {
      strings[`quest.${k}.dialogue.${dlg.stage}`] = dlg.text;
    });
  });
  contents.recipes.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`recipe.${k}.name`] = e.name;
    strings[`recipe.${k}.description`] = e.description;
  });
  contents.spawns.forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`spawn.${k}.name`] = e.name;
    strings[`spawn.${k}.description`] = e.description;
  });
  (contents.dialogues ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`dialogue.${k}.name`] = e.name;
    strings[`dialogue.${k}.description`] = e.description;
    e.nodes.forEach((node) => {
      strings[`dialogue.${k}.node.${node.id}.text`] = node.text;
      node.choices.forEach((choice, idx) => {
        strings[`dialogue.${k}.node.${node.id}.choice.${idx}`] = choice.label;
      });
    });
  });
  (contents.worldObjects ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`world_object.${k}.name`] = e.name;
    strings[`world_object.${k}.description`] = e.description;
    if (e.interactionPrompt?.trim()) {
      strings[`world_object.${k}.prompt`] = e.interactionPrompt;
    }
  });
  (contents.lootTables ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`loot_table.${k}.name`] = e.name;
    strings[`loot_table.${k}.description`] = e.description;
  });
  (contents.animations ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`animation.${k}.name`] = e.name;
    strings[`animation.${k}.description`] = e.description;
  });
  (contents.audioCues ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`audio.${k}.name`] = e.name;
    strings[`audio.${k}.description`] = e.description;
  });
  (contents.materials ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`material.${k}.name`] = e.name;
    strings[`material.${k}.description`] = e.description;
  });
  (contents.prefabs ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`prefab.${k}.name`] = e.name;
    strings[`prefab.${k}.description`] = e.description;
  });
  (contents.aiBehaviors ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`ai_behavior.${k}.name`] = e.name;
    strings[`ai_behavior.${k}.description`] = e.description;
  });
  (contents.worldMaps ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`world_map.${k}.name`] = e.name;
    strings[`world_map.${k}.description`] = e.description;
  });
  (contents.proceduralRules ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`procedural_rule.${k}.name`] = e.name;
    strings[`procedural_rule.${k}.description`] = e.description;
  });
  (contents.visualLogicGraphs ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`logic_graph.${k}.name`] = e.name;
    strings[`logic_graph.${k}.description`] = e.description;
  });
  (contents.events ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    strings[`event.${k}.name`] = e.name;
    strings[`event.${k}.description`] = e.description;
    e.actions.forEach((act, idx) => {
      if (act.message?.trim()) {
        strings[`event.${k}.action.${idx}.message`] = act.message;
      }
    });
  });

  return JSON.stringify(
    {
      $schema: 'woa.localization.v1',
      modId: manifest.modId,
      locale: 'en',
      strings,
    },
    null,
    2
  );
}

function buildArabicLocalizationJson(
  manifest: ModManifest,
  contents: ModContentDatabase,
  existingArJson?: string
): { json: string; hasStrings: boolean } {
  const strings: Record<string, string> = {};

  if (existingArJson) {
    try {
      const parsed = JSON.parse(existingArJson) as {
        strings?: Record<string, string>;
      };
      if (parsed.strings && typeof parsed.strings === 'object') {
        Object.assign(strings, parsed.strings);
      }
    } catch {
      // ignore invalid existing localization override
    }
  }

  const put = (key: string, val?: string) => {
    const cleaned = val?.trim();
    if (cleaned) {
      strings[key] = cleaned;
    }
  };

  const nsKey = manifest.modId;
  put(`mod.${nsKey}.name`, manifest.translations?.name?.ar);
  put(`mod.${nsKey}.description`, manifest.translations?.description?.ar);

  const slug = (id: string, fallback: string) => extractObjectPart(id) || fallback;

  contents.items.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`item.${k}.name`, e.translations?.name?.ar);
    put(`item.${k}.description`, e.translations?.description?.ar);
  });
  contents.weapons.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`weapon.${k}.name`, e.translations?.name?.ar);
    put(`weapon.${k}.description`, e.translations?.description?.ar);
  });
  contents.armor.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`armor.${k}.name`, e.translations?.name?.ar);
    put(`armor.${k}.description`, e.translations?.description?.ar);
  });
  contents.npcs.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`character.${k}.name`, e.translations?.name?.ar);
    put(`character.${k}.description`, e.translations?.description?.ar);
    put(`npc.${k}.name`, e.translations?.name?.ar);
    put(`npc.${k}.description`, e.translations?.description?.ar);
    e.dialogue.forEach((d, idx) => {
      put(`npc.${k}.dialogue.${idx}`, d.textTranslations?.ar);
    });
  });
  contents.monsters.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`creature.${k}.name`, e.translations?.name?.ar);
    put(`creature.${k}.description`, e.translations?.description?.ar);
  });
  contents.buildings.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`building.${k}.name`, e.translations?.name?.ar);
    put(`building.${k}.description`, e.translations?.description?.ar);
    e.interactiveObjects.forEach((io, idx) => {
      put(
        `building.${k}.interactive.${io.id || idx}.prompt`,
        io.promptTranslations?.ar
      );
    });
  });
  contents.quests.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`quest.${k}.name`, e.translations?.name?.ar);
    put(`quest.${k}.description`, e.translations?.description?.ar);
    e.objectives.forEach((obj, idx) => {
      put(`quest.${k}.objective.${idx}`, obj.summaryTranslations?.ar);
    });
    e.dialogue.forEach((dlg) => {
      put(`quest.${k}.dialogue.${dlg.stage}`, dlg.textTranslations?.ar);
    });
  });
  contents.recipes.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`recipe.${k}.name`, e.translations?.name?.ar);
    put(`recipe.${k}.description`, e.translations?.description?.ar);
  });
  contents.spawns.forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`spawn.${k}.name`, e.translations?.name?.ar);
    put(`spawn.${k}.description`, e.translations?.description?.ar);
  });
  (contents.dialogues ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`dialogue.${k}.name`, e.translations?.name?.ar);
    put(`dialogue.${k}.description`, e.translations?.description?.ar);
    e.nodes.forEach((node) => {
      put(`dialogue.${k}.node.${node.id}.text`, node.textTranslations?.ar);
      node.choices.forEach((choice, idx) => {
        put(
          `dialogue.${k}.node.${node.id}.choice.${idx}`,
          choice.labelTranslations?.ar
        );
      });
    });
  });
  (contents.worldObjects ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`world_object.${k}.name`, e.translations?.name?.ar);
    put(`world_object.${k}.description`, e.translations?.description?.ar);
    put(`world_object.${k}.prompt`, e.promptTranslations?.ar);
  });
  (contents.lootTables ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`loot_table.${k}.name`, e.translations?.name?.ar);
    put(`loot_table.${k}.description`, e.translations?.description?.ar);
  });
  (contents.animations ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`animation.${k}.name`, e.translations?.name?.ar);
    put(`animation.${k}.description`, e.translations?.description?.ar);
  });
  (contents.audioCues ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`audio.${k}.name`, e.translations?.name?.ar);
    put(`audio.${k}.description`, e.translations?.description?.ar);
  });
  (contents.materials ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`material.${k}.name`, e.translations?.name?.ar);
    put(`material.${k}.description`, e.translations?.description?.ar);
  });
  (contents.prefabs ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`prefab.${k}.name`, e.translations?.name?.ar);
    put(`prefab.${k}.description`, e.translations?.description?.ar);
  });
  (contents.aiBehaviors ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`ai_behavior.${k}.name`, e.translations?.name?.ar);
    put(`ai_behavior.${k}.description`, e.translations?.description?.ar);
  });
  (contents.worldMaps ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`world_map.${k}.name`, e.translations?.name?.ar);
    put(`world_map.${k}.description`, e.translations?.description?.ar);
  });
  (contents.proceduralRules ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`procedural_rule.${k}.name`, e.translations?.name?.ar);
    put(`procedural_rule.${k}.description`, e.translations?.description?.ar);
  });
  (contents.visualLogicGraphs ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`logic_graph.${k}.name`, e.translations?.name?.ar);
    put(`logic_graph.${k}.description`, e.translations?.description?.ar);
  });
  (contents.events ?? []).forEach((e) => {
    const k = slug(e.id, e.uid);
    put(`event.${k}.name`, e.translations?.name?.ar);
    put(`event.${k}.description`, e.translations?.description?.ar);
    e.actions.forEach((act, idx) => {
      put(`event.${k}.action.${idx}.message`, act.messageTranslations?.ar);
    });
  });

  return {
    hasStrings: Object.keys(strings).length > 0,
    json: JSON.stringify(
      {
        $schema: 'woa.localization.v1',
        modId: manifest.modId,
        locale: 'ar',
        direction: 'rtl',
        strings,
      },
      null,
      2
    ),
  };
}

interface AssetOwnershipInfo {
  contentType: CanonicalContentType;
  referencingContentTypes: CanonicalContentType[];
  ownerIds: string[];
}

function buildAssetOwnershipMap(
  contents: ModContentDatabase,
  assets: ModAsset[],
  registryJsonRaw?: string
): Map<string, AssetOwnershipInfo> {
  const byPath = new Map<string, AssetOwnershipInfo>();
  const assetById = new Map(assets.map((a) => [a.id, a]));

  const recordOwner = (
    rawRef: string | undefined,
    contentType: CanonicalContentType,
    ownerId: string
  ) => {
    if (!rawRef || typeof rawRef !== 'string') return;
    const trimmed = rawRef.trim();
    if (!trimmed) return;
    const resolvedAsset = assetById.get(trimmed);
    const parsedUri = resolvedAsset ? null : parseCanonicalAssetUri(trimmed);
    if (parsedUri && (parsedUri.isVerifiedBuiltin || parsedUri.isExternalOrUnsafe)) return;
    const workspacePath = (
      resolvedAsset?.path ??
      parsedUri?.workspaceRelativePath ??
      trimmed.replace(/^\.\//, '')
    )
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const archivePath = mapAssetArchivePath(workspacePath);
    for (const key of [workspacePath, archivePath]) {
      const existing = byPath.get(key);
      if (!existing) {
        byPath.set(key, {
          contentType,
          referencingContentTypes: [contentType],
          ownerIds: [ownerId],
        });
      } else {
        if (!existing.referencingContentTypes.includes(contentType)) {
          existing.referencingContentTypes.push(contentType);
        }
        if (!existing.ownerIds.includes(ownerId)) {
          existing.ownerIds.push(ownerId);
        }
      }
    }
  };

  for (const e of contents.items) recordOwner(e.icon, 'items', e.id);
  for (const e of contents.weapons) {
    recordOwner(e.model, 'weapons', e.id);
    recordOwner(e.icon, 'weapons', e.id);
    recordOwner(e.sound, 'weapons', e.id);
  }
  for (const e of contents.armor) {
    recordOwner(e.model, 'armor', e.id);
    recordOwner(e.icon, 'armor', e.id);
  }
  for (const e of contents.npcs) recordOwner(e.model, 'npcs', e.id);
  for (const e of contents.monsters) recordOwner(e.model, 'monsters', e.id);
  for (const e of contents.buildings) {
    recordOwner(e.model, 'buildings', e.id);
    e.pieces.forEach((p) => recordOwner(p.model, 'buildings', e.id));
    e.doors.forEach((d) => recordOwner(d.model, 'buildings', e.id));
    e.windows.forEach((w) => recordOwner(w.model, 'buildings', e.id));
  }
  for (const e of contents.worldObjects ?? []) recordOwner(e.model, 'decorations', e.id);
  for (const e of contents.audioCues ?? []) {
    recordOwner(e.assetPath, 'sounds', e.id);
  }
  for (const e of contents.materials ?? []) {
    recordOwner(e.albedoTexture, 'materials', e.id);
    recordOwner(e.normalTexture, 'materials', e.id);
    recordOwner(e.aoTexture, 'materials', e.id);
  }
  for (const e of contents.prefabs ?? []) {
    e.textures.forEach((tp) => recordOwner(tp, 'prefabs', e.id));
    e.nodes.forEach((n) => {
      recordOwner(n.modelPath, 'prefabs', e.id);
      recordOwner(n.texturePath, 'prefabs', e.id);
    });
    e.references.assetPaths.forEach((ap) => recordOwner(ap, 'prefabs', e.id));
  }

  if (registryJsonRaw) {
    try {
      const regParsed = JSON.parse(registryJsonRaw) as {
        content?: Array<Record<string, unknown>>;
        entries?: Array<Record<string, unknown>>;
      };
      for (const entry of [...(regParsed.content ?? []), ...(regParsed.entries ?? [])]) {
        const ref = typeof entry.model === 'string'
          ? entry.model
          : typeof entry.modelAsset === 'string'
            ? entry.modelAsset
            : '';
        const ct =
          normalizeCanonicalContentType(entry.contentType) ??
          normalizeCanonicalContentType(entry.type) ??
          normalizeCanonicalContentType(entry.category);
        const ownerId = typeof entry.id === 'string' ? entry.id : '';
        if (ref && ct && ownerId) {
          recordOwner(ref, ct, ownerId);
        }
      }
    } catch {
      // ignore invalid registry JSON
    }
  }

  return byPath;
}

function buildCharactersJson(modId: string, contents: ModContentDatabase): string {
  const entries = [...contents.npcs]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((npc) => ({
      ...serializeContentEntryForExport(npc, 'characters'),
      characterRole: npc.behaviorType,
    }));
  return JSON.stringify(
    {
      $schema: 'woa.content.v2',
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      recordType: 'content_collection',
      $aliasOf: 'data/npcs.json',
      modId,
      contentType: 'characters',
      entries,
    },
    null,
    2
  );
}

function buildCreaturesJson(modId: string, contents: ModContentDatabase): string {
  const entries = [...contents.monsters]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((monster) => ({
      ...serializeContentEntryForExport(monster, 'creatures'),
      creatureClass: monster.attackBehavior,
    }));
  return JSON.stringify(
    {
      $schema: 'woa.content.v2',
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      recordType: 'content_collection',
      $aliasOf: 'data/monsters.json',
      modId,
      contentType: 'creatures',
      entries,
    },
    null,
    2
  );
}

function buildRuntimeModJson(
  manifest: ModManifest,
  targetPlatform: TargetPlatform,
  builtAt: string,
  localizationFiles: string[],
  counts: {
    assets: number;
    objects: number;
    worldSpawnRules: number;
    totalSpawnRules: number;
  },
  compatibility: ModCompatibilityInfo,
  activeRegistries: Record<string, string>,
  summary?: {
    content?: Array<{ id: string; contentType: CanonicalContentType; dataFile: string }>;
    assets?: Array<{ id: string; assetType: string; contentType: CanonicalContentType; path: string; ownerId?: string }>;
    events?: string[];
    spawns?: string[];
  }
): string {
  const localizedName = buildLocalizedExportMap(
    manifest.name,
    manifest.translations?.name
  );
  const localizedDescription = buildLocalizedExportMap(
    manifest.description,
    manifest.translations?.description
  );
  const localized =
    localizedName || localizedDescription
      ? {
          ...(localizedName ? { name: localizedName } : {}),
          ...(localizedDescription ? { description: localizedDescription } : {}),
        }
      : undefined;

  const safeExt =
    manifest.extensions && typeof manifest.extensions === 'object' && !Array.isArray(manifest.extensions)
      ? (stripPrototypePollution(manifest.extensions) as Record<string, unknown>)
      : undefined;

  const range = compatibility.compatibilityRange ?? resolveModGameVersionRange(manifest);
  const supportedGameVersions = enumeratePatchVersionsInRange(range.min, range.max);
  if (
    compareGameVersions(manifest.supportedGameVersion, CURRENT_GAME_VERSION) > 0 ||
    compareGameVersions(range.max, CURRENT_GAME_VERSION) > 0
  ) {
    throw new Error(
      `Cannot emit mod.json with target/max game version above current World of Adventure version ${CURRENT_GAME_VERSION}.`
    );
  }

  const normalizedExportApi = normalizeModManifest(
    {
      ...(manifest as unknown as Record<string, unknown>),
      modApiVersion: compatibility.modApiVersion,
      ...(compatibility.minModApiVersion !== undefined
        ? { minModApiVersion: compatibility.minModApiVersion }
        : {}),
    },
    {
      mode: 'export',
      maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
      requireExplicitModApiVersion: true,
    }
  );
  if (
    !normalizedExportApi.modApi.compatible ||
    normalizedExportApi.modApi.resolvedVersion === undefined ||
    !Number.isInteger(normalizedExportApi.modApi.resolvedVersion) ||
    normalizedExportApi.modApi.resolvedVersion < 0
  ) {
    throw new Error(
      normalizedExportApi.modApi.errorMessage ||
        t('validator.invalidOrMissingModApiProblem')
    );
  }
  const resolvedExportModApi = normalizedExportApi.modApi.resolvedVersion;
  const resolvedExportMinModApi =
    normalizedExportApi.minModApi?.resolvedVersion ?? resolvedExportModApi;

  return JSON.stringify(
    {
      ...(safeExt ?? {}),
      $schema: 'woa.mod.v1',
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      packageFormatVersion: compatibility.packageFormatVersion,
      compatiblePackageFormats: compatibility.compatiblePackageFormats,
      modApiSchema: WOA_MOD_API_SCHEMA,
      modApiVersion: resolvedExportModApi,
      minModApiVersion: resolvedExportMinModApi,
      modCreatorVersion: APP_VERSION,
      gameVersion: CURRENT_GAME_VERSION,
      currentGameVersion: CURRENT_GAME_VERSION,
      minSupportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
      supportedGameVersions,
      modId: manifest.modId,
      name: manifest.name,
      version: manifest.version,
      author: manifest.author,
      description: manifest.description,
      ...(localized ? { localized } : {}),
      ...(manifest.translations ? { translations: manifest.translations } : {}),
      supportedGameVersion: manifest.supportedGameVersion,
      targetGameVersion: manifest.supportedGameVersion,
      minGameVersion: range.min,
      minimumGameVersion: range.min,
      maxGameVersion: range.max,
      maximumGameVersion: range.max,
      minimumSupportedGameVersion: range.min,
      maximumSupportedGameVersion: range.max,
      maxGameVersionExclusive: range.maxExclusive,
      compatibilityRange: range,
      buildMetadata: getBuildMetadata(),
      requiredCapabilities: compatibility.requiredCapabilities ?? [],
      categories: manifest.categories,
      ...(manifest.templateId ? { templateId: manifest.templateId } : {}),
      ...(manifest.changelog?.length ? { changelog: manifest.changelog } : {}),
      targetPlatforms: manifest.targetPlatforms,
      buildTarget: targetPlatform,
      dependencies: manifest.dependencies ?? [],
      loadOrder: manifest.loadOrder ?? {
        priority: 100,
        loadAfter: ['woa.core'],
        loadBefore: [],
      },
      compatibility,
      directories: {
        assets: 'assets',
        models: 'assets/models',
        textures: 'assets/textures',
        sounds: 'assets/sounds',
        data: 'data',
        localization: 'localization',
      },
      registries: activeRegistries,
      ...(summary?.content ? { content: summary.content } : {}),
      ...(summary?.assets ? { assets: summary.assets } : {}),
      ...(summary?.events && summary.events.length > 0 ? { events: summary.events } : {}),
      ...(summary?.spawns && summary.spawns.length > 0 ? { spawns: summary.spawns } : {}),
      ...(manifest.hubMetadata ? { hubMetadata: manifest.hubMetadata } : {}),
      ...(manifest.stripDevDebugOnExport === false ? { devMode: true } : {}),
      ...(safeExt && Object.keys(safeExt).length > 0 ? { extensions: safeExt } : {}),
      localization: localizationFiles,
      stats: {
        assetCount: counts.assets,
        registeredObjectCount: counts.objects,
        worldSpawnRuleCount: counts.worldSpawnRules,
        totalSpawnRuleCount: counts.totalSpawnRules,
      },
      builtAt,
      createdAt: manifest.createdAt,
      updatedAt: builtAt,
    },
    null,
    2
  );
}

interface AssembledPackageResult {
  report: BuildReport;
  blob: Blob | null;
}

async function runBuildPipeline(
  project: ModProject,
  targetPlatform: TargetPlatform,
  allProjects: ModProject[]
): Promise<AssembledPackageResult> {
  const start = performance.now();
  const packageFileName = formatWoamodFilename(
    project.manifest.name,
    project.manifest.modId
  );
  const pipelineSteps: BuildPipelineStep[] = [];
  const prunedFiles: PrunedBuildFile[] = [];

  // Pre-validation legacy repair: upgrade legacy v1 missing or legacy "1.0.0" SemVer modApiVersion to integer 1,
  // while leaving genuinely invalid (-1, NaN, float, string) or unsupported (>=2) values intact for validator rejection.
  let workingProject = project;
  const preNorm = normalizeModManifest(project.manifest as unknown as Record<string, unknown>, {
    mode: 'import',
    maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
  });
  if (
    preNorm.modApi.resolution === 'legacy_semver_upgraded' ||
    preNorm.modApi.resolution === 'legacy_missing_default' ||
    preNorm.minModApi?.resolution === 'legacy_semver_upgraded'
  ) {
    const repairedManifest: ModManifest = {
      ...project.manifest,
      ...(preNorm.modApi.resolvedVersion !== undefined
        ? { modApiVersion: preNorm.modApi.resolvedVersion }
        : {}),
      ...(preNorm.minModApi?.resolvedVersion !== undefined
        ? { minModApiVersion: preNorm.minModApi.resolvedVersion }
        : {}),
    };
    const repairedFiles = project.files.map((f) => {
      if ((f.path === 'mod.manifest.json' || f.path === 'mod.json') && f.content?.trim()) {
        try {
          const parsedNode = JSON.parse(f.content) as Record<string, unknown>;
          const nodePre = normalizeModManifest(parsedNode, {
            mode: 'import',
            maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
          });
          if (
            nodePre.modApi.resolution === 'legacy_semver_upgraded' ||
            nodePre.modApi.resolution === 'legacy_missing_default'
          ) {
            return {
              ...f,
              content: JSON.stringify(
                {
                  ...parsedNode,
                  modApiVersion: nodePre.modApi.resolvedVersion,
                  ...(nodePre.minModApi?.resolvedVersion !== undefined
                    ? { minModApiVersion: nodePre.minModApi.resolvedVersion }
                    : {}),
                },
                null,
                2
              ),
            };
          }
        } catch {
          // Leave malformed JSON for validator to catch
        }
      }
      return f;
    });
    workingProject = {
      ...project,
      manifest: repairedManifest,
      files: repairedFiles,
    };
  }

  // Step 1: Validate the project
  const validationReport = await validateModProject(
    workingProject,
    allProjects,
    targetPlatform
  );
  const warnings = validationReport.issues.filter((i) => i.severity === 'warning');
  const dependencies = workingProject.manifest.dependencies ?? [];
  const contents = resolveProjectContents(workingProject);
  const compatibility = buildModCompatibilityInfo(
    workingProject.manifest,
    targetPlatform,
    contents
  );
  const registeredObjectCount = validationReport.checkedObjects;

  pipelineSteps.push({
    step: 1,
    label: t('builder.step1.label'),
    status:
      validationReport.errorCount > 0
        ? 'failed'
        : validationReport.warningCount > 0
          ? 'warning'
          : 'passed',
    detail: t('builder.step1.detail', {
      files: validationReport.checkedFiles,
      assets: validationReport.checkedAssets,
      objects: registeredObjectCount,
      errors: validationReport.errorCount,
      warnings: validationReport.warningCount,
    }),
  });

  const diagnostics: BuildDiagnostic[] = validationReport.issues.map((issue) => ({
    level:
      issue.severity === 'error'
        ? 'error'
        : issue.severity === 'warning'
          ? 'warn'
          : 'info',
    code: issue.code,
    path: issue.file,
    object: issue.object,
    property: issue.property,
    message: issue.problem,
    suggestion: issue.suggestion,
  }));

  // Step 2: Stop if critical errors exist
  if (validationReport.errorCount > 0) {
    pipelineSteps.push({
      step: 2,
      label: t('builder.step2.label'),
      status: 'failed',
      detail: t('builder.step2.fail', { errors: validationReport.errorCount }),
    });
    const skippedLabels = [
      t('builder.step3.label'),
      t('builder.step4.label'),
      t('builder.step5.label'),
      t('builder.step6.label'),
      t('builder.step7.label'),
      t('builder.step8.label'),
      t('builder.step9.label', { filename: packageFileName }),
    ];
    skippedLabels.forEach((label, idx) => {
      pipelineSteps.push({
        step: idx + 3,
        label,
        status: 'skipped',
        detail: t('builder.skippedErrors'),
      });
    });

    const report: BuildReport = {
      id: `build_${Date.now()}`,
      modName: project.manifest.name,
      modId: project.manifest.modId,
      version: project.manifest.version,
      targetPlatform,
      success: false,
      buildStatus: 'blocked',
      packageFileName,
      timestamp: validationReport.timestamp,
      durationMs: Math.max(10, Math.round(performance.now() - start)),
      fileCount: 0,
      assetCount: 0,
      registeredObjectCount,
      excludedAssetCount: 0,
      estimatedBundleBytes: 0,
      packagedBytes: 0,
      dependencies,
      compatibility,
      warnings,
      diagnostics,
      pipelineSteps,
      prunedFiles,
      packagedPaths: [],
      validationReport,
    };
    return { report, blob: null };
  }

  pipelineSteps.push({
    step: 2,
    label: t('builder.step2.label'),
    status: 'passed',
    detail: t('builder.step2.pass'),
  });

  // Step 4 & 5 analysis: Collect required assets & prune unused / dev-only files
  const requiredAssetPaths = await collectRequiredWorkspaceAssetPaths(
    project,
    contents
  );

  const assetByPath = new Map(project.assets.map((a) => [a.path, a]));
  const zipEntries = new Map<string, string | ArrayBuffer>();

  // Gather supported, referenced assets and emit authoritative data/assets.json entries
  const registryFileNode = project.files.find((f) => f.path === 'data/registry.json');
  const assetOwnershipMap = buildAssetOwnershipMap(
    contents,
    project.assets,
    registryFileNode?.content
  );
  const collectedAssetArchivePaths = new Set<string>();
  const assetManifestEntries: WoamodAssetManifestEntry[] = [];
  const knownArchiveOrWorkspacePaths = new Set(project.files.map((f) => mapAssetArchivePath(f.path)));
  const activeRegistries: Record<string, string> = {};

  for (const asset of project.assets) {
    if (!isSupportedAssetPath(asset.path)) {
      prunedFiles.push({ path: asset.path, reason: 'unsupported-format' });
      continue;
    }

    if (!requiredAssetPaths.has(asset.path)) {
      prunedFiles.push({ path: asset.path, reason: 'unused-asset' });
      continue;
    }

    const archivePath = mapAssetArchivePath(asset.path);
    collectedAssetArchivePaths.add(archivePath);
    const spec = getAssetFormatSpec(asset.path);
    const mimeType = asset.mimeType || spec?.defaultMime || 'application/octet-stream';
    const ownerInfo = assetOwnershipMap.get(archivePath) ?? assetOwnershipMap.get(asset.path);
    const resolvedAssetType: 'model3d' | 'texture' | 'audio' =
      asset.type === '3d-model' ? 'model3d' : asset.type === 'audio' ? 'audio' : 'texture';
    const fallbackSemanticType: CanonicalContentType =
      asset.type === '3d-model' ? 'models_3d' : asset.type === 'audio' ? 'sounds' : 'textures';
    const explicitModCategory = normalizeAssetModCategory(asset.modCategory);
    const inheritedModCategory =
      !explicitModCategory && ownerInfo?.contentType
        ? normalizeAssetModCategory(ownerInfo.contentType)
        : null;
    const effectiveModCategory = explicitModCategory ?? inheritedModCategory ?? undefined;
    const resolvedContentType: CanonicalContentType =
      normalizeCanonicalContentType(ownerInfo?.contentType) ??
      normalizeCanonicalContentType(asset.contentType) ??
      normalizeCanonicalContentType(effectiveModCategory) ??
      fallbackSemanticType;
    const resolvedSupportedRefs: CanonicalContentType[] | undefined =
      asset.supportedContentReferences?.length
        ? asset.supportedContentReferences
        : resolvedAssetType === 'model3d'
          ? [resolvedContentType]
          : undefined;

    let assetBlobSatisfied = false;
    if (asset.blobKey) {
      const record = await getAssetBlobRecord(asset.blobKey);
      if (record && record.data.byteLength > 0) {
        assetBlobSatisfied = true;
        let payload: ArrayBuffer | string = record.data;
        let dependencies = asset.dependencies ? [...asset.dependencies.map(mapAssetArchivePath)] : undefined;
        if (asset.path.toLowerCase().endsWith('.gltf')) {
          const text = rewriteAudioRefsToSounds(new TextDecoder().decode(record.data));
          const baseDir = archivePath.split('/').slice(0, -1).join('/');
          dependencies = extractGltfAssetDependencies(text, baseDir, knownArchiveOrWorkspacePaths);
          payload = text;
        } else if (asset.path.toLowerCase().endsWith('.glb')) {
          const baseDir = archivePath.split('/').slice(0, -1).join('/');
          const glbDeps = extractGlbAssetDependencies(
            record.data,
            baseDir,
            knownArchiveOrWorkspacePaths
          );
          if (glbDeps.length > 0) {
            dependencies = Array.from(
              new Set([...(dependencies ?? []), ...glbDeps.map(mapAssetArchivePath)])
            );
          }
        }
        const payloadBytes =
          typeof payload === 'string'
            ? new TextEncoder().encode(payload)
            : new Uint8Array(payload);
        const hash = await computeSha256Hex(payloadBytes);
        zipEntries.set(archivePath, payload);
        assetManifestEntries.push({
          id: asset.id,
          name: asset.name,
          type: asset.type === 'data' ? 'texture' : asset.type,
          assetType: resolvedAssetType,
          contentType: resolvedContentType,
          ...(effectiveModCategory ? { modCategory: effectiveModCategory } : {}),
          ...(resolvedSupportedRefs ? { supportedContentReferences: resolvedSupportedRefs } : {}),
          ...(ownerInfo && ownerInfo.ownerIds.length > 0
            ? { ownerId: ownerInfo.ownerIds[0], ownerIds: ownerInfo.ownerIds }
            : {}),
          ...(asset.preset ? { preset: asset.preset } : {}),
          path: archivePath,
          originalPath: asset.path,
          ...(asset.originalFileName ? { originalFileName: asset.originalFileName } : {}),
          format: asset.format,
          mimeType,
          hash,
          sizeBytes: payloadBytes.byteLength,
          ...(asset.isImported !== undefined ? { isImported: asset.isImported } : {}),
          ...(dependencies && dependencies.length > 0 ? { dependencies } : {}),
          ...(asset.dimensions ? { dimensions: asset.dimensions } : {}),
          ...(asset.resolution ? { resolution: asset.resolution } : {}),
          ...(asset.durationSeconds !== undefined ? { durationSeconds: asset.durationSeconds } : {}),
          ...(asset.triangleEstimate !== undefined ? { triangleEstimate: asset.triangleEstimate } : {}),
          ...(asset.pivotMode ? { pivotMode: asset.pivotMode } : {}),
          ...(asset.collision ? { collision: asset.collision } : {}),
          ...(asset.transform ? { transform: asset.transform } : {}),
          ...(asset.material ? { material: asset.material } : {}),
          ...(asset.materials?.length ? { materials: asset.materials } : {}),
          ...(asset.textures?.length ? { textures: asset.textures } : {}),
          ...(asset.animations?.length ? { animations: asset.animations } : {}),
          ...(asset.lod ? { lod: asset.lod } : {}),
          ...(asset.physics ? { physics: asset.physics } : {}),
          ...(asset.extractedMaterials ? { extractedMaterials: asset.extractedMaterials } : {}),
          ...(asset.sceneState ? { sceneState: asset.sceneState } : {}),
          ...(asset.locked !== undefined ? { locked: asset.locked } : {}),
          ...(asset.hidden !== undefined ? { hidden: asset.hidden } : {}),
          ...(asset.collection ? { collection: asset.collection } : {}),
          ...(asset.metadata ? { metadata: asset.metadata } : {}),
          ...(asset.extensions ? { extensions: asset.extensions } : {}),
          createdAt: asset.createdAt,
          ...(asset.updatedAt ? { updatedAt: asset.updatedAt } : {}),
        });
        continue;
      }
    }

    if (!asset.path.toLowerCase().endsWith('.woa3d') && !assetBlobSatisfied) {
      diagnostics.push({
        level: 'error',
        code: 'MISSING_ASSET_BINARY',
        path: asset.path,
        object: asset.name,
        message: `Asset "${asset.path}" (${asset.id}) cannot be packaged because its binary data is missing or empty.`,
        suggestion: `Re-import or regenerate binary data for "${asset.path}".`,
      });
      continue;
    }

    const fileNode = project.files.find((f) => f.path === asset.path);
    let rawContent = fileNode?.content ?? '';
    let resolvedModelRefs = resolvedSupportedRefs;
    let resolvedModelMaterials = asset.materials;
    let resolvedModelTextures = asset.textures;
    let resolvedModelAnimations = asset.animations;
    let resolvedModelLod = asset.lod;
    let resolvedModelPhysics = asset.physics;

    if (asset.path.toLowerCase().endsWith('.woa3d')) {
      try {
        const parsedWoa3d = parseAndValidateWoa3dContent(rawContent);
        const resolvedSchemaVersion =
          parsedWoa3d.schemaVersion ?? CURRENT_MOD_CONTENT_SCHEMA_VERSION;
        const resolvedModelModCategory =
          effectiveModCategory ?? parsedWoa3d.modCategory;
        const resolvedModelContentType =
          normalizeCanonicalContentType(ownerInfo?.contentType) ??
          normalizeCanonicalContentType(asset.contentType) ??
          normalizeCanonicalContentType(parsedWoa3d.contentType) ??
          normalizeCanonicalContentType(resolvedModelModCategory) ??
          'models_3d';
        resolvedModelRefs =
          asset.supportedContentReferences?.length
            ? asset.supportedContentReferences
            : parsedWoa3d.supportedContentReferences?.length
              ? parsedWoa3d.supportedContentReferences
              : [resolvedModelContentType];
        resolvedModelMaterials = asset.materials ?? parsedWoa3d.materials;
        resolvedModelTextures = asset.textures ?? parsedWoa3d.textures;
        resolvedModelAnimations = asset.animations ?? parsedWoa3d.animations;
        resolvedModelLod = asset.lod ?? parsedWoa3d.lod;
        resolvedModelPhysics = asset.physics ?? parsedWoa3d.physics;

        rawContent = serializeWoa3dAsset({
          $schema:
            parsedWoa3d.$schema ??
            (resolvedSchemaVersion === 1 ? 'woa.asset3d.v1' : 'woa.asset3d.v2'),
          schemaVersion: resolvedSchemaVersion,
          id: asset.id,
          name: asset.name,
          path: archivePath,
          format: 'WOA3D',
          preset: asset.preset ?? parsedWoa3d.preset,
          contentType: resolvedModelContentType,
          modCategory: resolvedModelModCategory,
          supportedContentReferences: resolvedModelRefs,
          ownerId: ownerInfo?.ownerIds[0] ?? parsedWoa3d.ownerId,
          ownerIds: ownerInfo?.ownerIds ?? parsedWoa3d.ownerIds,
          pivotMode: asset.pivotMode ?? parsedWoa3d.pivotMode,
          collision: asset.collision ?? parsedWoa3d.collision,
          transform: asset.transform ?? parsedWoa3d.transform,
          material: asset.material ?? parsedWoa3d.material,
          materials: resolvedModelMaterials,
          textures: resolvedModelTextures,
          animations: resolvedModelAnimations,
          lod: resolvedModelLod,
          physics: resolvedModelPhysics,
          sceneState: asset.sceneState ?? parsedWoa3d.sceneState,
          locked: asset.locked ?? parsedWoa3d.locked,
          hidden: asset.hidden ?? parsedWoa3d.hidden,
          collection: asset.collection ?? parsedWoa3d.collection,
          metadata: asset.metadata ?? parsedWoa3d.metadata,
          extensions: asset.extensions ?? parsedWoa3d.extensions,
        });
      } catch {
        rawContent = serializeWoa3dAsset({
          ...asset,
          path: archivePath,
          contentType: resolvedContentType,
          ...(effectiveModCategory ? { modCategory: effectiveModCategory } : {}),
          supportedContentReferences: resolvedSupportedRefs,
          ownerId: ownerInfo?.ownerIds[0],
          ownerIds: ownerInfo?.ownerIds,
          schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
        });
      }
    }
    const rewrittenContent = rewriteAudioRefsToSounds(rawContent);
    const contentBytes = new TextEncoder().encode(rewrittenContent);
    const hash = await computeSha256Hex(contentBytes);
    zipEntries.set(archivePath, rewrittenContent);
    assetManifestEntries.push({
      id: asset.id,
      name: asset.name,
      type: asset.type === 'data' ? 'texture' : asset.type,
      assetType: resolvedAssetType,
      contentType: resolvedContentType,
      ...(effectiveModCategory ? { modCategory: effectiveModCategory } : {}),
      ...(resolvedModelRefs ? { supportedContentReferences: resolvedModelRefs } : {}),
      ...(ownerInfo && ownerInfo.ownerIds.length > 0
        ? { ownerId: ownerInfo.ownerIds[0], ownerIds: ownerInfo.ownerIds }
        : {}),
      ...(asset.preset ? { preset: asset.preset } : {}),
      path: archivePath,
      originalPath: asset.path,
      ...(asset.originalFileName ? { originalFileName: asset.originalFileName } : {}),
      format: asset.format,
      mimeType,
      hash,
      sizeBytes: contentBytes.byteLength,
      ...(asset.isImported !== undefined ? { isImported: asset.isImported } : {}),
      ...(asset.dependencies?.length
        ? { dependencies: asset.dependencies.map(mapAssetArchivePath) }
        : {}),
      ...(asset.dimensions ? { dimensions: asset.dimensions } : {}),
      ...(asset.resolution ? { resolution: asset.resolution } : {}),
      ...(asset.durationSeconds !== undefined ? { durationSeconds: asset.durationSeconds } : {}),
      ...(asset.triangleEstimate !== undefined ? { triangleEstimate: asset.triangleEstimate } : {}),
      ...(asset.pivotMode ? { pivotMode: asset.pivotMode } : {}),
      ...(asset.collision ? { collision: asset.collision } : {}),
      ...(asset.transform ? { transform: asset.transform } : {}),
      ...(asset.material ? { material: asset.material } : {}),
      ...(resolvedModelMaterials?.length ? { materials: resolvedModelMaterials } : {}),
      ...(resolvedModelTextures?.length ? { textures: resolvedModelTextures } : {}),
      ...(resolvedModelAnimations?.length ? { animations: resolvedModelAnimations } : {}),
      ...(resolvedModelLod ? { lod: resolvedModelLod } : {}),
      ...(resolvedModelPhysics ? { physics: resolvedModelPhysics } : {}),
      ...(asset.extractedMaterials ? { extractedMaterials: asset.extractedMaterials } : {}),
      ...(asset.sceneState ? { sceneState: asset.sceneState } : {}),
      ...(asset.locked !== undefined ? { locked: asset.locked } : {}),
      ...(asset.hidden !== undefined ? { hidden: asset.hidden } : {}),
      ...(asset.collection ? { collection: asset.collection } : {}),
      ...(asset.metadata ? { metadata: asset.metadata } : {}),
      ...(asset.extensions ? { extensions: asset.extensions } : {}),
      createdAt: asset.createdAt,
      ...(asset.updatedAt ? { updatedAt: asset.updatedAt } : {}),
    });
  }

  const regeneratedDataFiles = new Set([
    'data/assets.json',
    'data/items.json',
    'data/weapons.json',
    'data/armor.json',
    'data/npcs.json',
    'data/monsters.json',
    'data/characters.json',
    'data/creatures.json',
    'data/buildings.json',
    'data/quests.json',
    'data/recipes.json',
    'data/spawns.json',
    'data/animations.json',
    'data/audio.json',
    'data/materials.json',
    'data/loot_tables.json',
    'data/dialogues.json',
    'data/world_objects.json',
    'data/prefabs.json',
    'data/ai_behaviors.json',
    'data/worlds.json',
    'data/procedural.json',
    'data/logic_graphs.json',
    'data/events.json',
    'data/load_order.json',
    'data/registry.json',
    'compatibility.json',
  ]);

  let existingEnLoc: string | undefined;
  let existingArLoc: string | undefined;
  const localizationFiles: string[] = ['localization/en.json'];

  for (const file of project.files) {
    if (file.type === 'folder') continue;

    if (file.path === 'localization/en.json') {
      existingEnLoc = file.content;
      continue;
    }

    if (file.path === 'localization/ar.json') {
      existingArLoc = file.content;
      continue;
    }

    if (isDevelopmentOnlyPath(file.path)) {
      if (file.path !== 'mod.manifest.json') {
        prunedFiles.push({ path: file.path, reason: 'dev-only' });
      }
      continue;
    }

    if (file.path.startsWith('assets/')) {
      if (!isSupportedAssetPath(file.path)) {
        if (!prunedFiles.some((p) => p.path === file.path)) {
          prunedFiles.push({ path: file.path, reason: 'unsupported-format' });
        }
        continue;
      }
      const mapped = mapAssetArchivePath(file.path);
      if (collectedAssetArchivePaths.has(mapped)) {
        // Already added from asset pass (or if unlinked .woa3d text asset file, add content + manifest entry)
        if (!zipEntries.has(mapped) && !assetByPath.has(file.path)) {
          if (!file.path.toLowerCase().endsWith('.woa3d')) {
            diagnostics.push({
              level: 'error',
              code: 'MISSING_ASSET_BINARY',
              path: file.path,
              message: `Binary asset file "${file.path}" has no linked binary blob in the project asset store.`,
              suggestion: `Re-import "${file.path}" as a media asset before exporting.`,
            });
            continue;
          }
          const rewritten = rewriteAudioRefsToSounds(file.content ?? '');
          const bytes = new TextEncoder().encode(rewritten);
          const hash = await computeSha256Hex(bytes);
          zipEntries.set(mapped, rewritten);
          const spec = getAssetFormatSpec(file.path);
          const ownerInfo = assetOwnershipMap.get(mapped) ?? assetOwnershipMap.get(file.path);
          const fallbackCategory = spec?.category ?? 'texture';
          const fallbackSemantic: CanonicalContentType =
            fallbackCategory === '3d-model' ? 'models_3d' : fallbackCategory === 'audio' ? 'sounds' : 'textures';
          const resolvedAssetType: 'model3d' | 'texture' | 'audio' =
            fallbackCategory === '3d-model' ? 'model3d' : fallbackCategory === 'audio' ? 'audio' : 'texture';
          assetManifestEntries.push({
            id: `asset_${mapped.replace(/[^a-zA-Z0-9._-]+/g, '_')}`,
            name: file.name,
            type: fallbackCategory,
            assetType: resolvedAssetType,
            contentType: normalizeCanonicalContentType(ownerInfo?.contentType) ?? fallbackSemantic,
            ...(ownerInfo && ownerInfo.ownerIds.length > 0
              ? { ownerId: ownerInfo.ownerIds[0], ownerIds: ownerInfo.ownerIds }
              : {}),
            path: mapped,
            originalPath: file.path,
            format: spec?.formatLabel ?? 'ASSET',
            mimeType: spec?.defaultMime ?? 'application/octet-stream',
            hash,
            sizeBytes: bytes.byteLength,
          });
        }
      } else if (!prunedFiles.some((p) => p.path === file.path)) {
        prunedFiles.push({ path: file.path, reason: 'unused-asset' });
      }
      continue;
    }

    if (regeneratedDataFiles.has(file.path)) {
      // Standard data files are freshly serialized cleanly below
      continue;
    }

    if (
      (file.path.startsWith('data/') || file.path.startsWith('localization/')) &&
      file.path.toLowerCase().endsWith('.json') &&
      isAllowedWoamodPackagePath(file.path)
    ) {
      if (file.path.startsWith('localization/')) {
        localizationFiles.push(file.path);
      } else {
        const semanticKey = getSemanticContentTypeForFilePath(file.path);
        if (semanticKey) {
          activeRegistries[semanticKey] = file.path;
        }
      }
      zipEntries.set(file.path, rewriteAudioRefsToSounds(file.content ?? ''));
      continue;
    }

    // Anything outside the verified data-driven .woamod package boundary is excluded
    prunedFiles.push({
      path: file.path,
      reason: isDisallowedModPackageFile(file.path) ? 'dev-only' : 'unsupported-format',
    });
  }

  // Generate standardized runtime data & localization files (only write non-empty collections)
  const builtAt = new Date().toISOString();
  const compiledWorldSpawns = collectCompiledWorldSpawnRules(
    project.manifest.modId,
    contents
  );

  if (assetManifestEntries.length > 0) {
    const assetManifestFile: WoamodAssetManifestFile = {
      $schema: 'woa.assets.v1',
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
      modId: project.manifest.modId,
      assetCount: assetManifestEntries.length,
      assets: assetManifestEntries,
    };
    zipEntries.set('data/assets.json', JSON.stringify(assetManifestFile, null, 2));
    activeRegistries.assets = 'data/assets.json';
  }

  const writeActiveDataFile = (registryKey: string, filePath: string, payload: string) => {
    zipEntries.set(filePath, rewriteAudioRefsToSounds(payload));
    activeRegistries[registryKey] = filePath;
  };

  if (contents.items.length > 0) {
    writeActiveDataFile(
      'items',
      CONTENT_FILE_PATHS.item,
      serializeContentFile('item', project.manifest.modId, contents.items)
    );
  }
  if (contents.weapons.length > 0) {
    writeActiveDataFile(
      'weapons',
      CONTENT_FILE_PATHS.weapon,
      serializeContentFile('weapon', project.manifest.modId, contents.weapons)
    );
  }
  if (contents.armor.length > 0) {
    writeActiveDataFile(
      'armor',
      CONTENT_FILE_PATHS.armor,
      serializeContentFile('armor', project.manifest.modId, contents.armor)
    );
  }
  if (contents.npcs.length > 0) {
    writeActiveDataFile(
      'npcs',
      CONTENT_FILE_PATHS.npc,
      serializeContentFile('npc', project.manifest.modId, contents.npcs)
    );
    zipEntries.set(
      'data/characters.json',
      rewriteAudioRefsToSounds(buildCharactersJson(project.manifest.modId, contents))
    );
  }
  if (contents.monsters.length > 0) {
    writeActiveDataFile(
      'monsters',
      CONTENT_FILE_PATHS.monster,
      serializeContentFile('monster', project.manifest.modId, contents.monsters)
    );
    zipEntries.set(
      'data/creatures.json',
      rewriteAudioRefsToSounds(buildCreaturesJson(project.manifest.modId, contents))
    );
  }
  if (contents.buildings.length > 0) {
    writeActiveDataFile(
      'buildings',
      CONTENT_FILE_PATHS.building,
      serializeContentFile('building', project.manifest.modId, contents.buildings)
    );
  }
  if (contents.quests.length > 0) {
    writeActiveDataFile(
      'quests',
      CONTENT_FILE_PATHS.quest,
      serializeContentFile('quest', project.manifest.modId, contents.quests)
    );
  }
  if (contents.recipes.length > 0) {
    writeActiveDataFile(
      'recipes',
      CONTENT_FILE_PATHS.recipe,
      serializeContentFile('recipe', project.manifest.modId, contents.recipes)
    );
  }
  if (contents.spawns.length > 0 || compiledWorldSpawns.length > 0) {
    writeActiveDataFile(
      'spawns',
      CONTENT_FILE_PATHS.spawn,
      serializeSpawnsFile(project.manifest.modId, contents)
    );
  }
  if ((contents.animations?.length ?? 0) > 0) {
    writeActiveDataFile(
      'animations',
      EXTENDED_CONFIG_FILE_PATHS.animation,
      serializeExtendedConfigFile('animation', project.manifest.modId, contents.animations ?? [])
    );
  }
  if ((contents.audioCues?.length ?? 0) > 0) {
    writeActiveDataFile(
      'audio',
      EXTENDED_CONFIG_FILE_PATHS.audio,
      serializeExtendedConfigFile('audio', project.manifest.modId, contents.audioCues ?? [])
    );
  }
  if ((contents.materials?.length ?? 0) > 0) {
    writeActiveDataFile(
      'materials',
      EXTENDED_CONFIG_FILE_PATHS.material,
      serializeExtendedConfigFile('material', project.manifest.modId, contents.materials ?? [])
    );
  }
  if ((contents.lootTables?.length ?? 0) > 0) {
    writeActiveDataFile(
      'lootTables',
      EXTENDED_CONFIG_FILE_PATHS.loot_table,
      serializeExtendedConfigFile('loot_table', project.manifest.modId, contents.lootTables ?? [])
    );
  }
  if ((contents.dialogues?.length ?? 0) > 0) {
    writeActiveDataFile(
      'dialogues',
      EXTENDED_CONFIG_FILE_PATHS.dialogue,
      serializeExtendedConfigFile('dialogue', project.manifest.modId, contents.dialogues ?? [])
    );
  }
  if ((contents.worldObjects?.length ?? 0) > 0) {
    writeActiveDataFile(
      'worldObjects',
      EXTENDED_CONFIG_FILE_PATHS.world_object,
      serializeExtendedConfigFile('world_object', project.manifest.modId, contents.worldObjects ?? [])
    );
  }
  if ((contents.prefabs?.length ?? 0) > 0) {
    writeActiveDataFile(
      'prefabs',
      SDK_CONFIG_FILE_PATHS.prefab,
      serializeSdkConfigFile('prefab', project.manifest.modId, contents.prefabs ?? [])
    );
  }
  if ((contents.aiBehaviors?.length ?? 0) > 0) {
    writeActiveDataFile(
      'aiBehaviors',
      SDK_CONFIG_FILE_PATHS.ai_behavior,
      serializeSdkConfigFile('ai_behavior', project.manifest.modId, contents.aiBehaviors ?? [])
    );
  }
  if ((contents.worldMaps?.length ?? 0) > 0) {
    writeActiveDataFile(
      'worldMaps',
      SDK_CONFIG_FILE_PATHS.world_map,
      serializeSdkConfigFile('world_map', project.manifest.modId, contents.worldMaps ?? [])
    );
  }
  if ((contents.proceduralRules?.length ?? 0) > 0) {
    writeActiveDataFile(
      'proceduralRules',
      SDK_CONFIG_FILE_PATHS.procedural_rule,
      serializeSdkConfigFile('procedural_rule', project.manifest.modId, contents.proceduralRules ?? [])
    );
  }
  if ((contents.visualLogicGraphs?.length ?? 0) > 0) {
    writeActiveDataFile(
      'visualLogicGraphs',
      SDK_CONFIG_FILE_PATHS.logic_graph,
      serializeSdkConfigFile('logic_graph', project.manifest.modId, contents.visualLogicGraphs ?? [])
    );
  }
  if ((contents.events?.length ?? 0) > 0) {
    writeActiveDataFile(
      'events',
      SDK_CONFIG_FILE_PATHS.event,
      serializeSdkConfigFile('event', project.manifest.modId, contents.events ?? [])
    );
  }

  zipEntries.set('data/load_order.json', serializeLoadOrderFile(project.manifest));
  activeRegistries.loadOrder = 'data/load_order.json';

  const collectedAssetsList = project.assets.filter((a) =>
    collectedAssetArchivePaths.has(mapAssetArchivePath(a.path))
  );
  const registryDataFiles: Record<string, string> = { ...activeRegistries };
  const builtRegistryJson = rewriteAudioRefsToSounds(
    buildStandardRegistryJson(project.manifest, contents, collectedAssetsList, {
      activeDataFiles: registryDataFiles,
      strictIdConflicts: true,
    })
  );
  zipEntries.set('data/registry.json', builtRegistryJson);

  let modJsonContentSummary: Array<{ id: string; contentType: CanonicalContentType; dataFile: string }> = [];
  let modJsonAssetSummary: Array<{ id: string; assetType: string; contentType: CanonicalContentType; path: string; ownerId?: string }> = [];
  try {
    const regObj = JSON.parse(builtRegistryJson) as {
      contentIndex?: Array<{ id: string; type?: string; contentType: CanonicalContentType; dataFile?: string }>;
      entries?: Array<{ id: string; type?: string; contentType: CanonicalContentType; dataFile?: string }>;
      assets?: Array<{ id: string; assetType: string; contentType: CanonicalContentType; path: string; ownerId?: string }>;
    };
    const indexItems = Array.isArray(regObj.contentIndex)
      ? regObj.contentIndex
      : Array.isArray(regObj.entries)
        ? regObj.entries
        : [];
    if (indexItems.length > 0) {
      modJsonContentSummary = indexItems
        .filter((c) => typeof c.dataFile === 'string' && c.dataFile.trim().length > 0)
        .map((c) => ({
          id: c.id,
          contentType: c.contentType,
          dataFile: c.dataFile!,
        }));
    }
    if (Array.isArray(regObj.assets)) {
      modJsonAssetSummary = regObj.assets.map((a) => ({
        id: a.id,
        assetType: a.assetType,
        contentType: a.contentType,
        path: a.path,
        ...(a.ownerId ? { ownerId: a.ownerId } : {}),
      }));
    }
  } catch {
    // ignore
  }

  zipEntries.set(
    'compatibility.json',
    JSON.stringify(
      {
        $schema: 'woa.compatibility.v1',
        modId: project.manifest.modId,
        version: project.manifest.version,
        targetGameVersion: project.manifest.supportedGameVersion,
        ...compatibility,
        buildMetadata: getBuildMetadata(),
        backwardCompatibilityNotes:
          'Maintains .woamod v1 manifest keys and directory hierarchy alongside Mod API v1 extended registries.',
      },
      null,
      2
    )
  );
  zipEntries.set(
    'localization/en.json',
    buildLocalizationJson(project.manifest, contents, existingEnLoc)
  );

  const arLoc = buildArabicLocalizationJson(
    project.manifest,
    contents,
    existingArLoc
  );
  if (arLoc.hasStrings || existingArLoc !== undefined) {
    zipEntries.set('localization/ar.json', arLoc.json);
    localizationFiles.push('localization/ar.json');
  }

  const finalLocalizationFiles = Array.from(new Set(localizationFiles));

  // Step 3: Generate mod.json
  const totalSpawnRuleCount = compiledWorldSpawns.length + contents.spawns.length;

  const modJsonText = rewriteAudioRefsToSounds(
    buildRuntimeModJson(
      project.manifest,
      targetPlatform,
      builtAt,
      finalLocalizationFiles,
      {
        assets: collectedAssetArchivePaths.size,
        objects: registeredObjectCount,
        worldSpawnRules: compiledWorldSpawns.length,
        totalSpawnRules: totalSpawnRuleCount,
      },
      compatibility,
      activeRegistries,
      {
        content: modJsonContentSummary,
        assets: modJsonAssetSummary,
        events: (contents.events ?? []).map((e) => e.id).sort(),
        spawns: [
          ...contents.spawns.map((s) => s.id),
          ...compiledWorldSpawns.map((s) => s.spawnId),
        ].sort(),
      }
    )
  );
  zipEntries.set('mod.json', modJsonText);

  pipelineSteps.push({
    step: 3,
    label: t('builder.step3.label'),
    status: 'passed',
    detail: t('builder.step3.detail', {
      modId: project.manifest.modId,
      version: project.manifest.version,
    }),
  });

  pipelineSteps.push({
    step: 4,
    label: t('builder.step4.label'),
    status: 'passed',
    detail: t('builder.step4.detail', {
      count: collectedAssetArchivePaths.size,
    }),
  });

  pipelineSteps.push({
    step: 5,
    label: t('builder.step5.label'),
    status: 'passed',
    detail:
      prunedFiles.length > 0
        ? t('builder.step5.detailSome', { count: prunedFiles.length })
        : t('builder.step5.detailNone'),
  });

  // Step 6: Preserve required directory structure
  const requiredDirs = [...REQUIRED_ARCHIVE_DIRECTORIES];
  pipelineSteps.push({
    step: 6,
    label: t('builder.step6.label'),
    status: 'passed',
    detail: t('builder.step6.detail', {
      count: requiredDirs.length,
      dirs: requiredDirs.join(', '),
    }),
  });

  // Step 7: Validate all internal paths inside the assembled archive
  const seenArchivePaths = new Map<string, string>();
  const zipEntryPathSet = new Set(zipEntries.keys());
  const zipEntryLowerMap = new Map<string, string>();
  for (const p of zipEntryPathSet) {
    zipEntryLowerMap.set(p.toLowerCase(), p);
  }
  let internalPathErrors = diagnostics.filter((d) => d.level === 'error').length;

  for (const dir of requiredDirs) {
    const dirErr = analyzeArchivePath(dir);
    if (dirErr) {
      internalPathErrors++;
      diagnostics.push({
        level: 'error',
        code: 'INTERNAL_PATH_INVALID',
        path: dir,
        message: dirErr,
      });
    }
  }

  for (const [entryPath, payload] of zipEntries.entries()) {
    const pathErr = analyzeArchivePath(entryPath);
    if (pathErr) {
      internalPathErrors++;
      diagnostics.push({
        level: 'error',
        code: 'INTERNAL_PATH_INVALID',
        path: entryPath,
        message: pathErr,
      });
    } else if (isDisallowedModPackageFile(entryPath) || !isAllowedWoamodPackagePath(entryPath)) {
      internalPathErrors++;
      diagnostics.push({
        level: 'error',
        code: 'INTERNAL_PATH_INVALID',
        path: entryPath,
        message: `Disallowed file "${entryPath}" cannot be packaged inside a data-driven .woamod archive.`,
      });
    }
    const lower = entryPath.toLowerCase();
    if (seenArchivePaths.has(lower)) {
      internalPathErrors++;
      diagnostics.push({
        level: 'error',
        code: 'INTERNAL_PATH_COLLISION',
        path: entryPath,
        message: t('builder.internalCollision', { path: entryPath }),
      });
    } else {
      seenArchivePaths.set(lower, entryPath);
    }

    if (typeof payload === 'string' && (entryPath.endsWith('.json') || entryPath.endsWith('.woa3d'))) {
      const refMatches = payload.match(/assets\/(?:models|textures|sounds|audio)\/[^"'\s,}]+/g) ?? [];
      for (const refPath of refMatches) {
        const lookup = lookupExactOrCaseMismatch(
          [refPath, mapAssetArchivePath(refPath)],
          zipEntryPathSet,
          zipEntryLowerMap
        );
        if (lookup.status === 'case_mismatch') {
          internalPathErrors++;
          diagnostics.push({
            level: 'error',
            code: 'CASE_MISMATCH_ASSET_PATH',
            path: entryPath,
            message: `Case mismatch inside ${entryPath}: "${refPath}" differs in letter casing from packaged file "${lookup.actualPath}".`,
          });
        } else if (lookup.status === 'missing') {
          internalPathErrors++;
          diagnostics.push({
            level: 'error',
            code: 'INTERNAL_REFERENCE_MISSING',
            path: entryPath,
            message: t('builder.internalMissingRef', {
              refPath,
              entryPath,
            }),
          });
        }
      }
    }
  }

  if (internalPathErrors > 0) {
    pipelineSteps.push({
      step: 7,
      label: t('builder.step7.label'),
      status: 'failed',
      detail: t('builder.step7.fail', { count: internalPathErrors }),
    });
    pipelineSteps.push(
      {
        step: 8,
        label: t('builder.step8.label'),
        status: 'skipped',
        detail: t('builder.skippedPathErrors'),
      },
      {
        step: 9,
        label: t('builder.step9.label', { filename: packageFileName }),
        status: 'skipped',
        detail: t('builder.skippedPathErrors'),
      }
    );

    const report: BuildReport = {
      id: `build_${Date.now()}`,
      modName: project.manifest.name,
      modId: project.manifest.modId,
      version: project.manifest.version,
      targetPlatform,
      success: false,
      buildStatus: 'blocked',
      packageFileName,
      timestamp: builtAt,
      durationMs: Math.max(10, Math.round(performance.now() - start)),
      fileCount: zipEntries.size,
      assetCount: collectedAssetArchivePaths.size,
      registeredObjectCount,
      excludedAssetCount: prunedFiles.length,
      estimatedBundleBytes: 0,
      packagedBytes: 0,
      dependencies,
      compatibility,
      warnings,
      diagnostics,
      pipelineSteps,
      prunedFiles,
      packagedPaths: Array.from(zipEntries.keys()).sort(),
      validationReport,
    };
    return { report, blob: null };
  }

  pipelineSteps.push({
    step: 7,
    label: t('builder.step7.label'),
    status: 'passed',
    detail: t('builder.step7.pass', { count: zipEntries.size }),
  });

  // Step 8 & 9: Package the mod and generate the .woamod zip blob
  const zip = new JSZip();
  for (const dir of requiredDirs) {
    zip.folder(dir);
  }
  for (const [entryPath, payload] of zipEntries.entries()) {
    zip.file(entryPath, payload);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const packagedPaths = Array.from(zipEntries.keys()).sort();
  const encoder = new TextEncoder();
  const uncompressedBytes = Array.from(zipEntries.values()).reduce((sum, val) => {
    return sum + (typeof val === 'string' ? encoder.encode(val).length : val.byteLength);
  }, 0);

  pipelineSteps.push({
    step: 8,
    label: t('builder.step8.label'),
    status: 'passed',
    detail: t('builder.step8.detail', {
      objects: registeredObjectCount,
      locales: finalLocalizationFiles.join(', '),
      assets: collectedAssetArchivePaths.size,
    }),
  });

  const spawnDiagnostics = await diagnoseWoamodSpawnArchive(blob, project);
  const packageDiagnostics = spawnDiagnostics.packageDiagnostics;
  const hasPackageFailure =
    !spawnDiagnostics.valid || (packageDiagnostics !== undefined && !packageDiagnostics.valid);

  if (hasPackageFailure) {
    for (const spawnErr of spawnDiagnostics.errors) {
      diagnostics.push({
        level: 'error',
        code: 'EXPORT_SPAWN_VERIFICATION_FAILED',
        path: 'data/spawns.json',
        message: spawnErr,
      });
    }
    for (const pkgErr of packageDiagnostics?.errors ?? []) {
      if (!spawnDiagnostics.errors.includes(pkgErr)) {
        diagnostics.push({
          level: 'error',
          code: 'EXPORT_PACKAGE_VERIFICATION_FAILED',
          path: 'data/assets.json',
          message: pkgErr,
        });
      }
    }
    pipelineSteps.push({
      step: 9,
      label: t('builder.step9.label', { filename: packageFileName }),
      status: 'failed',
      detail:
        packageDiagnostics?.errors[0] ??
        spawnDiagnostics.errors[0] ??
        'Archive integrity verification failed.',
    });

    const blockedReport: BuildReport = {
      id: `build_${Date.now()}`,
      modName: project.manifest.name,
      modId: project.manifest.modId,
      version: project.manifest.version,
      targetPlatform,
      success: false,
      buildStatus: 'blocked',
      packageFileName,
      timestamp: builtAt,
      durationMs: Math.max(12, Math.round(performance.now() - start)),
      fileCount: zipEntries.size,
      assetCount: collectedAssetArchivePaths.size,
      registeredObjectCount,
      excludedAssetCount: prunedFiles.length,
      estimatedBundleBytes: uncompressedBytes,
      packagedBytes: 0,
      dependencies,
      compatibility,
      warnings,
      diagnostics,
      pipelineSteps,
      prunedFiles,
      packagedPaths,
      validationReport,
      spawnDiagnostics,
      packageDiagnostics,
    };
    return { report: blockedReport, blob: null };
  }

  const sizeKb = (blob.size / 1024).toFixed(1);
  pipelineSteps.push({
    step: 9,
    label: t('builder.step9.label', { filename: packageFileName }),
    status: warnings.length > 0 ? 'warning' : 'passed',
    detail: t('builder.step9.detail', {
      filename: packageFileName,
      sizeKb,
    }),
  });

  diagnostics.push({
    level: 'info',
    code: 'BUILD_VERIFIED',
    message: t('builder.buildVerified', {
      filename: packageFileName,
      files: zipEntries.size,
      assets: collectedAssetArchivePaths.size,
      objects: registeredObjectCount,
      sizeKb,
    }),
  });

  const report: BuildReport = {
    id: `build_${Date.now()}`,
    modName: project.manifest.name,
    modId: project.manifest.modId,
    version: project.manifest.version,
    targetPlatform,
    success: true,
    buildStatus: warnings.length > 0 ? 'passed_with_warnings' : 'passed',
    packageFileName,
    timestamp: builtAt,
    durationMs: Math.max(12, Math.round(performance.now() - start)),
    fileCount: zipEntries.size,
    assetCount: collectedAssetArchivePaths.size,
    registeredObjectCount,
    excludedAssetCount: prunedFiles.length,
    estimatedBundleBytes: uncompressedBytes,
    packagedBytes: blob.size,
    dependencies,
    compatibility,
    warnings,
    diagnostics,
    pipelineSteps,
    prunedFiles,
    packagedPaths,
    validationReport,
    spawnDiagnostics,
    packageDiagnostics,
  };

  return { report, blob };
}

function formatSpawnRuleCountSummary(count: number): {
  summaryAr: string;
  summaryEn: string;
} {
  if (count === 0) {
    return {
      summaryAr: 'لا يحتوي هذا المود على قواعد ظهور مخصصة في العالم.',
      summaryEn: 'This mod contains no custom world spawn rules.',
    };
  }
  if (count === 1) {
    return {
      summaryAr: 'يحتوي هذا المود على 1 قاعدة ظهور مخصصة في العالم.',
      summaryEn: 'This mod contains 1 custom world spawn rule.',
    };
  }
  if (count <= 10) {
    return {
      summaryAr: `يحتوي هذا المود على ${count} قواعد ظهور مخصصة في العالم.`,
      summaryEn: `This mod contains ${count} custom world spawn rules.`,
    };
  }
  return {
    summaryAr: `يحتوي هذا المود على ${count} قاعدة ظهور مخصصة في العالم.`,
    summaryEn: `This mod contains ${count} custom world spawn rules.`,
  };
}

function formatSpawnConditionsSummary(conditions?: Partial<SpawnLocationConditions>): string {
  if (!conditions) return '—';
  const parts: string[] = [];
  if (Array.isArray(conditions.biomes) && conditions.biomes.length > 0) {
    parts.push(`biomes:${conditions.biomes.join(',')}`);
  }
  if (conditions.timeOfDay && conditions.timeOfDay !== 'any') {
    parts.push(`time:${conditions.timeOfDay}`);
  }
  if (conditions.weather && conditions.weather !== 'any') {
    parts.push(`weather:${conditions.weather}`);
  }
  if (conditions.preventDuplicateOnChunkReload) {
    parts.push('no-dup');
  }
  if (conditions.requiredQuestId) {
    parts.push(`quest:${conditions.requiredQuestId}`);
  }
  if (conditions.worldCondition) {
    parts.push(`cond:${conditions.worldCondition}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'any';
}

function approxVec3Equal(
  a: { x: number; y: number; z: number } | undefined,
  b: { x: number; y: number; z: number } | undefined
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) < 1e-4 &&
    Math.abs(a.y - b.y) < 1e-4 &&
    Math.abs(a.z - b.z) < 1e-4
  );
}

export async function diagnoseWoamodSpawnArchive(
  archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
  expectedProject?: ModProject
): Promise<WoamodSpawnArchiveDiagnostics> {
  const zip =
    archiveSource instanceof JSZip
      ? archiveSource
      : archiveSource instanceof Blob
        ? await JSZip.loadAsync(await archiveSource.arrayBuffer())
        : await JSZip.loadAsync(archiveSource);

  const errors: string[] = [];
  let modId = expectedProject?.manifest.modId ?? '';
  let modName = expectedProject?.manifest.name ?? '';

  const manifestFile = zip.file('mod.json') ?? zip.file('mod.manifest.json');
  let declaredWorldSpawnCount: number | undefined;
  if (manifestFile) {
    try {
      const manifestParsed = JSON.parse(await manifestFile.async('string')) as {
        modId?: string;
        name?: string;
        stats?: { worldSpawnRuleCount?: number };
      };
      if (typeof manifestParsed.modId === 'string' && manifestParsed.modId.trim()) {
        modId = manifestParsed.modId.trim();
      }
      if (typeof manifestParsed.name === 'string' && manifestParsed.name.trim()) {
        modName = manifestParsed.name.trim();
      }
      if (typeof manifestParsed.stats?.worldSpawnRuleCount === 'number') {
        declaredWorldSpawnCount = manifestParsed.stats.worldSpawnRuleCount;
      }
    } catch (err) {
      errors.push(
        `Invalid mod manifest JSON in archive: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else {
    errors.push('Archive is missing mod.json / mod.manifest.json.');
  }

  const entityFiles: Array<{ path: string; contentType: CanonicalContentType; aliasOnly?: boolean }> = [
    { path: 'data/items.json', contentType: 'items' },
    { path: 'data/weapons.json', contentType: 'weapons' },
    { path: 'data/armor.json', contentType: 'armor' },
    { path: 'data/tools.json', contentType: 'tools' },
    { path: 'data/npcs.json', contentType: 'npcs' },
    { path: 'data/monsters.json', contentType: 'monsters' },
    { path: 'data/buildings.json', contentType: 'buildings' },
    { path: 'data/structures.json', contentType: 'structures' },
    { path: 'data/decorations.json', contentType: 'decorations' },
    { path: 'data/world_objects.json', contentType: 'decorations' },
    { path: 'data/characters.json', contentType: 'characters', aliasOnly: true },
    { path: 'data/creatures.json', contentType: 'creatures', aliasOnly: true },
    { path: 'data/animals.json', contentType: 'animals', aliasOnly: true },
  ];

  const packagedEntityIds = new Set<string>();
  const entityKindById = new Map<string, WorldSpawnContentKind>();
  const entityModelById = new Map<string, string>();
  const entityIconById = new Map<string, string>();
  const zipPathSetForSpawn = new Set(
    Object.values(zip.files)
      .filter((f) => !f.dir)
      .map((f) => f.name.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/$/, ''))
  );
  const zipPathLowerMapForSpawn = new Map<string, string>();
  for (const zp of zipPathSetForSpawn) {
    zipPathLowerMapForSpawn.set(zp.toLowerCase(), zp);
  }
  const inlineRuleByCompositeKey = new Map<
    string,
    {
      spawnId: string;
      contentId: string;
      contentType: string;
      contentName?: string;
      mode: string;
      position: { x: number; y: number; z: number };
      rotation: { x: number; y: number; z: number };
      scale: { x: number; y: number; z: number };
      quantity: number;
      conditions: Partial<SpawnLocationConditions>;
      sourceFile: string;
    }
  >();

  let inlineEntityRuleCount = 0;

  for (const ef of entityFiles) {
    const file = zip.file(ef.path);
    if (!file) continue;
    let parsed: { entries?: unknown[] };
    try {
      parsed = JSON.parse(await file.async('string')) as { entries?: unknown[] };
    } catch (err) {
      errors.push(
        `Malformed JSON in ${ef.path}: ${err instanceof Error ? err.message : String(err)}`
      );
      continue;
    }
    if (!Array.isArray(parsed.entries)) continue;
    for (const rawEntry of parsed.entries) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as {
        id?: unknown;
        name?: unknown;
        model?: unknown;
        icon?: unknown;
        iconPath?: unknown;
        spawnConfig?: unknown;
      };
      const entryId = typeof entry.id === 'string' ? entry.id.trim() : '';
      const entryName = typeof entry.name === 'string' ? entry.name.trim() : undefined;
      const entryModel = typeof entry.model === 'string' ? entry.model.trim() : '';
      const entryIcon =
        typeof entry.icon === 'string' && entry.icon.trim()
          ? entry.icon.trim()
          : typeof entry.iconPath === 'string'
            ? entry.iconPath.trim()
            : '';
      if (entryId) {
        packagedEntityIds.add(entryId);
        if (entryModel && !entityModelById.has(entryId)) {
          entityModelById.set(entryId, entryModel);
        }
        if (entryIcon && !entityIconById.has(entryId)) {
          entityIconById.set(entryId, entryIcon);
        }
        const mappedKind = normalizeSpawnTargetContentType(ef.contentType);
        if (mappedKind && !entityKindById.has(entryId)) {
          entityKindById.set(entryId, mappedKind);
        }
      }

      if (entry.spawnConfig !== undefined) {
        const norm = normalizeContentSpawnConfig(
          entry.spawnConfig as ContentSpawnConfig
        );
        if (norm && norm.enabled) {
          for (const loc of norm.locations ?? []) {
            if (loc.enabled === false) continue;
            const cleanSpawnId = (loc.spawnId || '').trim();
            const key = `${entryId}::${cleanSpawnId}`;
            if (ef.aliasOnly && inlineRuleByCompositeKey.has(key)) continue;
            inlineEntityRuleCount++;
            inlineRuleByCompositeKey.set(key, {
              spawnId: cleanSpawnId,
              contentId: entryId,
              contentType: ef.contentType,
              contentName: entryName,
              mode: norm.mode,
              position: { ...loc.position },
              rotation: { ...loc.rotation },
              scale: { ...loc.scale },
              quantity: loc.quantity,
              conditions: { ...(loc.conditions ?? {}) },
              sourceFile: ef.path,
            });
          }
        }
      }
    }
  }

  const verifySpawnTargetModel = async (
    spawnLabel: string,
    targetEntityId: string
  ) => {
    if (!targetEntityId || targetEntityId.startsWith('woa:')) return;
    if (!packagedEntityIds.has(targetEntityId)) return;
    const rawModel = entityModelById.get(targetEntityId) ?? '';
    const targetKind = entityKindById.get(targetEntityId);
    const rawVisual =
      rawModel || (targetKind === 'item' ? entityIconById.get(targetEntityId) ?? '' : '');
    if (!rawVisual) {
      errors.push(
        `[ MISSING_SPAWN_MODEL_ASSET ] Spawn rule "${spawnLabel}" references entity "${targetEntityId}" which has no model asset.`
      );
      return;
    }
    const parsedUri = parseCanonicalAssetUri(rawVisual, modId);
    if (parsedUri.isVerifiedBuiltin) return;
    if (parsedUri.isExternalOrUnsafe) {
      errors.push(
        `[ MISSING_SPAWN_MODEL_ASSET ] Spawn rule "${spawnLabel}" targets "${targetEntityId}" with disallowed model URI "${rawVisual}".`
      );
      return;
    }
    const lookup = lookupExactOrCaseMismatch(
      [
        parsedUri.packageRelativePath,
        parsedUri.workspaceRelativePath,
        ...parsedUri.alternatePackagePaths,
        ...parsedUri.alternateWorkspacePaths,
      ],
      zipPathSetForSpawn,
      zipPathLowerMapForSpawn
    );
    if (lookup.status === 'case_mismatch') {
      errors.push(
        `[ CASE_MISMATCH_ASSET_PATH ] Spawn rule "${spawnLabel}" targets "${targetEntityId}" whose model "${rawVisual}" differs in letter casing from "${lookup.actualPath}".`
      );
      return;
    }
    if (lookup.status === 'missing') {
      errors.push(
        `[ MISSING_MOD_ASSET ] Spawn rule "${spawnLabel}" targets "${targetEntityId}" whose model "${rawVisual}" (expected "${parsedUri.packageRelativePath}") is missing from archive.`
      );
      return;
    }
    const zf = zip.file(lookup.path);
    if (!zf) return;
    const bytes = await zf.async('uint8array');
    if (bytes.byteLength === 0) {
      errors.push(
        `[ MISSING_SPAWN_MODEL_ASSET ] Spawn rule "${spawnLabel}" targets "${targetEntityId}" whose model "${lookup.path}" is 0 bytes.`
      );
      return;
    }
    if (lookup.path.toLowerCase().endsWith('.glb')) {
      const glbInspect = inspectGlbBinary(bytes, lookup.path);
      if (!glbInspect.valid) {
        errors.push(
          `[ INVALID_3D_MODEL ] Spawn rule "${spawnLabel}" targets "${targetEntityId}" with corrupt GLB model "${lookup.path}": ${glbInspect.errors.join(' ')}`
        );
      }
    }
  };

  const spawnsFile = zip.file('data/spawns.json');
  const rules: WoamodSpawnDiagnosticRule[] = [];
  let spawnsJsonRuleCount = 0;
  let standaloneSpawnCount = 0;
  const seenCompiledSpawnIds = new Set<string>();
  const compiledByCompositeKey = new Map<string, WoamodSpawnDiagnosticRule>();
  const standaloneById = new Map<string, WoamodSpawnDiagnosticRule>();

  const expectedHasAnySpawns = (() => {
    if (!expectedProject) return false;
    const expContents = resolveProjectContents(expectedProject);
    const expCompiled = collectCompiledWorldSpawnRules(
      expectedProject.manifest.modId,
      expContents
    );
    return expContents.spawns.length > 0 || expCompiled.length > 0;
  })();

  if (!spawnsFile) {
    if (inlineEntityRuleCount > 0 || expectedHasAnySpawns) {
      errors.push('Archive is missing data/spawns.json.');
    }
  } else {
    try {
      const spawnsParsed = JSON.parse(await spawnsFile.async('string')) as {
        entries?: unknown[];
        worldSpawns?: unknown[];
      };
      const entriesArr = Array.isArray(spawnsParsed.entries) ? spawnsParsed.entries : null;
      if (!entriesArr) {
        errors.push('data/spawns.json must contain an "entries" array.');
      } else {
        // Combine entries + any worldSpawns not already listed in entries
        const seenEntryRefs = new Set<string>();
        const combinedRecords: unknown[] = [];
        for (const rec of entriesArr) {
          if (rec && typeof rec === 'object') {
            const obj = rec as { id?: unknown; spawnId?: unknown; contentId?: unknown };
            const refKey = `${String(obj.id ?? '')}::${String(obj.spawnId ?? '')}::${String(obj.contentId ?? '')}`;
            seenEntryRefs.add(refKey);
          }
          combinedRecords.push(rec);
        }
        if (Array.isArray(spawnsParsed.worldSpawns)) {
          for (const rec of spawnsParsed.worldSpawns) {
            if (rec && typeof rec === 'object') {
              const obj = rec as { id?: unknown; spawnId?: unknown; contentId?: unknown };
              const refKey = `${String(obj.id ?? '')}::${String(obj.spawnId ?? '')}::${String(obj.contentId ?? '')}`;
              if (!seenEntryRefs.has(refKey)) {
                combinedRecords.push(rec);
              }
            }
          }
        }

        for (let idx = 0; idx < combinedRecords.length; idx++) {
          const rec = combinedRecords[idx];
          if (!rec || typeof rec !== 'object') {
            errors.push(`data/spawns.json entry #${idx + 1} is not a valid object.`);
            continue;
          }
          const r = rec as Record<string, unknown>;
          const isCompiledRule =
            r.ruleSource === 'content_spawn_config' ||
            (r.ruleSource !== 'spawn_definition' &&
              typeof r.contentId === 'string' &&
              r.contentId.trim().length > 0 &&
              r.position !== undefined);

          if (isCompiledRule) {
            const spawnId =
              typeof r.spawnId === 'string' && r.spawnId.trim()
                ? r.spawnId.trim()
                : '';
            const contentId =
              typeof r.contentId === 'string' ? r.contentId.trim() : '';
            const rawContentType =
              typeof r.contentType === 'string' && r.contentType.trim()
                ? r.contentType.trim()
                : 'unknown';
            const normalizedContentType = normalizeSpawnTargetContentType(rawContentType);
            const contentType = normalizedContentType ?? rawContentType;
            const contentName =
              typeof r.contentName === 'string' ? r.contentName : undefined;
            const enabled = r.enabled !== false;
            const mode = typeof r.mode === 'string' ? r.mode : 'exact_coordinates';

            if (!CANONICAL_SPAWN_TARGET_SET.has(contentType)) {
              errors.push(
                `Spawn rule '${spawnId || contentId || idx + 1}' has unsupported contentType '${rawContentType}'.`
              );
            }

            if (!spawnId) {
              errors.push(
                `data/spawns.json rule #${idx + 1} for "${contentId || 'unknown'}" is missing spawnId.`
              );
            } else if (seenCompiledSpawnIds.has(spawnId.toLowerCase())) {
              errors.push(
                `Duplicate spawnId "${spawnId}" found in data/spawns.json.`
              );
            } else {
              seenCompiledSpawnIds.add(spawnId.toLowerCase());
            }

            if (!contentId) {
              errors.push(`data/spawns.json rule "${spawnId || idx + 1}" is missing contentId.`);
            } else if (
              !contentId.startsWith('woa:') &&
              packagedEntityIds.size > 0 &&
              !packagedEntityIds.has(contentId)
            ) {
              errors.push(
                `Spawn rule "${spawnId || contentId}" references missing packaged contentId "${contentId}".`
              );
            } else if (enabled && contentId) {
              await verifySpawnTargetModel(spawnId || contentId, contentId);
            }

            const posObj = r.position as Record<string, unknown> | undefined;
            const rotObj = r.rotation as Record<string, unknown> | undefined;
            const scaleObj = r.scale as Record<string, unknown> | undefined;
            const rawX = r.x !== undefined ? r.x : posObj?.x;
            const rawY = r.y !== undefined ? r.y : posObj?.y;
            const rawZ = r.z !== undefined ? r.z : posObj?.z;
            const isRelativeMode =
              mode === 'relative_reference' || mode === 'relative_to_object';
            const position = {
              x: typeof rawX === 'number' ? rawX : Number.NaN,
              y: typeof rawY === 'number' ? rawY : 0,
              z: typeof rawZ === 'number' ? rawZ : Number.NaN,
            };
            const rotation = {
              x: Number(rotObj?.x ?? 0),
              y: Number(rotObj?.y ?? 0),
              z: Number(rotObj?.z ?? 0),
            };
            const scale = {
              x: Number(scaleObj?.x ?? 1),
              y: Number(scaleObj?.y ?? 1),
              z: Number(scaleObj?.z ?? 1),
            };
            const quantity = Number(r.quantity);

            if (
              (!isRelativeMode && (!Number.isFinite(position.x) || !Number.isFinite(position.z))) ||
              !Number.isFinite(position.y) ||
              (rawX !== undefined && !Number.isFinite(position.x)) ||
              (rawZ !== undefined && !Number.isFinite(position.z))
            ) {
              errors.push(
                `Spawn rule "${spawnId || contentId}" has invalid non-finite coordinates (requires numeric x and z).`
              );
            }
            if (
              !Number.isFinite(rotation.x) ||
              !Number.isFinite(rotation.y) ||
              !Number.isFinite(rotation.z)
            ) {
              errors.push(
                `Spawn rule "${spawnId || contentId}" has invalid non-finite rotation.`
              );
            }
            if (
              !Number.isFinite(scale.x) ||
              scale.x <= 0 ||
              !Number.isFinite(scale.y) ||
              scale.y <= 0 ||
              !Number.isFinite(scale.z) ||
              scale.z <= 0
            ) {
              errors.push(
                `Spawn rule "${spawnId || contentId}" has invalid scale (all axes must be > 0).`
              );
            }
            if (!Number.isFinite(quantity) || quantity < 1) {
              errors.push(
                `Spawn rule "${spawnId || contentId}" has invalid quantity "${String(r.quantity)}" (must be >= 1).`
              );
            }

            const conditions =
              r.conditions && typeof r.conditions === 'object'
                ? (r.conditions as Partial<SpawnLocationConditions>)
                : {};
            const compositeKey = `${contentId}::${spawnId}`;
            const inlineMatch = inlineRuleByCompositeKey.get(compositeKey);
            const sourceFiles = inlineMatch
              ? ['data/spawns.json', inlineMatch.sourceFile]
              : ['data/spawns.json'];

            const rule: WoamodSpawnDiagnosticRule = {
              spawnId: spawnId || String(r.id ?? ''),
              ruleSource: 'content_spawn_config',
              contentId,
              contentType,
              contentName,
              enabled,
              mode,
              position,
              rotation,
              scale,
              quantity: Number.isFinite(quantity) ? Math.round(quantity) : 0,
              conditionsSummary: formatSpawnConditionsSummary(conditions),
              conditions,
              sourceFiles,
            };
            rules.push(rule);
            compiledByCompositeKey.set(compositeKey, rule);
            if (enabled) spawnsJsonRuleCount++;
          } else {
            // Standalone SpawnDefinition
            const spawnDefId = typeof r.id === 'string' ? r.id.trim() : '';
            const entityId = typeof r.entityId === 'string' ? r.entityId.trim() : '';
            const points = Array.isArray(r.spawnPoints) ? r.spawnPoints : [];
            const firstPt =
              points[0] && typeof points[0] === 'object'
                ? (points[0] as Record<string, unknown>)
                : undefined;
            const rawStandaloneX = r.x !== undefined ? r.x : firstPt?.x;
            const rawStandaloneY = r.y !== undefined ? r.y : (firstPt?.y ?? 0);
            const rawStandaloneZ = r.z !== undefined ? r.z : firstPt?.z;
            const pos = {
              x: typeof rawStandaloneX === 'number' ? rawStandaloneX : Number.NaN,
              y: typeof rawStandaloneY === 'number' ? rawStandaloneY : Number.NaN,
              z: typeof rawStandaloneZ === 'number' ? rawStandaloneZ : Number.NaN,
            };
            if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(pos.y)) {
              errors.push(
                `Spawn rule "${spawnDefId || entityId || idx + 1}" requires numeric 'x' and 'z' coordinates.`
              );
            }
            const rot = {
              x: 0,
              y: Number(firstPt?.yawDeg ?? 0),
              z: 0,
            };
            const conditions: Partial<SpawnLocationConditions> = {
              biomes: Array.isArray(r.biomes)
                ? (r.biomes.filter((b): b is string => typeof b === 'string'))
                : [],
              timeOfDay:
                r.timeOfDay === 'day' || r.timeOfDay === 'night' || r.timeOfDay === 'dawn' || r.timeOfDay === 'dusk'
                  ? r.timeOfDay
                  : 'any',
              weather:
                r.weather === 'clear' || r.weather === 'rain' || r.weather === 'storm'
                  ? r.weather
                  : 'any',
            };
            const qty =
              typeof r.groupMax === 'number' && Number.isFinite(r.groupMax) && r.groupMax >= 1
                ? Math.round(r.groupMax)
                : typeof r.maxPopulation === 'number' && Number.isFinite(r.maxPopulation) && r.maxPopulation >= 1
                  ? Math.round(r.maxPopulation)
                  : 1;

            if (!spawnDefId) {
              errors.push(`Standalone spawn entry #${idx + 1} in data/spawns.json is missing id.`);
            }
            const explicitStandaloneCt =
              typeof r.contentType === 'string' ? r.contentType.trim() : '';
            const normalizedStandaloneCt = explicitStandaloneCt
              ? normalizeSpawnTargetContentType(explicitStandaloneCt)
              : null;
            if (!explicitStandaloneCt || !normalizedStandaloneCt) {
              errors.push(
                `Spawn rule '${spawnDefId || entityId || idx + 1}' has unsupported contentType '${explicitStandaloneCt || '(missing)'}'.`
              );
            }
            const resolvedStandaloneType =
              normalizedStandaloneCt ??
              resolveCanonicalSpawnTargetContentType(
                {
                  entityId,
                  targetContentType: r.targetContentType,
                  entityType: r.entityType,
                },
                { entityKindById }
              );
            if (
              entityId &&
              !entityId.startsWith('woa:') &&
              packagedEntityIds.size > 0 &&
              !packagedEntityIds.has(entityId)
            ) {
              errors.push(
                `Standalone spawn "${spawnDefId || entityId}" references missing packaged entityId "${entityId}".`
              );
            } else if (entityId) {
              await verifySpawnTargetModel(spawnDefId || entityId, entityId);
            }
            const rule: WoamodSpawnDiagnosticRule = {
              spawnId: spawnDefId,
              ruleSource: 'spawn_definition',
              contentId: entityId,
              contentType: resolvedStandaloneType,
              contentName: typeof r.name === 'string' ? r.name : undefined,
              enabled: true,
              mode: 'spawn_region',
              position: pos,
              rotation: rot,
              scale: { x: 1, y: 1, z: 1 },
              quantity: qty,
              conditionsSummary: formatSpawnConditionsSummary(conditions),
              conditions,
              sourceFiles: ['data/spawns.json'],
            };
            rules.push(rule);
            standaloneSpawnCount++;
            spawnsJsonRuleCount++;
            if (spawnDefId) standaloneById.set(spawnDefId, rule);
          }
        }
      }
    } catch (err) {
      errors.push(
        `Malformed JSON in data/spawns.json: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // Verify every active inline entity spawnConfig exists in data/spawns.json
  for (const [key, inlineRule] of inlineRuleByCompositeKey.entries()) {
    const compiled = compiledByCompositeKey.get(key);
    if (!compiled) {
      errors.push(
        `Inline world spawn rule "${inlineRule.spawnId || '(missing id)'}" on ${inlineRule.contentType} "${inlineRule.contentId}" (${inlineRule.sourceFile}) was not serialized into data/spawns.json.`
      );
    } else if (
      !approxVec3Equal(inlineRule.position, compiled.position) ||
      !approxVec3Equal(inlineRule.rotation, compiled.rotation) ||
      !approxVec3Equal(inlineRule.scale, compiled.scale) ||
      inlineRule.quantity !== compiled.quantity
    ) {
      errors.push(
        `Spawn rule "${inlineRule.spawnId}" in data/spawns.json does not match inline transform/quantity in ${inlineRule.sourceFile}.`
      );
    }
  }

  // Verify against expectedProject if provided (build-time verification)
  if (expectedProject) {
    const expectedContents = resolveProjectContents(expectedProject);
    const expectedCompiled = collectCompiledWorldSpawnRules(
      expectedProject.manifest.modId,
      expectedContents
    );
    if (
      declaredWorldSpawnCount !== undefined &&
      declaredWorldSpawnCount !== expectedCompiled.length
    ) {
      errors.push(
        `mod.json stats.worldSpawnRuleCount (${declaredWorldSpawnCount}) does not match compiled rules (${expectedCompiled.length}).`
      );
    }
    for (const exp of expectedCompiled) {
      const key = `${exp.contentId}::${exp.spawnId}`;
      const packaged = compiledByCompositeKey.get(key);
      if (!packaged) {
        errors.push(
          `Expected world spawn rule "${exp.spawnId}" for "${exp.contentId}" is missing from exported data/spawns.json.`
        );
      } else if (
        !approxVec3Equal(exp.position, packaged.position) ||
        !approxVec3Equal(exp.rotation, packaged.rotation) ||
        !approxVec3Equal(exp.scale, packaged.scale) ||
        exp.quantity !== packaged.quantity
      ) {
        errors.push(
          `Exported data/spawns.json rule "${exp.spawnId}" differs from configured coordinates/rotation/scale/quantity.`
        );
      }
      if (!inlineRuleByCompositeKey.has(key)) {
        errors.push(
          `Expected inline spawnConfig "${exp.spawnId}" on "${exp.contentId}" is missing from packaged entity JSON.`
        );
      }
    }
    for (const expStandalone of expectedContents.spawns) {
      if (!standaloneById.has(expStandalone.id)) {
        errors.push(
          `Expected standalone spawn "${expStandalone.id}" is missing from exported data/spawns.json.`
        );
      }
    }
  }

  const totalRules = spawnsJsonRuleCount;
  const { summaryAr, summaryEn } = formatSpawnRuleCountSummary(totalRules);

  const packageDiagnostics = await diagnoseWoamodPackageInternal(
    zip,
    modId,
    modName,
    totalRules,
    rules.filter((r) => r.ruleSource === 'spawn_definition').length,
    expectedProject
  );

  return {
    modId,
    modName,
    totalRules,
    spawnsJsonRuleCount,
    inlineEntityRuleCount,
    standaloneSpawnCount,
    rules,
    errors,
    valid: errors.length === 0,
    summaryAr,
    summaryEn,
    packageDiagnostics,
  };
}

function scanJsonObjectForOsPaths(
  value: unknown,
  pathPrefix: string,
  found: string[],
  depth = 0
): void {
  if (depth > 16 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (isUnsafeOsPathOrFileUrl(value)) {
      found.push(`${pathPrefix}: "${value}"`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      scanJsonObjectForOsPaths(item, `${pathPrefix}[${idx}]`, found, depth + 1)
    );
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      scanJsonObjectForOsPaths(v, pathPrefix ? `${pathPrefix}.${k}` : k, found, depth + 1);
    }
  }
}

async function diagnoseWoamodPackageInternal(
  zip: JSZip,
  resolvedModId: string,
  resolvedModName: string,
  activeWorldSpawnsCount: number,
  standaloneSpawnCount: number,
  expectedProject?: ModProject
): Promise<WoamodPackageDiagnostics> {
  const pkgErrors: string[] = [];
  const pkgWarnings: string[] = [];
  const leakedOsPaths: string[] = [];
  const missingReferences: string[] = [];

  let version = expectedProject?.manifest.version ?? '';
  let schemaVersion: number | undefined;
  let diagCurrentGameVersion: string | undefined = CURRENT_GAME_VERSION;
  let diagMinSupportedGameVersion: string | undefined = MIN_SUPPORTED_GAME_VERSION;
  let diagSupportedGameVersion: string | undefined;
  let diagTargetGameVersion: string | undefined;
  let diagMinGameVersion: string | undefined;
  let diagMaxGameVersion: string | undefined;
  let diagModCreatorVersion: string | undefined;
  let diagModApiVersion: number | undefined;
  let diagGameVersionSource: string | undefined;
  const manifestFile = zip.file('mod.json') ?? zip.file('mod.manifest.json');
  if (manifestFile) {
    try {
      const m = JSON.parse(await manifestFile.async('string')) as Record<string, unknown>;
      if (typeof m.version === 'string' && m.version.trim()) {
        version = m.version.trim();
      }
      schemaVersion = parseSchemaVersionNumber(m.packageFormatVersion ?? m.schemaVersion) ?? undefined;
      if (typeof m.currentGameVersion === 'string' && m.currentGameVersion.trim()) {
        diagCurrentGameVersion = m.currentGameVersion.trim();
      }
      if (typeof m.minSupportedGameVersion === 'string' && m.minSupportedGameVersion.trim()) {
        diagMinSupportedGameVersion = m.minSupportedGameVersion.trim();
      }
      if (typeof m.modCreatorVersion === 'string' && m.modCreatorVersion.trim()) {
        diagModCreatorVersion = m.modCreatorVersion.trim();
      }
      const diagNorm = normalizeModManifest(m, {
        mode: 'runtime',
        maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
      });
      diagModApiVersion = diagNorm.modApi.resolvedVersion;
      if (
        m.buildMetadata &&
        typeof m.buildMetadata === 'object' &&
        !Array.isArray(m.buildMetadata) &&
        typeof (m.buildMetadata as Record<string, unknown>).gameVersionSource === 'string'
      ) {
        diagGameVersionSource = String(
          (m.buildMetadata as Record<string, unknown>).gameVersionSource
        );
      }
      scanJsonObjectForOsPaths(m, manifestFile.name, leakedOsPaths);

      // Verify capabilities and game version bounds declared in runtime manifest
      const capList = Array.isArray(m.requiredCapabilities)
        ? m.requiredCapabilities.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
        : [];
      if (capList.length > 0) {
        const capEval = evaluateModCompatibility({
          manifest: {
            ...m,
            supportedGameVersion: typeof m.supportedGameVersion === 'string' ? m.supportedGameVersion : CURRENT_GAME_VERSION,
            minGameVersion: typeof m.minGameVersion === 'string' ? m.minGameVersion : undefined,
            maxGameVersion: typeof m.maxGameVersion === 'string' ? m.maxGameVersion : undefined,
            minimumGameVersion: typeof m.minimumGameVersion === 'string' ? m.minimumGameVersion : undefined,
            maximumGameVersion: typeof m.maximumGameVersion === 'string' ? m.maximumGameVersion : undefined,
            modApiVersion: m.modApiVersion as number | undefined,
            minModApiVersion: m.minModApiVersion as number | undefined,
            requiredCapabilities: capList,
          },
          schemaVersion,
        });
        if (!capEval.capabilitiesCompatible) {
          const unsupported = [
            ...capEval.missingCapabilities,
            ...capEval.unsupportedCapabilitiesForGameVersion,
          ];
          const supportedIds = new Set(
            RUNTIME_CAPABILITY_MANIFEST.filter((c) => c.supportedByRuntime).map((c) => c.id)
          );
          const unimplemented = unsupported.filter((c) => !supportedIds.has(c));
          pkgErrors.push(
            `Mod requires unsupported runtime capabilities: ${(unimplemented.length > 0 ? unimplemented : unsupported).join(', ')}`
          );
        }
      }

      const rawTargetVer =
        (typeof m.supportedGameVersion === 'string' && m.supportedGameVersion.trim()) ||
        (typeof m.targetGameVersion === 'string' && m.targetGameVersion.trim()) ||
        '';
      const rawMinVer =
        (typeof m.minimumGameVersion === 'string' && m.minimumGameVersion.trim()) ||
        (typeof m.minGameVersion === 'string' && m.minGameVersion.trim()) ||
        undefined;
      const rawMaxVer =
        (typeof m.maximumGameVersion === 'string' && m.maximumGameVersion.trim()) ||
        (typeof m.maxGameVersion === 'string' && m.maxGameVersion.trim()) ||
        undefined;
      diagSupportedGameVersion = rawTargetVer || undefined;
      diagTargetGameVersion =
        (typeof m.targetGameVersion === 'string' && m.targetGameVersion.trim()) ||
        rawTargetVer ||
        undefined;
      diagMinGameVersion = rawMinVer;
      diagMaxGameVersion = rawMaxVer;
      if (!rawTargetVer) {
        pkgErrors.push('mod.json is missing supportedGameVersion.');
        if (!diagNorm.modApi.compatible && diagNorm.modApi.errorMessage) {
          pkgErrors.push(diagNorm.modApi.errorMessage);
        } else if (diagNorm.minModApi && !diagNorm.minModApi.compatible && diagNorm.minModApi.errorMessage) {
          pkgErrors.push(diagNorm.minModApi.errorMessage);
        }
      } else {
        const compatCheck = evaluateModCompatibility({
          manifest: {
            ...m,
            supportedGameVersion: rawTargetVer,
            minGameVersion: rawMinVer,
            minimumGameVersion: rawMinVer,
            maxGameVersion: rawMaxVer,
            maximumGameVersion: rawMaxVer,
            modApiVersion: m.modApiVersion as number | undefined,
            minModApiVersion: m.minModApiVersion as number | undefined,
          },
          schemaVersion,
        });
        if (!compatCheck.gameVersionCompatible || !compatCheck.modApiCompatible) {
          pkgErrors.push(...compatCheck.reasons);
        }
        if (rawMaxVer) {
          const maxCheck = validateMaxGameVersion(
            rawMaxVer,
            rawTargetVer,
            MIN_SUPPORTED_GAME_VERSION,
            CURRENT_GAME_VERSION
          );
          if (!maxCheck.valid && maxCheck.error) {
            pkgErrors.push(maxCheck.error);
          }
        }
      }
    } catch {
      pkgErrors.push(`Malformed JSON in ${manifestFile.name}`);
    }
  } else {
    pkgErrors.push('Archive is missing mod.json / mod.manifest.json');
  }

  const readEntryArray = async (
    primaryPath: string,
    fallbackPath?: string
  ): Promise<Array<Record<string, unknown>>> => {
    const file = zip.file(primaryPath) ?? (fallbackPath ? zip.file(fallbackPath) : null);
    if (!file) return [];
    try {
      const parsed = JSON.parse(await file.async('string')) as { entries?: unknown[] };
      return Array.isArray(parsed.entries)
        ? parsed.entries.filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
        : [];
    } catch (err) {
      pkgErrors.push(
        `Malformed JSON in ${file.name}: ${err instanceof Error ? err.message : String(err)}`
      );
      return [];
    }
  };

  const itemsArr = await readEntryArray(CONTENT_FILE_PATHS.item);
  const weaponsArr = await readEntryArray(CONTENT_FILE_PATHS.weapon);
  const armorArr = await readEntryArray(CONTENT_FILE_PATHS.armor);
  const npcsArr = await readEntryArray(CONTENT_FILE_PATHS.npc, 'data/characters.json');
  const monstersArr = await readEntryArray(CONTENT_FILE_PATHS.monster, 'data/creatures.json');
  const buildingsArr = await readEntryArray(CONTENT_FILE_PATHS.building);
  const worldObjectsArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.world_object);
  const questsArr = await readEntryArray(CONTENT_FILE_PATHS.quest);
  const recipesArr = await readEntryArray(CONTENT_FILE_PATHS.recipe);
  const lootTablesArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.loot_table);
  const dialoguesArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.dialogue);
  const animationsArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.animation);
  const audioCuesArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.audio);
  const materialsArr = await readEntryArray(EXTENDED_CONFIG_FILE_PATHS.material);
  const prefabsArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.prefab);
  const aiBehaviorsArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.ai_behavior);
  const worldMapsArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.world_map);
  const proceduralRulesArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.procedural_rule);
  const logicGraphsArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.logic_graph);
  const eventsArr = await readEntryArray(SDK_CONFIG_FILE_PATHS.event);

  const allContentCollections = [
    { path: CONTENT_FILE_PATHS.item, entries: itemsArr },
    { path: CONTENT_FILE_PATHS.weapon, entries: weaponsArr },
    { path: CONTENT_FILE_PATHS.armor, entries: armorArr },
    { path: CONTENT_FILE_PATHS.npc, entries: npcsArr },
    { path: CONTENT_FILE_PATHS.monster, entries: monstersArr },
    { path: CONTENT_FILE_PATHS.building, entries: buildingsArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.world_object, entries: worldObjectsArr },
    { path: CONTENT_FILE_PATHS.quest, entries: questsArr },
    { path: CONTENT_FILE_PATHS.recipe, entries: recipesArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.loot_table, entries: lootTablesArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.dialogue, entries: dialoguesArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.animation, entries: animationsArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.audio, entries: audioCuesArr },
    { path: EXTENDED_CONFIG_FILE_PATHS.material, entries: materialsArr },
    { path: SDK_CONFIG_FILE_PATHS.prefab, entries: prefabsArr },
    { path: SDK_CONFIG_FILE_PATHS.ai_behavior, entries: aiBehaviorsArr },
    { path: SDK_CONFIG_FILE_PATHS.world_map, entries: worldMapsArr },
    { path: SDK_CONFIG_FILE_PATHS.procedural_rule, entries: proceduralRulesArr },
    { path: SDK_CONFIG_FILE_PATHS.logic_graph, entries: logicGraphsArr },
    { path: SDK_CONFIG_FILE_PATHS.event, entries: eventsArr },
  ];

  let customPropertiesCount = 0;
  for (const col of allContentCollections) {
    for (const entry of col.entries) {
      if (entry.customProperties && typeof entry.customProperties === 'object' && !Array.isArray(entry.customProperties)) {
        customPropertiesCount += Object.keys(entry.customProperties as Record<string, unknown>).length;
      }
    }
  }

  const contentCounts: WoamodPackageContentCounts = {
    items: itemsArr.length,
    weapons: weaponsArr.length,
    armor: armorArr.length,
    npcs: npcsArr.length,
    monsters: monstersArr.length,
    buildings: buildingsArr.length,
    worldObjects: worldObjectsArr.length,
    quests: questsArr.length,
    recipes: recipesArr.length,
    lootTables: lootTablesArr.length,
    dialogues: dialoguesArr.length,
    animations: animationsArr.length,
    audioCues: audioCuesArr.length,
    materials: materialsArr.length,
    prefabs: prefabsArr.length,
    aiBehaviors: aiBehaviorsArr.length,
    worldMaps: worldMapsArr.length,
    proceduralRules: proceduralRulesArr.length,
    visualLogicGraphs: logicGraphsArr.length,
    events: eventsArr.length,
    activeWorldSpawns: Math.max(0, activeWorldSpawnsCount - standaloneSpawnCount),
    standaloneSpawns: standaloneSpawnCount,
    customPropertiesCount,
  };

  // Scan all JSON/WOA3D/GLB/GLTF files inside archive for OS local paths, missing/case-mismatched asset refs, and canonical schema consistency
  const zipPathSet = new Set(
    Object.values(zip.files)
      .filter((f) => !f.dir)
      .map((f) => f.name.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/$/, ''))
  );
  const zipPathLowerMap = new Map<string, string>();
  for (const zp of zipPathSet) {
    zipPathLowerMap.set(zp.toLowerCase(), zp);
  }

  const checkPackagedAssetReference = (
    sourceFile: string,
    referringContentId: string,
    rawRef: string
  ) => {
    const trimmed = rawRef.trim();
    if (!trimmed) return;
    const parsedUri = parseCanonicalAssetUri(trimmed, resolvedModId);
    if (parsedUri.isVerifiedBuiltin) return;
    if (parsedUri.isExternalOrUnsafe) {
      pkgErrors.push(
        `${parsedUri.unsafeReason ?? `Disallowed asset URI "${trimmed}"`} (referenced by "${referringContentId}" in ${sourceFile}).`
      );
      return;
    }
    const candidates = Array.from(
      new Set(
        [
          parsedUri.packageRelativePath,
          parsedUri.workspaceRelativePath,
          ...parsedUri.alternatePackagePaths,
          ...parsedUri.alternateWorkspacePaths,
        ].filter(Boolean)
      )
    );
    const lookup = lookupExactOrCaseMismatch(candidates, zipPathSet, zipPathLowerMap);
    if (lookup.status === 'case_mismatch') {
      const msg = `[ CASE_MISMATCH_ASSET_PATH ] ${sourceFile} (${referringContentId}) -> "${trimmed}" differs in casing from "${lookup.actualPath}"`;
      missingReferences.push(msg);
      return;
    }
    if (lookup.status === 'missing') {
      const msg = `[ MISSING_MOD_ASSET ] Missing asset "${trimmed}" (expected package path "${parsedUri.packageRelativePath || trimmed}") referenced by "${referringContentId}" in ${sourceFile}`;
      missingReferences.push(msg);
    }
  };

  const registeredSoundIds = new Set<string>();
  for (const col of allContentCollections) {
    if (col.path === 'data/audio.json' || col.path === 'data/sounds.json') {
      for (const entry of col.entries) {
        if (typeof entry.id === 'string' && entry.id.trim()) {
          registeredSoundIds.add(entry.id.trim());
        }
      }
    }
  }

  for (const col of allContentCollections) {
    for (const entry of col.entries) {
      const eid = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : col.path;
      for (const field of [
        'model',
        'icon',
        'texture',
        'albedoTexture',
        'normalTexture',
        'aoTexture',
        'sound',
        'audioPath',
        'assetPath',
      ]) {
        const val = entry[field];
        if (typeof val === 'string' && val.trim()) {
          if (field === 'sound' && registeredSoundIds.has(val.trim())) {
            continue;
          }
          checkPackagedAssetReference(col.path, eid, val);
        }
      }
      for (const arrField of ['pieces', 'doors', 'windows']) {
        if (Array.isArray(entry[arrField])) {
          for (const sub of entry[arrField] as unknown[]) {
            if (sub && typeof sub === 'object') {
              const m = (sub as { model?: unknown }).model;
              if (typeof m === 'string' && m.trim()) {
                checkPackagedAssetReference(col.path, eid, m);
              }
            }
          }
        }
      }
      if (col.path === SDK_CONFIG_FILE_PATHS.prefab) {
        if (Array.isArray(entry.textures)) {
          for (const tp of entry.textures) {
            if (typeof tp === 'string' && tp.trim()) checkPackagedAssetReference(col.path, eid, tp);
          }
        }
        if (Array.isArray(entry.nodes)) {
          for (const node of entry.nodes as Array<Record<string, unknown>>) {
            if (node && typeof node === 'object') {
              if (typeof node.modelPath === 'string' && node.modelPath.trim()) {
                checkPackagedAssetReference(col.path, eid, node.modelPath);
              }
              if (typeof node.texturePath === 'string' && node.texturePath.trim()) {
                checkPackagedAssetReference(col.path, eid, node.texturePath);
              }
            }
          }
        }
        const refsObj = entry.references as { assetPaths?: unknown[] } | undefined;
        if (refsObj && Array.isArray(refsObj.assetPaths)) {
          for (const ap of refsObj.assetPaths) {
            if (typeof ap === 'string' && ap.trim()) checkPackagedAssetReference(col.path, eid, ap);
          }
        }
      }
    }
  }

  const semanticRefsByModelPath = new Map<string, Set<CanonicalContentType>>();
  const recordSemanticModelRef = (rawRef: unknown, ct: CanonicalContentType | null) => {
    if (!ct || typeof rawRef !== 'string') return;
    const parsedUri = parseCanonicalAssetUri(rawRef, resolvedModId);
    if (parsedUri.isVerifiedBuiltin || parsedUri.isExternalOrUnsafe) return;
    const clean = mapAssetArchivePath(parsedUri.packageRelativePath || rawRef.trim().replace(/^\.\//, ''));
    if (!clean.startsWith('assets/models/')) return;
    const set = semanticRefsByModelPath.get(clean) ?? new Set<CanonicalContentType>();
    set.add(ct);
    semanticRefsByModelPath.set(clean, set);
  };

  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const cleanPath = entry.name.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/$/, '');
    const lowerPath = cleanPath.toLowerCase();

    if (lowerPath.startsWith('assets/') && !lowerPath.endsWith('.woa3d')) {
      const binBytes = await entry.async('uint8array');
      if (binBytes.byteLength === 0) {
        pkgErrors.push(`Empty (0-byte) asset file packaged at "${cleanPath}".`);
      } else if (lowerPath.endsWith('.glb')) {
        const glbInspect = inspectGlbBinary(binBytes, cleanPath);
        if (!glbInspect.valid) {
          pkgErrors.push(`Corrupt GLB container "${cleanPath}": ${glbInspect.errors.join(' ')}`);
        } else {
          const baseDir = cleanPath.includes('/') ? cleanPath.split('/').slice(0, -1).join('/') : '';
          for (const bufUri of glbInspect.externalBufferUris) {
            const target = normalizeRelativeAssetPath(baseDir, bufUri);
            const lk = lookupExactOrCaseMismatch([target], zipPathSet, zipPathLowerMap);
            if (lk.status === 'case_mismatch') {
              missingReferences.push(`${cleanPath} (case mismatch ${lk.requestedPath} vs ${lk.actualPath})`);
            } else if (lk.status === 'missing') {
              missingReferences.push(`${cleanPath} -> ${target} (GLB external buffer)`);
            }
          }
          for (const imgUri of glbInspect.externalImageUris) {
            const direct = normalizeRelativeAssetPath(baseDir, imgUri);
            const fallback = `assets/textures/${imgUri.split('/').pop()}`;
            const lk = lookupExactOrCaseMismatch([direct, fallback], zipPathSet, zipPathLowerMap);
            if (lk.status === 'case_mismatch') {
              missingReferences.push(`${cleanPath} (case mismatch ${lk.requestedPath} vs ${lk.actualPath})`);
            } else if (lk.status === 'missing') {
              missingReferences.push(`${cleanPath} -> ${direct} (GLB external texture)`);
            }
          }
        }
      } else if (lowerPath.endsWith('.gltf')) {
        try {
          const gltfText = new TextDecoder().decode(binBytes);
          const gltfJson = JSON.parse(gltfText) as {
            asset?: { version?: string };
            meshes?: unknown[];
            buffers?: Array<{ uri?: string }>;
            images?: Array<{ uri?: string }>;
          };
          if (!gltfJson.asset?.version || !Array.isArray(gltfJson.meshes) || gltfJson.meshes.length === 0) {
            pkgErrors.push(`Invalid glTF scene in "${cleanPath}" (missing asset.version or meshes).`);
          }
          const baseDir = cleanPath.includes('/') ? cleanPath.split('/').slice(0, -1).join('/') : '';
          for (const b of gltfJson.buffers ?? []) {
            if (b.uri && !b.uri.startsWith('data:')) {
              const target = normalizeRelativeAssetPath(baseDir, b.uri);
              const lk = lookupExactOrCaseMismatch([target], zipPathSet, zipPathLowerMap);
              if (lk.status !== 'exact') {
                missingReferences.push(`${cleanPath} -> ${target} (glTF buffer)`);
              }
            }
          }
          for (const img of gltfJson.images ?? []) {
            if (img.uri && !img.uri.startsWith('data:')) {
              const direct = normalizeRelativeAssetPath(baseDir, img.uri);
              const fallback = `assets/textures/${img.uri.split('/').pop()}`;
              const lk = lookupExactOrCaseMismatch([direct, fallback], zipPathSet, zipPathLowerMap);
              if (lk.status !== 'exact') {
                missingReferences.push(`${cleanPath} -> ${direct} (glTF texture)`);
              }
            }
          }
        } catch (err) {
          pkgErrors.push(
            `Malformed glTF JSON in "${cleanPath}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
      continue;
    }

    if (lowerPath.endsWith('.json') || lowerPath.endsWith('.woa3d')) {
      try {
        const text = await entry.async('string');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        scanJsonObjectForOsPaths(parsed, cleanPath, leakedOsPaths);
        const refMatches = text.match(/assets\/(?:models|textures|sounds|audio)\/[^"'\s,}]+/g) ?? [];
        for (const r of refMatches) {
          const lk = lookupExactOrCaseMismatch([r, mapAssetArchivePath(r)], zipPathSet, zipPathLowerMap);
          if (lk.status !== 'exact') {
            missingReferences.push(`${cleanPath} -> ${r}`);
          }
        }

        if (lowerPath.endsWith('.woa3d')) {
          try {
            const parsedWoa3d = parseAndValidateWoa3dContent(text);
            if (
              isDisallowedGenericDataCategory(parsedWoa3d.modCategory) ||
              isDisallowedGenericDataCategory(parsedWoa3d.contentType)
            ) {
              pkgErrors.push(`Model "${cleanPath}" declares unsupported generic category "data".`);
            }
          } catch (err) {
            pkgErrors.push(
              `Invalid .woa3d schema in "${cleanPath}": ${err instanceof Error ? err.message : String(err)}`
            );
          }
          continue;
        }

        const lowerClean = lowerPath;
        if (lowerClean === 'data/registry.json') {
          const regDocValidation = validateCanonicalRegistryDocument(parsed, cleanPath);
          for (const err of regDocValidation.errors) {
            pkgErrors.push(err.message);
          }
          for (const rec of regDocValidation.entries) {
            if (
              isDisallowedGenericDataCategory(rec.category) ||
              isDisallowedGenericDataCategory(rec.contentType) ||
              isDisallowedGenericDataCategory(rec.type)
            ) {
              pkgErrors.push(
                `data/registry.json entry "${String(rec.id ?? '?')}" uses unsupported generic category "data".`
              );
            }
            const ct =
              normalizeCanonicalContentType(rec.contentType) ??
              normalizeCanonicalContentType(rec.type);
            recordSemanticModelRef(rec.model ?? rec.modelAsset, ct);
          }
          continue;
        }

        if (!isPackageMetadataFilePath(lowerClean)) {
          const fileSemantic = getSemanticContentTypeForFilePath(lowerClean);
          if (
            isDisallowedGenericDataCategory(parsed.contentType) ||
            isDisallowedGenericDataCategory(parsed.modCategory)
          ) {
            pkgErrors.push(`File "${cleanPath}" declares unsupported generic category "data".`);
          }
          if (Array.isArray(parsed.entries)) {
            for (const rawItem of parsed.entries) {
              if (!rawItem || typeof rawItem !== 'object') continue;
              const rec = rawItem as Record<string, unknown>;
              if (
                isDisallowedGenericDataCategory(rec.contentType) ||
                isDisallowedGenericDataCategory(rec.modCategory) ||
                isDisallowedGenericDataCategory(rec.category)
              ) {
                pkgErrors.push(
                  `Entry "${String(rec.id ?? '?')}" in "${cleanPath}" declares unsupported generic category "data".`
                );
              }
              const entryCt = normalizeCanonicalContentType(rec.contentType) ?? fileSemantic;
              recordSemanticModelRef(rec.model, entryCt);
              if (Array.isArray(rec.pieces)) {
                rec.pieces.forEach((p) => {
                  if (p && typeof p === 'object') recordSemanticModelRef((p as { model?: unknown }).model, entryCt);
                });
              }
              if (Array.isArray(rec.doors)) {
                rec.doors.forEach((d) => {
                  if (d && typeof d === 'object') recordSemanticModelRef((d as { model?: unknown }).model, entryCt);
                });
              }
              if (Array.isArray(rec.windows)) {
                rec.windows.forEach((w) => {
                  if (w && typeof w === 'object') recordSemanticModelRef((w as { model?: unknown }).model, entryCt);
                });
              }
            }
          }
        }
      } catch {
        // parse errors caught above or below
      }
    }
  }

  for (const [modelPath, expectedTypes] of semanticRefsByModelPath.entries()) {
    const modelFile = zip.file(modelPath);
    if (!modelFile || !modelPath.toLowerCase().endsWith('.woa3d')) continue;
    try {
      const parsedModel = parseAndValidateWoa3dContent(await modelFile.async('string'));
      const modelSemantic = parsedModel.contentType ?? parsedModel.modCategory;
      const expectedList = Array.from(expectedTypes);
      for (const expectedType of expectedList) {
        if (!areSemanticContentTypesCompatible(modelSemantic, expectedType)) {
          pkgErrors.push(
            `WOA3D_CATEGORY_MISMATCH: Model "${modelPath}" has modCategory "${parsedModel.modCategory}" (contentType: "${String(parsedModel.contentType ?? parsedModel.modCategory)}") but the referenced data expects "${expectedType}".`
          );
        }
      }
      if (expectedList.length > 1) {
        for (let i = 0; i < expectedList.length; i++) {
          for (let j = i + 1; j < expectedList.length; j++) {
            if (!areSemanticContentTypesCompatible(expectedList[i], expectedList[j])) {
              pkgErrors.push(
                `WOA3D_CATEGORY_MISMATCH: Model "${modelPath}" is shared by incompatible content types "${expectedList[i]}" and "${expectedList[j]}".`
              );
            }
          }
        }
      }
    } catch {
      // invalid .woa3d already reported above
    }
  }

  for (const leak of leakedOsPaths) {
    pkgErrors.push(`Leaked OS/local path in archive: ${leak}`);
  }
  for (const miss of Array.from(new Set(missingReferences))) {
    pkgErrors.push(miss.startsWith('[') ? miss : `Broken asset reference in archive: ${miss}`);
  }

  // Asset manifest verification + asset binary breakdown
  let models = 0;
  let textures = 0;
  let audio = 0;
  let other = 0;
  let totalAssetFiles = 0;

  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const cleanPath = entry.name.replace(/\/$/, '');
    if (!cleanPath.startsWith('assets/')) continue;
    totalAssetFiles++;
    const cat = getExpectedAssetCategoryForPath(cleanPath);
    if (cat === '3d-model') models++;
    else if (cat === 'texture') textures++;
    else if (cat === 'audio') audio++;
    else other++;
  }

  const assetsManifestFile = zip.file('data/assets.json');
  let hasAssetManifest = false;
  let hashesVerified = 0;
  let hashMismatches = 0;

  if (assetsManifestFile) {
    hasAssetManifest = true;
    try {
      const parsedAssets = JSON.parse(await assetsManifestFile.async('string')) as Partial<WoamodAssetManifestFile>;
      const list = Array.isArray(parsedAssets.assets) ? parsedAssets.assets : [];
      for (const a of list) {
        if (!a || typeof a.path !== 'string') continue;
        const zipAsset = zip.file(a.path);
        if (!zipAsset) {
          hashMismatches++;
          pkgErrors.push(`Asset manifest entry "${a.path}" is missing from archive.`);
          continue;
        }
        const rawBytes = await zipAsset.async('uint8array');
        if (typeof a.sizeBytes === 'number' && a.sizeBytes !== rawBytes.byteLength) {
          hashMismatches++;
          pkgErrors.push(
            `Asset "${a.path}" size mismatch: manifest=${a.sizeBytes}, actual=${rawBytes.byteLength}.`
          );
          continue;
        }
        if (typeof a.hash === 'string' && a.hash.trim()) {
          const actualHash = await computeSha256Hex(rawBytes);
          if (actualHash !== a.hash.trim().toLowerCase()) {
            hashMismatches++;
            pkgErrors.push(`Asset "${a.path}" SHA-256 checksum mismatch.`);
          } else {
            hashesVerified++;
          }
        }
      }
    } catch (err) {
      pkgErrors.push(
        `Malformed JSON in data/assets.json: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else if (totalAssetFiles > 0) {
    pkgWarnings.push('Legacy .woamod package does not include data/assets.json.');
  }

  // Localization inventory
  const localizationLocales: string[] = [];
  let localizedKeyCount = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const cleanPath = entry.name.replace(/\/$/, '');
    if (!cleanPath.startsWith('localization/') || !cleanPath.endsWith('.json')) continue;
    const locName = cleanPath.replace(/^localization\//, '').replace(/\.json$/i, '');
    localizationLocales.push(locName);
    try {
      const parsedLoc = JSON.parse(await entry.async('string')) as { strings?: Record<string, unknown> };
      if (parsedLoc.strings && typeof parsedLoc.strings === 'object') {
        localizedKeyCount += Object.keys(parsedLoc.strings).length;
      }
    } catch {
      pkgErrors.push(`Malformed localization file: ${cleanPath}`);
    }
  }

  // Verify against expectedProject when called from build pipeline / test gate
  if (expectedProject) {
    const expContents = resolveProjectContents(expectedProject);
    const checkCountAndIds = (
      label: string,
      expectedList: Array<{ id: string; customProperties?: Record<string, unknown> }>,
      actualList: Array<Record<string, unknown>>
    ) => {
      if (expectedList.length !== actualList.length) {
        pkgErrors.push(
          `Expected ${expectedList.length} ${label} in exported archive, found ${actualList.length}.`
        );
      }
      const byId = new Map(
        actualList
          .filter((a) => typeof a.id === 'string')
          .map((a) => [String(a.id), a])
      );
      for (const exp of expectedList) {
        const match = byId.get(exp.id);
        if (!match) {
          pkgErrors.push(`Expected ${label} "${exp.id}" is missing from exported archive.`);
          continue;
        }
        if (exp.customProperties) {
          const actualProps = match.customProperties as Record<string, unknown> | undefined;
          for (const [k, v] of Object.entries(exp.customProperties)) {
            const actualVal = actualProps ? actualProps[k] : undefined;
            const sameVal =
              actualVal === v ||
              (actualProps !== undefined &&
                k in actualProps &&
                JSON.stringify(actualVal) === JSON.stringify(v));
            if (!sameVal) {
              pkgErrors.push(
                `Custom property "${k}" on ${label} "${exp.id}" was not preserved in exported archive.`
              );
            }
          }
        }
      }
    };

    checkCountAndIds('item', expContents.items, itemsArr);
    checkCountAndIds('weapon', expContents.weapons, weaponsArr);
    checkCountAndIds('armor', expContents.armor, armorArr);
    checkCountAndIds('npc', expContents.npcs, npcsArr);
    checkCountAndIds('monster', expContents.monsters, monstersArr);
    checkCountAndIds('building', expContents.buildings, buildingsArr);
    checkCountAndIds('world_object', expContents.worldObjects ?? [], worldObjectsArr);
    checkCountAndIds('quest', expContents.quests, questsArr);
    checkCountAndIds('recipe', expContents.recipes, recipesArr);
    checkCountAndIds('loot_table', expContents.lootTables ?? [], lootTablesArr);
    checkCountAndIds('dialogue', expContents.dialogues ?? [], dialoguesArr);
    checkCountAndIds('animation', expContents.animations ?? [], animationsArr);
    checkCountAndIds('audio_cue', expContents.audioCues ?? [], audioCuesArr);
    checkCountAndIds('material', expContents.materials ?? [], materialsArr);
    checkCountAndIds('prefab', expContents.prefabs ?? [], prefabsArr);
    checkCountAndIds('ai_behavior', expContents.aiBehaviors ?? [], aiBehaviorsArr);
    checkCountAndIds('world_map', expContents.worldMaps ?? [], worldMapsArr);
    checkCountAndIds('procedural_rule', expContents.proceduralRules ?? [], proceduralRulesArr);
    checkCountAndIds('logic_graph', expContents.visualLogicGraphs ?? [], logicGraphsArr);
    checkCountAndIds('event', expContents.events ?? [], eventsArr);
  }

  // Verify the archive through the shared canonical runtime parser
  const runtimeValidation = await parseAndValidateWoamodArchive(zip, {
    allowSameModCrossRefWarnings: true,
  });
  if (runtimeValidation.warnings.length > 0) {
    const existingWarns = new Set(pkgWarnings);
    for (const w of runtimeValidation.warnings) {
      if (!existingWarns.has(w)) {
        pkgWarnings.push(w);
        existingWarns.add(w);
      }
    }
  }
  if (!runtimeValidation.valid) {
    const existingErrs = new Set(pkgErrors);
    for (const rtErr of runtimeValidation.errors) {
      if (!existingErrs.has(rtErr.message)) {
        pkgErrors.push(rtErr.message);
        existingErrs.add(rtErr.message);
      }
    }
  }

  return {
    modId: resolvedModId,
    modName: resolvedModName,
    version,
    schemaVersion,
    currentGameVersion: diagCurrentGameVersion,
    minSupportedGameVersion: diagMinSupportedGameVersion,
    supportedGameVersion: diagSupportedGameVersion,
    targetGameVersion: diagTargetGameVersion,
    minGameVersion: diagMinGameVersion,
    maxGameVersion: diagMaxGameVersion,
    modCreatorVersion: diagModCreatorVersion,
    modApiVersion: diagModApiVersion,
    gameVersionSource: diagGameVersionSource,
    contentCounts,
    assetCounts: {
      total: totalAssetFiles,
      models,
      textures,
      audio,
      other,
      hasAssetManifest,
      hashesVerified,
      hashMismatches,
    },
    localizationLocales: localizationLocales.sort(),
    localizedKeyCount,
    leakedOsPaths,
    missingReferences,
    warnings: pkgWarnings,
    errors: pkgErrors,
    valid: pkgErrors.length === 0,
  };
}

export async function diagnoseWoamodPackage(
  archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
  expectedProject?: ModProject
): Promise<WoamodPackageDiagnostics> {
  const spawnDiag = await diagnoseWoamodSpawnArchive(archiveSource, expectedProject);
  if (spawnDiag.packageDiagnostics) {
    return spawnDiag.packageDiagnostics;
  }
  const zip =
    archiveSource instanceof JSZip
      ? archiveSource
      : archiveSource instanceof Blob
        ? await JSZip.loadAsync(await archiveSource.arrayBuffer())
        : await JSZip.loadAsync(archiveSource);
  return diagnoseWoamodPackageInternal(
    zip,
    spawnDiag.modId,
    spawnDiag.modName,
    spawnDiag.totalRules,
    spawnDiag.standaloneSpawnCount,
    expectedProject
  );
}

export async function verifyExportedWoamodArchive(
  archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
  expectedProject?: ModProject
): Promise<WoamodSpawnArchiveDiagnostics> {
  const diag = await diagnoseWoamodSpawnArchive(archiveSource, expectedProject);
  const allErrors = [...diag.errors, ...(diag.packageDiagnostics?.errors ?? [])];
  if (allErrors.length > 0 || !diag.valid || (diag.packageDiagnostics && !diag.packageDiagnostics.valid)) {
    throw new Error(
      `Exported .woamod verification failed: ${Array.from(new Set(allErrors)).join(' | ')}`
    );
  }
  return diag;
}


export async function buildModProjectAsync(
  project: ModProject,
  targetPlatform: TargetPlatform,
  allProjects: ModProject[] = [project]
): Promise<BuildReport> {
  const { report } = await runBuildPipeline(project, targetPlatform, allProjects);
  return report;
}

export async function exportModArchiveBlob(
  project: ModProject,
  targetPlatform: TargetPlatform,
  options?: {
    allProjects?: ModProject[];
    confirmWarnings?: boolean;
  }
): Promise<{ blob: Blob; filename: string; report: BuildReport }> {
  const { report, blob } = await runBuildPipeline(
    project,
    targetPlatform,
    options?.allProjects ?? [project]
  );

  if (!report.success || !blob || (report.validationReport?.errorCount ?? 0) > 0) {
    throw new ExportBlockedError(report);
  }

  if (
    (report.validationReport?.warningCount ?? 0) > 0 &&
    !options?.confirmWarnings
  ) {
    throw new ExportWarningsConfirmationError(report);
  }

  return {
    blob,
    filename: report.packageFileName,
    report,
  };
}

export async function generateUniqueExportFilename(
  baseFilename: string,
  existsFn: (candidate: string) => Promise<boolean> | boolean
): Promise<string> {
  const clean = baseFilename.trim() || 'world-of-adventure-mod.woamod';
  if (!(await existsFn(clean))) {
    return clean;
  }
  const dotIdx = clean.lastIndexOf('.');
  const stem = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  const ext = dotIdx > 0 ? clean.slice(dotIdx) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!(await existsFn(candidate))) {
      return candidate;
    }
  }
  return `${stem}-${Date.now()}${ext}`;
}

export async function saveExportedPackage(
  blob: Blob,
  filename: string,
  options?: {
    promptSaveDialog?: boolean;
    subdir?: 'Exports' | 'Backups' | 'Projects' | 'Assets' | 'Settings' | 'Templates';
    conflictResolution?: 'ask' | 'replace' | 'rename';
  }
): Promise<SaveExportResult> {
  return getPlatformAdapter().saveExportFile({
    fileName: filename,
    blob,
    mimeType: blob.type || 'application/octet-stream',
    promptSaveDialog: options?.promptSaveDialog,
    subdir: options?.subdir,
    conflictResolution: options?.conflictResolution,
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const adapter = getPlatformAdapter();
  if (adapter.platform !== 'web') {
    void adapter
      .saveExportFile({
        fileName: filename,
        blob,
        mimeType: blob.type || 'application/octet-stream',
        promptSaveDialog: adapter.platform === 'android' ? true : false,
      })
      .catch(() => {
        // Error already reported via AndroidAccessManager banner
      });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateBackupRecord(record: ProjectBackupRecord): void {
  if (
    !record ||
    typeof record !== 'object' ||
    !record.project ||
    !record.project.manifest ||
    !Array.isArray(record.project.files) ||
    !Array.isArray(record.project.assets)
  ) {
    throw new Error(t('builder.errInvalidJsonImport'));
  }
  const safeModId = sanitizeSafeModId(record.project.manifest.modId);
  if (!record.project.manifest.name?.trim() || !record.project.manifest.version?.trim()) {
    throw new Error(t('builder.errInvalidJsonImport'));
  }
  if (!safeModId) {
    throw new Error(t('builder.errInvalidJsonImport'));
  }
  sanitizeManifestEntryPoint(record.project.manifest.entryPoint);
}

export async function parseBackupRecordFile(file: File): Promise<ProjectBackupRecord> {
  assertSafeFileSize(file.size, MAX_JSON_IMPORT_BYTES, `Backup file "${file.name}"`);
  const text = await file.text();
  const parsed = safeJsonParse<Partial<ProjectBackupRecord>>(text);

  if (
    !parsed ||
    !parsed.project?.manifest ||
    !Array.isArray(parsed.project.files) ||
    !Array.isArray(parsed.project.assets)
  ) {
    throw new Error(t('builder.errInvalidJsonImport'));
  }

  const safeModId = sanitizeSafeModId(parsed.project.manifest.modId);
  const restoredProject: ModProject = syncContentFilesInProject(
    {
      ...parsed.project,
      id: safeModId,
      manifest: {
        ...parsed.project.manifest,
        modId: safeModId,
        entryPoint: sanitizeManifestEntryPoint(parsed.project.manifest.entryPoint),
      },
      lastOpenedAt: new Date().toISOString(),
    },
    resolveProjectContents(parsed.project)
  );

  const normalizedRecord: ProjectBackupRecord = {
    id:
      typeof parsed.id === 'string' && parsed.id.trim()
        ? parsed.id.trim()
        : `backup_restore_${Date.now()}`,
    modId: restoredProject.manifest.modId,
    modName:
      typeof parsed.modName === 'string' && parsed.modName.trim()
        ? parsed.modName.trim()
        : restoredProject.manifest.name,
    version:
      typeof parsed.version === 'string' && parsed.version.trim()
        ? parsed.version.trim()
        : restoredProject.manifest.version,
    label:
      typeof parsed.label === 'string' && parsed.label.trim()
        ? parsed.label.trim()
        : file.name,
    createdAt:
      typeof parsed.createdAt === 'string' && parsed.createdAt.trim()
        ? parsed.createdAt.trim()
        : new Date().toISOString(),
    reason: parsed.reason === 'pre-build' ? 'pre-build' : 'manual',
    sizeBytes:
      typeof parsed.sizeBytes === 'number' && parsed.sizeBytes >= 0
        ? parsed.sizeBytes
        : file.size,
    project: restoredProject,
  };

  validateBackupRecord(normalizedRecord);
  return normalizedRecord;
}

export function formatProjectZipFilename(modName: string, modId: string): string {
  const cleaned = modName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = cleaned || modId.replace(/[^a-zA-Z0-9._-]+/g, '-') || 'world-of-adventure-project';
  return `${base}.woaproj.zip`;
}

export async function exportWorkspaceProjectZip(project: ModProject): Promise<Blob> {
  const zip = new JSZip();
  const resolved = syncContentFilesInProject(project, resolveProjectContents(project));
  const blobManifest: Record<string, { path: string; mimeType: string }> = {};

  for (const asset of resolved.assets) {
    if (asset.blobKey) {
      const rec = await getAssetBlobRecord(asset.blobKey);
      if (rec) {
        const archiveBlobPath = `.woa-blobs/${asset.id}`;
        zip.file(archiveBlobPath, rec.data);
        blobManifest[asset.id] = {
          path: archiveBlobPath,
          mimeType: rec.mimeType,
        };
      }
    }
  }

  zip.file(
    'woa-project.json',
    JSON.stringify(
      {
        woaFormat: 'woa.project.v1',
        exportedAt: new Date().toISOString(),
        project: resolved,
        blobManifest,
      },
      null,
      2
    )
  );

  for (const file of resolved.files) {
    if (file.type !== 'folder' && typeof file.content === 'string') {
      zip.file(file.path, file.content);
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export async function importModFromFile(file: File): Promise<ModProject> {
  if (file.name.toLowerCase().endsWith('.json')) {
    assertSafeFileSize(file.size, MAX_JSON_IMPORT_BYTES, `JSON file "${file.name}"`);
    const text = await file.text();
    const parsed = safeJsonParse<
      Partial<ModManifest> & Partial<ModProject> & Partial<ProjectBackupRecord>
    >(text);

    if (parsed.project?.manifest && parsed.project?.files) {
      const safeModId = sanitizeSafeModId(parsed.project.manifest.modId);
      const restored: ModProject = {
        ...parsed.project,
        id: safeModId,
        manifest: {
          ...parsed.project.manifest,
          modId: safeModId,
          entryPoint: sanitizeManifestEntryPoint(parsed.project.manifest.entryPoint),
        },
        lastOpenedAt: new Date().toISOString(),
      };
      return syncContentFilesInProject(restored, resolveProjectContents(restored));
    }

    if (parsed.manifest && parsed.files && parsed.assets) {
      const safeModId = sanitizeSafeModId(parsed.manifest.modId);
      const hydrated = {
        ...parsed,
        id: safeModId,
        manifest: {
          ...parsed.manifest,
          modId: safeModId,
          entryPoint: sanitizeManifestEntryPoint(parsed.manifest.entryPoint),
        },
        lastOpenedAt: new Date().toISOString(),
      } as ModProject;
      return {
        ...hydrated,
        contents: resolveProjectContents(hydrated),
      };
    }
    if (parsed.modId && parsed.name) {
      const safeModId = sanitizeSafeModId(parsed.modId);
      const localized = (
        parsed as {
          localized?: { name?: LocalizedTextMap; description?: LocalizedTextMap };
        }
      ).localized;
      const mergedName = mergeLocalizedField(
        parsed.name,
        parsed.translations?.name ?? localized?.name
      );
      const mergedDesc = mergeLocalizedField(
        parsed.description ?? '',
        parsed.translations?.description ?? localized?.description
      );
      const parsedVer = parseSupportedGameVersionInput(parsed.supportedGameVersion);
      const jsonManifestNorm = normalizeModManifest(parsed as Record<string, unknown>, {
        mode: 'import',
        maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
      });
      const importedProj = createModProject({
        modId: safeModId,
        name: mergedName.value,
        nameAr: mergedName.translations?.ar,
        version: parsed.version || '0.1.0',
        author: parsed.author || 'Imported Author',
        description: mergedDesc.value,
        descriptionAr: mergedDesc.translations?.ar,
        supportedGameVersion: parsedVer.supportedGameVersion || DEFAULT_GAME_VERSION,
        ...(parsed.minGameVersion || parsedVer.minGameVersion
          ? { minGameVersion: parsed.minGameVersion || parsedVer.minGameVersion }
          : {}),
        ...(parsed.maxGameVersion || parsedVer.maxGameVersion
          ? { maxGameVersion: parsed.maxGameVersion || parsedVer.maxGameVersion }
          : {}),
        ...(jsonManifestNorm.minModApi?.resolvedVersion !== undefined
          ? { minModApiVersion: jsonManifestNorm.minModApi.resolvedVersion }
          : {}),
        ...(parsed.requiredCapabilities?.length
          ? { requiredCapabilities: parsed.requiredCapabilities }
          : {}),
        categories: parsed.categories?.length ? parsed.categories : ['Items'],
      });
      if (jsonManifestNorm.modApi.resolvedVersion !== undefined) {
        importedProj.manifest.modApiVersion = jsonManifestNorm.modApi.resolvedVersion;
      } else if ('modApiVersion' in parsed && parsed.modApiVersion !== undefined) {
        importedProj.manifest.modApiVersion = (
          parsed as unknown as Record<string, unknown>
        ).modApiVersion as number;
      } else {
        delete (importedProj.manifest as Partial<ModManifest>).modApiVersion;
      }
      if (!parsed.maxGameVersion && !parsedVer.maxGameVersion) {
        delete importedProj.manifest.maxGameVersion;
      }
      if (!parsed.minGameVersion && !parsedVer.minGameVersion) {
        delete importedProj.manifest.minGameVersion;
      }
      return importedProj;
    }
    throw new Error(t('builder.errInvalidJsonImport'));
  }

  // .woaproj.zip / .woamod / .zip archive
  assertSafeFileSize(file.size, MAX_ARCHIVE_BYTES, `Mod archive "${file.name}"`);
  const zip = await JSZip.loadAsync(file);
  const isWoamodArchive = file.name.toLowerCase().endsWith('.woamod');
  const projectBundleEntry = !isWoamodArchive ? zip.file('woa-project.json') : null;
  if (projectBundleEntry) {
    validateZipArchiveLimits(zip, file.size);
    const bundleJson = await readZipEntryTextBounded(projectBundleEntry);
    const rawBundle = safeJsonParse<{
      project?: ModProject;
      blobManifest?: Record<string, { path: string; mimeType: string }>;
    }>(bundleJson);
    if (!rawBundle.project?.manifest) {
      throw new Error(t('builder.errMissingBundleManifest'));
    }
    const restoredProject = rawBundle.project;
    const safeModId = sanitizeSafeModId(restoredProject.manifest.modId);
    restoredProject.manifest.modId = safeModId;
    restoredProject.manifest.entryPoint = sanitizeManifestEntryPoint(
      restoredProject.manifest.entryPoint
    );

    for (const [assetId, meta] of Object.entries(rawBundle.blobManifest ?? {})) {
      if (!meta?.path) continue;
      const safeBlobArchivePath = assertSafeArchiveEntryPath(meta.path);
      const blobEntry = zip.file(safeBlobArchivePath);
      if (blobEntry) {
        const buf = await readZipEntryBufferBounded(blobEntry);
        const asset = restoredProject.assets.find((a) => a.id === assetId);
        const safeAssetId = assetId.replace(/[^a-zA-Z0-9._-]+/g, '_');
        const blobKey = `${safeModId}/${safeAssetId}`;
        await saveAssetBlob(blobKey, buf, meta.mimeType);
        if (asset) asset.blobKey = blobKey;
      }
    }
    const hydrated: ModProject = {
      ...restoredProject,
      id: safeModId,
      lastOpenedAt: new Date().toISOString(),
    };
    return syncContentFilesInProject(hydrated, resolveProjectContents(hydrated));
  }

  // Runtime .woamod / standard mod archive: enforce strict data-driven package security
  assertSafeWoamodPackageLimits(zip, file.size);

  const manifestEntry = zip.file('mod.manifest.json') ?? zip.file('mod.json');
  if (!manifestEntry) {
    throw new Error(t('builder.errArchiveMissingManifest'));
  }

  const manifestRaw = await readZipEntryTextBounded(manifestEntry);
  const rawManifest = safeJsonParse<
    ModManifest & {
      schemaVersion?: unknown;
      localized?: { name?: LocalizedTextMap; description?: LocalizedTextMap };
      compatibility?: { requiresNativeCode?: boolean };
    }
  >(manifestRaw);
  if (rawManifest.compatibility?.requiresNativeCode === true) {
    throw new Error(
      'Security violation detected. Native code execution is not permitted inside data-driven .woamod mods.'
    );
  }
  if (
    rawManifest.schemaVersion !== undefined &&
    !isSupportedContentSchemaVersion(rawManifest.schemaVersion)
  ) {
    throw new Error(
      `Unsupported mod schemaVersion "${String(rawManifest.schemaVersion)}" (supported: v1, v2).`
    );
  }
  if (
    rawManifest.packageFormatVersion !== undefined &&
    !isSupportedContentSchemaVersion(rawManifest.packageFormatVersion)
  ) {
    throw new Error(
      `Unsupported packageFormatVersion "${String(rawManifest.packageFormatVersion)}" (supported: v1, v2).`
    );
  }

  const safeModId = sanitizeSafeModId(rawManifest.modId);
  const mergedName = mergeLocalizedField(
    rawManifest.name,
    rawManifest.translations?.name ?? rawManifest.localized?.name
  );
  const mergedDesc = mergeLocalizedField(
    rawManifest.description || '',
    rawManifest.translations?.description ?? rawManifest.localized?.description
  );
  const manifestTranslations =
    mergedName.translations || mergedDesc.translations
      ? {
          ...(mergedName.translations ? { name: mergedName.translations } : {}),
          ...(mergedDesc.translations ? { description: mergedDesc.translations } : {}),
        }
      : undefined;

  const parsedGameVerObj = parseSupportedGameVersionInput(rawManifest.supportedGameVersion);
  const importedGameVersion = parsedGameVerObj.supportedGameVersion;
  const importedMinGameVersion =
    (typeof rawManifest.minimumGameVersion === 'string' && rawManifest.minimumGameVersion.trim()) ||
    (typeof rawManifest.minGameVersion === 'string' && rawManifest.minGameVersion.trim()) ||
    parsedGameVerObj.minGameVersion ||
    MIN_SUPPORTED_GAME_VERSION;
  const importedMaxGameVersion =
    (typeof rawManifest.maximumGameVersion === 'string' && rawManifest.maximumGameVersion.trim()
      ? rawManifest.maximumGameVersion.trim()
      : undefined) ??
    (typeof rawManifest.maxGameVersion === 'string' && rawManifest.maxGameVersion.trim()
      ? rawManifest.maxGameVersion.trim()
      : undefined) ??
    parsedGameVerObj.maxGameVersion;
  const importedNorm = normalizeModManifest(rawManifest as unknown as Record<string, unknown>, {
    mode: 'import',
    maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
  });
  const importedMinModApiVersion =
    importedNorm.minModApi?.resolvedVersion !== undefined
      ? importedNorm.minModApi.resolvedVersion
      : 'minModApiVersion' in rawManifest && rawManifest.minModApiVersion !== undefined
        ? (rawManifest.minModApiVersion as unknown as number)
        : undefined;
  const importedRequiredCapabilities = Array.isArray(rawManifest.requiredCapabilities)
    ? rawManifest.requiredCapabilities
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim())
    : undefined;
  const resolvedPackageFormat =
    parseSchemaVersionNumber(rawManifest.packageFormatVersion) ??
    parseSchemaVersionNumber(rawManifest.schemaVersion) ??
    WOA_COMPATIBLE_PACKAGE_FORMATS[0];

  const KNOWN_IMPORTED_MANIFEST_KEYS = new Set([
    '$schema',
    'schemaVersion',
    'packageFormatVersion',
    'compatiblePackageFormats',
    'modApiSchema',
    'modApiVersion',
    'minModApiVersion',
    'requiredCapabilities',
    'modCreatorVersion',
    'gameVersion',
    'currentGameVersion',
    'minSupportedGameVersion',
    'supportedGameVersions',
    'modId',
    'name',
    'version',
    'author',
    'description',
    'localized',
    'translations',
    'supportedGameVersion',
    'targetGameVersion',
    'minGameVersion',
    'maxGameVersion',
    'minimumGameVersion',
    'maximumGameVersion',
    'minimumSupportedGameVersion',
    'maximumSupportedGameVersion',
    'maxGameVersionExclusive',
    'compatibilityRange',
    'buildMetadata',
    'gameVersionSource',
    'categories',
    'entryPoint',
    'templateId',
    'changelog',
    'targetPlatforms',
    'buildTarget',
    'dependencies',
    'loadOrder',
    'compatibility',
    'directories',
    'registries',
    'content',
    'assets',
    'events',
    'spawns',
    'recordType',
    'role',
    'hubMetadata',
    'stripDevDebugOnExport',
    'devMode',
    'localization',
    'stats',
    'builtAt',
    'createdAt',
    'updatedAt',
    'extensions',
  ]);
  const manifestExt: Record<string, unknown> =
    (rawManifest as unknown as Record<string, unknown>).extensions &&
    typeof (rawManifest as unknown as Record<string, unknown>).extensions === 'object' &&
    !Array.isArray((rawManifest as unknown as Record<string, unknown>).extensions)
      ? {
          ...(stripPrototypePollution(
            (rawManifest as unknown as Record<string, unknown>).extensions
          ) as Record<string, unknown>),
        }
      : {};
  for (const [k, v] of Object.entries(rawManifest as unknown as Record<string, unknown>)) {
    if (
      KNOWN_IMPORTED_MANIFEST_KEYS.has(k) ||
      k === '__proto__' ||
      k === 'constructor' ||
      k === 'prototype'
    ) {
      continue;
    }
    manifestExt[k] = stripPrototypePollution(v);
  }

  const resolvedImportedModApiVersion =
    importedNorm.modApi.resolvedVersion !== undefined
      ? importedNorm.modApi.resolvedVersion
      : 'modApiVersion' in rawManifest && rawManifest.modApiVersion !== undefined
        ? (rawManifest.modApiVersion as unknown as number)
        : undefined;

  const manifest: ModManifest = {
    modId: safeModId,
    name: mergedName.value,
    version: rawManifest.version || '0.1.0',
    author: rawManifest.author || 'Imported Author',
    description: mergedDesc.value,
    ...(manifestTranslations ? { translations: manifestTranslations } : {}),
    supportedGameVersion: importedGameVersion,
    minGameVersion: importedMinGameVersion,
    ...(importedMaxGameVersion ? { maxGameVersion: importedMaxGameVersion } : {}),
    ...(resolvedImportedModApiVersion !== undefined
      ? { modApiVersion: resolvedImportedModApiVersion }
      : {}),
    ...(importedMinModApiVersion !== undefined
      ? { minModApiVersion: importedMinModApiVersion }
      : {}),
    ...(importedRequiredCapabilities && importedRequiredCapabilities.length > 0
      ? { requiredCapabilities: importedRequiredCapabilities }
      : {}),
    packageFormatVersion: resolvedPackageFormat,
    categories: rawManifest.categories?.length ? rawManifest.categories : ['Items'],
    entryPoint: sanitizeManifestEntryPoint(rawManifest.entryPoint),
    ...(rawManifest.templateId ? { templateId: rawManifest.templateId } : {}),
    targetPlatforms: rawManifest.targetPlatforms?.length
      ? rawManifest.targetPlatforms
      : ['universal', 'windows', 'android'],
    dependencies: rawManifest.dependencies ?? [],
    loadOrder: rawManifest.loadOrder ?? {
      priority: 100,
      loadAfter: ['woa.core'],
      loadBefore: [],
    },
    ...(rawManifest.hubMetadata ? { hubMetadata: rawManifest.hubMetadata } : {}),
    ...(rawManifest.stripDevDebugOnExport !== undefined
      ? { stripDevDebugOnExport: rawManifest.stripDevDebugOnExport }
      : {}),
    ...(Object.keys(manifestExt).length > 0 ? { extensions: manifestExt } : {}),
    changelog: rawManifest.changelog ?? [],
    createdAt: rawManifest.createdAt || new Date().toISOString(),
    updatedAt: rawManifest.updatedAt || new Date().toISOString(),
  } as ModManifest;

  // Load authoritative data/assets.json metadata when present (graceful fallback for legacy v1/v2)
  const assetMetaByPath = new Map<string, WoamodAssetManifestEntry>();
  const assetsManifestEntry = zip.file('data/assets.json');
  if (assetsManifestEntry) {
    try {
      const rawAssetsJson = await readZipEntryTextBounded(assetsManifestEntry);
      const parsedAssetsManifest = safeJsonParse<Partial<WoamodAssetManifestFile>>(rawAssetsJson);
      if (Array.isArray(parsedAssetsManifest.assets)) {
        for (const item of parsedAssetsManifest.assets) {
          if (item && typeof item.path === 'string') {
            assetMetaByPath.set(item.path, item);
            if (typeof item.originalPath === 'string' && !assetMetaByPath.has(item.originalPath)) {
              assetMetaByPath.set(item.originalPath, item);
            }
          }
        }
      }
    } catch (err) {
      throw new Error(
        `Invalid data/assets.json inside mod archive: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const now = new Date().toISOString();
  const files: ModFileNode[] = [];
  const assets: ModAsset[] = [];

  const entries = Object.values(zip.files);
  for (const entry of entries) {
    const cleanPath = entry.name.replace(/\/$/, '');
    if (!cleanPath || cleanPath === 'build-metadata.json') continue;
    if (analyzeArchivePath(cleanPath)) continue;

    const parts = cleanPath.split('/');
    const name = parts[parts.length - 1];
    const parentPath = parts.length > 1 ? parts.slice(0, -1).join('/') : null;

    if (entry.dir) {
      files.push({
        id: `dir_${cleanPath}`,
        name,
        path: cleanPath,
        parentPath,
        type: 'folder',
        updatedAt: now,
      });
      continue;
    }

    const spec = getAssetFormatSpec(name);
    if (cleanPath.startsWith('assets/')) {
      if (!spec) {
        continue;
      }
      const expectedDirCat = getExpectedAssetCategoryForPath(cleanPath);
      if (expectedDirCat && expectedDirCat !== spec.category) {
        throw new Error(
          `Incompatible asset (${cleanPath}): wrong_category — ${spec.formatLabel} files (${spec.category}) must reside under ${spec.targetDirectory}/.`
        );
      }
    }

    if (spec) {
      const manifestAsset = assetMetaByPath.get(cleanPath);

      if (spec.ext === 'woa3d') {
        if (!cleanPath.toLowerCase().startsWith('assets/models/')) {
          throw new Error(
            `Incompatible asset (${cleanPath}): wrong_category — WOA3D 3D models must reside under assets/models/.`
          );
        }
        const content = await readZipEntryTextBounded(entry);
        const contentBytes = new TextEncoder().encode(content);
        if (manifestAsset?.hash) {
          const actualHash = await computeSha256Hex(contentBytes);
          if (actualHash !== manifestAsset.hash.trim().toLowerCase()) {
            throw new Error(
              `Asset integrity verification failed for "${cleanPath}" (SHA-256 mismatch).`
            );
          }
        }
        const parsedWoa3d = parseAndValidateWoa3dContent(content);
        const assetId =
          manifestAsset?.id || parsedWoa3d.id || `asset_import_${assets.length + 1}`;
        const normalizedModCat: AssetModCategory =
          normalizeAssetModCategory(manifestAsset?.modCategory) ?? parsedWoa3d.modCategory;
        const normalizedContentType =
          normalizeCanonicalContentType(manifestAsset?.contentType) ??
          normalizeCanonicalContentType(parsedWoa3d.contentType) ??
          normalizeCanonicalContentType(normalizedModCat);
        const supportedContentReferences =
          manifestAsset?.supportedContentReferences?.length
            ? manifestAsset.supportedContentReferences
            : parsedWoa3d.supportedContentReferences;
        assets.push({
          id: assetId,
          name:
            manifestAsset?.name ||
            parsedWoa3d.name ||
            name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
          path: cleanPath,
          type: '3d-model',
          ...(normalizedContentType ? { contentType: normalizedContentType } : {}),
          ...(supportedContentReferences?.length ? { supportedContentReferences } : {}),
          modCategory: normalizedModCat,
          preset: manifestAsset?.preset ?? parsedWoa3d.preset,
          originalFileName: manifestAsset?.originalFileName ?? name,
          isImported: manifestAsset?.isImported ?? false,
          format: spec.formatLabel,
          sizeBytes: contentBytes.byteLength,
          sha256: manifestAsset?.hash ?? (await computeSha256Hex(contentBytes)),
          triangleEstimate: manifestAsset?.triangleEstimate ?? parsedWoa3d.triangleEstimate,
          pivotMode: manifestAsset?.pivotMode ?? parsedWoa3d.pivotMode,
          collision: manifestAsset?.collision ?? parsedWoa3d.collision,
          transform: manifestAsset?.transform ?? parsedWoa3d.transform,
          material: manifestAsset?.material ?? parsedWoa3d.material,
          ...(manifestAsset?.materials ?? parsedWoa3d.materials
            ? { materials: manifestAsset?.materials ?? parsedWoa3d.materials }
            : {}),
          ...(manifestAsset?.textures ?? parsedWoa3d.textures
            ? { textures: manifestAsset?.textures ?? parsedWoa3d.textures }
            : {}),
          ...(manifestAsset?.animations ?? parsedWoa3d.animations
            ? { animations: manifestAsset?.animations ?? parsedWoa3d.animations }
            : {}),
          ...(manifestAsset?.lod ?? parsedWoa3d.lod
            ? { lod: manifestAsset?.lod ?? parsedWoa3d.lod }
            : {}),
          ...(manifestAsset?.physics ?? parsedWoa3d.physics
            ? { physics: manifestAsset?.physics ?? parsedWoa3d.physics }
            : {}),
          ...(manifestAsset?.sceneState ?? parsedWoa3d.sceneState
            ? { sceneState: manifestAsset?.sceneState ?? parsedWoa3d.sceneState }
            : {}),
          ...(manifestAsset?.locked !== undefined || parsedWoa3d.locked !== undefined
            ? { locked: manifestAsset?.locked ?? parsedWoa3d.locked }
            : {}),
          ...(manifestAsset?.hidden !== undefined || parsedWoa3d.hidden !== undefined
            ? { hidden: manifestAsset?.hidden ?? parsedWoa3d.hidden }
            : {}),
          ...(manifestAsset?.collection ?? parsedWoa3d.collection
            ? { collection: manifestAsset?.collection ?? parsedWoa3d.collection }
            : {}),
          ...(manifestAsset?.extensions ?? parsedWoa3d.extensions
            ? { extensions: manifestAsset?.extensions ?? parsedWoa3d.extensions }
            : {}),
          metadata: {
            source: 'package-import',
            imported: true,
            ...(parsedWoa3d.metadata ?? {}),
            ...(manifestAsset?.metadata ?? {}),
          },
          createdAt: manifestAsset?.createdAt ?? now,
          ...(manifestAsset?.updatedAt ? { updatedAt: manifestAsset.updatedAt } : {}),
        });

        files.push({
          id: `file_${cleanPath}`,
          name,
          path: cleanPath,
          parentPath,
          type: spec.nodeType,
          content,
          assetId,
          updatedAt: now,
        });
        continue;
      }

      const buf = await readZipEntryBufferBounded(entry);
      if (buf.byteLength === 0) {
        throw new Error(`Asset "${cleanPath}" inside mod archive is empty (0 bytes).`);
      }
      const actualHash = await computeSha256Hex(buf);
      if (manifestAsset?.hash && actualHash !== manifestAsset.hash.trim().toLowerCase()) {
        throw new Error(
          `Asset integrity verification failed for "${cleanPath}" (SHA-256 mismatch).`
        );
      }

      const assetId =
        manifestAsset?.id || `asset_pkg_${assets.length + 1}_${Date.now().toString().slice(-4)}`;
      const safeAssetId = assetId.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const blobKey = `${safeModId}/${safeAssetId}`;
      const mimeType = manifestAsset?.mimeType || spec.defaultMime;
      await saveAssetBlob(blobKey, buf, mimeType);

      let dimensions: ModAsset['dimensions'] = manifestAsset?.dimensions;
      let triangleEstimate = manifestAsset?.triangleEstimate ?? 0;
      let extractedMaterials: ModAsset['extractedMaterials'] = manifestAsset?.extractedMaterials;
      let resolution: ModAsset['resolution'] = manifestAsset?.resolution;
      let durationSeconds: number | undefined = manifestAsset?.durationSeconds;
      let extractedDeps: string[] | undefined = manifestAsset?.dependencies;

      if (spec.ext === 'glb' && (!extractedDeps || extractedDeps.length === 0)) {
        const baseDir = cleanPath.includes('/') ? cleanPath.split('/').slice(0, -1).join('/') : '';
        const glbInspect = inspectGlbBinary(buf, cleanPath);
        if (glbInspect.dependencies.length > 0) {
          extractedDeps = glbInspect.dependencies.map((d) =>
            d.startsWith('assets/') ? d : normalizeRelativeAssetPath(baseDir, d)
          );
        }
      }

      if (spec.category === '3d-model' && (!dimensions || triangleEstimate === 0)) {
        try {
          const stats = await inspect3DBuffer(buf, spec.ext);
          dimensions = dimensions ?? stats.dimensions;
          triangleEstimate = triangleEstimate || stats.triangleEstimate;
          extractedMaterials = extractedMaterials ?? stats.materials;
        } catch {
          // fallback
        }
      } else if (spec.category === 'texture' && !resolution) {
        resolution = await inspectImageBlob(new Blob([buf], { type: mimeType }));
      } else if (spec.category === 'audio' && durationSeconds === undefined) {
        durationSeconds = await inspectAudioBlob(new Blob([buf], { type: mimeType }));
      }

      const importedBinaryModCat = normalizeAssetModCategory(manifestAsset?.modCategory);
      const importedBinaryContentType = normalizeCanonicalContentType(manifestAsset?.contentType);
      assets.push({
        id: assetId,
        name: manifestAsset?.name || name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
        path: cleanPath,
        type: manifestAsset?.type ?? spec.category,
        ...(importedBinaryContentType ? { contentType: importedBinaryContentType } : {}),
        ...(importedBinaryModCat ? { modCategory: importedBinaryModCat } : {}),
        ...(manifestAsset?.supportedContentReferences?.length
          ? { supportedContentReferences: manifestAsset.supportedContentReferences }
          : {}),
        blobKey,
        mimeType,
        originalFileName: manifestAsset?.originalFileName ?? name,
        isImported: manifestAsset?.isImported ?? true,
        format: manifestAsset?.format ?? spec.formatLabel,
        sizeBytes: buf.byteLength,
        sha256: manifestAsset?.hash ?? actualHash,
        ...(extractedDeps?.length ? { dependencies: extractedDeps } : {}),
        triangleEstimate,
        dimensions,
        resolution,
        durationSeconds,
        extractedMaterials,
        ...(manifestAsset?.pivotMode ? { pivotMode: manifestAsset.pivotMode } : {}),
        ...(manifestAsset?.collision ? { collision: manifestAsset.collision } : {}),
        transform: manifestAsset?.transform ?? {
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        material: manifestAsset?.material ?? {
          color: extractedMaterials?.[0]?.color ?? '#64748B',
          accentColor: '#3B82F6',
          roughness: 0.4,
          metalness: 0.4,
          emissiveIntensity: 0.25,
          wireframe: false,
        },
        ...(manifestAsset?.materials?.length ? { materials: manifestAsset.materials } : {}),
        ...(manifestAsset?.textures?.length ? { textures: manifestAsset.textures } : {}),
        ...(manifestAsset?.animations?.length ? { animations: manifestAsset.animations } : {}),
        ...(manifestAsset?.lod ? { lod: manifestAsset.lod } : {}),
        ...(manifestAsset?.physics ? { physics: manifestAsset.physics } : {}),
        ...(manifestAsset?.sceneState ? { sceneState: manifestAsset.sceneState } : {}),
        ...(manifestAsset?.locked !== undefined ? { locked: manifestAsset.locked } : {}),
        ...(manifestAsset?.hidden !== undefined ? { hidden: manifestAsset.hidden } : {}),
        ...(manifestAsset?.collection ? { collection: manifestAsset.collection } : {}),
        ...(manifestAsset?.extensions ? { extensions: manifestAsset.extensions } : {}),
        metadata: {
          source: 'package-import',
          localCopyStored: true,
          ...(manifestAsset?.metadata ?? {}),
        },
        createdAt: manifestAsset?.createdAt ?? now,
        ...(manifestAsset?.updatedAt ? { updatedAt: manifestAsset.updatedAt } : {}),
      });

      files.push({
        id: `file_${cleanPath}`,
        name,
        path: cleanPath,
        parentPath,
        type: spec.nodeType,
        assetId,
        updatedAt: now,
      });
      continue;
    }

    const content = await readZipEntryTextBounded(entry);
    let nodeType: ModFileNode['type'] = 'data';

    if (cleanPath === 'mod.manifest.json' || cleanPath === 'mod.json') {
      nodeType = 'manifest';
    } else if (name.endsWith('.ts') || name.endsWith('.js')) {
      nodeType = 'script';
    } else if (name.endsWith('.md') || name.endsWith('.txt')) {
      nodeType = 'doc';
    }

    files.push({
      id: `file_${cleanPath}`,
      name,
      path: cleanPath,
      parentPath,
      type: nodeType,
      content,
      updatedAt: now,
    });
  }

  // Ensure workspace mod.manifest.json exists when importing a runtime .woamod containing mod.json,
  // and keep upgraded legacy manifest files in sync with normalized integer modApiVersion.
  if (
    importedNorm.modApi.resolution === 'legacy_semver_upgraded' ||
    importedNorm.modApi.resolution === 'legacy_missing_default'
  ) {
    for (const fileNode of files) {
      if ((fileNode.path === 'mod.manifest.json' || fileNode.path === 'mod.json') && fileNode.content) {
        try {
          const parsedNode = JSON.parse(fileNode.content) as Record<string, unknown>;
          parsedNode.modApiVersion = manifest.modApiVersion;
          if (manifest.minModApiVersion !== undefined) {
            parsedNode.minModApiVersion = manifest.minModApiVersion;
          }
          fileNode.content = JSON.stringify(parsedNode, null, 2);
        } catch {
          // ignore
        }
      }
    }
  }
  if (!files.some((f) => f.path === 'mod.manifest.json')) {
    files.push({
      id: 'file_manifest',
      name: 'mod.manifest.json',
      path: 'mod.manifest.json',
      parentPath: null,
      type: 'manifest',
      content: serializeManifest(manifest),
      updatedAt: now,
    });
  }

  const importedProject: ModProject = {
    id: manifest.modId,
    manifest,
    files,
    assets,
    activeAssetId: assets[0]?.id ?? null,
    lastOpenedAt: now,
  };

  return {
    ...importedProject,
    contents: resolveProjectContents(importedProject),
  };
}
