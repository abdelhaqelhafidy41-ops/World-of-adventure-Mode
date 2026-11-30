import '../scripts/load-dev-game-version.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  importLocalAssetFile,
  serializeWoa3dAsset,
} from '../src/core/assets/assetPipeline';
import {
  createModProject,
  createStarterSampleProject,
} from '../src/core/project/modScaffolder';
import { MOD_TEMPLATES } from '../src/core/project/modTemplates';
import {
  diagnoseWoamodPackage,
  diagnoseWoamodSpawnArchive,
  exportModArchiveBlob,
  verifyExportedWoamodArchive,
} from '../src/core/builder/modBuilder';
import {
  createDefaultArmor,
  createDefaultAudioCue,
  createDefaultBuilding,
  createDefaultItem,
  createDefaultLootTable,
  createDefaultMaterial,
  createDefaultMonster,
  createDefaultNpc,
  createDefaultQuest,
  createDefaultRecipe,
  createDefaultSpawn,
  createDefaultWeapon,
  createDefaultWorldObject,
  resolveProjectContents,
  syncContentFilesInProject,
} from '../src/core/content/contentRegistry';
import {
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  DEFAULT_GAME_VERSION,
  MAX_SUPPORTED_MOD_API_VERSION,
} from '../src/core/api/woaModApiSpec';
import {
  CANONICAL_SPAWN_TARGET_SET,
  parseAndValidateWoamodArchive,
  validateCanonicalRegistryDocument,
  WoamodRuntimeRegistry,
} from '../src/core/schema/woamodCanonicalSchema';
import { validateModProject } from '../src/core/validation/modValidator';
import type { ModAsset, ModContentDatabase, ModFileNode, ModProject } from '../src/types/mod';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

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

function createMinimalWavBytes(): Uint8Array {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 36, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8);
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 22050, true);
  view.setUint32(28, 44100, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36);
  view.setUint32(40, 0, true);
  return bytes;
}

function makeTypedModel(
  modId: string,
  fileName: string,
  name: string,
  modCategory: ModAsset['modCategory'],
  contentType: NonNullable<ModAsset['contentType']>,
  preset: NonNullable<ModAsset['preset']>
): { asset: ModAsset; fileNode: ModFileNode } {
  const now = new Date().toISOString();
  const path = `assets/models/${fileName}`;
  const asset: ModAsset = {
    id: `asset_${modCategory}_${fileName.replace(/\W+/g, '_')}`,
    name,
    path,
    type: '3d-model',
    contentType,
    modCategory,
    preset,
    format: 'WOA3D',
    sizeBytes: 1024,
    triangleEstimate: 512,
    pivotMode: 'bottom-center',
    collision: { shape: 'box', scale: 1, offsetY: 0 },
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: {
      color: '#3B82F6',
      accentColor: '#F59E0B',
      roughness: 0.35,
      metalness: 0.65,
      emissiveIntensity: 0.2,
      wireframe: false,
    },
    metadata: { source: 'test', modId },
    createdAt: now,
  };
  const fileNode: ModFileNode = {
    id: `file_${asset.id}`,
    name: fileName,
    path,
    parentPath: 'assets/models',
    type: 'asset-3d',
    assetId: asset.id,
    content: serializeWoa3dAsset({
      ...asset,
      schemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
    }),
    updatedAt: now,
  };
  return { asset, fileNode };
}

function buildCleanBaseProject(modId: string, modName: string): {
  project: ModProject;
  contents: ModContentDatabase;
} {
  const base = createModProject({
    modId,
    name: modName,
    version: '1.0.0',
    author: 'CanonicalTester',
    description: `Canonical test mod for ${modName}`,
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Items', 'Weapons', 'Entities', 'Quests', 'Blocks', 'Audio'],
  });
  const contents = resolveProjectContents(base);
  // Start with empty collections cleanly synced
  contents.items = [];
  contents.weapons = [];
  contents.armor = [];
  contents.npcs = [];
  contents.monsters = [];
  contents.buildings = [];
  contents.quests = [];
  contents.recipes = [];
  contents.spawns = [];
  contents.animations = [];
  contents.audioCues = [];
  contents.materials = [];
  contents.lootTables = [];
  contents.dialogues = [];
  contents.worldObjects = [];
  contents.events = [];
  return {
    project: syncContentFilesInProject(base, contents),
    contents,
  };
}

function attachAssetsAndSync(
  baseProject: ModProject,
  contents: ModContentDatabase,
  extraAssets: Array<{ asset: ModAsset; fileNode: ModFileNode }>
): ModProject {
  const cleanFiles = baseProject.files.filter((f) => !f.path.startsWith('assets/models/'));
  const cleanScript = cleanFiles.map((f) =>
    f.path === 'scripts/main.ts' ? { ...f, content: 'export function onModLoad() {}' } : f
  );
  const firstModel = extraAssets.find((x) => x.asset.type === '3d-model')?.asset ?? baseProject.assets[0];
  return syncContentFilesInProject(
    {
      ...baseProject,
      assets: [firstModel, ...extraAssets.filter((x) => x.asset !== firstModel).map((x) => x.asset)],
      files: [
        ...cleanScript,
        ...extraAssets.map((x) => x.fileNode),
      ],
    },
    contents
  );
}

// 1. Valid item export & registry preservation
test('1. Valid item exports cleanly with id, name, and all optional fields in data/items.json & data/registry.json', async () => {
  const modId = 'com.test.item_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Item Mod');
  const iconImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(PNG_1X1_BYTES)], 'star_tonic_icon.png', { type: 'image/png' }),
    project.files.map((f) => f.path)
  );
  const item = createDefaultItem(modId, new Set(), iconImport.asset.path);
  item.id = `${modId}:starlight_tonic`;
  item.name = 'Starlight Tonic';
  item.description = 'Restores energy under open skies.';
  item.stackSize = 16;
  item.weight = 0.35;
  item.value = 120;
  item.rarity = 'rare';
  item.category = 'consumable';
  item.translations = {
    name: { en: 'Starlight Tonic', ar: 'منشط ضوء النجوم' },
    description: { en: 'Restores energy under open skies.', ar: 'يستعيد الطاقة.' },
  };
  item.customProperties = { healAmount: 45, glowTint: '#38BDF8' };

  contents.items = [item];
  const ready = syncContentFilesInProject(
    { ...project, assets: [...project.assets, iconImport.asset], files: [...project.files, iconImport.fileNode] },
    contents
  );
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  assert.equal(runtimeRes.entriesByCategory.items.length, 1);

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const itemsJson = JSON.parse(await zip.file('data/items.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === item.id), false);
  const idxItem = regJson.contentIndex.find((e) => e.id === item.id)!;
  assert.ok(idxItem);
  assert.equal(idxItem.name, 'Starlight Tonic');
  const dataItem = itemsJson.entries.find((e) => e.id === item.id)!;
  assert.equal(dataItem.name, 'Starlight Tonic');
  assert.equal(dataItem.icon, iconImport.asset.path);
  assert.equal(dataItem.stackSize, 16);
  assert.equal(dataItem.rarity, 'rare');
  assert.equal((runtimeRes.entriesByCategory.items[0].customProperties as Record<string, unknown>).healAmount, 45);
});

