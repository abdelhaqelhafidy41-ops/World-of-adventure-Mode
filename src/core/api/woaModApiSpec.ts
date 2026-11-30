import {
  GAME_COMPATIBILITY_CONFIG,
  getBuildMetadata,
  normalizeGameVersionTag,
} from '@/src/core/version';
import { t } from '@/src/i18n';
import type { ModContentDatabase } from '@/src/types/content';
import type { AssetModCategory, GameVersionRangeSpec, ModCapabilityCompatibilitySummary, ModCompatibilityInfo, ModManifest, TargetPlatform } from '@/src/types/mod';

export { getBuildMetadata, normalizeGameVersionTag };

export const CANONICAL_CONTENT_TYPES = [
  'items',
  'weapons',
  'armor',
  'tools',
  'consumables',
  'resources',
  'characters',
  'npcs',
  'animals',
  'creatures',
  'monsters',
  'buildings',
  'structures',
  'decorations',
  'blocks',
  'biomes',
  'quests',
  'recipes',
  'dialogs',
  'loot_tables',
  'world_rules',
  'spawns',
  'spawn_rules',
  'events',
  'triggers',
  'animations',
  'materials',
  'textures',
  'sounds',
  'models_3d',
  'localization',
  'configuration',
  'music',
  'particles',
  'effects',
  'scripts',
  'behaviors',
  'prefabs',
  'world_maps',
  'procedural_rules',
  'logic_graphs',
  'custom_extension',
] as const;

export type CanonicalContentType = (typeof CANONICAL_CONTENT_TYPES)[number];

export interface ContentTypeRegistryEntry {
  id: CanonicalContentType;
  aliases: readonly string[];
  dataFile: string | null;
  alternateDataFiles: readonly string[];
  allowedModelCategories: readonly AssetModCategory[];
  hasModelReference: boolean;
}

const CANONICAL_CONTENT_TYPE_SET = new Set<string>(CANONICAL_CONTENT_TYPES);

const CANONICAL_CONTENT_TYPE_ALIASES: Record<string, CanonicalContentType> = {
  item: 'items',
  items: 'items',
  weapon: 'weapons',
  weapons: 'weapons',
  sword: 'weapons',
  melee: 'weapons',
  armor: 'armor',
  armors: 'armor',
  tool: 'tools',
  tools: 'tools',
  consumable: 'consumables',
  consumables: 'consumables',
  resource: 'resources',
  resources: 'resources',
  character: 'characters',
  characters: 'characters',
  player: 'characters',
  npc: 'npcs',
  npcs: 'npcs',
  quest_giver: 'npcs',
  merchant: 'npcs',
  animal: 'animals',
  animals: 'animals',
  companion: 'animals',
  mount: 'animals',
  creature: 'creatures',
  creatures: 'creatures',
  entity: 'creatures',
  entities: 'creatures',
  monster: 'monsters',
  monsters: 'monsters',
  enemy: 'monsters',
  boss: 'monsters',
  building: 'buildings',
  buildings: 'buildings',
  structure: 'structures',
  structures: 'structures',
  decoration: 'decorations',
  decorations: 'decorations',
  prop: 'decorations',
  props: 'decorations',
  world_object: 'decorations',
  world_objects: 'decorations',
  block: 'blocks',
  blocks: 'blocks',
  biome: 'biomes',
  biomes: 'biomes',
  quest: 'quests',
  quests: 'quests',
  recipe: 'recipes',
  recipes: 'recipes',
  dialog: 'dialogs',
  dialogs: 'dialogs',
  dialogue: 'dialogs',
  dialogues: 'dialogs',
  loot_table: 'loot_tables',
  loot_tables: 'loot_tables',
  world_rule: 'world_rules',
  world_rules: 'world_rules',
  spawn: 'spawns',
  spawns: 'spawns',
  world_spawn: 'spawns',
  spawn_rule: 'spawn_rules',
  spawn_rules: 'spawn_rules',
  event: 'events',
  events: 'events',
  trigger: 'triggers',
  triggers: 'triggers',
  animation: 'animations',
  animations: 'animations',
  material: 'materials',
  materials: 'materials',
  texture: 'textures',
  textures: 'textures',
  image: 'textures',
  icon: 'textures',
  sound: 'sounds',
  sounds: 'sounds',
  audio: 'sounds',
  audio_cue: 'sounds',
  sfx: 'sounds',
  model: 'models_3d',
  models: 'models_3d',
  model3d: 'models_3d',
  models_3d: 'models_3d',
  '3d-model': 'models_3d',
  '3d_model': 'models_3d',
  woa3d: 'models_3d',
  localization: 'localization',
  locale: 'localization',
  configuration: 'configuration',
  config: 'configuration',
  settings: 'configuration',
  music: 'music',
  ambience: 'music',
  particle: 'particles',
  particles: 'particles',
  effect: 'effects',
  effects: 'effects',
  script: 'scripts',
  scripts: 'scripts',
  behavior: 'behaviors',
  behaviors: 'behaviors',
  ai_behavior: 'behaviors',
  ai_behaviors: 'behaviors',
  prefab: 'prefabs',
  prefabs: 'prefabs',
  world_map: 'world_maps',
  world_maps: 'world_maps',
  world: 'world_maps',
  worlds: 'world_maps',
  procedural_rule: 'procedural_rules',
  procedural_rules: 'procedural_rules',
  procedural: 'procedural_rules',
  logic_graph: 'logic_graphs',
  logic_graphs: 'logic_graphs',
  visual_logic_graph: 'logic_graphs',
  custom_extension: 'custom_extension',
  custom: 'custom_extension',
};

