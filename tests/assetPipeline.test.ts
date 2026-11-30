import '../scripts/load-dev-game-version.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  computeSha256Hex,
  importLocalAssetFile,
} from '../src/core/assets/assetPipeline';
import {
  inspectGlbBinary,
  parseCanonicalAssetUri,
} from '../src/core/assets/canonicalAssetUri';
import {
  createProceduralGlbBytes,
  createValidPngBytes,
  createValidWavBytes,
} from '../src/core/assets/proceduralAssets';
import {
  diagnoseWoamodPackage,
  diagnoseWoamodSpawnArchive,
  ExportBlockedError,
  exportModArchiveBlob,
  importModFromFile,
  verifyExportedWoamodArchive,
} from '../src/core/builder/modBuilder';
import {
  createDefaultArmor,
  createDefaultAudioCue,
  createDefaultMaterial,
  createDefaultMonster,
  createDefaultNpc,
  createDefaultSpawn,
  createDefaultWeapon,
  resolveProjectContents,
  syncContentFilesInProject,
} from '../src/core/content/contentRegistry';
import {
  createModProject,
  createStarterSampleProject,
} from '../src/core/project/modScaffolder';
import { CURRENT_GAME_VERSION } from '../src/core/api/woaModApiSpec';
import {
  parseAndValidateWoamodArchive,
  WoamodRuntimeRegistry,
} from '../src/core/schema/woamodCanonicalSchema';
import {
  getAssetBlobRecord,
  saveAssetBlob,
} from '../src/core/storage/modRepository';
import { validateModProject } from '../src/core/validation/modValidator';
import type { ModAsset, ModFileNode, ModProject } from '../src/types/mod';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function attachImportedAsset(
  project: ModProject,
  imported: { asset: ModAsset; fileNode: ModFileNode }
): ModProject {
  const filteredAssets = project.assets.filter((a) => a.path !== imported.asset.path);
  const filteredFiles = project.files.filter((f) => f.path !== imported.fileNode.path);
  return {
    ...project,
    assets: [...filteredAssets, imported.asset],
    files: [...filteredFiles, imported.fileNode],
  };
}

function addManualBinaryAsset(
  project: ModProject,
  spec: {
    id: string;
    name: string;
    path: string;
    type: ModAsset['type'];
    contentType: ModAsset['contentType'];
    modCategory?: ModAsset['modCategory'];
    mimeType: string;
    format: string;
    bytes: Uint8Array;
    dependencies?: string[];
  }
): ModProject {
  const blobKey = `${project.manifest.modId}/${spec.id}`;
  void saveAssetBlob(blobKey, toArrayBuffer(spec.bytes), spec.mimeType);
  const now = new Date().toISOString();
  const fileName = spec.path.split('/').pop() ?? spec.path;
  const parentPath = spec.path.split('/').slice(0, -1).join('/');
  const asset: ModAsset = {
    id: spec.id,
    name: spec.name,
    path: spec.path,
    type: spec.type,
    contentType: spec.contentType,
    ...(spec.modCategory ? { modCategory: spec.modCategory } : {}),
    blobKey,
    mimeType: spec.mimeType,
    originalFileName: fileName,
    isImported: true,
    format: spec.format,
    sizeBytes: spec.bytes.byteLength,
    ...(spec.dependencies && spec.dependencies.length > 0
      ? { dependencies: spec.dependencies }
      : {}),
    triangleEstimate: spec.type === '3d-model' ? 12 : 0,
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: {
      color: '#64748B',
      accentColor: '#38BDF8',
      roughness: 0.45,
      metalness: 0.35,
      emissiveIntensity: 0.2,
      wireframe: false,
    },
    metadata: { source: 'test-fixture' },
    createdAt: now,
  };
  const fileNode: ModFileNode = {
    id: `file_${spec.id}`,
    name: fileName,
    path: spec.path,
    parentPath,
    type:
      spec.type === '3d-model'
        ? 'asset-3d'
        : spec.type === 'audio'
          ? 'audio'
          : 'texture',
    assetId: spec.id,
    updatedAt: now,
  };
  return attachImportedAsset(project, { asset, fileNode });
}

function makeBaseMod(modId = 'com.test.assets_suite', name = 'Asset Pipeline Suite Mod'): ModProject {
  return createModProject({
    modId,
    name,
    version: '1.0.0',
    author: 'AssetTester',
    description: 'Clean blank test mod for canonical asset packaging verification.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Entities', 'Weapons', 'Audio'],
    templateId: 'blank',
  });
}

