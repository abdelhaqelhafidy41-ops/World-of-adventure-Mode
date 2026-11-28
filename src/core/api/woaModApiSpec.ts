import { t } from '@/src/i18n';
import { ModCompatibilityInfo, ModManifest, TargetPlatform } from '@/src/types/mod';

export const WOA_MOD_API_SCHEMA = 'woa.mod-api.v1';
export const WOA_MOD_API_VERSION = '1.0.0';
export const WOA_PACKAGE_FORMAT_VERSION = 2;
export const WOA_COMPATIBLE_PACKAGE_FORMATS = [1, 2];
export const CURRENT_GAME_VERSION = '1.1.25';
export const MIN_SUPPORTED_GAME_VERSION = '1.1.24';
export const DEFAULT_GAME_VERSION = CURRENT_GAME_VERSION;
export const CURRENT_MOD_CONTENT_SCHEMA_VERSION = 2;
export const SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS = [1, 2] as const;

export const CANONICAL_CONTENT_TYPES = [
  'item',
  'weapon',
  'armor',
  'character',
  'npc',
  'monster',
  'creature',
  'animal',
  'building',
  'structure',
  'biome',
  'block',
  'resource',
  'recipe',
  'quest',
  'event',
  'spawn',
  'world_rule',
  'dialogue',
  'sound',
  'music',
  'texture',
  'model',
  'animation',
  'particle',
  'effect',
  'localization',
  'script',
  'behavior',
  'prefab',
  'loot_table',
  'material',
  'world_object',
  'world_map',
  'procedural_rule',
  'logic_graph',
  'custom_extension',
] as const;

export type CanonicalContentType = (typeof CANONICAL_CONTENT_TYPES)[number];

const CANONICAL_CONTENT_TYPE_SET = new Set<string>(CANONICAL_CONTENT_TYPES);

const CANONICAL_CONTENT_TYPE_ALIASES: Record<string, CanonicalContentType> = {
  item: 'item',
  items: 'item',
  weapon: 'weapon',
  weapons: 'weapon',
  sword: 'weapon',
  melee: 'weapon',
  armor: 'armor',
  armors: 'armor',
  character: 'character',
  characters: 'character',
  npc: 'npc',
  npcs: 'npc',
  quest_giver: 'npc',
  merchant: 'npc',
  monster: 'monster',
  monsters: 'monster',
  enemy: 'monster',
  boss: 'monster',
  creature: 'creature',
  creatures: 'creature',
  entity: 'creature',
  entities: 'creature',
  animal: 'animal',
  animals: 'animal',
  companion: 'animal',
  mount: 'animal',
  building: 'building',
  buildings: 'building',
  structure: 'structure',
  structures: 'structure',
  biome: 'biome',
  biomes: 'biome',
  block: 'block',
  blocks: 'block',
  resource: 'resource',
  resources: 'resource',
  recipe: 'recipe',
  recipes: 'recipe',
  quest: 'quest',
  quests: 'quest',
  event: 'event',
  events: 'event',
  spawn: 'spawn',
  spawns: 'spawn',
  world_spawn: 'spawn',
  world_rule: 'world_rule',
  world_rules: 'world_rule',
  dialogue: 'dialogue',
  dialogues: 'dialogue',
  sound: 'sound',
  sounds: 'sound',
  audio: 'sound',
  audio_cue: 'sound',
  sfx: 'sound',
  music: 'music',
  ambience: 'music',
  texture: 'texture',
  textures: 'texture',
  image: 'texture',
  icon: 'texture',
  model: 'model',
  models: 'model',
  model3d: 'model',
  '3d-model': 'model',
  '3d_model': 'model',
  woa3d: 'model',
  animation: 'animation',
  animations: 'animation',
  particle: 'particle',
  particles: 'particle',
  effect: 'effect',
  effects: 'effect',
  localization: 'localization',
  locale: 'localization',
  script: 'script',
  scripts: 'script',
  behavior: 'behavior',
  behaviors: 'behavior',
  ai_behavior: 'behavior',
  ai_behaviors: 'behavior',
  prefab: 'prefab',
  prefabs: 'prefab',
  loot_table: 'loot_table',
  loot_tables: 'loot_table',
  material: 'material',
  materials: 'material',
  world_object: 'world_object',
  world_objects: 'world_object',
  decoration: 'world_object',
  decorations: 'world_object',
  prop: 'world_object',
  props: 'world_object',
  world_map: 'world_map',
  world_maps: 'world_map',
  world: 'world_map',
  worlds: 'world_map',
  procedural_rule: 'procedural_rule',
  procedural_rules: 'procedural_rule',
  procedural: 'procedural_rule',
  logic_graph: 'logic_graph',
  logic_graphs: 'logic_graph',
  visual_logic_graph: 'logic_graph',
  custom_extension: 'custom_extension',
  custom: 'custom_extension',
};