// 2. Invalid item blocks export
test('2. Invalid item (missing id or empty name) fails validation and blocks .woamod export', async () => {
  const modId = 'com.test.item_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Item Mod');
  const badItem = createDefaultItem(modId, new Set(), 'woa:icons/tonic');
  badItem.id = `${modId}:unnamed_item`;
  badItem.name = '   ';
  contents.items = [badItem];
  const broken = syncContentFilesInProject(project, contents);

  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 3. Valid weapon preserves dedicated weapon registry & properties
test('3. Valid weapon preserves weapon registry entry and properties without converting to generic item', async () => {
  const modId = 'com.test.weapon_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Weapon Mod');
  const weaponModel = makeTypedModel(modId, 'astral_blade.woa3d', 'Astral Blade', 'weapons', 'weapons', 'relic-sword');
  const iconImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(PNG_1X1_BYTES)], 'astral_blade_icon.png', { type: 'image/png' }),
    project.files.map((f) => f.path)
  );
  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createMinimalWavBytes())], 'astral_swing.wav', { type: 'audio/wav' }),
    [...project.files.map((f) => f.path), iconImport.fileNode.path]
  );

  const weapon = createDefaultWeapon(
    modId,
    new Set(),
    weaponModel.asset.path,
    iconImport.asset.path,
    wavImport.asset.path
  );
  weapon.id = `${modId}:astral_blade`;
  weapon.name = 'Astral Blade';
  weapon.damage = 42;
  weapon.attackSpeed = 1.4;
  weapon.range = 2.8;
  weapon.durability = 360;
  weapon.projectile.enabled = true;
  weapon.animation = 'arc_slash';
  contents.weapons = [weapon];

  const ready = attachAssetsAndSync(project, contents, [weaponModel, iconImport, wavImport]);
  const exported = await exportModArchiveBlob(ready, 'universal', { confirmWarnings: true });
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  assert.equal(runtimeRes.entriesByCategory.weapons.length, 1);
  assert.equal(runtimeRes.entriesByCategory.items?.length ?? 0, 0);

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const weaponsJson = JSON.parse(await zip.file('data/weapons.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === weapon.id), false);
  const wpnReg = regJson.contentIndex.find((e) => e.id === weapon.id)!;
  assert.equal(wpnReg.type, 'weapons');
  const wpnData = weaponsJson.entries.find((e) => e.id === weapon.id)!;
  assert.equal(wpnData.damage, 42);
  assert.equal(wpnData.attackSpeed, 1.4);
  assert.equal(wpnData.range, 2.8);
  assert.equal(wpnData.durability, 360);
  assert.equal(wpnData.animation, 'arc_slash');
});