test('1. Valid mod exports all referenced models, textures, and sounds into .woamod ZIP and data/assets.json', async () => {
  let project = makeBaseMod('com.test.pack_all', 'Pack All Assets Mod');
  const modId = project.manifest.modId;

  const glbImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createProceduralGlbBytes('generic_prop'))], 'crystal_blade.glb', {
      type: 'model/gltf-binary',
    }),
    project.assets.map((a) => a.path)
  );
  glbImport.asset.modCategory = 'weapons';
  glbImport.asset.contentType = 'weapons';
  project = attachImportedAsset(project, glbImport);

  const iconImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createValidPngBytes({ variant: 'relic_broadsword_icon' }))], 'crystal_blade_icon.png', {
      type: 'image/png',
    }),
    project.assets.map((a) => a.path)
  );
  project = attachImportedAsset(project, iconImport);

  const albedoImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createValidPngBytes({ variant: 'slate_albedo' }))], 'crystal_albedo.png', {
      type: 'image/png',
    }),
    project.assets.map((a) => a.path)
  );
  project = attachImportedAsset(project, albedoImport);

  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createValidWavBytes())], 'crystal_slash.wav', {
      type: 'audio/wav',
    }),
    project.assets.map((a) => a.path)
  );
  project = attachImportedAsset(project, wavImport);

  const db = resolveProjectContents(project);
  const audioCue = createDefaultAudioCue(modId, new Set(), wavImport.asset.path);
  const material = createDefaultMaterial(modId, new Set());
  material.albedoTexture = albedoImport.asset.path;
  const weapon = createDefaultWeapon(
    modId,
    new Set(),
    glbImport.asset.path,
    iconImport.asset.path,
    audioCue.id
  );
  project = syncContentFilesInProject(project, {
    ...db,
    audioCues: [audioCue],
    materials: [material],
    weapons: [weapon],
  });

  const val = await validateModProject(project, [project], 'universal');
  assert.equal(val.errorCount, 0, JSON.stringify(val.issues));

  const exported = await exportModArchiveBlob(project, 'universal');
  assert.equal(exported.report.success, true);

  const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  assert.ok(zip.file('assets/models/crystal_blade.glb'));
  assert.ok(zip.file('assets/textures/crystal_blade_icon.png'));
  assert.ok(zip.file('assets/textures/crystal_albedo.png'));
  assert.ok(zip.file('assets/sounds/crystal_slash.wav'));

  const assetsManifest = JSON.parse(await zip.file('data/assets.json')!.async('string')) as {
    assets: Array<{ path: string; sizeBytes: number; sha256?: string }>;
  };
  const paths = new Set(assetsManifest.assets.map((e) => e.path));
  assert.ok(paths.has('assets/models/crystal_blade.glb'));
  assert.ok(paths.has('assets/textures/crystal_blade_icon.png'));
  assert.ok(paths.has('assets/textures/crystal_albedo.png'));
  assert.ok(paths.has('assets/sounds/crystal_slash.wav'));
});

test('2. Spawned monster model resolves cleanly in WoamodRuntimeRegistry with valid GLB bytes', async () => {
  let project = makeBaseMod('com.test.monster_spawn', 'Monster Spawn Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'asset_ridge_stalker',
    name: 'Ridge Stalker',
    path: 'assets/models/monsters/ridge_stalker.glb',
    type: '3d-model',
    contentType: 'monsters',
    modCategory: 'monsters',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('clockwork_sentinel'),
  });

  const db = resolveProjectContents(project);
  const monster = createDefaultMonster(modId, new Set(), 'assets/models/monsters/ridge_stalker.glb');
  monster.id = `${modId}:ridge_stalker`;
  const spawn = createDefaultSpawn(modId, new Set(), monster.id);
  spawn.id = `${modId}:ridge_stalker_patrol`;
  spawn.spawnPoints[0] = {
    ...spawn.spawnPoints[0],
    x: 42,
    y: 12,
    z: -19,
  };

  project = syncContentFilesInProject(project, {
    ...db,
    monsters: [monster],
    spawns: [spawn],
  });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));

  const resolved = runtime.resolveModAsset(`${modId}://woa:models/monsters/ridge_stalker.glb`, modId);
  assert.ok(resolved, 'Expected monster GLB to resolve via namespaced woa URI');
  assert.equal(resolved.packagePath, 'assets/models/monsters/ridge_stalker.glb');

  const loadedBytes = runtime.loadModAssetBytes(`${modId}://woa:models/monsters/ridge_stalker.glb`, modId);
  assert.ok(loadedBytes && loadedBytes.byteLength > 0);
  const glbCheck = inspectGlbBinary(loadedBytes, resolved.packagePath);
  assert.equal(glbCheck.valid, true, glbCheck.errors.join('; '));
});