export const CONTENT_TYPE_REGISTRY: Record<CanonicalContentType, ContentTypeRegistryEntry> = {
  items: { id: 'items', aliases: ['item', 'items'], dataFile: 'data/items.json', alternateDataFiles: [], allowedModelCategories: ['items', 'tools', 'consumables', 'resources'], hasModelReference: false },
  weapons: { id: 'weapons', aliases: ['weapon', 'weapons'], dataFile: 'data/weapons.json', alternateDataFiles: [], allowedModelCategories: ['weapons'], hasModelReference: true },
  armor: { id: 'armor', aliases: ['armor', 'armors'], dataFile: 'data/armor.json', alternateDataFiles: [], allowedModelCategories: ['armor', 'items'], hasModelReference: true },
  tools: { id: 'tools', aliases: ['tool', 'tools'], dataFile: 'data/tools.json', alternateDataFiles: ['data/items.json'], allowedModelCategories: ['tools', 'items'], hasModelReference: true },
  consumables: { id: 'consumables', aliases: ['consumable', 'consumables'], dataFile: 'data/consumables.json', alternateDataFiles: ['data/items.json'], allowedModelCategories: ['consumables', 'items'], hasModelReference: false },
  resources: { id: 'resources', aliases: ['resource', 'resources'], dataFile: 'data/resources.json', alternateDataFiles: ['data/items.json'], allowedModelCategories: ['resources', 'items'], hasModelReference: false },
  characters: { id: 'characters', aliases: ['character', 'characters'], dataFile: 'data/characters.json', alternateDataFiles: [], allowedModelCategories: ['characters', 'npcs'], hasModelReference: true },
  npcs: { id: 'npcs', aliases: ['npc', 'npcs'], dataFile: 'data/npcs.json', alternateDataFiles: ['data/characters.json'], allowedModelCategories: ['npcs', 'characters'], hasModelReference: true },
  animals: { id: 'animals', aliases: ['animal', 'animals'], dataFile: 'data/animals.json', alternateDataFiles: ['data/creatures.json'], allowedModelCategories: ['animals', 'creatures'], hasModelReference: true },
  creatures: { id: 'creatures', aliases: ['creature', 'creatures'], dataFile: 'data/creatures.json', alternateDataFiles: ['data/monsters.json'], allowedModelCategories: ['creatures', 'monsters', 'animals'], hasModelReference: true },
  monsters: { id: 'monsters', aliases: ['monster', 'monsters'], dataFile: 'data/monsters.json', alternateDataFiles: ['data/creatures.json'], allowedModelCategories: ['monsters', 'creatures'], hasModelReference: true },
  buildings: { id: 'buildings', aliases: ['building', 'buildings'], dataFile: 'data/buildings.json', alternateDataFiles: [], allowedModelCategories: ['buildings'], hasModelReference: true },
  structures: { id: 'structures', aliases: ['structure', 'structures'], dataFile: 'data/structures.json', alternateDataFiles: [], allowedModelCategories: ['structures'], hasModelReference: true },
  decorations: { id: 'decorations', aliases: ['decoration', 'decorations', 'world_object', 'world_objects', 'prop', 'props'], dataFile: 'data/world_objects.json', alternateDataFiles: ['data/decorations.json'], allowedModelCategories: ['decorations'], hasModelReference: true },
  blocks: { id: 'blocks', aliases: ['block', 'blocks'], dataFile: 'data/blocks.json', alternateDataFiles: [], allowedModelCategories: ['blocks'], hasModelReference: true },
  biomes: { id: 'biomes', aliases: ['biome', 'biomes'], dataFile: 'data/biomes.json', alternateDataFiles: [], allowedModelCategories: ['decorations', 'blocks'], hasModelReference: false },
  quests: { id: 'quests', aliases: ['quest', 'quests'], dataFile: 'data/quests.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  recipes: { id: 'recipes', aliases: ['recipe', 'recipes'], dataFile: 'data/recipes.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  dialogs: { id: 'dialogs', aliases: ['dialog', 'dialogs', 'dialogue', 'dialogues'], dataFile: 'data/dialogues.json', alternateDataFiles: ['data/dialogs.json'], allowedModelCategories: [], hasModelReference: false },
  loot_tables: { id: 'loot_tables', aliases: ['loot_table', 'loot_tables'], dataFile: 'data/loot_tables.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  world_rules: { id: 'world_rules', aliases: ['world_rule', 'world_rules'], dataFile: 'data/world_rules.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  spawns: { id: 'spawns', aliases: ['spawn', 'spawns'], dataFile: 'data/spawns.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  spawn_rules: { id: 'spawn_rules', aliases: ['spawn_rule', 'spawn_rules'], dataFile: 'data/spawn_rules.json', alternateDataFiles: ['data/spawns.json'], allowedModelCategories: [], hasModelReference: false },
  events: { id: 'events', aliases: ['event', 'events'], dataFile: 'data/events.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  triggers: { id: 'triggers', aliases: ['trigger', 'triggers'], dataFile: 'data/triggers.json', alternateDataFiles: ['data/events.json'], allowedModelCategories: [], hasModelReference: false },
  animations: { id: 'animations', aliases: ['animation', 'animations'], dataFile: 'data/animations.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  materials: { id: 'materials', aliases: ['material', 'materials'], dataFile: 'data/materials.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  textures: { id: 'textures', aliases: ['texture', 'textures'], dataFile: null, alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  sounds: { id: 'sounds', aliases: ['sound', 'sounds', 'audio'], dataFile: 'data/audio.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  models_3d: { id: 'models_3d', aliases: ['model', 'models', 'model3d', 'models_3d', 'woa3d'], dataFile: null, alternateDataFiles: [], allowedModelCategories: [], hasModelReference: true },
  localization: { id: 'localization', aliases: ['localization', 'locale'], dataFile: 'localization/en.json', alternateDataFiles: ['localization/ar.json'], allowedModelCategories: [], hasModelReference: false },
  configuration: { id: 'configuration', aliases: ['configuration', 'config'], dataFile: 'data/configuration.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  music: { id: 'music', aliases: ['music', 'ambience'], dataFile: 'data/audio.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  particles: { id: 'particles', aliases: ['particle', 'particles'], dataFile: null, alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  effects: { id: 'effects', aliases: ['effect', 'effects'], dataFile: null, alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  scripts: { id: 'scripts', aliases: ['script', 'scripts'], dataFile: null, alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  behaviors: { id: 'behaviors', aliases: ['behavior', 'behaviors', 'ai_behavior'], dataFile: 'data/ai_behaviors.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  prefabs: { id: 'prefabs', aliases: ['prefab', 'prefabs'], dataFile: 'data/prefabs.json', alternateDataFiles: [], allowedModelCategories: ['buildings', 'structures', 'decorations'], hasModelReference: true },
  world_maps: { id: 'world_maps', aliases: ['world_map', 'world_maps', 'worlds'], dataFile: 'data/worlds.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  procedural_rules: { id: 'procedural_rules', aliases: ['procedural_rule', 'procedural_rules'], dataFile: 'data/procedural.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  logic_graphs: { id: 'logic_graphs', aliases: ['logic_graph', 'logic_graphs'], dataFile: 'data/logic_graphs.json', alternateDataFiles: [], allowedModelCategories: [], hasModelReference: false },
  custom_extension: { id: 'custom_extension', aliases: ['custom_extension', 'custom'], dataFile: null, alternateDataFiles: [], allowedModelCategories: ['items', 'decorations'], hasModelReference: false },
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
  'data/items.json': 'items',
  'data/weapons.json': 'weapons',
  'data/armor.json': 'armor',
  'data/tools.json': 'tools',
  'data/consumables.json': 'consumables',
  'data/resources.json': 'resources',
  'data/characters.json': 'characters',
  'data/npcs.json': 'npcs',
  'data/animals.json': 'animals',
  'data/creatures.json': 'creatures',
  'data/monsters.json': 'monsters',
  'data/buildings.json': 'buildings',
  'data/structures.json': 'structures',
  'data/decorations.json': 'decorations',
  'data/world_objects.json': 'decorations',
  'data/blocks.json': 'blocks',
  'data/biomes.json': 'biomes',
  'data/quests.json': 'quests',
  'data/recipes.json': 'recipes',
  'data/dialogs.json': 'dialogs',
  'data/dialogues.json': 'dialogs',
  'data/loot_tables.json': 'loot_tables',
  'data/world_rules.json': 'world_rules',
  'data/spawns.json': 'spawns',
  'data/spawn_rules.json': 'spawn_rules',
  'data/events.json': 'events',
  'data/triggers.json': 'triggers',
  'data/animations.json': 'animations',
  'data/materials.json': 'materials',
  'data/audio.json': 'sounds',
  'data/configuration.json': 'configuration',
  'data/prefabs.json': 'prefabs',
  'data/ai_behaviors.json': 'behaviors',
  'data/worlds.json': 'world_maps',
  'data/procedural.json': 'procedural_rules',
  'data/logic_graphs.json': 'logic_graphs',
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
  items: ['items', 'tools', 'consumables', 'resources', 'models_3d'],
  weapons: ['weapons', 'models_3d'],
  armor: ['armor', 'items', 'models_3d'],
  tools: ['tools', 'items', 'models_3d'],
  consumables: ['consumables', 'items', 'models_3d'],
  resources: ['resources', 'items', 'models_3d'],
  characters: ['characters', 'npcs', 'models_3d'],
  npcs: ['npcs', 'characters', 'models_3d'],
  animals: ['animals', 'creatures', 'models_3d'],
  creatures: ['creatures', 'monsters', 'animals', 'models_3d'],
  monsters: ['monsters', 'creatures', 'models_3d'],
  buildings: ['buildings', 'models_3d'],
  structures: ['structures', 'models_3d'],
  decorations: ['decorations', 'models_3d'],
  blocks: ['blocks', 'models_3d'],
  biomes: ['biomes', 'decorations', 'blocks', 'resources', 'models_3d'],
  quests: ['quests'],
  recipes: ['recipes'],
  dialogs: ['dialogs'],
  loot_tables: ['loot_tables'],
  world_rules: ['world_rules', 'events'],
  spawns: ['spawns', 'spawn_rules'],
  spawn_rules: ['spawn_rules', 'spawns'],
  events: ['events', 'triggers', 'world_rules'],
  triggers: ['triggers', 'events'],
  animations: ['animations'],
  materials: ['materials'],
  textures: ['textures'],
  sounds: ['sounds', 'music'],
  models_3d: [
    'models_3d',
    'items',
    'weapons',
    'armor',
    'tools',
    'consumables',
    'resources',
    'characters',
    'npcs',
    'animals',
    'creatures',
    'monsters',
    'buildings',
    'structures',
    'decorations',
    'blocks',
  ],
  localization: ['localization'],
  configuration: ['configuration'],
  music: ['music', 'sounds'],
  particles: ['particles', 'effects'],
  effects: ['effects', 'particles'],
  scripts: ['scripts', 'behaviors'],
  behaviors: ['behaviors', 'scripts'],
  prefabs: ['prefabs', 'buildings', 'structures', 'decorations', 'models_3d'],
  world_maps: ['world_maps'],
  procedural_rules: ['procedural_rules'],
  logic_graphs: ['logic_graphs'],
  custom_extension: ['custom_extension', 'items', 'decorations', 'models_3d'],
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

export const CURRENT_GAME_VERSION: string = GAME_COMPATIBILITY_CONFIG.currentGameVersion;
export const MIN_SUPPORTED_GAME_VERSION: string =
  GAME_COMPATIBILITY_CONFIG.minSupportedGameVersion;
export const DEFAULT_GAME_VERSION: string = CURRENT_GAME_VERSION;

export const WOA_MOD_API_SCHEMA = 'woa.mod-api.v1';
export const WOA_MOD_API_VERSION: number = GAME_COMPATIBILITY_CONFIG.modApiVersion;
export const MAX_SUPPORTED_MOD_API_VERSION: number =
  GAME_COMPATIBILITY_CONFIG.maximumSupportedModApiVersion;
export const MIN_SUPPORTED_MOD_API_VERSION = 0;
export const WOA_PACKAGE_FORMAT_VERSION: number = GAME_COMPATIBILITY_CONFIG.packageFormatVersion;
export const WOA_COMPATIBLE_PACKAGE_FORMATS =
  GAME_COMPATIBILITY_CONFIG.compatiblePackageFormats;
export const CURRENT_MOD_CONTENT_SCHEMA_VERSION: number =
  GAME_COMPATIBILITY_CONFIG.contentSchemaVersion;
export const SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS =
  GAME_COMPATIBILITY_CONFIG.supportedContentSchemaVersions;

export interface ParsedGameVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export interface GameVersionValidationResult {
  valid: boolean;
  code?: 'missing' | 'invalid_format' | 'below_minimum' | 'above_current';
  error?: string;
  parsed?: ParsedGameVersion;
}

const GAME_VERSION_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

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

const parsedMinGameVersionTuple = parseGameVersion(MIN_SUPPORTED_GAME_VERSION);
if (!parsedMinGameVersionTuple) {
  throw new Error(`Invalid MIN_SUPPORTED_GAME_VERSION="${MIN_SUPPORTED_GAME_VERSION}".`);
}
const MIN_GAME_VERSION_TUPLE: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch'> =
  parsedMinGameVersionTuple;

export function compareGameVersionTuples(
  a: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch' | 'prerelease'>,
  b: Pick<ParsedGameVersion, 'major' | 'minor' | 'patch' | 'prerelease'>
): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease && !b.prerelease) return -1;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && b.prerelease && a.prerelease !== b.prerelease) {
    const aParts = a.prerelease.split('.');
    const bParts = b.prerelease.split('.');
    const len = Math.max(aParts.length, bParts.length);
    for (let i = 0; i < len; i += 1) {
      const ap = aParts[i];
      const bp = bParts[i];
      if (ap === undefined) return -1;
      if (bp === undefined) return 1;
      const aNum = /^\d+$/.test(ap) ? Number(ap) : null;
      const bNum = /^\d+$/.test(bp) ? Number(bp) : null;
      if (aNum !== null && bNum !== null && aNum !== bNum) return aNum - bNum;
      if (aNum !== null && bNum === null) return -1;
      if (aNum === null && bNum !== null) return 1;
      if (ap !== bp) return ap < bp ? -1 : 1;
    }
  }
  return 0;
}

export function compareGameVersions(versionA: string, versionB: string): number {
  const parsedA = parseGameVersion(versionA);
  const parsedB = parseGameVersion(versionB);
  if (!parsedA || !parsedB) {
    throw new Error(
      `Cannot compare invalid SemVer game version(s): "${versionA}" vs "${versionB}".`
    );
  }
  return compareGameVersionTuples(parsedA, parsedB);
}

export function incrementPatchVersion(version: string): string {
  const parsed = parseGameVersion(version);
  if (!parsed) {
    throw new Error(`Cannot increment invalid SemVer game version: "${version}".`);
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

export function enumeratePatchVersionsInRange(
  minVersion: string,
  maxVersion: string
): string[] {
  const minParsed = parseGameVersion(minVersion);
  const maxParsed = parseGameVersion(maxVersion);
  if (!minParsed || !maxParsed) {
    return Array.from(new Set([minVersion.trim(), maxVersion.trim()].filter(Boolean)));
  }
  if (compareGameVersionTuples(maxParsed, minParsed) < 0) {
    return [minVersion.trim()];
  }
  if (
    minParsed.major === maxParsed.major &&
    minParsed.minor === maxParsed.minor &&
    maxParsed.patch - minParsed.patch <= 200
  ) {
    const out: string[] = [];
    for (let p = minParsed.patch; p <= maxParsed.patch; p += 1) {
      out.push(`${minParsed.major}.${minParsed.minor}.${p}`);
    }
    return out;
  }
  return Array.from(new Set([minVersion.trim(), maxVersion.trim()]));
}

export interface SupportedGameVersionObjectShape {
  min?: unknown;
  max?: unknown;
  maxExclusive?: unknown;
  target?: unknown;
}

export function parseSupportedGameVersionInput(raw: unknown): {
  supportedGameVersion: string;
  minGameVersion?: string;
  maxGameVersion?: string;
  maxGameVersionExclusive?: string;
} {
  if (typeof raw === 'string') {
    return { supportedGameVersion: raw.trim() };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as SupportedGameVersionObjectShape;
    const min = typeof obj.min === 'string' && obj.min.trim() ? obj.min.trim() : undefined;
    const max = typeof obj.max === 'string' && obj.max.trim() ? obj.max.trim() : undefined;
    const maxExclusive =
      typeof obj.maxExclusive === 'string' && obj.maxExclusive.trim()
        ? obj.maxExclusive.trim()
        : undefined;
    const target =
      typeof obj.target === 'string' && obj.target.trim() ? obj.target.trim() : undefined;
    return {
      supportedGameVersion: target ?? max ?? min ?? '',
      ...(min ? { minGameVersion: min } : {}),
      ...(max ? { maxGameVersion: max } : {}),
      ...(maxExclusive ? { maxGameVersionExclusive: maxExclusive } : {}),
    };
  }
  return { supportedGameVersion: '' };
}

export function resolveModGameVersionRange(
  manifestLike: {
    supportedGameVersion?: unknown;
    minGameVersion?: string;
    maxGameVersion?: string;
    minimumGameVersion?: string;
    maximumGameVersion?: string;
  },
  options?: {
    currentGameVersion?: string;
    minSupportedGameVersion?: string;
  }
): GameVersionRangeSpec {
  const baselineMin = options?.minSupportedGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION;
  const baselineCurrent = options?.currentGameVersion?.trim() || CURRENT_GAME_VERSION;
  const parsedField = parseSupportedGameVersionInput(manifestLike.supportedGameVersion);

  const rawMin =
    manifestLike.minimumGameVersion?.trim() ||
    manifestLike.minGameVersion?.trim() ||
    parsedField.minGameVersion ||
    baselineMin;
  const resolvedMin = parseGameVersion(rawMin) ? rawMin : baselineMin;

  const rawTarget = parsedField.supportedGameVersion || baselineCurrent;
  const resolvedTarget = parseGameVersion(rawTarget) ? rawTarget : baselineCurrent;

  const explicitMax =
    manifestLike.maximumGameVersion?.trim() ||
    manifestLike.maxGameVersion?.trim() ||
    parsedField.maxGameVersion;
  let resolvedMax: string;
  if (explicitMax && parseGameVersion(explicitMax)) {
    resolvedMax = explicitMax;
  } else {
    resolvedMax = baselineCurrent;
  }
  if (explicitMax && compareGameVersions(resolvedMax, resolvedMin) < 0) {
    resolvedMax = resolvedMin;
  }

  const maxExclusive = incrementPatchVersion(resolvedMax);
  return {
    min: resolvedMin,
    max: resolvedMax,
    maxExclusive,
    expression: `>= ${resolvedMin} < ${maxExclusive}`,
    display: `${resolvedMin} - ${resolvedMax}`,
  };
}

export function isGameVersionInCompatibilityRange(
  gameVersion: string,
  range: Pick<GameVersionRangeSpec, 'min' | 'max' | 'maxExclusive'>
): boolean {
  const candidate = parseGameVersion(gameVersion);
  const minParsed = parseGameVersion(range.min);
  const maxExclusiveParsed = range.maxExclusive
    ? parseGameVersion(range.maxExclusive)
    : parseGameVersion(incrementPatchVersion(range.max));
  if (!candidate || !minParsed || !maxExclusiveParsed) return false;
  return (
    compareGameVersionTuples(candidate, minParsed) >= 0 &&
    compareGameVersionTuples(candidate, maxExclusiveParsed) < 0
  );
}

export interface ModApiCapabilitySpec {
  id: string;
  supportedByRuntime: boolean;
  minGameVersion: string;
  minModApiVersion: number;
  description: string;
}

/**
 * Single authoritative Runtime Capability Manifest.
 * Unverified/deprecated editor tokens (content.core, content.schema.v2, world.spawning,
 * events.engine, audio.spatial, etc.) are explicitly marked `supportedByRuntime: false`
 * and MUST NEVER be auto-emitted into mod.json or accepted as runtime gates.
 */
export const WOA_MOD_API_CAPABILITIES: readonly ModApiCapabilitySpec[] = [
  {
    id: 'assets.woa3d',
    supportedByRuntime: true,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Declarative .woa3d and GLB/OBJ 3D model, texture, and PBR material assets.',
  },
  {
    id: 'localization.multi',
    supportedByRuntime: true,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Multi-locale localization tables (English LTR & Arabic RTL).',
  },
  {
    id: 'content.core',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token (legacy/non-runtime gate).',
  },
  {
    id: 'content.schema.v2',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token (schemaVersion belongs in manifest metadata).',
  },
  {
    id: 'world.spawning',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token (world spawning is standard core data).',
  },
  {
    id: 'events.engine',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token (events are standard data/events.json).',
  },
  {
    id: 'audio.spatial',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token (audio cues use standard audio config).',
  },
  {
    id: 'prefabs.v1',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token.',
  },
  {
    id: 'visual.logic_graphs',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token.',
  },
  {
    id: 'world.procedural',
    supportedByRuntime: false,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 1,
    description: 'Unsupported internal capability token.',
  },
] as const;

export const RUNTIME_CAPABILITY_MANIFEST = WOA_MOD_API_CAPABILITIES;

const CAPABILITY_MAP = new Map<string, ModApiCapabilitySpec>(
  WOA_MOD_API_CAPABILITIES.map((c) => [c.id, c])
);

export function isRuntimeCapabilitySupported(capabilityId: string): boolean {
  const spec = CAPABILITY_MAP.get(capabilityId.trim());
  return Boolean(spec && spec.supportedByRuntime);
}

export function deriveRequiredModCapabilities(
  manifest: Pick<ModManifest, 'requiredCapabilities' | 'packageFormatVersion'>,
  _contents?: Partial<ModContentDatabase>,
  _schemaVersion?: number
): string[] {
  const caps = new Set<string>();
  for (const explicit of manifest.requiredCapabilities ?? []) {
    const trimmed = explicit.trim();
    if (trimmed) caps.add(trimmed);
  }
  return Array.from(caps);
}

export type ModApiVersionStatus = 'valid' | 'missing' | 'invalid';

export type ModApiInvalidReason =
  | 'missing'
  | 'negative'
  | 'non_integer'
  | 'nan'
  | 'malformed'
  | 'non_primitive';

export interface ParsedModApiVersionResult {
  status: ModApiVersionStatus;
  version?: number;
  reason?: ModApiInvalidReason;
  isLegacySemver1?: boolean;
}

export function parseModApiVersion(raw: unknown): ParsedModApiVersionResult {
  if (raw === undefined) {
    return { status: 'missing', reason: 'missing' };
  }
  if (raw === null || typeof raw === 'boolean' || typeof raw === 'object') {
    return { status: 'invalid', reason: 'non_primitive' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { status: 'invalid', reason: 'nan' };
    }
    if (!Number.isInteger(raw)) {
      return { status: 'invalid', reason: 'non_integer' };
    }
    if (raw < 0) {
      return { status: 'invalid', reason: 'negative' };
    }
    return { status: 'valid', version: raw };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { status: 'invalid', reason: 'malformed' };
    }
    if (/^v?-\d+/i.test(trimmed)) {
      return { status: 'invalid', reason: 'negative' };
    }
    if (/^nan$/i.test(trimmed) || /^[-+]?infinity$/i.test(trimmed)) {
      return { status: 'invalid', reason: 'nan' };
    }
    const intMatch = /^v?(0|[1-9]\d*)$/i.exec(trimmed);
    if (intMatch) {
      return { status: 'valid', version: Number(intMatch[1]) };
    }
    if (/^1\.0(?:\.0)?$/.test(trimmed)) {
      return { status: 'invalid', reason: 'non_integer', isLegacySemver1: true };
    }
    if (/^[+-]?\d+(?:\.\d+)+$/.test(trimmed)) {
      return { status: 'invalid', reason: 'non_integer' };
    }
    return { status: 'invalid', reason: 'malformed' };
  }
  return { status: 'invalid', reason: 'malformed' };
}

export function isLegacyModManifestRecord(raw: Record<string, unknown>): boolean {
  const schemaVer = parseSchemaVersionNumber(raw.schemaVersion);
  const pkgVer = parseSchemaVersionNumber(raw.packageFormatVersion);
  if (schemaVer !== null && schemaVer >= 2) {
    // Previously exported Mod Creator v2 manifests used modApiSchema: 'woa.mod-api.v1' with '1.0.0'
    return (
      raw.modApiSchema === 'woa.mod-api.v1' &&
      typeof raw.modApiVersion === 'string' &&
      /^1\.0(?:\.0)?$/.test(raw.modApiVersion.trim())
    );
  }
  if (pkgVer !== null && pkgVer >= 2) {
    return (
      raw.modApiSchema === 'woa.mod-api.v1' &&
      typeof raw.modApiVersion === 'string' &&
      /^1\.0(?:\.0)?$/.test(raw.modApiVersion.trim())
    );
  }
  return (
    raw.$schema === 'woa.mod.v1' ||
    raw.modApiSchema === 'woa.mod-api.v1' ||
    schemaVer === 1 ||
    pkgVer === 1 ||
    (schemaVer === null && pkgVer === null)
  );
}

export type ModApiResolutionState =
  | 'valid'
  | 'legacy_missing_default'
  | 'legacy_semver_upgraded'
  | 'missing'
  | 'invalid';

export interface NormalizedModApiEvaluation {
  rawValue: unknown;
  status: ModApiVersionStatus;
  resolution: ModApiResolutionState;
  resolvedVersion?: number;
  reason?: ModApiInvalidReason;
  isLegacyFormat: boolean;
  maxSupportedVersion: number;
  compatible: boolean;
  errorCode?: 'MISSING_MOD_API_VERSION' | 'INVALID_MOD_API_VERSION' | 'INCOMPATIBLE_MOD_API_VERSION';
  errorMessage?: string;
}

export interface NormalizedModManifestResult {
  manifest: ModManifest;
  modApi: NormalizedModApiEvaluation;
  minModApi?: NormalizedModApiEvaluation;
  effectiveRequiredModApiVersion?: number;
  effectiveMinGameVersion: string;
  effectiveTargetGameVersion: string;
  effectiveMaxGameVersion?: string;
  detectedSchemaVersion?: number;
}

function evaluateSingleModApiField(
  rawValue: unknown,
  isLegacyFormat: boolean,
  options: {
    mode: 'import' | 'validate' | 'runtime' | 'export';
    maxSupportedModApiVersion: number;
    allowLegacyMissingDefault: boolean;
  }
): NormalizedModApiEvaluation {
  const maxApi = options.maxSupportedModApiVersion;
  const parsed = parseModApiVersion(rawValue);

  if (parsed.status === 'valid' && parsed.version !== undefined) {
    if (parsed.version > maxApi) {
      return {
        rawValue,
        status: 'valid',
        resolution: 'valid',
        resolvedVersion: parsed.version,
        isLegacyFormat,
        maxSupportedVersion: maxApi,
        compatible: false,
        errorCode: 'INCOMPATIBLE_MOD_API_VERSION',
        errorMessage: t('validator.incompatibleModApiProblem', {
          requiredApi: String(parsed.version),
          currentApi: String(maxApi),
        }),
      };
    }
    return {
      rawValue,
      status: 'valid',
      resolution: 'valid',
      resolvedVersion: parsed.version,
      isLegacyFormat,
      maxSupportedVersion: maxApi,
      compatible: true,
    };
  }

  if (parsed.status === 'missing') {
    if (options.allowLegacyMissingDefault && isLegacyFormat) {
      const legacyDefault = WOA_MOD_API_VERSION;
      const compatible = legacyDefault >= 0 && legacyDefault <= maxApi;
      return {
        rawValue,
        status: 'missing',
        resolution: 'legacy_missing_default',
        resolvedVersion: legacyDefault,
        reason: 'missing',
        isLegacyFormat: true,
        maxSupportedVersion: maxApi,
        compatible,
        ...(compatible
          ? {}
          : {
              errorCode: 'INCOMPATIBLE_MOD_API_VERSION' as const,
              errorMessage: t('validator.incompatibleModApiProblem', {
                requiredApi: String(legacyDefault),
                currentApi: String(maxApi),
              }),
            }),
      };
    }
    return {
      rawValue,
      status: 'missing',
      resolution: 'missing',
      reason: 'missing',
      isLegacyFormat,
      maxSupportedVersion: maxApi,
      compatible: false,
      errorCode: 'MISSING_MOD_API_VERSION',
      errorMessage: t('validator.invalidOrMissingModApiProblem'),
    };
  }

  if (
    parsed.isLegacySemver1 &&
    isLegacyFormat &&
    (options.mode === 'import' || options.mode === 'export')
  ) {
    const upgraded = WOA_MOD_API_VERSION;
    const compatible = upgraded >= 0 && upgraded <= maxApi;
    return {
      rawValue,
      status: 'valid',
      resolution: 'legacy_semver_upgraded',
      resolvedVersion: upgraded,
      isLegacyFormat: true,
      maxSupportedVersion: maxApi,
      compatible,
    };
  }

  return {
    rawValue,
    status: 'invalid',
    resolution: 'invalid',
    reason: parsed.reason ?? 'malformed',
    isLegacyFormat,
    maxSupportedVersion: maxApi,
    compatible: false,
    errorCode: 'INVALID_MOD_API_VERSION',
    errorMessage: t('validator.invalidOrMissingModApiProblem'),
  };
}

/**
 * Single authoritative manifest normalization helper shared across import, validation,
 * export, and runtime compatibility checks. Never turns missing/invalid values into "-1"
 * and preserves original game version fields & extension metadata.
 */
export function normalizeModManifest(
  rawInput: Record<string, unknown> | Partial<ModManifest>,
  options?: {
    mode?: 'import' | 'validate' | 'runtime' | 'export';
    maxSupportedModApiVersion?: number;
    requireExplicitModApiVersion?: boolean;
  }
): NormalizedModManifestResult {
  const mode = options?.mode ?? 'validate';
  const maxApi =
    options?.maxSupportedModApiVersion !== undefined &&
    Number.isInteger(options.maxSupportedModApiVersion) &&
    options.maxSupportedModApiVersion >= 0
      ? options.maxSupportedModApiVersion
      : MAX_SUPPORTED_MOD_API_VERSION;

  const rawRecord = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const isLegacyFormat = isLegacyModManifestRecord(rawRecord);

  const rawModApi = rawRecord.modApiVersion;
  const rawMinModApi = rawRecord.minModApiVersion;

  const modApiEval = evaluateSingleModApiField(rawModApi, isLegacyFormat, {
    mode,
    maxSupportedModApiVersion: maxApi,
    allowLegacyMissingDefault: !options?.requireExplicitModApiVersion,
  });

  const minModApiEval =
    rawMinModApi !== undefined
      ? evaluateSingleModApiField(rawMinModApi, isLegacyFormat, {
          mode,
          maxSupportedModApiVersion: maxApi,
          allowLegacyMissingDefault: false,
        })
      : undefined;

  const parsedGameVerObj = parseSupportedGameVersionInput(rawRecord.supportedGameVersion);
  const effectiveTargetGameVersion =
    parsedGameVerObj.supportedGameVersion ||
    (typeof rawRecord.targetGameVersion === 'string' ? rawRecord.targetGameVersion.trim() : '') ||
    '';
  const effectiveMinGameVersion =
    (typeof rawRecord.minimumGameVersion === 'string' && rawRecord.minimumGameVersion.trim()) ||
    (typeof rawRecord.minGameVersion === 'string' && rawRecord.minGameVersion.trim()) ||
    parsedGameVerObj.minGameVersion ||
    MIN_SUPPORTED_GAME_VERSION;
  const effectiveMaxGameVersion =
    (typeof rawRecord.maximumGameVersion === 'string' && rawRecord.maximumGameVersion.trim()
      ? rawRecord.maximumGameVersion.trim()
      : undefined) ??
    (typeof rawRecord.maxGameVersion === 'string' && rawRecord.maxGameVersion.trim()
      ? rawRecord.maxGameVersion.trim()
      : undefined) ??
    parsedGameVerObj.maxGameVersion;

  const detectedSchemaVersion =
    parseSchemaVersionNumber(rawRecord.schemaVersion) ??
    parseSchemaVersionNumber(rawRecord.packageFormatVersion) ??
    undefined;

  const normalizedManifest: ModManifest = {
    ...(rawRecord as unknown as ModManifest),
    supportedGameVersion: effectiveTargetGameVersion,
    ...(effectiveMinGameVersion ? { minGameVersion: effectiveMinGameVersion } : {}),
    ...(effectiveMaxGameVersion ? { maxGameVersion: effectiveMaxGameVersion } : {}),
  };

  if (modApiEval.resolvedVersion !== undefined) {
    normalizedManifest.modApiVersion = modApiEval.resolvedVersion;
  } else if (rawModApi === undefined) {
    delete (normalizedManifest as Partial<ModManifest>).modApiVersion;
  }

  if (minModApiEval) {
    if (minModApiEval.resolvedVersion !== undefined) {
      normalizedManifest.minModApiVersion = minModApiEval.resolvedVersion;
    }
  } else {
    delete (normalizedManifest as Partial<ModManifest>).minModApiVersion;
  }

  const effectiveRequiredModApiVersion =
    modApiEval.resolvedVersion !== undefined && minModApiEval?.resolvedVersion !== undefined
      ? Math.max(modApiEval.resolvedVersion, minModApiEval.resolvedVersion)
      : minModApiEval?.resolvedVersion ?? modApiEval.resolvedVersion;

  return {
    manifest: normalizedManifest,
    modApi: modApiEval,
    ...(minModApiEval ? { minModApi: minModApiEval } : {}),
    ...(effectiveRequiredModApiVersion !== undefined ? { effectiveRequiredModApiVersion } : {}),
    effectiveMinGameVersion,
    effectiveTargetGameVersion,
    ...(effectiveMaxGameVersion ? { effectiveMaxGameVersion } : {}),
    ...(detectedSchemaVersion !== undefined ? { detectedSchemaVersion } : {}),
  };
}

export function evaluateModCompatibility(
  input: {
    manifest:
      | (Pick<
          ModManifest,
          | 'supportedGameVersion'
          | 'targetGameVersion'
          | 'minGameVersion'
          | 'maxGameVersion'
          | 'minimumGameVersion'
          | 'maximumGameVersion'
          | 'schemaVersion'
          | 'packageFormatVersion'
          | 'modApiVersion'
          | 'minModApiVersion'
          | 'requiredCapabilities'
        > & {
          $schema?: unknown;
          modApiSchema?: unknown;
        })
      | (Record<string, unknown> & {
          supportedGameVersion?: unknown;
          targetGameVersion?: string;
          minGameVersion?: string;
          maxGameVersion?: string;
          minimumGameVersion?: string;
          maximumGameVersion?: string;
          schemaVersion?: unknown;
          packageFormatVersion?: number;
          modApiVersion?: unknown;
          minModApiVersion?: unknown;
          requiredCapabilities?: string[];
        });
    contents?: Partial<ModContentDatabase>;
    schemaVersion?: number;
  },
  hostContext?: {
    currentGameVersion?: string;
    minSupportedGameVersion?: string;
    modApiVersion?: number;
    maximumSupportedModApiVersion?: number;
    supportedCapabilities?: readonly ModApiCapabilitySpec[];
    enforceStrictMaxGameVersion?: boolean;
    requireExplicitModApiVersion?: boolean;
  }
): ModCapabilityCompatibilitySummary {
  const hostCurrent = hostContext?.currentGameVersion?.trim() || CURRENT_GAME_VERSION;
  const hostMin = hostContext?.minSupportedGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION;
  const hostApiMax =
    hostContext?.maximumSupportedModApiVersion !== undefined &&
    Number.isInteger(hostContext.maximumSupportedModApiVersion) &&
    hostContext.maximumSupportedModApiVersion >= 0
      ? hostContext.maximumSupportedModApiVersion
      : hostContext?.modApiVersion !== undefined &&
          Number.isInteger(hostContext.modApiVersion) &&
          hostContext.modApiVersion >= 0
        ? hostContext.modApiVersion
        : MAX_SUPPORTED_MOD_API_VERSION;
  const hostCaps = hostContext?.supportedCapabilities
    ? new Map(hostContext.supportedCapabilities.map((c) => [c.id, c]))
    : CAPABILITY_MAP;

  const { manifest, contents, schemaVersion } = input;
  const manifestInputRecord: Record<string, unknown> = {
    ...(manifest as Record<string, unknown>),
    ...(schemaVersion !== undefined && manifest.schemaVersion === undefined
      ? { schemaVersion }
      : {}),
  };
  const normalized = normalizeModManifest(manifestInputRecord, {
    mode: 'runtime',
    maxSupportedModApiVersion: hostApiMax,
    requireExplicitModApiVersion: hostContext?.requireExplicitModApiVersion,
  });

  const parsedField = parseSupportedGameVersionInput(manifest.supportedGameVersion);
  const modTargetRaw = parsedField.supportedGameVersion || normalized.effectiveTargetGameVersion;
  const modMinRaw =
    manifest.minimumGameVersion?.trim() ||
    manifest.minGameVersion?.trim() ||
    parsedField.minGameVersion ||
    hostMin;
  const modExplicitMax =
    manifest.maximumGameVersion?.trim() ||
    manifest.maxGameVersion?.trim() ||
    parsedField.maxGameVersion;

  const reasons: string[] = [];

  const parsedHostCurrent = parseGameVersion(hostCurrent);
  const parsedHostMin = parseGameVersion(hostMin);
  const parsedTarget = modTargetRaw ? parseGameVersion(modTargetRaw) : null;
  const parsedModMin = parseGameVersion(modMinRaw);
  const parsedExplicitMax = modExplicitMax ? parseGameVersion(modExplicitMax) : null;

  let gameVersionCompatible = true;
  if (!parsedHostCurrent || !parsedHostMin || !parsedTarget || !parsedModMin) {
    gameVersionCompatible = false;
    reasons.push(
      `Invalid game version declaration (target="${modTargetRaw}", min="${modMinRaw}", host="${hostCurrent}").`
    );
  } else {
    if (compareGameVersionTuples(parsedTarget, parsedHostMin) < 0) {
      gameVersionCompatible = false;
      reasons.push(
        `Mod target game version ${modTargetRaw} is below host minimum supported version ${hostMin}.`
      );
    }
    if (compareGameVersionTuples(parsedModMin, parsedTarget) > 0) {
      gameVersionCompatible = false;
      reasons.push(
        `Mod minimum game version ${modMinRaw} cannot exceed target game version ${modTargetRaw}.`
      );
    }
    if (compareGameVersionTuples(parsedModMin, parsedHostCurrent) > 0) {
      gameVersionCompatible = false;
      reasons.push(
        `Mod requires minimum game version ${modMinRaw}, which exceeds host version ${hostCurrent}.`
      );
    }
    if (compareGameVersionTuples(parsedTarget, parsedHostCurrent) > 0) {
      gameVersionCompatible = false;
      reasons.push(
        `Mod targets World of Adventure ${modTargetRaw}, which is newer than current game version ${hostCurrent}.`
      );
    }
    if (parsedExplicitMax) {
      if (compareGameVersionTuples(parsedExplicitMax, parsedModMin) < 0) {
        gameVersionCompatible = false;
        reasons.push(
          `Mod maximum game version ${modExplicitMax} cannot be lower than minimum version ${modMinRaw}.`
        );
      }
      if (compareGameVersionTuples(parsedExplicitMax, parsedTarget) < 0) {
        gameVersionCompatible = false;
        reasons.push(
          `Mod maximum game version ${modExplicitMax} cannot be lower than target version ${modTargetRaw}.`
        );
      }
      if (
        hostContext?.enforceStrictMaxGameVersion &&
        compareGameVersionTuples(parsedHostCurrent, parsedExplicitMax) > 0
      ) {
        gameVersionCompatible = false;
        reasons.push(
          `Host game version ${hostCurrent} exceeds mod maximum supported version ${modExplicitMax}.`
        );
      }
    }
  }

  let modApiCompatible = normalized.modApi.compatible && (normalized.minModApi?.compatible ?? true);
  if (!normalized.modApi.compatible && normalized.modApi.errorMessage) {
    reasons.push(normalized.modApi.errorMessage);
  } else if (normalized.minModApi && !normalized.minModApi.compatible && normalized.minModApi.errorMessage) {
    reasons.push(normalized.minModApi.errorMessage);
  }

  const requiredCapabilities = deriveRequiredModCapabilities(manifest, contents, schemaVersion);
  const missingCapabilities: string[] = [];
  const unsupportedCapabilitiesForGameVersion: string[] = [];

  for (const capId of requiredCapabilities) {
    const spec = hostCaps.get(capId);
    if (!spec || spec.supportedByRuntime === false) {
      missingCapabilities.push(capId);
      reasons.push(`Required runtime capability "${capId}" is not supported by World of Adventure.`);
      continue;
    }
    const specMinGame = parseGameVersion(spec.minGameVersion);
    if (specMinGame && parsedHostCurrent && compareGameVersionTuples(parsedHostCurrent, specMinGame) < 0) {
      unsupportedCapabilitiesForGameVersion.push(capId);
      reasons.push(
        `Capability "${capId}" requires game version >= ${spec.minGameVersion} (current: ${hostCurrent}).`
      );
    }
    if (spec.minModApiVersion > hostApiMax) {
      unsupportedCapabilitiesForGameVersion.push(capId);
      reasons.push(
        `Capability "${capId}" requires Mod API v${spec.minModApiVersion} (runtime supports up to v${hostApiMax}).`
      );
    }
  }

  const capabilitiesCompatible =
    missingCapabilities.length === 0 && unsupportedCapabilitiesForGameVersion.length === 0;

  return {
    compatible: gameVersionCompatible && modApiCompatible && capabilitiesCompatible,
    gameVersionCompatible,
    modApiCompatible,
    capabilitiesCompatible,
    requiredCapabilities,
    missingCapabilities,
    unsupportedCapabilitiesForGameVersion,
    reasons,
  };
}

export function validateSupportedGameVersion(
  version: string | undefined | null,
  minSupportedVersion = MIN_SUPPORTED_GAME_VERSION,
  currentGameVersion = CURRENT_GAME_VERSION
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
  const minTuple = parseGameVersion(minSupportedVersion) ?? MIN_GAME_VERSION_TUPLE;
  if (compareGameVersionTuples(parsed, minTuple) < 0) {
    return {
      valid: false,
      code: 'below_minimum',
      error: t('createMod.errGameVersionMin'),
      parsed,
    };
  }
  const currentTuple = parseGameVersion(currentGameVersion);
  if (currentTuple && compareGameVersionTuples(parsed, currentTuple) > 0) {
    return {
      valid: false,
      code: 'above_current',
      error: t('createMod.errGameVersionAboveCurrent', {
        version: trimmed,
        currentVersion: currentGameVersion,
      }),
      parsed,
    };
  }
  return { valid: true, parsed };
}

export function validateMinGameVersion(
  minVersion: string | undefined | null,
  targetVersion?: string | null,
  minSupportedVersion = MIN_SUPPORTED_GAME_VERSION,
  currentGameVersion = CURRENT_GAME_VERSION
): {
  valid: boolean;
  code?: 'missing' | 'invalid_format' | 'below_minimum' | 'above_current' | 'above_target';
  error?: string;
  parsed?: ParsedGameVersion;
} {
  const trimmed = (minVersion ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      code: 'missing',
      error: t('createMod.errMinInvalid', {
        min: minSupportedVersion,
        current: currentGameVersion,
      }),
    };
  }
  const parsed = parseGameVersion(trimmed);
  if (!parsed) {
    return {
      valid: false,
      code: 'invalid_format',
      error: t('createMod.errMinInvalid', {
        min: minSupportedVersion,
        current: currentGameVersion,
      }),
    };
  }
  const minTuple = parseGameVersion(minSupportedVersion) ?? MIN_GAME_VERSION_TUPLE;
  if (compareGameVersionTuples(parsed, minTuple) < 0) {
    return {
      valid: false,
      code: 'below_minimum',
      error: t('createMod.errGameVersionMin'),
      parsed,
    };
  }
  const currentTuple = parseGameVersion(currentGameVersion);
  if (currentTuple && compareGameVersionTuples(parsed, currentTuple) > 0) {
    return {
      valid: false,
      code: 'above_current',
      error: t('createMod.errGameVersionAboveCurrent', {
        version: trimmed,
        currentVersion: currentGameVersion,
      }),
      parsed,
    };
  }
  const targetParsed = targetVersion ? parseGameVersion(targetVersion) : null;
  if (targetParsed && compareGameVersionTuples(parsed, targetParsed) > 0) {
    return {
      valid: false,
      code: 'above_target',
      error: t('createMod.errMinAboveTarget', {
        min: trimmed,
        target: targetVersion!.trim(),
      }),
      parsed,
    };
  }
  return { valid: true, parsed };
}

export function validateMaxGameVersion(
  maxVersion: string | undefined | null,
  minOrTargetVersion?: string | null,
  minSupportedVersion = MIN_SUPPORTED_GAME_VERSION,
  currentGameVersion = CURRENT_GAME_VERSION
): {
  valid: boolean;
  code?: 'invalid_format' | 'below_minimum' | 'below_target' | 'above_current';
  error?: string;
  parsed?: ParsedGameVersion;
} {
  const trimmed = (maxVersion ?? '').trim();
  if (!trimmed) {
    return { valid: true };
  }
  const parsed = parseGameVersion(trimmed);
  if (!parsed) {
    return {
      valid: false,
      code: 'invalid_format',
      error: t('createMod.errMaxInvalid', { current: currentGameVersion }),
    };
  }
  const minTuple = parseGameVersion(minSupportedVersion) ?? MIN_GAME_VERSION_TUPLE;
  if (compareGameVersionTuples(parsed, minTuple) < 0) {
    return {
      valid: false,
      code: 'below_minimum',
      error: t('createMod.errGameVersionMin'),
      parsed,
    };
  }
  const currentTuple = parseGameVersion(currentGameVersion);
  if (currentTuple && compareGameVersionTuples(parsed, currentTuple) > 0) {
    return {
      valid: false,
      code: 'above_current',
      error: t('createMod.errMaxAboveCurrent', {
        version: trimmed,
        currentVersion: currentGameVersion,
      }),
      parsed,
    };
  }
  const baseline = minOrTargetVersion ? parseGameVersion(minOrTargetVersion) : null;
  if (baseline && compareGameVersionTuples(parsed, baseline) < 0) {
    return {
      valid: false,
      code: 'below_target',
      error: t('createMod.errMaxBelowTarget', {
        max: trimmed,
        baseline: minOrTargetVersion!.trim(),
      }),
      parsed,
    };
  }
  return { valid: true, parsed };
}

export interface ManifestCompatibilityAssessment {
  status: 'compatible' | 'migration_recommended' | 'error';
  currentGameVersion: string;
  minSupportedGameVersion: string;
  declaredMinGameVersion: string;
  declaredTargetGameVersion: string;
  declaredMaxGameVersion: string;
  effectiveRange: GameVersionRangeSpec;
  hasMissingMinField: boolean;
  hasMissingMaxField: boolean;
  isOlderTargetVersion: boolean;
  errors: string[];
  migrationReasons: string[];
  canExport: boolean;
}

export function assessManifestCompatibilityAndMigration(
  manifest: Pick<
    ModManifest,
    | 'supportedGameVersion'
    | 'minGameVersion'
    | 'maxGameVersion'
    | 'minimumGameVersion'
    | 'maximumGameVersion'
    | 'modApiVersion'
    | 'minModApiVersion'
    | 'requiredCapabilities'
    | 'packageFormatVersion'
  >,
  hostContext?: {
    currentGameVersion?: string;
    minSupportedGameVersion?: string;
  }
): ManifestCompatibilityAssessment {
  const hostCurrent = hostContext?.currentGameVersion?.trim() || CURRENT_GAME_VERSION;
  const hostMin = hostContext?.minSupportedGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION;
  const parsedField = parseSupportedGameVersionInput(manifest.supportedGameVersion);

  const rawMin =
    manifest.minimumGameVersion?.trim() ||
    manifest.minGameVersion?.trim() ||
    parsedField.minGameVersion ||
    '';
  const rawTarget = parsedField.supportedGameVersion || '';
  const rawMax =
    manifest.maximumGameVersion?.trim() ||
    manifest.maxGameVersion?.trim() ||
    parsedField.maxGameVersion ||
    '';

  const hasMissingMinField = rawMin.length === 0;
  const hasMissingMaxField = rawMax.length === 0;

  const effectiveMin = rawMin || hostMin;
  const effectiveMax = rawMax || hostCurrent;
  const effectiveRange = resolveModGameVersionRange(manifest, {
    currentGameVersion: hostCurrent,
    minSupportedGameVersion: hostMin,
  });

  const errors: string[] = [];
  const targetCheck = validateSupportedGameVersion(rawTarget, hostMin, hostCurrent);
  if (!targetCheck.valid && targetCheck.error) {
    errors.push(targetCheck.error);
  }
  const minCheck = validateMinGameVersion(
    effectiveMin,
    targetCheck.valid ? rawTarget : undefined,
    hostMin,
    hostCurrent
  );
  if (!minCheck.valid && minCheck.error) {
    errors.push(minCheck.error);
  }
  if (rawMax) {
    const baseline =
      targetCheck.valid && minCheck.valid
        ? compareGameVersions(rawTarget, effectiveMin) >= 0
          ? rawTarget
          : effectiveMin
        : targetCheck.valid
          ? rawTarget
          : minCheck.valid
            ? effectiveMin
            : hostMin;
    const maxCheck = validateMaxGameVersion(rawMax, baseline, hostMin, hostCurrent);
    if (!maxCheck.valid && maxCheck.error) {
      errors.push(maxCheck.error);
    }
  }

  const migrationReasons: string[] = [];
  let isOlderTargetVersion = false;
  if (targetCheck.valid) {
    if (compareGameVersions(rawTarget, hostCurrent) < 0) {
      isOlderTargetVersion = true;
      migrationReasons.push(`Targets older game version ${rawTarget} (< ${hostCurrent}).`);
    }
  }
  if (hasMissingMinField) {
    migrationReasons.push(`Missing explicit minimum game version (default ${hostMin}).`);
  }
  if (hasMissingMaxField) {
    migrationReasons.push(`Missing explicit maximum game version (default ${hostCurrent}).`);
  }

  const status: ManifestCompatibilityAssessment['status'] =
    errors.length > 0
      ? 'error'
      : migrationReasons.length > 0
        ? 'migration_recommended'
        : 'compatible';

  return {
    status,
    currentGameVersion: hostCurrent,
    minSupportedGameVersion: hostMin,
    declaredMinGameVersion: effectiveMin,
    declaredTargetGameVersion: rawTarget,
    declaredMaxGameVersion: effectiveMax,
    effectiveRange,
    hasMissingMinField,
    hasMissingMaxField,
    isOlderTargetVersion,
    errors,
    migrationReasons,
    canExport: errors.length === 0,
  };
}

export function migrateManifestGameCompatibility(
  manifest: ModManifest,
  options?: {
    currentGameVersion?: string;
    minSupportedGameVersion?: string;
    updateTargetToCurrent?: boolean;
  }
): ModManifest {
  const hostCurrent = options?.currentGameVersion?.trim() || CURRENT_GAME_VERSION;
  const hostMin = options?.minSupportedGameVersion?.trim() || MIN_SUPPORTED_GAME_VERSION;
  const updateTarget = options?.updateTargetToCurrent !== false;

  const parsedField = parseSupportedGameVersionInput(manifest.supportedGameVersion);
  const existingMin =
    manifest.minimumGameVersion?.trim() ||
    manifest.minGameVersion?.trim() ||
    parsedField.minGameVersion ||
    hostMin;
  const existingTarget = parsedField.supportedGameVersion || hostCurrent;

  const minParsed = parseGameVersion(existingMin);
  const nextMin =
    minParsed &&
    compareGameVersions(existingMin, hostMin) >= 0 &&
    compareGameVersions(existingMin, hostCurrent) <= 0
      ? existingMin
      : hostMin;

  const targetParsed = parseGameVersion(existingTarget);
  const nextTarget =
    !updateTarget &&
    targetParsed &&
    compareGameVersions(existingTarget, nextMin) >= 0 &&
    compareGameVersions(existingTarget, hostCurrent) <= 0
      ? existingTarget
      : hostCurrent;

  const nextMax = hostCurrent;

  const next: ModManifest = {
    ...manifest,
    minGameVersion: nextMin,
    supportedGameVersion: nextTarget,
    maxGameVersion: nextMax,
    updatedAt: new Date().toISOString(),
  };
  if ('minimumGameVersion' in next) {
    next.minimumGameVersion = nextMin;
  }
  if ('maximumGameVersion' in next) {
    next.maximumGameVersion = nextMax;
  }
  return next;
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
  const defaultRange = resolveModGameVersionRange({
    supportedGameVersion: CURRENT_GAME_VERSION,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
  });
  return {
    currentGameVersion: CURRENT_GAME_VERSION,
    minSupportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
    gameVersionSource: GAME_COMPATIBILITY_CONFIG.gameVersionSource,
    ...(GAME_COMPATIBILITY_CONFIG.builtAt
      ? { builtAt: GAME_COMPATIBILITY_CONFIG.builtAt }
      : {}),
    defaultCompatibilityRange: defaultRange,
    modApiSchema: WOA_MOD_API_SCHEMA,
    modApiVersion: WOA_MOD_API_VERSION,
    maximumSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
    packageFormatVersion: WOA_PACKAGE_FORMAT_VERSION,
    currentContentSchemaVersion: CURRENT_MOD_CONTENT_SCHEMA_VERSION,
    supportedContentSchemaVersions: [...SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS],
    supportedCapabilities: WOA_MOD_API_CAPABILITIES.filter((c) => c.supportedByRuntime).map((c) => c.id),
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
      `Automatically upgraded on load by World of Adventure ${MIN_SUPPORTED_GAME_VERSION}+: missing extended registries (lootTables, dialogues, worldObjects, animations, audio, materials) initialize empty without breaking existing IDs.`,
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
    sinceApiVersion: '1',
    summary:
      'Top-level declarative metadata, version bounds, dependency constraints, and deterministic module load ordering. No native binaries or DLLs permitted for standard mods.',
    fields: [
      { name: 'modId', type: 'string (reverse-domain)', required: true, description: 'Unique namespace prefix for all registered IDs (e.g. com.studio.skyreach).' },
      { name: 'version', type: 'string (SemVer)', required: true, description: 'Semantic version used for dependency constraint resolution.' },
      { name: 'modApiVersion', type: 'integer', required: true, description: 'Mod API contract integer version targeting e.g. 1.' },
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
        modApiVersion: WOA_MOD_API_VERSION,
        modId: 'com.adventureforge.skyreach_relics',
        version: '1.2.0',
        supportedGameVersion: CURRENT_GAME_VERSION,
        minGameVersion: MIN_SUPPORTED_GAME_VERSION,
        maxGameVersion: CURRENT_GAME_VERSION,
        compatibilityRange: resolveModGameVersionRange({
          supportedGameVersion: CURRENT_GAME_VERSION,
          minGameVersion: MIN_SUPPORTED_GAME_VERSION,
        }),
        compatibility: {
          executionMode: 'data-driven',
          requiresNativeCode: false,
          currentGameVersion: CURRENT_GAME_VERSION,
          supportedGameVersion: CURRENT_GAME_VERSION,
          minGameVersion: MIN_SUPPORTED_GAME_VERSION,
          maxGameVersion: CURRENT_GAME_VERSION,
          maxGameVersionExclusive: incrementPatchVersion(CURRENT_GAME_VERSION),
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
    sinceApiVersion: '1',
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
        $schema: 'woa.content.v2',
        contentType: 'weapons',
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
    sinceApiVersion: '1',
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
    sinceApiVersion: '1',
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
    sinceApiVersion: '1',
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
  targetPlatform: TargetPlatform,
  contents?: Partial<ModContentDatabase>
): ModCompatibilityInfo {
  const normalized = normalizeModManifest(manifest as unknown as Record<string, unknown>, {
    mode: 'runtime',
  });
  const range = resolveModGameVersionRange(manifest);
  const capabilityEval = evaluateModCompatibility({
    manifest,
    contents,
    schemaVersion: manifest.packageFormatVersion,
  });
  const resolvedModApiVersion = normalized.modApi.resolvedVersion ?? WOA_MOD_API_VERSION;
  const minModApiVersion =
    normalized.minModApi?.resolvedVersion ?? resolvedModApiVersion;
  const schemaVersion =
    manifest.schemaVersion ??
    manifest.packageFormatVersion ??
    CURRENT_MOD_CONTENT_SCHEMA_VERSION;
  const explicitMax =
    manifest.maximumGameVersion?.trim() || manifest.maxGameVersion?.trim();

  return {
    modApiSchema: WOA_MOD_API_SCHEMA,
    modApiVersion: resolvedModApiVersion,
    minModApiVersion,
    maximumSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
    packageFormatVersion: manifest.packageFormatVersion || WOA_PACKAGE_FORMAT_VERSION,
    schemaVersion,
    compatiblePackageFormats: [...WOA_COMPATIBLE_PACKAGE_FORMATS],
    gameVersion: CURRENT_GAME_VERSION,
    currentGameVersion: CURRENT_GAME_VERSION,
    minSupportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
    supportedGameVersion: manifest.supportedGameVersion,
    targetGameVersion: manifest.supportedGameVersion,
    minGameVersion: range.min,
    maxGameVersion: range.max,
    minimumGameVersion: range.min,
    maximumGameVersion: explicitMax ?? range.max,
    maxGameVersionExclusive: range.maxExclusive,
    compatibilityRange: range,
    requiredCapabilities: capabilityEval.requiredCapabilities,
    capabilityCompatibility: capabilityEval,
    gameVersionSource: GAME_COMPATIBILITY_CONFIG.gameVersionSource,
    ...(GAME_COMPATIBILITY_CONFIG.builtAt
      ? { builtAt: GAME_COMPATIBILITY_CONFIG.builtAt }
      : {}),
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