// 4. Invalid weapon blocks export
test('4. Invalid weapon (empty name or non-positive damage) fails validation and blocks export', async () => {
  const modId = 'com.test.weapon_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Weapon Mod');
  const weaponModel = makeTypedModel(modId, 'bad_blade.woa3d', 'Bad Blade', 'weapons', 'weapons', 'relic-sword');
  const badWeapon = createDefaultWeapon(modId, new Set(), weaponModel.asset.path, 'woa:icons/sword', 'woa:sfx/swing');
  badWeapon.name = '';
  badWeapon.damage = 0;
  contents.weapons = [badWeapon];
  const broken = attachAssetsAndSync(project, contents, [weaponModel]);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 5. Valid armor preserves armor registry entry
test('5. Valid armor preserves slot, defense, durability, weight, model, and icon in registry & data/armor.json', async () => {
  const modId = 'com.test.armor_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Armor Mod');
  const armorModel = makeTypedModel(modId, 'warden_plate.woa3d', 'Warden Plate', 'armor', 'armor', 'frontier-crate');
  const armor = createDefaultArmor(modId, new Set(), armorModel.asset.path, 'woa:icons/armor');
  armor.id = `${modId}:warden_cuirass`;
  armor.name = 'Warden Cuirass';
  armor.slot = 'chest';
  armor.defense = 28;
  armor.durability = 420;
  armor.weight = 6.2;
  contents.armor = [armor];

  const ready = attachAssetsAndSync(project, contents, [armorModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  assert.equal(runtimeRes.entriesByCategory.armor.length, 1);

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const armorJson = JSON.parse(await zip.file('data/armor.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === armor.id), false);
  const regArmor = regJson.contentIndex.find((e) => e.id === armor.id)!;
  assert.equal(regArmor.type, 'armor');
  const armorData = armorJson.entries.find((e) => e.id === armor.id)!;
  assert.equal(armorData.slot, 'chest');
  assert.equal(armorData.defense, 28);
  assert.equal(armorData.durability, 420);
});

// 6. Invalid armor blocks export
test('6. Invalid armor (empty name / negative defense) fails validation and blocks export', async () => {
  const modId = 'com.test.armor_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Armor Mod');
  const armorModel = makeTypedModel(modId, 'bad_armor.woa3d', 'Bad Armor', 'armor', 'armor', 'frontier-crate');
  const badArmor = createDefaultArmor(modId, new Set(), armorModel.asset.path, 'woa:icons/armor');
  badArmor.name = '';
  badArmor.defense = -5;
  contents.armor = [badArmor];
  const broken = attachAssetsAndSync(project, contents, [armorModel]);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 7. Valid building contains id, name, nameEn, localized.name, model, dimensions, pieces, doors, windows, collision
test('7. Valid building exports id, name, nameEn, localized.name, footprint, pieces, doors, windows, and collision', async () => {
  const modId = 'com.test.building_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Building Mod');
  const bModel = makeTypedModel(modId, 'beacon_hall.woa3d', 'Beacon Hall', 'buildings', 'buildings', 'beacon-pedestal');
  const building = createDefaultBuilding(modId, new Set(), bModel.asset.path);
  building.id = `${modId}:beacon_hall`;
  building.name = 'Beacon Hall';
  building.translations = { name: { en: 'Beacon Hall', ar: 'قاعة المنارة' } };
  building.doors = [
    {
      id: 'door_front',
      name: 'Main Gate',
      model: 'woa:models/gate.glb',
      position: { x: 0, y: 0, z: 3 },
      rotationYDeg: 0,
      locked: false,
      keyItemId: '',
    },
  ];
  building.windows = [
    {
      id: 'win_west',
      name: 'West Window',
      model: 'woa:models/window.glb',
      position: { x: -3, y: 2, z: 0 },
      width: 1,
      height: 1.5,
      destructible: false,
    },
  ];
  contents.buildings = [building];

  const ready = attachAssetsAndSync(project, contents, [bModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === building.id), false);
  const bReg = regJson.contentIndex.find((e) => e.id === building.id)!;
  assert.equal(bReg.name, 'Beacon Hall');
  assert.equal(bReg.nameEn, 'Beacon Hall');
  assert.equal(((bReg.localized as Record<string, unknown>)?.name as Record<string, string>)?.en, 'Beacon Hall');

  const bFile = JSON.parse(await zip.file('data/buildings.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const bData = bFile.entries[0];
  assert.equal(bData.nameEn, 'Beacon Hall');
  assert.ok(Array.isArray(bData.doors) && bData.doors.length === 1);
  assert.ok(Array.isArray(bData.windows) && bData.windows.length === 1);
  assert.ok(Array.isArray(bData.pieces) && bData.pieces.length >= 1);
  assert.ok(bData.collision);
});

// 8. Invalid building blocks export & canonical schema rejects empty name/nameEn
test('8. Invalid building (empty name) blocks export and fails canonical schema check', async () => {
  const modId = 'com.test.building_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Building Mod');
  const bModel = makeTypedModel(modId, 'bad_hall.woa3d', 'Bad Hall', 'buildings', 'buildings', 'beacon-pedestal');
  const badBuilding = createDefaultBuilding(modId, new Set(), bModel.asset.path);
  badBuilding.name = '';
  contents.buildings = [badBuilding];
  const broken = attachAssetsAndSync(project, contents, [bModel]);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));

  const regCheck = validateCanonicalRegistryDocument({
    entries: [{ id: `${modId}:no_name_bldg`, type: 'buildings', name: '', nameEn: '' }],
  });
  assert.ok(regCheck.errors.some((e) => /requires 'id' and 'nameEn'\/'name'/.test(e.message)));
});

// 9. Valid decoration exports id, name, nameEn, localized.name, model, scale, interactionPrompt
test('9. Valid decoration (worldObjects) exports id, name, nameEn, localized.name, model, scale, and interactionPrompt', async () => {
  const modId = 'com.test.deco_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Deco Mod');
  const dModel = makeTypedModel(modId, 'sky_lantern.woa3d', 'Sky Lantern', 'decorations', 'decorations', 'crystal-obelisk');
  const deco = createDefaultWorldObject(modId, new Set(), dModel.asset.path);
  deco.id = `${modId}:sky_lantern`;
  deco.name = 'Sky Lantern';
  deco.translations = { name: { en: 'Sky Lantern', ar: 'فانوس السماء' } };
  deco.scale = 1.25;
  deco.interactionPrompt = 'Light Lantern';
  contents.worldObjects = [deco];

  const ready = attachAssetsAndSync(project, contents, [dModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  assert.equal(runtimeRes.entriesByCategory.decorations.length, 1);

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const decoJson = JSON.parse(await zip.file('data/world_objects.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === deco.id), false);
  const dReg = regJson.contentIndex.find((e) => e.id === deco.id)!;
  assert.equal(dReg.type, 'decorations');
  assert.equal(dReg.nameEn, 'Sky Lantern');
  const dData = decoJson.entries.find((e) => e.id === deco.id)!;
  assert.equal(dData.scale, 1.25);
  assert.equal(dData.interactionPrompt, 'Light Lantern');
});

// 10. Invalid decoration blocks export
test('10. Invalid decoration (empty name or missing model) fails validation and blocks export', async () => {
  const modId = 'com.test.deco_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Deco Mod');
  const dModel = makeTypedModel(modId, 'bad_deco.woa3d', 'Bad Deco', 'decorations', 'decorations', 'crystal-obelisk');
  const badDeco = createDefaultWorldObject(modId, new Set(), dModel.asset.path);
  badDeco.name = '';
  contents.worldObjects = [badDeco];
  const broken = attachAssetsAndSync(project, contents, [dModel]);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 11. Monsters, NPCs, Materials register exactly once in data/registry.json
test('11. Monsters, NPCs, and Materials register exactly once (no duplicate content/entries or alias registry double-registration)', async () => {
  const modId = 'com.test.unique_entities';
  const { project, contents } = buildCleanBaseProject(modId, 'Unique Entities Mod');
  const npcModel = makeTypedModel(modId, 'warden.woa3d', 'Warden', 'npcs', 'npcs', 'clockwork-sentinel');
  const monsterModel = makeTypedModel(modId, 'sentinel.woa3d', 'Sentinel', 'monsters', 'monsters', 'clockwork-sentinel');

  const npc = createDefaultNpc(modId, new Set(), npcModel.asset.path);
  npc.id = `${modId}:warden_kael`;
  npc.name = 'Warden Kael';
  const monster = createDefaultMonster(modId, new Set(), monsterModel.asset.path);
  monster.id = `${modId}:clockwork_sentinel`;
  monster.name = 'Clockwork Sentinel';
  const mat = createDefaultMaterial(modId, new Set(), 'woa:textures/slate.png');
  mat.id = `${modId}:mat_aether_slate`;
  mat.name = 'Aether Slate';

  contents.npcs = [npc];
  contents.monsters = [monster];
  contents.materials = [mat];

  const ready = attachAssetsAndSync(project, contents, [npcModel, monsterModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    content?: unknown;
    entries: Array<{ id: string; type: string }>;
    contentIndex: Array<{ id: string; type: string }>;
    dataFiles: Record<string, string>;
  };
  const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as {
    registries: Record<string, string>;
  };

  assert.equal(regJson.content, undefined);
  assert.equal(regJson.entries.length, 0);
  assert.equal(regJson.contentIndex.filter((e) => e.id === monster.id).length, 1);
  assert.equal(regJson.contentIndex.filter((e) => e.id === npc.id).length, 1);
  assert.equal(regJson.contentIndex.filter((e) => e.id === mat.id).length, 1);
  assert.equal(Object.values(regJson.dataFiles).includes('data/characters.json'), false);
  assert.equal(Object.values(regJson.dataFiles).includes('data/creatures.json'), false);
  assert.equal(Object.values(modJson.registries).includes('data/characters.json'), false);
  assert.equal(Object.values(modJson.registries).includes('data/creatures.json'), false);
  assert.equal(Object.values(modJson.registries).includes('data/registry.json'), false);
});

// 12. Duplicate registry ID fails explicitly
test('12. Duplicate registry ID (in registry.json or across two mods) fails explicitly in validator and runtime', async () => {
  const modId = 'com.test.dup_reg';
  const dupDoc = validateCanonicalRegistryDocument({
    entries: [
      { id: `${modId}:clockwork_sentinel`, type: 'monsters', name: 'Sentinel' },
      { id: `${modId}:clockwork_sentinel`, type: 'monsters', name: 'Sentinel' },
    ],
  });
  assert.ok(dupDoc.errors.some((e) => e.code === 'DUPLICATE_REGISTRY_ID'));

  const bothArraysDoc = validateCanonicalRegistryDocument({
    content: [{ id: `${modId}:mat_a`, type: 'materials', name: 'Mat A' }],
    entries: [{ id: `${modId}:mat_a`, type: 'materials', name: 'Mat A' }],
  });
  assert.ok(bothArraysDoc.errors.some((e) => e.code === 'DUPLICATE_REGISTRY_ARRAY'));

  // Cross-mod conflict detection in WoamodRuntimeRegistry
  const { project: p1, contents: c1 } = buildCleanBaseProject('com.test.mod_one', 'Mod One');
  const item1 = createDefaultItem('com.test.mod_one', new Set(), 'woa:icons/gem');
  item1.id = 'com.shared.ns:conflict_item';
  c1.items = [item1];
  const ready1 = syncContentFilesInProject(p1, c1);
  // Build raw ZIP for two mods declaring the same entity ID
  const makeRawZip = async (thisModId: string, itemId: string) => {
    const z = new JSZip();
    z.file(
      'mod.json',
      JSON.stringify({
        schemaVersion: 2,
        modApiVersion: 1,
        modId: thisModId,
        name: thisModId,
        version: '1.0.0',
      })
    );
    z.file(
      'data/registry.json',
      JSON.stringify({
        schemaVersion: 2,
        modId: thisModId,
        entries: [{ id: itemId, type: 'items', name: 'Conflict Item', dataFile: 'data/items.json' }],
      })
    );
    z.file(
      'data/items.json',
      JSON.stringify({
        schemaVersion: 2,
        modId: thisModId,
        contentType: 'items',
        entries: [{ id: itemId, name: 'Conflict Item' }],
      })
    );
    return z.generateAsync({ type: 'uint8array' });
  };
  void ready1;
  const runtime = new WoamodRuntimeRegistry();
  const r1 = await runtime.loadArchive(await makeRawZip('com.test.mod_alpha', 'com.test.shared:dup_thing'));
  assert.equal(r1.valid, true, JSON.stringify(r1.errors));
  const r2 = await runtime.loadArchive(await makeRawZip('com.test.mod_beta', 'com.test.shared:dup_thing'));
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.code === 'CROSS_MOD_DUPLICATE_ID'));
});

// 13. Valid quest emits id, title, name, giverNpcId, objectives, rewards
test('13. Valid quest emits id, title, name, giverNpcId, objectives, and rewards in data/quests.json & data/registry.json', async () => {
  const modId = 'com.test.quest_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Quest Mod');
  const npcModel = makeTypedModel(modId, 'npc_kael.woa3d', 'Warden Kael', 'npcs', 'npcs', 'clockwork-sentinel');
  const npc = createDefaultNpc(modId, new Set(), npcModel.asset.path);
  npc.id = `${modId}:warden_kael`;
  const shard = createDefaultItem(modId, new Set(), 'woa:icons/shard');
  shard.id = `${modId}:aether_shard`;

  const quest = createDefaultQuest(modId, new Set(), npc.id, shard.id);
  quest.id = `${modId}:calibrate_beacon`;
  quest.name = 'Calibrate the Beacon';

  contents.npcs = [npc];
  contents.items = [shard];
  contents.quests = [quest];

  const ready = attachAssetsAndSync(project, contents, [npcModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  const exportedQuest = runtimeRes.entriesByCategory.quests[0];
  assert.equal(exportedQuest.title, 'Calibrate the Beacon');
  assert.equal(exportedQuest.giverNpcId, npc.id);
  assert.ok(Array.isArray(exportedQuest.objectives) && exportedQuest.objectives.length > 0);
});

// 14. Invalid quest (missing giverNpcId or empty objectives) fails validation & blocks export
test('14. Invalid quest (missing giverNpcId or empty objectives) fails validation and blocks export', async () => {
  const modId = 'com.test.quest_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Quest Mod');
  const badQuest = createDefaultQuest(modId, new Set(), '', '');
  badQuest.id = `${modId}:broken_quest`;
  badQuest.giverNpcId = '';
  badQuest.objectives = [];
  contents.quests = [badQuest];
  const broken = syncContentFilesInProject(project, contents);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.issues.some((i) => i.severity === 'error' && i.property === 'giverNpcId'));
  assert.ok(val.issues.some((i) => i.severity === 'error' && i.property === 'objectives'));
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 15. Valid recipe emits id, resultItemId, resultQuantity, ingredients
test('15. Valid recipe emits canonical resultItemId, resultQuantity, and ingredients in data/recipes.json & data/registry.json', async () => {
  const modId = 'com.test.recipe_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Recipe Mod');
  const shard = createDefaultItem(modId, new Set(), 'woa:icons/shard');
  shard.id = `${modId}:aether_shard`;
  const tonic = createDefaultItem(modId, new Set(), 'woa:icons/tonic');
  tonic.id = `${modId}:sky_tonic`;
  const recipe = createDefaultRecipe(modId, new Set(), tonic.id, shard.id);
  recipe.id = `${modId}:brew_tonic`;
  recipe.outputQuantity = 2;

  contents.items = [shard, tonic];
  contents.recipes = [recipe];
  const ready = syncContentFilesInProject(project, contents);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  const exportedRecipe = runtimeRes.entriesByCategory.recipes[0];
  assert.equal(exportedRecipe.resultItemId, tonic.id);
  assert.equal(exportedRecipe.resultQuantity, 2);
});

// 16. Invalid recipe (missing resultItemId or empty ingredients) blocks export
test('16. Invalid recipe (missing resultItemId or empty ingredients) fails validation and blocks export', async () => {
  const modId = 'com.test.recipe_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Recipe Mod');
  const badRecipe = createDefaultRecipe(modId, new Set(), '', '');
  badRecipe.outputItemId = '';
  badRecipe.ingredients = [];
  contents.recipes = [badRecipe];
  const broken = syncContentFilesInProject(project, contents);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 17. Valid loot table emits rollsMin, rollsMax, guaranteeOne, non-empty entries
test('17. Valid loot_table emits id, name, rollsMin, rollsMax, guaranteeOne, and entries in data/loot_tables.json & data/registry.json', async () => {
  const modId = 'com.test.loot_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Loot Mod');
  const gem = createDefaultItem(modId, new Set(), 'woa:icons/gem');
  gem.id = `${modId}:sky_gem`;
  const lt = createDefaultLootTable(modId, new Set(), gem.id);
  lt.id = `${modId}:sky_cache`;
  lt.name = 'Sky Cache Loot';

  contents.items = [gem];
  contents.lootTables = [lt];
  const ready = syncContentFilesInProject(project, contents);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  assert.equal(runtimeRes.entriesByCategory.loot_tables.length, 1);

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const lootJson = JSON.parse(await zip.file('data/loot_tables.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  assert.equal(regJson.entries.some((e) => e.id === lt.id), false);
  const ltReg = regJson.contentIndex.find((e) => e.id === lt.id)!;
  assert.equal(ltReg.type, 'loot_tables');
  const ltData = lootJson.entries.find((e) => e.id === lt.id)!;
  assert.ok(Array.isArray(ltData.entries) && ltData.entries.length === 1);
});

// 18. Invalid loot table fails validation & blocks export
test('18. Invalid loot_table (empty entries) fails validation and blocks export', async () => {
  const modId = 'com.test.loot_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Loot Mod');
  const badLt = createDefaultLootTable(modId, new Set(), 'woa:items/coin');
  badLt.entries = [];
  contents.lootTables = [badLt];
  const broken = syncContentFilesInProject(project, contents);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));
});

// 19. Valid spawn rule (standalone + compiled) emits valid target contentType (never 'spawns')
test('19. Valid standalone SpawnDefinition resolves target contentType cleanly and never exports contentType="spawns"', async () => {
  const modId = 'com.test.spawn_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Spawn Mod');
  const mModel = makeTypedModel(modId, 'sentinel.woa3d', 'Sentinel', 'monsters', 'monsters', 'clockwork-sentinel');
  const monster = createDefaultMonster(modId, new Set(), mModel.asset.path);
  monster.id = `${modId}:ridge_sentinel`;
  const spawnRule = createDefaultSpawn(modId, new Set(), monster.id);
  spawnRule.id = `${modId}:ridge_patrol`;

  contents.monsters = [monster];
  contents.spawns = [spawnRule];
  const ready = attachAssetsAndSync(project, contents, [mModel]);
  const exported = await exportModArchiveBlob(ready, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const zip = await JSZip.loadAsync(await exported.blob!.arrayBuffer());
  const spawnsJson = JSON.parse(await zip.file('data/spawns.json')!.async('string')) as {
    entries: Array<{ id: string; contentType: string; targetContentType?: string }>;
  };
  assert.equal(spawnsJson.entries.length, 1);
  assert.equal(spawnsJson.entries[0].contentType, 'monster');
  assert.equal(spawnsJson.entries[0].targetContentType, 'monster');
  assert.ok(CANONICAL_SPAWN_TARGET_SET.has(spawnsJson.entries[0].contentType));
  assert.notEqual(spawnsJson.entries[0].contentType, 'spawns');
});

// 20. Invalid spawn rule with contentType='spawns' fails explicitly
test('20. Invalid spawn rule with contentType="spawns" fails explicitly in diagnostics and runtime parser', async () => {
  const modId = 'com.test.spawn_bad_ct';
  const z = new JSZip();
  z.file('mod.json', JSON.stringify({ schemaVersion: 2, modApiVersion: 1, modId, name: 'Bad Spawn', version: '1.0.0' }));
  z.file(
    'data/monsters.json',
    JSON.stringify({ schemaVersion: 2, modId, contentType: 'monsters', entries: [{ id: `${modId}:slime`, name: 'Slime' }] })
  );
  z.file(
    'data/spawns.json',
    JSON.stringify({
      schemaVersion: 2,
      modId,
      contentType: 'spawns',
      entries: [
        {
          id: `${modId}:slime_spawn`,
          name: 'Slime Spawn',
          entityId: `${modId}:slime`,
          contentType: 'spawns',
          spawnPoints: [{ x: 0, y: 0, z: 0 }],
          biomes: ['plains'],
        },
      ],
    })
  );
  z.file(
    'data/registry.json',
    JSON.stringify({
      schemaVersion: 2,
      modId,
      entries: [
        { id: `${modId}:slime`, type: 'monsters', name: 'Slime', dataFile: 'data/monsters.json' },
        { id: `${modId}:slime_spawn`, type: 'spawns', name: 'Slime Spawn', entityId: `${modId}:slime`, targetContentType: 'monster', dataFile: 'data/spawns.json' },
      ],
    })
  );

  const spawnDiag = await diagnoseWoamodSpawnArchive(z);
  assert.equal(spawnDiag.valid, false);
  assert.ok(spawnDiag.errors.some((e) => /unsupported contentType/i.test(e)));

  const rt = await parseAndValidateWoamodArchive(z);
  assert.equal(rt.valid, false);
  assert.ok(rt.errors.some((e) => e.code === 'UNSUPPORTED_SPAWN_CONTENT_TYPE'));
});

// 21. Valid sound cue with packaged WAV exports cleanly with audioPath
test('21. Valid sound cue with packaged WAV exports audioPath under assets/sounds/* and passes runtime asset verification', async () => {
  const modId = 'com.test.audio_valid';
  const { project, contents } = buildCleanBaseProject(modId, 'Valid Audio Mod');
  const wavImport = await importLocalAssetFile(
    modId,
    new File([toArrayBuffer(createMinimalWavBytes())], 'waystone_chime.wav', { type: 'audio/wav' }),
    project.files.map((f) => f.path)
  );
  const cue = createDefaultAudioCue(modId, new Set(), wavImport.asset.path);
  cue.id = `${modId}:sfx_waystone_chime`;
  cue.name = 'Waystone Chime';
  contents.audioCues = [cue];

  const ready = syncContentFilesInProject(
    { ...project, assets: [...project.assets, wavImport.asset], files: [...project.files, wavImport.fileNode] },
    contents
  );
  const exported = await exportModArchiveBlob(ready, 'universal', { confirmWarnings: true });
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));

  const runtimeRes = await parseAndValidateWoamodArchive(exported.blob!);
  assert.equal(runtimeRes.valid, true, JSON.stringify(runtimeRes.errors));
  const exportedSound = runtimeRes.entriesByCategory.sounds[0];
  assert.equal(exportedSound.audioPath, 'assets/sounds/waystone_chime.wav');
  assert.equal(exportedSound.assetPath, 'assets/sounds/waystone_chime.wav');
});

// 22. Sound cue missing audioPath or referencing missing ZIP audio fails explicitly
test('22. Sound cue missing audioPath or referencing missing audio file fails explicitly in validation and runtime', async () => {
  const modId = 'com.test.audio_invalid';
  const { project, contents } = buildCleanBaseProject(modId, 'Invalid Audio Mod');
  const badCue = createDefaultAudioCue(modId, new Set(), '');
  badCue.assetPath = '';
  contents.audioCues = [badCue];
  const broken = syncContentFilesInProject(project, contents);
  const val = await validateModProject(broken, [broken], 'universal');
  assert.ok(val.errorCount > 0);
  await assert.rejects(() => exportModArchiveBlob(broken, 'universal'));

  // Missing audio file inside archive
  const z = new JSZip();
  z.file('mod.json', JSON.stringify({ schemaVersion: 2, modApiVersion: 1, modId, name: 'Missing Audio File', version: '1.0.0' }));
  z.file(
    'data/audio.json',
    JSON.stringify({
      schemaVersion: 2,
      modId,
      contentType: 'sounds',
      entries: [{ id: `${modId}:sfx_missing`, name: 'Missing SFX', audioPath: 'assets/sounds/missing.wav' }],
    })
  );
  z.file(
    'data/registry.json',
    JSON.stringify({
      schemaVersion: 2,
      modId,
      entries: [{ id: `${modId}:sfx_missing`, type: 'sounds', name: 'Missing SFX', audioPath: 'assets/sounds/missing.wav', dataFile: 'data/audio.json' }],
    })
  );
  const rt = await parseAndValidateWoamodArchive(z);
  assert.equal(rt.valid, false);
  assert.ok(rt.errors.some((e) => e.code === 'MISSING_PACKAGED_ASSET'));
});

// 23. Full .woamod E2E verification across Skyreach Relics & templates + idempotent reload
test('23. E2E Skyreach Relics & all non-blank templates export cleanly, pass runtime validation with 0 skipped/duplicate entries, and reload idempotently', async () => {
  const sampleProject = createStarterSampleProject();
  const sampleExport = await exportModArchiveBlob(sampleProject, 'universal');
  assert.equal(sampleExport.report.success, true, JSON.stringify(sampleExport.report.diagnostics));
  assert.ok(sampleExport.blob);

  const diag = await diagnoseWoamodPackage(sampleExport.blob, sampleProject);
  assert.equal(diag.valid, true, JSON.stringify(diag.errors));
  const verifiedSpawn = await verifyExportedWoamodArchive(sampleExport.blob, sampleProject);
  assert.equal(verifiedSpawn.valid, true, JSON.stringify(verifiedSpawn.errors));

  const runtime = new WoamodRuntimeRegistry();
  const firstLoad = await runtime.loadArchive(sampleExport.blob);
  assert.equal(firstLoad.valid, true, JSON.stringify(firstLoad.errors));
  assert.equal(firstLoad.skippedCount, 0);
  assert.equal(firstLoad.idempotentReloaded, false);
  assert.ok(firstLoad.registeredCount >= 14);
  const idsAfterFirst = runtime.getRegisteredIds();

  // Reload exact same mod a second time -> idempotent, zero duplicate IDs, exact same registry set
  const secondLoad = await runtime.loadArchive(sampleExport.blob);
  assert.equal(secondLoad.valid, true, JSON.stringify(secondLoad.errors));
  assert.equal(secondLoad.skippedCount, 0);
  assert.equal(secondLoad.idempotentReloaded, true);
  assert.equal(secondLoad.registeredCount, firstLoad.registeredCount);
  assert.deepEqual(runtime.getRegisteredIds(), idsAfterFirst);

  // Also verify every starter template that ships starter content exports & loads cleanly
  for (const tpl of MOD_TEMPLATES) {
    const tplProj = createModProject({
      modId: `com.test.tpl_${tpl.id.replace(/-/g, '_')}`,
      name: `Template ${tpl.id}`,
      version: '1.0.0',
      author: 'QA',
      description: `Template verification for ${tpl.id}`,
      supportedGameVersion: DEFAULT_GAME_VERSION,
      categories: tpl.recommendedCategories,
      templateId: tpl.id,
    });
    const exp = await exportModArchiveBlob(tplProj, 'universal', { confirmWarnings: true });
    assert.equal(exp.report.success, true, `Template ${tpl.id} failed: ${JSON.stringify(exp.report.diagnostics)}`);
    const rt = await parseAndValidateWoamodArchive(exp.blob!, { allowSameModCrossRefWarnings: true });
    assert.equal(rt.valid, true, `Template ${tpl.id} runtime parse failed: ${JSON.stringify(rt.errors)}`);
    assert.equal(rt.skippedCount, 0);
  }
});

// 24. Versioning, game metadata separation, & deterministic ordering across exports
test('24. Versioning enforces modApiVersion=1 vs modApiVersion=2, keeps game metadata separate, and produces deterministic sorted exports', async () => {
  const sample = createStarterSampleProject();
  const expA = await exportModArchiveBlob(sample, 'universal');
  const expB = await exportModArchiveBlob(sample, 'universal');
  assert.ok(expA.blob && expB.blob);

  const zipA = await JSZip.loadAsync(await expA.blob.arrayBuffer());
  const zipB = await JSZip.loadAsync(await expB.blob.arrayBuffer());

  // Deterministic registry & data files
  assert.equal(
    await zipA.file('data/registry.json')!.async('string'),
    await zipB.file('data/registry.json')!.async('string'),
    'data/registry.json must be byte-for-byte deterministic across exports'
  );
  assert.equal(
    await zipA.file('data/quests.json')!.async('string'),
    await zipB.file('data/quests.json')!.async('string'),
    'data/quests.json must be byte-for-byte deterministic across exports'
  );

  // Game version metadata separation
  const modJson = JSON.parse(await zipA.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.equal(modJson.modApiVersion, 1);
  assert.equal(typeof modJson.supportedGameVersion, 'string');
  assert.equal(typeof modJson.minSupportedGameVersion, 'string');
  assert.equal(typeof modJson.modCreatorVersion, 'string');

  // Unsupported modApiVersion = 2 rejected clearly
  const bumpedZip = await JSZip.loadAsync(await expA.blob.arrayBuffer());
  bumpedZip.file('mod.json', JSON.stringify({ ...modJson, modApiVersion: MAX_SUPPORTED_MOD_API_VERSION + 1 }));
  const bumpedRt = await parseAndValidateWoamodArchive(bumpedZip);
  assert.equal(bumpedRt.valid, false);
  assert.ok(bumpedRt.errors.some((e) => e.code === 'UNSUPPORTED_MOD_API_VERSION'));
});

// 25. Skyreach Relics exact-once registration across all 14 reported IDs, single authoritative path & no spawn contentType='spawns'
test('25. Skyreach Relics registers all 14 content IDs + spawns exactly once with numeric x/z coords and zero data/registry.json duplication', async () => {
  const sample = createStarterSampleProject();
  const exported = await exportModArchiveBlob(sample, 'universal');
  assert.equal(exported.report.success, true, JSON.stringify(exported.report.diagnostics));
  assert.ok(exported.blob);

  const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as {
    modId: string;
    registries: Record<string, string>;
  };
  const regJson = JSON.parse(await zip.file('data/registry.json')!.async('string')) as {
    entries: Array<Record<string, unknown>>;
    contentIndex: Array<Record<string, unknown>>;
  };
  const spawnsJson = JSON.parse(await zip.file('data/spawns.json')!.async('string')) as {
    contentType?: string;
    collectionType?: string;
    entries: Array<Record<string, unknown>>;
    worldSpawns: Array<Record<string, unknown>>;
  };

  assert.equal(Object.values(modJson.registries).includes('data/registry.json'), false);
  assert.equal(regJson.entries.length, 0, 'data/registry.json.entries must not duplicate data/*.json entries');
  assert.equal(spawnsJson.contentType, undefined);
  assert.equal(spawnsJson.collectionType, 'spawns');

  for (const sp of [...spawnsJson.entries, ...spawnsJson.worldSpawns]) {
    assert.notEqual(sp.contentType, 'spawns');
    assert.ok(CANONICAL_SPAWN_TARGET_SET.has(String(sp.contentType)), `Invalid spawn contentType: ${String(sp.contentType)}`);
    assert.equal(typeof sp.x, 'number');
    assert.equal(typeof sp.z, 'number');
    assert.ok(Number.isFinite(sp.x) && Number.isFinite(sp.z));
  }

  const runtime = new WoamodRuntimeRegistry();
  const loadRes = await runtime.loadArchive(exported.blob);
  assert.equal(loadRes.valid, true, JSON.stringify(loadRes.errors));
  assert.equal(loadRes.alreadyLoaded, false);

  const expected14Ids = [
    'com.adventureforge.skyreach_relics:mat_aether_slate',
    'com.adventureforge.skyreach_relics:sfx_astral_slash',
    'com.adventureforge.skyreach_relics:aether_shard',
    'com.adventureforge.skyreach_relics:sky_tonic',
    'com.adventureforge.skyreach_relics:relic_broadsword',
    'com.adventureforge.skyreach_relics:skyguard_cuirass',
    'com.adventureforge.skyreach_relics:loot_waystone_cache',
    'com.adventureforge.skyreach_relics:craft_sky_tonic',
    'com.adventureforge.skyreach_relics:clockwork_sentinel',
    'com.adventureforge.skyreach_relics:warden_kael',
    'com.adventureforge.skyreach_relics:skyreach_waystone_shrine',
    'com.adventureforge.skyreach_relics:world_ridge_waystone',
    'com.adventureforge.skyreach_relics:echoes_of_the_spire',
    'com.adventureforge.skyreach_relics:skyreach_calibration',
  ];
  const allIds = runtime.getRegisteredIds();
  for (const id of expected14Ids) {
    assert.equal(allIds.filter((x) => x === id).length, 1, `Expected ${id} to register exactly once`);
  }
});

// 26. Runtime lifecycle tests: double load, details-screen read, world switch, unload/reload, and transactional errors
test('26. Runtime lifecycle: idempotent reload, UI details inspection, world transition, unload/reload, conflict detection, and spawn validation', async () => {
  const sample = createStarterSampleProject();
  const exported = await exportModArchiveBlob(sample, 'universal');
  assert.ok(exported.blob);

  const runtime = new WoamodRuntimeRegistry();

  // Test 1: Load Skyreach Relics once
  const load1 = await runtime.loadArchive(exported.blob);
  assert.equal(load1.valid, true);
  assert.equal(load1.alreadyLoaded, false);
  const initialIds = runtime.getRegisteredIds();

  // Test 2: Load Skyreach Relics twice -> idempotent, zero duplicates, alreadyLoaded=true
  const load2 = await runtime.loadArchive(exported.blob);
  assert.equal(load2.valid, true);
  assert.equal(load2.alreadyLoaded, true);
  assert.equal(load2.registeredCount, load1.registeredCount);
  assert.deepEqual(runtime.getRegisteredIds(), initialIds);

  // Test 3: Open and close mod details screen repeatedly -> zero duplicate registration
  for (let i = 0; i < 5; i++) {
    const session = runtime.getLoadedModSession(sample.manifest.modId);
    assert.ok(session);
    assert.equal(session.registeredIds.length, initialIds.length);
  }
  assert.deepEqual(runtime.getRegisteredIds(), initialIds);

  // Test 4: Simulate world change / return without re-registering mod
  assert.equal(runtime.isModLoaded(sample.manifest.modId), true);
  const loadOnReturn = await runtime.loadArchive(exported.blob);
  assert.equal(loadOnReturn.alreadyLoaded, true);
  assert.deepEqual(runtime.getRegisteredIds(), initialIds);

  // Test 5: Unload mod -> reload mod cleanly
  const unloaded = runtime.unloadMod(sample.manifest.modId);
  assert.equal(unloaded, true);
  assert.equal(runtime.isModLoaded(sample.manifest.modId), false);
  assert.equal(runtime.getRegisteredIds().length, 0);
  const reloaded = await runtime.reloadArchive(exported.blob);
  assert.equal(reloaded.valid, true);
  assert.equal(reloaded.alreadyLoaded, false);
  assert.deepEqual(runtime.getRegisteredIds(), initialIds);

  // Test 6: Same canonical object registered twice internally -> idempotent, no duplicate
  const sameObjRes = runtime.registerRecordIdempotent({
    id: 'com.test.idem:custom_item',
    modId: 'com.test.idem',
    category: 'items',
    dataFile: 'data/items.json',
    data: { id: 'com.test.idem:custom_item', name: 'Idem Item', value: 10 },
  });
  assert.equal(sameObjRes.status, 'registered');
  const repeatSameObjRes = runtime.registerRecordIdempotent({
    id: 'com.test.idem:custom_item',
    modId: 'com.test.idem',
    category: 'items',
    dataFile: 'data/items.json',
    data: { value: 10, name: 'Idem Item', id: 'com.test.idem:custom_item' },
  });
  assert.equal(repeatSameObjRes.status, 'idempotent');

  // Test 7: Two different objects with the same ID -> real conflict error
  assert.throws(() =>
    runtime.registerRecordIdempotent({
      id: 'com.test.idem:custom_item',
      modId: 'com.test.idem',
      category: 'items',
      dataFile: 'data/items.json',
      data: { id: 'com.test.idem:custom_item', name: 'Conflicting Item', value: 99 },
    })
  );
  runtime.unloadMod('com.test.idem');
  const snapshotBeforeInvalid = runtime.getRegisteredIds();

  // Test 8 & 9: Absolute spawn missing x or z -> fails before commit, runtime unmodified
  const badCoordZip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  badCoordZip.file(
    'data/spawns.json',
    JSON.stringify({
      schemaVersion: 2,
      recordType: 'content_collection',
      modId: 'com.test.bad_spawn_coords',
      entries: [
        {
          id: 'com.test.bad_spawn_coords:spawn_no_z',
          name: 'Broken Coord Spawn',
          entityId: 'com.test.bad_spawn_coords:slime',
          contentId: 'com.test.bad_spawn_coords:slime',
          contentType: 'monster',
          ruleSource: 'content_spawn_config',
          mode: 'absolute',
          x: 15,
          y: 2,
          biomes: ['plains'],
        },
      ],
    })
  );
  badCoordZip.file(
    'mod.json',
    JSON.stringify({
      schemaVersion: 2,
      modApiVersion: 1,
      modId: 'com.test.bad_spawn_coords',
      name: 'Bad Spawn Coords',
      version: '1.0.0',
    })
  );
  badCoordZip.file(
    'data/monsters.json',
    JSON.stringify({
      schemaVersion: 2,
      modId: 'com.test.bad_spawn_coords',
      entries: [{ id: 'com.test.bad_spawn_coords:slime', name: 'Slime' }],
    })
  );
  badCoordZip.file(
    'data/registry.json',
    JSON.stringify({ schemaVersion: 2, modId: 'com.test.bad_spawn_coords', entries: [] })
  );
  const badCoordRes = await runtime.loadArchive(badCoordZip);
  assert.equal(badCoordRes.valid, false);
  assert.ok(badCoordRes.errors.some((e) => e.code === 'INVALID_SPAWN_COORDINATES'));
  assert.equal(runtime.isModLoaded('com.test.bad_spawn_coords'), false);
  assert.deepEqual(runtime.getRegisteredIds(), snapshotBeforeInvalid);

  // Test 10: Unsupported spawn contentType='spawns' -> fails before commit, runtime unmodified
  const badCtZip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  badCtZip.file(
    'mod.json',
    JSON.stringify({
      schemaVersion: 2,
      modApiVersion: 1,
      modId: 'com.test.bad_spawn_ct2',
      name: 'Bad Spawn CT',
      version: '1.0.0',
    })
  );
  badCtZip.file(
    'data/monsters.json',
    JSON.stringify({
      schemaVersion: 2,
      modId: 'com.test.bad_spawn_ct2',
      entries: [{ id: 'com.test.bad_spawn_ct2:slime', name: 'Slime' }],
    })
  );
  badCtZip.file(
    'data/spawns.json',
    JSON.stringify({
      schemaVersion: 2,
      modId: 'com.test.bad_spawn_ct2',
      entries: [
        {
          id: 'com.test.bad_spawn_ct2:spawn_bad_ct',
          name: 'Bad CT Spawn',
          entityId: 'com.test.bad_spawn_ct2:slime',
          contentType: 'spawns',
          x: 10,
          y: 0,
          z: 20,
          spawnPoints: [{ x: 10, y: 0, z: 20 }],
          biomes: ['plains'],
        },
      ],
    })
  );
  badCtZip.file(
    'data/registry.json',
    JSON.stringify({ schemaVersion: 2, modId: 'com.test.bad_spawn_ct2', entries: [] })
  );
  const badCtRes = await runtime.loadArchive(badCtZip);
  assert.equal(badCtRes.valid, false);
  assert.ok(badCtRes.errors.some((e) => e.code === 'UNSUPPORTED_SPAWN_CONTENT_TYPE'));
  assert.equal(runtime.isModLoaded('com.test.bad_spawn_ct2'), false);
  assert.deepEqual(runtime.getRegisteredIds(), snapshotBeforeInvalid);
});