export function isDisallowedGenericDataCategory(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'data';
}

export function normalizeCanonicalContentType(raw: unknown): CanonicalContentType | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!cleaned || cleaned === 'data') return null;
  if (CANONICAL_CONTENT_TYPE_SET.has(cleaned)) {
    return cleaned as CanonicalContentType;
  }
  return CANONICAL_CONTENT_TYPE_ALIASES[cleaned] ?? null;
}

export const DATA_CONTENT_FILE_SEMANTIC_TYPES: Record<string, CanonicalContentType> = {
  'data/items.json': 'item',
  'data/weapons.json': 'weapon',
  'data/armor.json': 'armor',
  'data/characters.json': 'character',
  'data/npcs.json': 'npc',
  'data/monsters.json': 'monster',
  'data/creatures.json': 'creature',
  'data/animals.json': 'animal',
  'data/buildings.json': 'building',
  'data/structures.json': 'structure',
  'data/biomes.json': 'biome',
  'data/blocks.json': 'block',
  'data/resources.json': 'resource',
  'data/recipes.json': 'recipe',
  'data/quests.json': 'quest',
  'data/events.json': 'event',
  'data/spawns.json': 'spawn',
  'data/dialogues.json': 'dialogue',
  'data/world_rules.json': 'world_rule',
  'data/animations.json': 'animation',
  'data/audio.json': 'sound',
  'data/materials.json': 'material',
  'data/loot_tables.json': 'loot_table',
  'data/world_objects.json': 'world_object',
  'data/prefabs.json': 'prefab',
  'data/ai_behaviors.json': 'behavior',
  'data/worlds.json': 'world_map',
  'data/procedural.json': 'procedural_rule',
  'data/logic_graphs.json': 'logic_graph',
};

export const PACKAGE_METADATA_FILE_PATHS = new Set<string>([
  'mod.json',
  'mod.manifest.json',
  'compatibility.json',
  'build-metadata.json',
  'data/registry.json',
  'data/assets.json',
  'data/load_order.json',
]);

export function isPackageMetadataFilePath(filePath: string): boolean {
  return PACKAGE_METADATA_FILE_PATHS.has(filePath.trim().toLowerCase());
}

export function getSemanticContentTypeForFilePath(
  filePath: string
): CanonicalContentType | null {
  const norm = filePath.trim().replace(/\\/g, '/').toLowerCase();
  if (isPackageMetadataFilePath(norm)) return null;
  if (DATA_CONTENT_FILE_SEMANTIC_TYPES[norm]) {
    return DATA_CONTENT_FILE_SEMANTIC_TYPES[norm];
  }
  if (norm.startsWith('localization/') && norm.endsWith('.json')) {
    return 'localization';
  }
  return null;
}

