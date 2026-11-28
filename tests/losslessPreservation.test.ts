import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  computeSha256Hex,
  importLocalAssetFile,
  parseAndValidateWoa3dContent,
} from '../src/core/assets/assetPipeline';
import { createModProject } from '../src/core/project/modScaffolder';
import {
  diagnoseWoamodPackage,
  exportModArchiveBlob,
  exportWorkspaceProjectZip,
  importModFromFile,
  verifyExportedWoamodArchive,
} from '../src/core/builder/modBuilder';
import {
  createDefaultDialogueTree,
  createDefaultItem,
  createDefaultModEvent,
  createDefaultNpc,
  createDefaultQuest,
  createDefaultSpawnConfig,
  createDefaultWeapon,
  resolveProjectContents,
  syncContentFilesInProject,
} from '../src/core/content/contentRegistry';
import { createPrefabFromAsset } from '../src/core/prefab/prefabService';
import { getAssetBlobRecord, listProjects, saveProject } from '../src/core/storage/modRepository';
import { validateModProject } from '../src/core/validation/modValidator';
import type { ModAsset, SceneEditorState, SceneHierarchyNode } from '../src/types/mod';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

// 1x1 valid RGBA PNG bytes
const PNG_1X1_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

// Minimal valid GLB (glTF 2.0 binary container with 1 renderable triangle mesh)
function createMinimalGlbBytes(): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]); // 36 bytes
  const indices = new Uint16Array([0, 1, 2]); // 6 bytes (+ 2 pad = 8)
  const binChunkLen = 44;

  const gltfJson = JSON.stringify({
    asset: { version: '2.0', generator: 'lossless-test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'BladeRoot', mesh: 0 }],
    meshes: [
      {
        name: 'BladeMesh',
        primitives: [{ attributes: { POSITION: 0 }, indices: 1 }],
      },
    ],
    buffers: [{ byteLength: binChunkLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
      {
        bufferView: 1,
        componentType: 5123,
        count: 3,
        type: 'SCALAR',
      },
    ],
  });
  const enc = new TextEncoder().encode(gltfJson);
  const jsonPadLen = (4 - (enc.length % 4)) % 4;
  const jsonChunkLen = enc.length + jsonPadLen;
  const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;
  const buf = new ArrayBuffer(totalLen);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // Header
  view.setUint32(0, 0x46546c67, true); // glTF
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  // JSON chunk
  view.setUint32(12, jsonChunkLen, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(enc, 20);
  for (let i = 0; i < jsonPadLen; i++) {
    out[20 + enc.length + i] = 0x20;
  }

  // BIN chunk
  const binHeaderOffset = 20 + jsonChunkLen;
  view.setUint32(binHeaderOffset, binChunkLen, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true); // BIN
  const binDataOffset = binHeaderOffset + 8;
  out.set(new Uint8Array(positions.buffer), binDataOffset);
  out.set(new Uint8Array(indices.buffer), binDataOffset + 36);

  return out;
}

// Minimal valid WAV header (44 bytes RIFF PCM)
function createMinimalWavBytes(): Uint8Array {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 36, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 22050, true);
  view.setUint32(28, 44100, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, 0, true);
  return bytes;
}

test('Final Acceptance Lossless Round-Trip: 3D sceneState PBR + node textures, prefabs, audio aliases, spawns, events, customProps & project zip', async () => {
  const modId = `com.test.acceptance_${Date.now().toString(36)}`;
  const baseProject = createModProject({
    modId,
    name: 'Aether Forge Pack',
    nameAr: 'حزمة حدادة الأثير',
    version: '1.4.2',
    author: 'Forge QA',
    description: 'Comprehensive generic mod package for lossless verification.',
    descriptionAr: 'حزمة تعديل شاملة لاختبار الحفظ الكامل.',
    supportedGameVersion: '1.1.25',
    categories: ['Weapons', 'Items', 'Entities', 'Quests', 'Audio'],
  });

  // Import GLB 3D model, albedo node-only texture, normal map, icon texture, and WAV audio
  const glbImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createMinimalGlbBytes())], 'arcane_blade.glb', {
      type: 'model/gltf-binary',
    }),
    baseProject.files.map((f) => f.path)
  );
  const nodeTexImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(PNG_1X1_BYTES)], 'blade_runes_albedo.png', {
      type: 'image/png',
    }),
    [...baseProject.files.map((f) => f.path), glbImport.fileNode.path]
  );
  const normalTexImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(PNG_1X1_BYTES)], 'blade_runes_normal.png', {
      type: 'image/png',
    }),
    [...baseProject.files.map((f) => f.path), glbImport.fileNode.path, nodeTexImport.fileNode.path]
  );
  const iconImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(PNG_1X1_BYTES)], 'relic_icon.png', {
      type: 'image/png',
    }),
    [
      ...baseProject.files.map((f) => f.path),
      glbImport.fileNode.path,
      nodeTexImport.fileNode.path,
      normalTexImport.fileNode.path,
    ]
  );
  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createMinimalWavBytes())], 'blade_slash.wav', {
      type: 'audio/wav',
    }),
    [
      ...baseProject.files.map((f) => f.path),
      glbImport.fileNode.path,
      nodeTexImport.fileNode.path,
      normalTexImport.fileNode.path,
      iconImport.fileNode.path,
    ]
  );

  // Attach full PBR + texture overrides on GLB sceneState AND update canonical transform on .woa3d
  const sceneState: SceneEditorState = {
    revision: 3,
    deletedNodeIds: [],
    customGroups: [],
    duplicatedNodes: [],
    nodeSnapshots: {
      node_1: {
        id: 'node_1',
        name: 'RunedEdgeMesh',
        type: 'Mesh',
        parentId: null,
        orderIndex: 0,
        visible: true,
        locked: false,
        collection: 'WeaponParts',
        transform: {
          position: { x: 0.25, y: 1.5, z: -0.75 },
          rotation: { x: 15, y: 45, z: 0 },
          scale: { x: 1.2, y: 1.2, z: 1.2 },
        },
        materialOverride: {
          name: 'RunedSteel',
          color: '#cbd5e1',
          roughness: 0.22,
          metalness: 0.92,
          emissive: '#38bdf8',
          emissiveIntensity: 0.65,
          wireframe: false,
          opacity: 0.95,
          transparent: true,
          alphaTest: 0.1,
          doubleSided: true,
          normalScale: 1.4,
          aoMapIntensity: 0.85,
          textureAssetId: nodeTexImport.asset.id,
          textureBlobKey: nodeTexImport.asset.blobKey,
          textureName: nodeTexImport.asset.name,
          normalTextureAssetId: normalTexImport.asset.id,
          normalTextureBlobKey: normalTexImport.asset.blobKey,
          uvTiling: { x: 2, y: 2 },
          uvOffset: { x: 0.25, y: 0.5 },
        },
      },
    },
  };

  const glbWithScene: ModAsset = {
    ...glbImport.asset,
    modCategory: 'Weapon',
    collection: 'PrimaryWeapons',
    pivotMode: 'center',
    transform: {
      position: { x: 1.25, y: 0.5, z: -2.0 },
      rotation: { x: 0, y: 90, z: 0 },
      scale: { x: 1.15, y: 1.15, z: 1.15 },
    },
    sceneState,
    extensions: { customRigProfile: 'two_handed_v2', lodBias: 0.5 },
  };

  // Modify scaffolded .woa3d transform/material on ModAsset without editing fileNode.content directly
  // to verify modBuilder exports canonical asset.transform/material rather than stale file content.
  const primaryWoa3d = baseProject.assets[0];
  const updatedWoa3d: ModAsset = {
    ...primaryWoa3d,
    isImported: true,
    transform: {
      position: { x: 4.5, y: 2.25, z: -3.5 },
      rotation: { x: 10, y: 180, z: 5 },
      scale: { x: 1.4, y: 1.4, z: 1.4 },
    },
    material: {
      ...primaryWoa3d.material,
      color: '#ef4444',
      roughness: 0.18,
      metalness: 0.95,
    },
  };

  const allAssets: ModAsset[] = [
    updatedWoa3d,
    glbWithScene,
    nodeTexImport.asset,
    normalTexImport.asset,
    iconImport.asset,
    wavImport.asset,
  ];

  // Build Prefab from the GLB asset & ensure nodeTexImport resolves to asset path (NOT raw ID)
  const hierarchy: SceneHierarchyNode[] = [
    {
      id: 'node_1',
      name: 'RunedEdgeMesh',
      type: 'Mesh',
      visible: true,
      collection: 'WeaponParts',
      hasTexture: true,
      triangleCount: 128,
      children: [],
    },
  ];
  const prefab = createPrefabFromAsset(modId, glbWithScene, {
    name: 'Arcane Blade Prefab',
    selectedNodeIds: ['node_1'],
    hierarchy,
    projectAssets: allAssets,
  });
  assert.equal(prefab.nodes[0].texturePath, nodeTexImport.asset.path);
  assert.ok(prefab.references.assetPaths.includes(nodeTexImport.asset.path));
  assert.ok(!prefab.references.assetPaths.includes(nodeTexImport.asset.id));

  // Build full content database (weapon, item, npc, dialogue, quest, spawn, event, customProps + extensions)
  const existingIds = new Set<string>();

  const weapon = createDefaultWeapon(
    modId,
    existingIds,
    glbWithScene.path,
    iconImport.asset.path,
    // Reference audio using assets/sounds/ alias to confirm workspace assets/audio/ is never pruned
    wavImport.asset.path.replace(/^assets\/audio\//, 'assets/sounds/')
  );
  weapon.id = `${modId}:aether_blade`;
  existingIds.add(weapon.id);
  weapon.name = 'Aether Blade';
  weapon.translations = { name: { en: 'Aether Blade', ar: 'نصل الأثير' } };
  weapon.damage = 94;
  weapon.attackSpeed = 1.45;
  weapon.spawnConfig = createDefaultSpawnConfig(
    'weapon',
    { x: 142.5, y: 18.25, z: -87.4 },
    { x: 0, y: 135, z: 0 },
    { x: 1.2, y: 1.2, z: 1.2 },
    true
  );
  weapon.spawnConfig.locations[0].spawnId = 'spawn_aether_shrine';
  weapon.spawnConfig.locations[0].quantity = 2;
  weapon.spawnConfig.locations[0].conditions.biomes = ['crystal_peaks'];
  weapon.spawnConfig.locations[0].conditions.timeOfDay = 'night';
  weapon.customProperties = {
    runeTier: 5,
    isMythic: true,
    elementTag: 'aether',
  };
  weapon.extensions = {
    elementTags: ['aether', 'arc'],
    nestedConfig: { glowRadius: 4.5 },
  };

  const relicWeapon = createDefaultWeapon(
    modId,
    existingIds,
    updatedWoa3d.path,
    iconImport.asset.path,
    wavImport.asset.path
  );
  relicWeapon.id = `${modId}:relic_broadsword`;
  existingIds.add(relicWeapon.id);
  relicWeapon.name = 'Relic Broadsword';

  const item = createDefaultItem(modId, existingIds, iconImport.asset.path);
  item.id = `${modId}:aether_shard`;
  existingIds.add(item.id);
  item.name = 'Aether Shard';
  item.customProperties = { stackBonus: 25 };

  const npc = createDefaultNpc(modId, existingIds, 'woa:npcs/villager_elder');
  npc.id = `${modId}:elder_lyra`;
  existingIds.add(npc.id);
  npc.name = 'Elder Lyra';
  npc.translations = { name: { en: 'Elder Lyra', ar: 'الحكيمة ليرا' } };
  npc.dialogue = [
    {
      id: 'npc_dlg_greeting',
      speakerMood: 'quest',
      text: 'Take the Aether Blade to the Crystal Peaks.',
      textTranslations: {
        en: 'Take the Aether Blade to the Crystal Peaks.',
        ar: 'خذ نصل الأثير إلى قمم الكريستال.',
      },
    },
  ];
  npc.customProperties = { factionRank: 9 };

  const dialogue = createDefaultDialogueTree(modId, existingIds, npc.id);
  dialogue.id = `${modId}:lyra_counsel`;
  existingIds.add(dialogue.id);
  dialogue.name = 'Lyra Counsel';
  dialogue.npcId = npc.id;
  dialogue.rootNodeId = 'dlg_root';
  dialogue.nodes = [
    {
      id: 'dlg_root',
      speakerName: npc.name,
      speakerNpcId: npc.id,
      mood: 'quest',
      text: 'Will you accept this charge?',
      textTranslations: { en: 'Will you accept this charge?', ar: 'هل تقبل هذه المهمة؟' },
      questTriggerId: `${modId}:reclaim_peaks`,
      choices: [
        {
          id: 'ch_yes',
          label: 'Yes, I am ready.',
          labelTranslations: { en: 'Yes, I am ready.', ar: 'نعم، أنا مستعد.' },
          nextNodeId: '',
        },
      ],
    },
  ];
  dialogue.customProperties = { priorityWeight: 12 };

  const quest = createDefaultQuest(modId, existingIds, npc.id, item.id);
  quest.id = `${modId}:reclaim_peaks`;
  existingIds.add(quest.id);
  quest.name = 'Reclaim the Peaks';
  quest.rewards = {
    xp: 450,
    gold: 150,
    reputationFaction: 'woa:factions/frontier_guild',
    reputationAmount: 40,
    items: [{ id: 'q_rew_1', itemId: weapon.id, quantity: 1 }],
  };
  quest.customProperties = { chapter: 3 };

  const contents = resolveProjectContents(baseProject);
  contents.weapons = [weapon, relicWeapon];
  contents.items = [item];
  contents.npcs = [npc];
  contents.dialogues = [dialogue];
  contents.quests = [quest];
  contents.prefabs = [prefab];

  const modEvent = createDefaultModEvent(modId, existingIds, contents);
  modEvent.id = `${modId}:on_lyra_gift`;
  existingIds.add(modEvent.id);
  modEvent.name = 'Lyra Blade Gift';
  modEvent.trigger = {
    type: 'on_npc_talk',
    targetMode: 'specific_id',
    targetId: npc.id,
  };
  modEvent.actions = [
    {
      id: 'act_weapon',
      type: 'give_weapon',
      targetId: weapon.id,
      quantity: 1,
      equipAutomatically: true,
    },
    {
      id: 'act_msg',
      type: 'show_notification',
      message: 'Aether Blade bestowed!',
      messageTranslations: {
        en: 'Aether Blade bestowed!',
        ar: 'تم منحك نصل الأثير!',
      },
    },
  ];
  modEvent.execution = {
    ...modEvent.execution,
    cooldownSeconds: 30,
    maxExecutions: 1,
  };
  modEvent.customProperties = { telemetryCategory: 'story_milestone' };
  contents.events = [modEvent];

  const preparedProject = syncContentFilesInProject(
    {
      ...baseProject,
      manifest: {
        ...baseProject.manifest,
        extensions: { forgeBuildChannel: 'release_candidate' },
      },
      assets: allAssets,
      files: [
        ...baseProject.files,
        glbImport.fileNode,
        nodeTexImport.fileNode,
        normalTexImport.fileNode,
        iconImport.fileNode,
        wavImport.fileNode,
      ],
    },
    contents
  );

  // 1) Project Save -> Reload via Repository + .woaproj.zip round-trip
  await saveProject(preparedProject);
  const repoProjects = await listProjects();
  const repoReloaded = repoProjects.find((p) => p.id === modId);
  assert.ok(repoReloaded, 'Project must reload from IndexedDB repository');

  const projZipBlob = await exportWorkspaceProjectZip(preparedProject);
  const projRestored = await importModFromFile(
    new File([await projZipBlob.arrayBuffer()], 'aether_forge.woaproj.zip', {
      type: 'application/zip',
    })
  );
  assert.equal(projRestored.manifest.extensions?.forgeBuildChannel, 'release_candidate');
  const projGlb = projRestored.assets.find((a) => a.path === glbWithScene.path);
  assert.deepEqual(projGlb?.sceneState, sceneState);
  assert.deepEqual(projGlb?.extensions, { customRigProfile: 'two_handed_v2', lodBias: 0.5 });

  // 2) Export .woamod & validate ZERO pruned referenced assets (including nodeTex & normalTex & wav!)
  const preVal = await validateModProject(preparedProject, [preparedProject], 'universal');
  assert.equal(
    preVal.errorCount,
    0,
    JSON.stringify(preVal.issues.filter((i) => i.severity === 'error'), null, 2)
  );
  const exportRes = await exportModArchiveBlob(preparedProject, 'universal', {
    confirmWarnings: true,
  });
  assert.equal(exportRes.report.success, true);
  assert.ok(exportRes.report.packageDiagnostics?.valid);
  const prunedUnused = exportRes.report.prunedFiles.filter((f) => f.reason === 'unused-asset');
  assert.equal(
    prunedUnused.length,
    0,
    `No referenced assets (including node textures/audio) may be pruned: ${JSON.stringify(prunedUnused)}`
  );

  const verifiedSpawnDiag = await verifyExportedWoamodArchive(exportRes.blob, preparedProject);
  assert.equal(verifiedSpawnDiag.valid, true, JSON.stringify(verifiedSpawnDiag.errors));
  assert.equal(verifiedSpawnDiag.rules.length, 1);
  assert.deepEqual(verifiedSpawnDiag.rules[0].position, { x: 142.5, y: 18.25, z: -87.4 });

  // Verify .woa3d inside archive contains updated transform & material from canonical ModAsset
  const exportedZip = await JSZip.loadAsync(await exportRes.blob.arrayBuffer());
  const woa3dArchiveText = await exportedZip.file(updatedWoa3d.path)!.async('string');
  const parsedArchiveWoa3d = parseAndValidateWoa3dContent(woa3dArchiveText);
  assert.deepEqual(parsedArchiveWoa3d.transform, updatedWoa3d.transform);
  assert.equal(parsedArchiveWoa3d.material.color, '#ef4444');

  // Verify every SHA-256 hash & sizeBytes in data/assets.json
  const assetManifest = JSON.parse(await exportedZip.file('data/assets.json')!.async('string'));
  assert.equal(assetManifest.assets.length, allAssets.length);
  for (const entry of assetManifest.assets) {
    const rawZipFile = exportedZip.file(entry.path);
    assert.ok(rawZipFile, `Missing packaged asset file ${entry.path}`);
    const fileBytes = await rawZipFile.async('uint8array');
    assert.equal(await computeSha256Hex(fileBytes), entry.hash);
    assert.equal(fileBytes.byteLength, entry.sizeBytes);
  }

  // 3) Import .woamod back and assert complete lossless equality
  const reimported = await importModFromFile(
    new File([await exportRes.blob.arrayBuffer()], 'aether_forge.woamod', {
      type: 'application/zip',
    })
  );
  const reContents = resolveProjectContents(reimported);
  assert.equal(reimported.manifest.extensions?.forgeBuildChannel, 'release_candidate');
  assert.deepEqual(reContents.weapons[0].customProperties, weapon.customProperties);
  assert.deepEqual(reContents.weapons[0].extensions, weapon.extensions);
  assert.deepEqual(reContents.weapons[0].spawnConfig, weapon.spawnConfig);
  assert.deepEqual(reContents.events?.[0].customProperties, modEvent.customProperties);
  assert.equal(reContents.events?.[0].execution.cooldownSeconds, 30);
  assert.equal(reContents.quests[0].rewards.xp, 450);
  assert.deepEqual(reContents.prefabs?.[0].references.assetPaths, prefab.references.assetPaths);

  const reGlb = reimported.assets.find((a) => a.path === glbWithScene.path);
  assert.deepEqual(reGlb?.sceneState, sceneState);
  assert.deepEqual(reGlb?.extensions, { customRigProfile: 'two_handed_v2', lodBias: 0.5 });

  const reNodeTex = reimported.assets.find((a) => a.path === nodeTexImport.asset.path);
  const reNormalTex = reimported.assets.find((a) => a.path === normalTexImport.asset.path);
  const reWav = reimported.assets.find((a) => a.type === 'audio');
  assert.ok(reNodeTex?.blobKey && (await getAssetBlobRecord(reNodeTex.blobKey)));
  assert.ok(reNormalTex?.blobKey && (await getAssetBlobRecord(reNormalTex.blobKey)));
  assert.ok(reWav?.blobKey && (await getAssetBlobRecord(reWav.blobKey)));
});