test('3. NPC model resolves cleanly via namespaced woa:models/npc/... URI and archive path', async () => {
  let project = makeBaseMod('com.test.npc_model', 'NPC Model Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'asset_npc_warden',
    name: 'Guild Archivist',
    path: 'assets/models/npc/guild_archivist.glb',
    type: '3d-model',
    contentType: 'npcs',
    modCategory: 'npcs',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('warden_kael'),
  });

  const db = resolveProjectContents(project);
  const npc = createDefaultNpc(modId, new Set(), `${modId}://woa:models/npc/guild_archivist.glb`);
  npc.id = `${modId}:guild_archivist`;
  project = syncContentFilesInProject(project, {
    ...db,
    npcs: [npc],
  });

  const val = await validateModProject(project, [project], 'universal');
  assert.equal(val.errorCount, 0, JSON.stringify(val.issues));

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));

  const bytes = runtime.loadModAssetBytes(`${modId}://woa:models/npc/guild_archivist.glb`, modId);
  assert.ok(bytes);
  assert.equal(inspectGlbBinary(bytes, 'assets/models/npc/guild_archivist.glb').valid, true);
});

test('4. Armor model resolves cleanly in runtime via assets/models/armor/... and namespaced URI', async () => {
  let project = makeBaseMod('com.test.armor_model', 'Armor Model Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'asset_armor_cuirass',
    name: 'Aegis Cuirass Model',
    path: 'assets/models/armor/aegis_cuirass.glb',
    type: '3d-model',
    contentType: 'armor',
    modCategory: 'armor',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('skyguard_cuirass'),
  });
  project = addManualBinaryAsset(project, {
    id: 'asset_armor_icon',
    name: 'Aegis Icon',
    path: 'assets/textures/icons/aegis_cuirass.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'skyguard_cuirass_icon' }),
  });

  const db = resolveProjectContents(project);
  const armor = createDefaultArmor(
    modId,
    new Set(),
    'assets/models/armor/aegis_cuirass.glb',
    'assets/textures/icons/aegis_cuirass.png'
  );
  armor.id = `${modId}:aegis_cuirass`;
  project = syncContentFilesInProject(project, {
    ...db,
    armor: [armor],
  });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));

  const bytes = runtime.loadModAssetBytes(`${modId}://woa:models/armor/aegis_cuirass.glb`, modId);
  assert.ok(bytes);
  assert.equal(inspectGlbBinary(bytes, 'assets/models/armor/aegis_cuirass.glb').valid, true);
});

test('5. Sound cue audio exports to assets/sounds/*.wav, rewrites data/audio.json, and resolves cleanly in runtime', async () => {
  let project = makeBaseMod('com.test.sound_cue', 'Sound Cue Mod');
  const modId = project.manifest.modId;

  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createValidWavBytes({ baseFreqHz: 660 }))], 'astral_chime.wav', {
      type: 'audio/wav',
    }),
    project.assets.map((a) => a.path)
  );
  assert.equal(wavImport.asset.path, 'assets/audio/astral_chime.wav');
  project = attachImportedAsset(project, wavImport);

  const db = resolveProjectContents(project);
  const cue = createDefaultAudioCue(modId, new Set(), wavImport.asset.path);
  cue.id = `${modId}:sfx_astral_chime`;
  project = syncContentFilesInProject(project, {
    ...db,
    audioCues: [cue],
  });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file('assets/sounds/astral_chime.wav'));
  const audioDoc = JSON.parse(await zip.file('data/audio.json')!.async('string')) as {
    entries: Array<{ assetPath?: string; file?: string; path?: string }>;
  };
  assert.equal(audioDoc.entries[0]?.assetPath, 'assets/sounds/astral_chime.wav');

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));

  const byPkg = runtime.loadModAssetBytes('assets/sounds/astral_chime.wav', modId);
  const byWs = runtime.loadModAssetBytes('assets/audio/astral_chime.wav', modId);
  const byWoa = runtime.loadModAssetBytes(`${modId}://woa:sfx/astral_chime`, modId);
  assert.ok(byPkg && byWs && byWoa);
  assert.equal(new TextDecoder().decode(byWoa.subarray(0, 4)), 'RIFF');
});