const SEMANTIC_COMPATIBILITY_GROUPS: Record<CanonicalContentType, readonly CanonicalContentType[]> = {
  item: ['item', 'weapon', 'armor', 'resource', 'block', 'world_object', 'custom_extension', 'model'],
  weapon: ['weapon', 'model'],
  armor: ['armor', 'item', 'character', 'weapon', 'model'],
  character: ['character', 'npc', 'model'],
  npc: ['npc', 'character', 'model'],
  monster: ['monster', 'creature', 'animal', 'model'],
  creature: ['creature', 'monster', 'animal', 'model'],
  animal: ['animal', 'creature', 'monster', 'model'],
  building: ['building', 'structure', 'world_object', 'block', 'model'],
  structure: ['structure', 'building', 'world_object', 'block', 'model'],
  biome: ['biome', 'world_object', 'block', 'resource', 'building', 'model'],
  block: ['block', 'building', 'structure', 'world_object', 'item', 'model'],
  resource: ['resource', 'world_object', 'item', 'biome', 'block', 'model'],
  recipe: ['recipe'],
  quest: ['quest'],
  event: ['event', 'world_rule'],
  spawn: ['spawn'],
  world_rule: ['world_rule', 'event'],
  dialogue: ['dialogue'],
  sound: ['sound', 'music'],
  music: ['music', 'sound'],
  texture: ['texture'],
  model: ['model', 'item', 'weapon', 'armor', 'character', 'npc', 'monster', 'creature', 'animal', 'building', 'structure', 'biome', 'block', 'resource', 'world_object'],
  animation: ['animation'],
  particle: ['particle', 'effect'],
  effect: ['effect', 'particle'],
  localization: ['localization'],
  script: ['script', 'behavior'],
  behavior: ['behavior', 'script'],
  prefab: ['prefab', 'building', 'structure', 'world_object'],
  loot_table: ['loot_table'],
  material: ['material'],
  world_object: ['world_object', 'building', 'structure', 'biome', 'block', 'resource', 'item', 'model'],
  world_map: ['world_map'],
  procedural_rule: ['procedural_rule'],
  logic_graph: ['logic_graph'],
  custom_extension: ['custom_extension', 'item', 'world_object', 'model'],
};

export function areSemanticContentTypesCompatible(
  modelOrCandidate: unknown,
  targetContentType: unknown
): boolean {
  const candidate = normalizeCanonicalContentType(modelOrCandidate);
  const target = normalizeCanonicalContentType(targetContentType);
  if (!candidate || !target) return false;
  if (candidate === target) return true;
  const allowed = SEMANTIC_COMPATIBILITY_GROUPS[target];
  return Boolean(allowed && allowed.includes(candidate));
}

export interface ParsedGameVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export interface GameVersionValidationResult {
  valid: boolean;
  code?: 'missing' | 'invalid_format' | 'below_minimum';
  error?: string;
  parsed?: ParsedGameVersion;
}

const GAME_VERSION_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const MIN_GAME_VERSION_TUPLE: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch'> = {
  major: 1,
  minor: 1,
  patch: 24,
};

export function parseGameVersion(version: string): ParsedGameVersion | null {
  const match = GAME_VERSION_REGEX.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || undefined,
  };
}

export function compareGameVersionTuples(
  a: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch'>,
  b: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch'>
): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function validateSupportedGameVersion(
  version: string | undefined | null
): GameVersionValidationResult {
  const trimmed = (version ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      code: 'missing',
      error: t('createMod.errGameVersionFormat'),
    };
  }
  const parsed = parseGameVersion(trimmed);
  if (!parsed) {
    return {
      valid: false,
      code: 'invalid_format',
      error: t('createMod.errGameVersionFormat'),
    };
  }
  if (compareGameVersionTuples(parsed, MIN_GAME_VERSION_TUPLE) < 0) {
    return {
      valid: false,
      code: 'below_minimum',
      error: t('createMod.errGameVersionMin'),
      parsed,
    };
  }
  return { valid: true, parsed };
}