test('Validation Gate blocks export on broken asset refs, OS path leaks, and tampered SHA-256 hashes', async () => {
  const modId = `com.test.valgate_${Date.now().toString(36)}`;
  const project = createModProject({
    modId,
    name: 'Validation Gate Test',
    version: '1.0.0',
    author: 'QA',
    description: 'Verifies export blockers.',
    supportedGameVersion: '1.1.25',
    categories: ['Weapons'],
  });

  // 1) Broken asset reference & OS path leak blocked before export
  const existingIds = new Set<string>();
  const weapon = createDefaultWeapon(modId, existingIds);
  weapon.id = `${modId}:broken_sword`;
  existingIds.add(weapon.id);
  weapon.name = 'Broken Sword';
  weapon.model = 'C:\\Users\\Artist\\Desktop\\sword.glb';
  weapon.icon = 'assets/textures/does_not_exist.png';

  const brokenContents = resolveProjectContents(project);
  brokenContents.weapons = [weapon];
  const brokenProject = syncContentFilesInProject(project, brokenContents);

  const valReport = await validateModProject(brokenProject, [brokenProject], 'universal');
  assert.ok(valReport.errorCount > 0, 'Broken ref and OS path must trigger validation errors');

  await assert.rejects(
    () => exportModArchiveBlob(brokenProject, 'universal', { confirmWarnings: true }),
    /error|block|validation|Critical/i
  );

  // 2) Duplicate ID blocked
  const dupIds = new Set<string>();
  const dupA = createDefaultItem(modId, dupIds);
  dupA.id = `${modId}:dup_item`;
  const dupB = createDefaultItem(modId, dupIds);
  dupB.id = `${modId}:dup_item`;
  const dupContents = resolveProjectContents(project);
  dupContents.items = [dupA, dupB];
  const dupProject = syncContentFilesInProject(project, dupContents);
  const dupVal = await validateModProject(dupProject, [dupProject], 'universal');
  assert.ok(dupVal.issues.some((i) => i.severity === 'error'));

  // 3) Tampered SHA-256 hash in data/assets.json detected by diagnoseWoamodPackage & importModFromFile
  const cleanRes = await exportModArchiveBlob(project, 'universal', { confirmWarnings: true });
  const tamperedZip = await JSZip.loadAsync(await cleanRes.blob.arrayBuffer());
  const manifestJson = JSON.parse(await tamperedZip.file('data/assets.json')!.async('string'));
  manifestJson.assets[0].hash = '0'.repeat(64);
  tamperedZip.file('data/assets.json', JSON.stringify(manifestJson, null, 2));
  const tamperedBuf = await tamperedZip.generateAsync({ type: 'uint8array' });

  const diag = await diagnoseWoamodPackage(tamperedBuf);
  assert.equal(diag.valid, false);
  assert.ok(diag.assetCounts.hashMismatches >= 1);

  await assert.rejects(
    () =>
      importModFromFile(
        new File([toArrayBuffer(tamperedBuf)], 'tampered.woamod', {
          type: 'application/zip',
        })
      ),
    /integrity|SHA-256|mismatch/i
  );
});