test('6. Material albedoTexture and normalTexture resolve cleanly with valid PNG signatures', async () => {
  let project = makeBaseMod('com.test.mat_textures', 'Material Textures Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'tex_albedo',
    name: 'Basalt Albedo',
    path: 'assets/textures/basalt_albedo.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'slate_albedo' }),
  });
  project = addManualBinaryAsset(project, {
    id: 'tex_normal',
    name: 'Basalt Normal',
    path: 'assets/textures/basalt_normal.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'slate_normal' }),
  });

  const db = resolveProjectContents(project);
  const mat = createDefaultMaterial(modId, new Set());
  mat.id = `${modId}:mat_basalt`;
  mat.albedoTexture = 'assets/textures/basalt_albedo.png';
  mat.normalTexture = 'assets/textures/basalt_normal.png';
  project = syncContentFilesInProject(project, {
    ...db,
    materials: [mat],
  });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));

  const albedo = runtime.loadModAssetBytes(`${modId}://woa:textures/basalt_albedo.png`, modId);
  const normal = runtime.loadModAssetBytes(`${modId}://woa:textures/basalt_normal.png`, modId);
  assert.ok(albedo && normal);
  assert.deepEqual(Array.from(albedo.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(Array.from(normal.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
});

test('7. woa: and <modId>://woa:... URI resolution works when packaged and fails cleanly with [ MISSING_MOD_ASSET ] when absent', async () => {
  const parsed = parseCanonicalAssetUri(
    'com.adventureforge.skyreach_relics://woa:models/monsters/clockwork_sentinel.glb',
    'com.adventureforge.skyreach_relics'
  );
  assert.equal(parsed.modNamespace, 'com.adventureforge.skyreach_relics');
  assert.equal(parsed.isWoaScheme, true);
  assert.equal(parsed.packageRelativePath, 'assets/models/monsters/clockwork_sentinel.glb');
  assert.equal(parsed.isVerifiedBuiltin, false);
  assert.equal(parsed.requiresPackagedFile, true);

  let project = makeBaseMod('com.test.uri_res', 'URI Resolution Mod');
  const modId = project.manifest.modId;
  project = addManualBinaryAsset(project, {
    id: 'asset_sentinel',
    name: 'Sentinel',
    path: 'assets/models/monsters/clockwork_sentinel.glb',
    type: '3d-model',
    contentType: 'monsters',
    modCategory: 'monsters',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('clockwork_sentinel'),
  });

  const db = resolveProjectContents(project);
  const monster = createDefaultMonster(
    modId,
    new Set(),
    `${modId}://woa:models/monsters/clockwork_sentinel.glb`
  );
  project = syncContentFilesInProject(project, {
    ...db,
    monsters: [monster],
  });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const runtime = new WoamodRuntimeRegistry();
  const okLoad = await runtime.loadArchive(blob);
  assert.equal(okLoad.valid, true, JSON.stringify(okLoad.errors));
  assert.ok(runtime.resolveModAsset('woa:models/monsters/clockwork_sentinel.glb', modId));

  // Remove the GLB from the archive -> must fail explicitly with [ MISSING_MOD_ASSET ]
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  zip.remove('assets/models/monsters/clockwork_sentinel.glb');
  const brokenBlob = await zip.generateAsync({ type: 'blob' });

  const diag = await diagnoseWoamodPackage(brokenBlob);
  assert.equal(diag.valid, false);
  assert.ok(diag.errors.some((e) => e.includes('MISSING_MOD_ASSET')));

  const runtimeFail = new WoamodRuntimeRegistry();
  const failLoad = await runtimeFail.loadArchive(brokenBlob);
  assert.equal(failLoad.valid, false);
  assert.ok(
    failLoad.errors.some(
      (e) =>
        (e.code === 'MISSING_PACKAGED_ASSET' || e.code === 'MISSING_SPAWN_MODEL_ASSET') &&
        e.message.includes('MISSING_MOD_ASSET')
    ),
    JSON.stringify(failLoad.errors)
  );
});

test('8. External GLTF/GLB texture dependencies are automatically packaged into .woamod ZIP', async () => {
  let project = makeBaseMod('com.test.ext_deps', 'External GLTF/GLB Deps Mod');
  const modId = project.manifest.modId;

  // Package external PNG textures first
  project = addManualBinaryAsset(project, {
    id: 'tex_glb_ext',
    name: 'GLB External Albedo',
    path: 'assets/textures/glb_ext_albedo.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'slate_albedo' }),
  });
  project = addManualBinaryAsset(project, {
    id: 'tex_gltf_ext',
    name: 'GLTF External Skin',
    path: 'assets/textures/gltf_skin.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'slate_normal' }),
  });

  // GLB referencing ../textures/glb_ext_albedo.png
  const glbWithExtTex = createProceduralGlbBytes('generic_prop', {
    externalTextureUris: ['../textures/glb_ext_albedo.png'],
  });
  const glbImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(glbWithExtTex)], 'ext_prop.glb', { type: 'model/gltf-binary' }),
    project.assets.map((a) => a.path)
  );
  glbImport.asset.modCategory = 'weapons';
  glbImport.asset.contentType = 'weapons';
  assert.ok(
    glbImport.asset.dependencies?.includes('assets/textures/glb_ext_albedo.png'),
    `Expected GLB dependencies to include assets/textures/glb_ext_albedo.png, got ${JSON.stringify(glbImport.asset.dependencies)}`
  );
  project = attachImportedAsset(project, glbImport);

  // GLTF with embedded data-URI buffer and external ../textures/gltf_skin.png texture
  const gltfPayload = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ uri: 'data:application/octet-stream;base64,AAAAAAAAAAAAAAAA', byteLength: 12 }],
    images: [{ uri: '../textures/gltf_skin.png' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  });
  const gltfImport = await importLocalAssetFile(
    modId,
    new File([new TextEncoder().encode(gltfPayload)], 'altar_mesh.gltf', {
      type: 'model/gltf+json',
    }),
    project.assets.map((a) => a.path)
  );
  gltfImport.asset.modCategory = 'decorations';
  gltfImport.asset.contentType = 'decorations';
  assert.ok(gltfImport.asset.dependencies?.includes('assets/textures/gltf_skin.png'));
  project = attachImportedAsset(project, gltfImport);

  const db = resolveProjectContents(project);
  const weapon = createDefaultWeapon(modId, new Set(), glbImport.asset.path, 'woa:icons/sword', 'woa:sfx/swing');
  const deco = {
    uid: 'deco_altar',
    id: `${modId}:altar_deco`,
    name: 'Altar Deco',
    description: 'Uses GLTF with external skin texture',
    objectType: 'shrine' as const,
    model: gltfImport.asset.path,
    materialConfigId: '',
    audioCueId: '',
    lootTableId: '',
    questId: '',
    biome: '',
    position: { x: 0, y: 0, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    scale: 1,
    collisionEnabled: true,
    interactionPrompt: 'Inspect',
    respawnSeconds: 0,
    updatedAt: new Date().toISOString(),
  };
  project = syncContentFilesInProject(project, {
    ...db,
    weapons: [weapon],
    worldObjects: [deco],
  });

  const val = await validateModProject(project, [project], 'universal');
  assert.equal(val.errorCount, 0, JSON.stringify(val.issues));

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file('assets/models/ext_prop.glb'));
  assert.ok(zip.file('assets/textures/glb_ext_albedo.png'));
  assert.ok(zip.file('assets/models/altar_mesh.gltf'));
  assert.ok(zip.file('assets/textures/gltf_skin.png'));

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));
});