export function validateMaxGameVersion(
  maxVersion: string | undefined | null,
  minOrTargetVersion?: string | null
): {
  valid: boolean;
  code?: 'invalid_format' | 'below_minimum' | 'below_target';
  parsed?: ParsedGameVersion;
} {
  const trimmed = (maxVersion ?? '').trim();
  if (!trimmed) {
    return { valid: true };
  }
  const parsed = parseGameVersion(trimmed);
  if (!parsed) {
    return { valid: false, code: 'invalid_format' };
  }
  if (compareGameVersionTuples(parsed, MIN_GAME_VERSION_TUPLE) < 0) {
    return { valid: false, code: 'below_minimum', parsed };
  }
  const baseline = minOrTargetVersion ? parseGameVersion(minOrTargetVersion) : null;
  if (baseline && compareGameVersionTuples(parsed, baseline) < 0) {
    return { valid: false, code: 'below_target', parsed };
  }
  return { valid: true, parsed };
}

export function parseSchemaVersionNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const match = /^v?(\d+)$/i.exec(raw.trim());
    if (match) {
      return Number(match[1]);
    }
  }
  return null;
}

export function isSupportedContentSchemaVersion(raw: unknown): boolean {
  const num = parseSchemaVersionNumber(raw);
  return num !== null && (SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS as readonly number[]).includes(num);
}

export function getCentralGameCompatibilityConfig() {
  return {
    currentGameVersion: CURRENT_GAME_VERSION,
    minSupportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
    modApiSchema: WOA_MOD_API_SCHEMA,
    modApiVersion: WOA_MOD_API_VERSION,
    packageFormatVersion: WOA_PACKAGE_FORMAT_VERSION,
    currentContentSchemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
    supportedContentSchemaVersions: [...SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS],
  };
}