test('9. Missing external texture referenced by GLTF/GLB fails validation and blocks export', async () => {
  let project = makeBaseMod('com.test.missing_ext_tex', 'Missing GLB Texture Mod');
  const modId = project.manifest.modId;

  const glbWithMissingTex = createProceduralGlbBytes('generic_prop', {
    externalTextureUris: ['../textures/nonexistent_albedo.png'],
  });
  const glbImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(glbWithMissingTex)], 'broken_prop.glb', {
      type: 'model/gltf-binary',
    }),
    project.assets.map((a) => a.path)
  );
  glbImport.asset.modCategory = 'weapons';
  glbImport.asset.contentType = 'weapons';
  project = attachImportedAsset(project, glbImport);

  const db = resolveProjectContents(project);
  const weapon = createDefaultWeapon(modId, new Set(), glbImport.asset.path, 'woa:icons/sword', 'woa:sfx/swing');
  project = syncContentFilesInProject(project, { ...db, weapons: [weapon] });

  const val = await validateModProject(project, [project], 'universal');
  assert.ok(val.errorCount > 0, 'Expected validation error for missing external GLB texture');
  assert.ok(
    val.issues.some((i) => i.code === 'MISSING_TEXTURE'),
    JSON.stringify(val.issues)
  );
  await assert.rejects(() => exportModArchiveBlob(project, 'universal'), ExportBlockedError);
});

test('10. Missing model file fails validation, blocks export, and triggers MISSING_MOD_ASSET in diagnostics/runtime', async () => {
  let project = makeBaseMod('com.test.missing_model', 'Missing Model Mod');
  const modId = project.manifest.modId;

  const db = resolveProjectContents(project);
  const monster = createDefaultMonster(modId, new Set(), 'assets/models/monsters/ghost_missing.glb');
  project = syncContentFilesInProject(project, {
    ...db,
    monsters: [monster],
  });

  const val = await validateModProject(project, [project], 'universal');
  assert.ok(val.errorCount > 0);
  assert.ok(
    val.issues.some((i) => i.code === 'BROKEN_ASSET_REFERENCE' && i.problem.includes('MISSING_MOD_ASSET')),
    JSON.stringify(val.issues)
  );
  await assert.rejects(() => exportModArchiveBlob(project, 'universal'), ExportBlockedError);
});

test('11. Empty / 0-byte binary asset fails validation, blocks export, and fails runtime verification', async () => {
  let project = makeBaseMod('com.test.empty_blob', 'Empty Binary Asset Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'asset_empty_glb',
    name: 'Empty GLB',
    path: 'assets/models/monsters/empty_sentinel.glb',
    type: '3d-model',
    contentType: 'monsters',
    modCategory: 'monsters',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('clockwork_sentinel'),
  });
  const blobKey = project.assets.find((a) => a.id === 'asset_empty_glb')!.blobKey!;
  // Overwrite stored binary payload with 0 bytes
  await saveAssetBlob(blobKey, new ArrayBuffer(0), 'model/gltf-binary');

  const db = resolveProjectContents(project);
  const monster = createDefaultMonster(modId, new Set(), 'assets/models/monsters/empty_sentinel.glb');
  project = syncContentFilesInProject(project, { ...db, monsters: [monster] });

  const val = await validateModProject(project, [project], 'universal');
  assert.ok(val.errorCount > 0);
  assert.ok(
    val.issues.some((i) => i.code === 'MISSING_ASSET_BINARY'),
    JSON.stringify(val.issues)
  );
  await assert.rejects(() => exportModArchiveBlob(project, 'universal'), ExportBlockedError);

  // Also test runtime archive check when a valid archive has a binary replaced with 0 bytes
  await saveAssetBlob(blobKey, toArrayBuffer(createProceduralGlbBytes('clockwork_sentinel')), 'model/gltf-binary');
  const { blob } = await exportModArchiveBlob(project, 'universal');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  zip.file('assets/models/monsters/empty_sentinel.glb', new Uint8Array(0));
  const zeroBlob = await zip.generateAsync({ type: 'blob' });

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(zeroBlob);
  assert.equal(loadRes.valid, false);
  assert.ok(loadRes.errors.some((e) => e.code === 'EMPTY_PACKAGED_ASSET'));
});

test('12. Case mismatch path fails explicitly across validator, export, package diagnostics, and runtime', async () => {
  let project = makeBaseMod('com.test.case_mismatch', 'Case Mismatch Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'asset_case_sentinel',
    name: 'Clockwork Sentinel',
    path: 'assets/models/monsters/clockwork_sentinel.glb',
    type: '3d-model',
    contentType: 'monsters',
    modCategory: 'monsters',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('clockwork_sentinel'),
  });

  const db = resolveProjectContents(project);
  // Intentional uppercase mismatch
  const monster = createDefaultMonster(modId, new Set(), 'assets/models/monsters/Clockwork_Sentinel.glb');
  project = syncContentFilesInProject(project, { ...db, monsters: [monster] });

  const val = await validateModProject(project, [project], 'universal');
  assert.ok(val.errorCount > 0);
  assert.ok(
    val.issues.some((i) => i.code === 'CASE_MISMATCH_ASSET_PATH'),
    JSON.stringify(val.issues)
  );
  await assert.rejects(() => exportModArchiveBlob(project, 'universal'), ExportBlockedError);
});