export interface ModApiSchemaField {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

export interface ModApiDomainSpec {
  id: string;
  title: string;
  file: string;
  schemaId: string;
  sinceApiVersion: string;
  summary: string;
  fields: ModApiSchemaField[];
  exampleJson: string;
}

export interface PackageCompatibilityRule {
  formatVersion: number;
  label: string;
  gameVersions: string;
  supportedFiles: string[];
  migrationBehavior: string;
}

export const WOA_COMPATIBILITY_MATRIX: PackageCompatibilityRule[] = [
  {
    formatVersion: 1,
    label: '.woamod Format v1 (Legacy Manifest)',
    gameVersions: `${MIN_SUPPORTED_GAME_VERSION}+ (Legacy)`,
    supportedFiles: [
      'mod.json / mod.manifest.json',
      'data/items.json, data/weapons.json, data/armor.json, data/npcs.json, data/monsters.json',
      'localization/en.json',
      'assets/models/*, assets/textures/*, assets/sounds/*',
    ],
    migrationBehavior:
      'Automatically upgraded on load by World of Adventure 1.1.24+: missing extended registries (lootTables, dialogues, worldObjects, animations, audio, materials) initialize empty without breaking existing IDs.',
  },
  {
    formatVersion: 2,
    label: '.woamod Format v2 (Data-Driven Mod API v1)',
    gameVersions: `${MIN_SUPPORTED_GAME_VERSION}+ (Current: ${CURRENT_GAME_VERSION})`,
    supportedFiles: [
      'mod.json ($schema: woa.mod.v1) + compatibility.json',
      'All core content registries + data/characters.json + data/creatures.json',
      'data/animations.json, data/audio.json, data/materials.json, data/loot_tables.json, data/dialogues.json, data/world_objects.json, data/events.json, data/load_order.json',
      'localization/<locale>.json (multi-language)',
    ],
    migrationBehavior:
      'Preserves all v1 directory paths and manifest keys while embedding explicit compatibility metadata, deterministic load order rules, and declarative engine bindings.',
  },
];

export const WOA_MOD_API_DOMAINS: ModApiDomainSpec[] = [
  {
    id: 'manifest',
    title: 'Manifest & Load Order',
    file: 'mod.json / data/load_order.json',
    schemaId: 'woa.mod.v1',
    sinceApiVersion: '1.0.0',
    summary:
      'Top-level declarative metadata, version bounds, dependency constraints, and deterministic module load ordering. No native binaries or DLLs permitted for standard mods.',
    fields: [
      { name: 'modId', type: 'string (reverse-domain)', required: true, description: 'Unique namespace prefix for all registered IDs (e.g. com.studio.skyreach).' },
      { name: 'version', type: 'string (SemVer)', required: true, description: 'Semantic version used for dependency constraint resolution.' },
      { name: 'modApiVersion', type: 'string', required: true, description: 'Mod API contract version targeting e.g. "1.0.0".' },
      { name: 'packageFormatVersion', type: 'number', required: true, description: 'Archive layout version (2 for current .woamod, backward-compatible with 1).' },
      { name: 'compatibility.requiresNativeCode', type: 'boolean (false)', required: true, description: 'Always false for standard data-driven mods across Windows and Android.' },
      { name: 'loadOrder', type: '{ priority, loadAfter[], loadBefore[] }', required: false, description: 'Deterministic override ordering relative to core or companion mods.' },
    ],
    exampleJson: JSON.stringify(
      {
        $schema: 'woa.mod.v1',
        schemaVersion: 2,
        packageFormatVersion: 2,
        modApiSchema: 'woa.mod-api.v1',
        modApiVersion: '1.0.0',
        modId: 'com.adventureforge.skyreach_relics',
        version: '1.2.0',
        supportedGameVersion: CURRENT_GAME_VERSION,
        compatibility: {
          executionMode: 'data-driven',
          requiresNativeCode: false,
          supportedGameVersion: CURRENT_GAME_VERSION,
          minGameVersion: MIN_SUPPORTED_GAME_VERSION,
          compatiblePackageFormats: [1, 2],
        },
        loadOrder: {
          priority: 100,
          loadAfter: ['woa.core'],
          loadBefore: [],
        },
      },
      null,
      2
    ),
  },
  {
    id: 'entities_gear',
    title: 'Items, Weapons, Armor, NPCs & Creatures',
    file: 'data/items.json · weapons.json · armor.json · npcs.json · monsters.json',
    schemaId: 'woa.content.v1',
    sinceApiVersion: '1.0.0',
    summary:
      'Every content record uses namespaced "modId:object_id" identifiers resolved by the World of Adventure data registry at boot without native scripting.',
    fields: [
      { name: 'id', type: 'string (modId:object_id)', required: true, description: 'Cross-mod unique content identifier.' },
      { name: 'name / description', type: 'string', required: true, description: 'Fallback display text (overridable via localization/<locale>.json).' },
      { name: 'model / icon / sound', type: 'asset path or woa:*', required: true, description: 'Verified relative archive asset path under assets/ or engine built-in URI.' },
      { name: 'loot', type: 'LootDropEntry[]', required: false, description: 'Inline probabilistic drops or reference to data/loot_tables.json.' },
    ],
    exampleJson: JSON.stringify(
      {
        $schema: 'woa.content.v1',
        contentType: 'weapon',
        entries: [
          {
            id: 'com.adventureforge.skyreach_relics:relic_broadsword',
            name: 'Relic Broadsword',
            damage: 34,
            attackSpeed: 1.15,
            range: 2.6,
            animation: 'swing_two_handed',
            sound: 'woa:sfx/sword_resonance',
            model: 'assets/models/relic_broadsword.woa3d',
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'quests_dialogue',
    title: 'Quests, Branches & Dialogue Trees',
    file: 'data/quests.json · data/dialogues.json',
    schemaId: 'woa.dialogue.v1',
    sinceApiVersion: '1.0.0',
    summary:
      'Declarative quest state machines (kill, collect, talk, reach_location) linked cleanly to directed acyclic quest chains and branching NPC dialogue trees.',
    fields: [
      { name: 'chain.prerequisiteQuestIds', type: 'string[]', required: false, description: 'Quests that must reach Completed state before offer.' },
      { name: 'chain.nextQuestId', type: 'string', required: false, description: 'Optional follow-up quest unlocked immediately upon completion.' },
      { name: 'nodes[].choices', type: 'DialogueChoice[]', required: false, description: 'Data-driven player dialogue branches with optional state condition expressions.' },
      { name: 'nodes[].questTriggerId', type: 'string', required: false, description: 'Declarative quest start/advance hook fired when entering the node.' },
    ],
    exampleJson: JSON.stringify(
      {
        $schema: 'woa.dialogue.v1',
        entries: [
          {
            id: 'com.adventureforge.skyreach_relics:warden_kael_tree',
            npcId: 'com.adventureforge.skyreach_relics:warden_kael',
            rootNodeId: 'node_greeting',
            nodes: [
              {
                id: 'node_greeting',
                speakerName: 'Warden Kael',
                mood: 'quest',
                text: 'The ridge beacon went dark at dawn. Will you help?',
                choices: [
                  { id: 'c1', label: 'I will recalibrate it.', nextNodeId: 'node_accept' },
                ],
              },
            ],
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'world_loot_spawns',
    title: 'World Objects, Loot Tables, Buildings & Spawns',
    file: 'data/world_objects.json · loot_tables.json · buildings.json · spawns.json',
    schemaId: 'woa.world.v1',
    sinceApiVersion: '1.0.0',
    summary:
      'Data-driven placement of interactive shrines, chests, portals, doors, harvest nodes, modular buildings, weighted loot tables, and regional spawn rules.',
    fields: [
      { name: 'objectType', type: 'shrine | chest | portal | door | harvest_node | prop | trigger_zone', required: true, description: 'Engine interaction handler bound declaratively.' },
      { name: 'lootTableId', type: 'string (modId:loot_id)', required: false, description: 'Shared weighted drop table from data/loot_tables.json.' },
      { name: 'biomes / timeOfDay', type: 'string[] / enum', required: true, description: 'Region and day/night filters enforced by the world streaming scheduler.' },
    ],
    exampleJson: JSON.stringify(
      {
        $schema: 'woa.world_object.v1',
        entries: [
          {
            id: 'com.adventureforge.skyreach_relics:ridge_waystone_shrine',
            objectType: 'shrine',
            model: 'assets/models/skyreach_waystone.woa3d',
            biome: 'skyreach_highlands',
            interactionPrompt: 'Attune Waystone',
            collisionEnabled: true,
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'presentation',
    title: 'Animations, Audio Cues, Materials & Localization',
    file: 'data/animations.json · audio.json · materials.json · localization/*.json',
    schemaId: 'woa.presentation.v1',
    sinceApiVersion: '1.0.0',
    summary:
      'Cross-platform PBR material presets, spatial audio cues, animation timing/hit-frame triggers, and multi-locale string tables loaded dynamically by the engine.',
    fields: [
      { name: 'animations[].hitFrameNormalized', type: 'number (0..1)', required: true, description: 'Normalized timeline trigger for weapon damage/sound events.' },
      { name: 'audioCues[].bus', type: 'sfx | ambience | music | ui', required: true, description: 'Mixer bus routing and spatial attenuation distance.' },
      { name: 'materials[].shaderProfile', type: 'pbr_standard | crystal_emissive | ...', required: true, description: 'Platform-safe shader preset compatible with Windows & Android.' },
      { name: 'localization/<locale>.json', type: 'Record<string, string>', required: true, description: 'Key-value localized string map resolved by key fallback to "en".' },
    ],
    exampleJson: JSON.stringify(
      {
        $schema: 'woa.audio.v1',
        entries: [
          {
            id: 'com.adventureforge.skyreach_relics:sfx_waystone_chime',
            bus: 'sfx',
            assetPath: 'assets/sounds/waystone_chime.wav',
            volume: 0.85,
            spatial: true,
            maxDistanceMeters: 28,
          },
        ],
      },
      null,
      2
    ),
  },
];

export function buildModCompatibilityInfo(
  manifest: ModManifest,
  targetPlatform: TargetPlatform
): ModCompatibilityInfo {
  const cleanMax = manifest.maxGameVersion?.trim();
  return {
    modApiSchema: WOA_MOD_API_SCHEMA,
    modApiVersion: manifest.modApiVersion || WOA_MOD_API_VERSION,
    packageFormatVersion: manifest.packageFormatVersion || WOA_PACKAGE_FORMAT_VERSION,
    compatiblePackageFormats: [...WOA_COMPATIBLE_PACKAGE_FORMATS],
    supportedGameVersion: manifest.supportedGameVersion,
    minGameVersion: manifest.minGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION,
    ...(cleanMax ? { maxGameVersion: cleanMax } : {}),
    executionModel: 'data-driven',
    requiresNativeCode: false,
    backwardCompatible: true,
    targetPlatforms:
      targetPlatform === 'universal'
        ? manifest.targetPlatforms
        : [targetPlatform],
  };
}

export function getWoaCompatibilityMatrix(): PackageCompatibilityRule[] {
  return WOA_COMPATIBILITY_MATRIX.map((rule) =>
    rule.formatVersion === 1
      ? {
          ...rule,
          label: t('apiSpec.compat.v1.label'),
          migrationBehavior: t('apiSpec.compat.v1.migration'),
        }
      : {
          ...rule,
          label: t('apiSpec.compat.v2.label'),
          migrationBehavior: t('apiSpec.compat.v2.migration'),
        }
  );
}

const FIELD_DESC_KEY_BY_NAME: Record<string, Parameters<typeof t>[0]> = {
  modId: 'apiSpec.field.modId',
  version: 'apiSpec.field.version',
  modApiVersion: 'apiSpec.field.modApiVersion',
  packageFormatVersion: 'apiSpec.field.packageFormatVersion',
  'compatibility.requiresNativeCode': 'apiSpec.field.requiresNative',
  loadOrder: 'apiSpec.field.loadOrder',
  id: 'apiSpec.field.id',
  'name / description': 'apiSpec.field.nameDesc',
  'model / icon / sound': 'apiSpec.field.assetRefs',
  loot: 'apiSpec.field.loot',
  'chain.prerequisiteQuestIds': 'apiSpec.field.prereqQuests',
  'chain.nextQuestId': 'apiSpec.field.nextQuest',
  'nodes[].choices': 'apiSpec.field.choices',
  'nodes[].questTriggerId': 'apiSpec.field.questTrigger',
  objectType: 'apiSpec.field.objectType',
  lootTableId: 'apiSpec.field.lootTableId',
  'biomes / timeOfDay': 'apiSpec.field.biomesTime',
  'animations[].hitFrameNormalized': 'apiSpec.field.hitFrame',
  'audioCues[].bus': 'apiSpec.field.audioBus',
  'materials[].shaderProfile': 'apiSpec.field.shaderProfile',
  'localization/<locale>.json': 'apiSpec.field.locTable',
};

export function getWoaModApiDomains(): ModApiDomainSpec[] {
  return WOA_MOD_API_DOMAINS.map((domain) => ({
    ...domain,
    title: t(`apiSpec.domain.${domain.id}.title` as Parameters<typeof t>[0]),
    summary: t(`apiSpec.domain.${domain.id}.summary` as Parameters<typeof t>[0]),
    fields: domain.fields.map((f) => ({
      ...f,
      description: FIELD_DESC_KEY_BY_NAME[f.name]
        ? t(FIELD_DESC_KEY_BY_NAME[f.name])
        : f.description,
    })),
  }));
}

export function buildModApiSpecJson(): string {
  return JSON.stringify(
    {
      $schema: 'https://worldofadventure.dev/schemas/mod-api.v1.json',
      apiSchema: WOA_MOD_API_SCHEMA,
      apiVersion: WOA_MOD_API_VERSION,
      packageFormatVersion: WOA_PACKAGE_FORMAT_VERSION,
      compatiblePackageFormats: WOA_COMPATIBLE_PACKAGE_FORMATS,
      executionModel: 'data-driven',
      requiresNativeCode: false,
      domains: WOA_MOD_API_DOMAINS.map((d) => ({
        id: d.id,
        title: d.title,
        file: d.file,
        schemaId: d.schemaId,
        sinceApiVersion: d.sinceApiVersion,
        fields: d.fields,
      })),
      compatibilityMatrix: WOA_COMPATIBILITY_MATRIX,
    },
    null,
    2
  );
}