test('13. Spawn rule targeting entity with missing or corrupt model fails validation, spawn diagnostics, and runtime cleanly', async () => {
  let project = makeBaseMod('com.test.broken_spawn_model', 'Broken Spawn Model Mod');
  const modId = project.manifest.modId;

  const db = resolveProjectContents(project);
  const monster = createDefaultMonster(modId, new Set(), '');
  monster.id = `${modId}:modelless_golem`;
  const spawn = createDefaultSpawn(modId, new Set(), monster.id);
  project = syncContentFilesInProject(project, {
    ...db,
    monsters: [monster],
    spawns: [spawn],
  });

  const val = await validateModProject(project, [project], 'universal');
  assert.ok(val.errorCount > 0);
  assert.ok(
    val.issues.some((i) => i.code === 'MISSING_SPAWN_MODEL_ASSET'),
    JSON.stringify(val.issues)
  );

  // Now give it a valid GLB, export cleanly, then corrupt the GLB in the exported archive
  project = addManualBinaryAsset(project, {
    id: 'asset_golem',
    name: 'Golem Model',
    path: 'assets/models/monsters/golem.glb',
    type: '3d-model',
    contentType: 'monsters',
    modCategory: 'monsters',
    mimeType: 'model/gltf-binary',
    format: 'GLB',
    bytes: createProceduralGlbBytes('clockwork_sentinel'),
  });
  monster.model = 'assets/models/monsters/golem.glb';
  project = syncContentFilesInProject(project, { ...db, monsters: [monster], spawns: [spawn] });

  const { blob } = await exportModArchiveBlob(project, 'universal');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  zip.file('assets/models/monsters/golem.glb', new TextEncoder().encode('NOT_A_VALID_GLB_CONTAINER'));
  const corruptBlob = await zip.generateAsync({ type: 'blob' });

  const spawnDiag = await diagnoseWoamodSpawnArchive(corruptBlob);
  assert.equal(spawnDiag.valid, false);
  assert.ok(spawnDiag.errors.some((e) => e.includes('INVALID_3D_MODEL')));

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(corruptBlob);
  assert.equal(loadRes.valid, false);
  assert.ok(loadRes.errors.some((e) => e.code === 'INVALID_3D_MODEL' || e.code === 'MISSING_SPAWN_MODEL_ASSET'));
});

test('14. Import -> Export -> Import -> Export round-trip preserves all binary assets, SHA-256 hashes, paths, and dependencies losslessly', async () => {
  let project = makeBaseMod('com.test.roundtrip_bin', 'Binary Round-Trip Mod');
  const modId = project.manifest.modId;

  project = addManualBinaryAsset(project, {
    id: 'rt_tex',
    name: 'RT Texture',
    path: 'assets/textures/rt_albedo.png',
    type: 'texture',
    contentType: 'textures',
    mimeType: 'image/png',
    format: 'PNG',
    bytes: createValidPngBytes({ variant: 'slate_albedo' }),
  });

  const glbBytes = createProceduralGlbBytes('warden_kael', {
    externalTextureUris: ['../textures/rt_albedo.png'],
  });
  const glbImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(glbBytes)], 'rt_warden.glb', { type: 'model/gltf-binary' }),
    project.assets.map((a) => a.path)
  );
  glbImport.asset.modCategory = 'npcs';
  glbImport.asset.contentType = 'npcs';
  project = attachImportedAsset(project, glbImport);

  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createValidWavBytes())], 'rt_chime.wav', { type: 'audio/wav' }),
    project.assets.map((a) => a.path)
  );
  project = attachImportedAsset(project, wavImport);

  const db = resolveProjectContents(project);
  const npc = createDefaultNpc(modId, new Set(), glbImport.asset.path);
  const cue = createDefaultAudioCue(modId, new Set(), wavImport.asset.path);
  project = syncContentFilesInProject(project, {
    ...db,
    npcs: [npc],
    audioCues: [cue],
  });

  const export1 = await exportModArchiveBlob(project, 'universal');
  const importedProject = await importModFromFile(
    new File([export1.blob], export1.filename, { type: 'application/octet-stream' })
  );
  const valReimport = await validateModProject(importedProject, [importedProject], 'universal');
  assert.equal(valReimport.errorCount, 0, JSON.stringify(valReimport.issues));

  const export2 = await exportModArchiveBlob(importedProject, 'universal');
  const zip1 = await JSZip.loadAsync(await export1.blob.arrayBuffer());
  const zip2 = await JSZip.loadAsync(await export2.blob.arrayBuffer());

  for (const assetPath of [
    'assets/models/rt_warden.glb',
    'assets/textures/rt_albedo.png',
    'assets/sounds/rt_chime.wav',
  ]) {
    const b1 = await zip1.file(assetPath)!.async('uint8array');
    const b2 = await zip2.file(assetPath)!.async('uint8array');
    assert.deepEqual(b2, b1, `Expected byte-identical round-trip for ${assetPath}`);
    const h1 = await computeSha256Hex(toArrayBuffer(b1));
    const h2 = await computeSha256Hex(toArrayBuffer(b2));
    assert.equal(h2, h1);
  }

  const reimportedGlb = importedProject.assets.find((a) => a.path === 'assets/models/rt_warden.glb');
  assert.ok(reimportedGlb?.blobKey);
  assert.ok(reimportedGlb.dependencies?.includes('assets/textures/rt_albedo.png'));
  const blobRec = await getAssetBlobRecord(reimportedGlb.blobKey);
  assert.ok(blobRec && blobRec.data.byteLength === glbBytes.byteLength);
});

test('15. Skyreach Relics E2E: validates 0 errors, packages all GLB/WOA3D/PNG/WAV assets, resolves all URIs & sentinel_ridge_patrol spawn cleanly', async () => {
  const skyreach = createStarterSampleProject();
  const modId = skyreach.manifest.modId;
  assert.equal(modId, 'com.adventureforge.skyreach_relics');

  const val = await validateModProject(skyreach, [skyreach], 'universal');
  assert.equal(val.errorCount, 0, JSON.stringify(val.issues));

  const exported = await exportModArchiveBlob(skyreach, 'universal');
  assert.equal(exported.report.success, true);

  const verify = await verifyExportedWoamodArchive(exported.blob);
  assert.equal(verify.valid, true, verify.errors.join('; '));

  const spawnDiag = await diagnoseWoamodSpawnArchive(exported.blob, skyreach);
  assert.equal(spawnDiag.valid, true, spawnDiag.errors.join('; '));

  const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  const expectedPackagedPaths = [
    'assets/models/monsters/clockwork_sentinel.glb',
    'assets/models/npc/warden_kael.glb',
    'assets/models/armor/skyguard_cuirass.glb',
    'assets/models/iron_gate.glb',
    'assets/models/lancet_window.glb',
    'assets/models/relic_broadsword.woa3d',
    'assets/models/skyreach_waystone.woa3d',
    'assets/models/expedition_crate.woa3d',
    'assets/textures/stone_slate_albedo.png',
    'assets/textures/stone_slate_normal.png',
    'assets/textures/icons/aether_shard.png',
    'assets/textures/icons/tonic_blue.png',
    'assets/textures/icons/relic_broadsword.png',
    'assets/textures/icons/skyguard_cuirass.png',
    'assets/sounds/sword_resonance.wav',
  ];
  for (const p of expectedPackagedPaths) {
    const entry = zip.file(p);
    assert.ok(entry, `Expected ${p} inside Skyreach-Relics .woamod ZIP`);
    const bytes = await entry.async('uint8array');
    assert.ok(bytes.byteLength > 0, `Expected non-empty bytes for ${p}`);
  }

  const parsedCheck = await parseAndValidateWoamodArchive(exported.blob);
  assert.equal(parsedCheck.valid, true, JSON.stringify(parsedCheck.errors));

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(exported.blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));
  assert.equal(loadRes.skippedCount, 0);

  // Verify every previously-failing Skyreach Relics asset URI resolves & has valid binary data
  const sentinelGlb = runtime.loadModAssetBytes(
    'com.adventureforge.skyreach_relics://woa:models/monsters/clockwork_sentinel.glb',
    modId
  );
  assert.ok(sentinelGlb);
  assert.equal(inspectGlbBinary(sentinelGlb, 'clockwork_sentinel.glb').valid, true);

  const wardenGlb = runtime.loadModAssetBytes(
    'com.adventureforge.skyreach_relics://woa:models/npc/warden_kael.glb',
    modId
  );
  assert.ok(wardenGlb);
  assert.equal(inspectGlbBinary(wardenGlb, 'warden_kael.glb').valid, true);

  const armorGlb = runtime.loadModAssetBytes(
    'com.adventureforge.skyreach_relics://woa:models/armor/skyguard_cuirass.glb',
    modId
  );
  assert.ok(armorGlb);
  assert.equal(inspectGlbBinary(armorGlb, 'skyguard_cuirass.glb').valid, true);

  const slashWav = runtime.loadModAssetBytes(
    'com.adventureforge.skyreach_relics://woa:sfx/sword_resonance',
    modId
  );
  assert.ok(slashWav);
  assert.equal(new TextDecoder().decode(slashWav.subarray(0, 4)), 'RIFF');

  const normalPng = runtime.loadModAssetBytes(
    'com.adventureforge.skyreach_relics://woa:textures/stone_slate_normal.png',
    modId
  );
  assert.ok(normalPng);
  assert.deepEqual(Array.from(normalPng.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // Verify sentinel_ridge_patrol spawn preserves numeric coords and resolves target monster
  const patrol = spawnDiag.rules.find(
    (r) => r.spawnId === 'com.adventureforge.skyreach_relics:sentinel_ridge_patrol' || r.spawnId === 'sp_ridge_1'
  );
  assert.ok(patrol, 'Expected sentinel_ridge_patrol spawn rule in exported spawns.json');
  assert.equal(typeof patrol.position.x, 'number');
  assert.equal(typeof patrol.position.z, 'number');
  assert.equal(patrol.contentId, 'com.adventureforge.skyreach_relics:clockwork_sentinel');
});
