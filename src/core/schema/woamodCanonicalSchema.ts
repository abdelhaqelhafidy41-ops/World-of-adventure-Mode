import JSZip from 'jszip';
import {
  MAX_SUPPORTED_MOD_API_VERSION,
  normalizeCanonicalContentType,
  normalizeModManifest,
  parseSchemaVersionNumber,
  type CanonicalContentType,
} from '@/src/core/api/woaModApiSpec';
import {
  inspectGlbBinary,
  lookupExactOrCaseMismatch,
  normalizeRelativeAssetPath,
  parseCanonicalAssetUri,
} from '@/src/core/assets/canonicalAssetUri';
import type {
  ModContentDatabase,
  WorldSpawnContentKind,
} from '@/src/types/mod';

export const CANONICAL_SPAWN_TARGET_CONTENT_TYPES: readonly WorldSpawnContentKind[] = [
  'item',
  'weapon',
  'armor',
  'npc',
  'monster',
  'building',
  'world_object',
] as const;

export const CANONICAL_SPAWN_TARGET_SET = new Set<string>(CANONICAL_SPAWN_TARGET_CONTENT_TYPES);

export const CANONICAL_REGISTRY_PASSIVE_ALIAS_FILES = new Set<string>([
  'data/characters.json',
  'data/creatures.json',
  'data/animals.json',
]);

export const CANONICAL_DATA_FILE_MAP = {
  items: 'data/items.json',
  weapons: 'data/weapons.json',
  armor: 'data/armor.json',
  npcs: 'data/npcs.json',
  monsters: 'data/monsters.json',
  quests: 'data/quests.json',
  recipes: 'data/recipes.json',
  buildings: 'data/buildings.json',
  spawns: 'data/spawns.json',
  animations: 'data/animations.json',
  sounds: 'data/audio.json',
  materials: 'data/materials.json',
  loot_tables: 'data/loot_tables.json',
  dialogs: 'data/dialogues.json',
  decorations: 'data/world_objects.json',
  prefabs: 'data/prefabs.json',
  behaviors: 'data/ai_behaviors.json',
  world_maps: 'data/worlds.json',
  procedural_rules: 'data/procedural.json',
  logic_graphs: 'data/logic_graphs.json',
  events: 'data/events.json',
} as const;

export const NAMESPACED_ENTITY_ID_REGEX =
  /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*:[a-z][a-z0-9_-]*$/;

export interface CanonicalValidationError {
  file: string;
  category: string;
  entryId: string;
  code: string;
  message: string;
}

export interface CanonicalSpawnResolutionContext {
  contents?: Partial<ModContentDatabase>;
  entityKindById?: ReadonlyMap<string, WorldSpawnContentKind>;
}

export interface RuntimeRegisteredRecord {
  id: string;
  modId: string;
  category: string;
  dataFile: string;
  fingerprint: string;
  data: Record<string, unknown>;
}

export interface RuntimeLoadedModSession {
  modId: string;
  modName: string;
  version: string;
  digest: string;
  loadedAt: string;
  registeredIds: string[];
  categoriesLoaded: Record<string, number>;
}

export interface ResolvedModAsset {
  rawUri: string;
  modId: string;
  packagePath: string;
  isBuiltin: boolean;
  byteLength: number;
  data?: Uint8Array;
}

export interface RuntimeModLoadResult {
  valid: boolean;
  modId: string;
  modName: string;
  version: string;
  modApiVersion?: number;
  schemaVersion?: number;
  registeredCount: number;
  skippedCount: number;
  alreadyLoaded: boolean;
  idempotentReloaded: boolean;
  errors: CanonicalValidationError[];
  warnings: string[];
  registryEntriesCount: number;
  categoriesLoaded: Record<string, number>;
  entriesByCategory: Record<string, Record<string, unknown>[]>;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function nonEmptyString(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function finiteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function canonicalSortValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map((item) => canonicalSortValue(item));
  }
  if (val && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      const v = (val as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalSortValue(v);
      }
    }
    return sorted;
  }
  return val;
}

export function canonicalStableStringify(val: unknown): string {
  return JSON.stringify(canonicalSortValue(val));
}

function computeSimpleStringHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i & 0xff) << 3);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function normalizeCanonicalAudioPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('woa:')) return cleaned;
  if (cleaned.startsWith('assets/audio/')) {
    return `assets/sounds/${cleaned.slice('assets/audio/'.length)}`;
  }
  return cleaned;
}

export function resolveCanonicalQuestTitle(entry: Record<string, unknown>): string {
  const title = nonEmptyString(entry.title);
  if (title) return title;
  const name = nonEmptyString(entry.name);
  if (name) return name;
  const localized = asRecord(entry.localized);
  const locName = asRecord(localized?.name);
  const enLoc = nonEmptyString(locName?.en);
  if (enLoc) return enLoc;
  const translations = asRecord(entry.translations);
  const trName = asRecord(translations?.name);
  const enTr = nonEmptyString(trName?.en);
  if (enTr) return enTr;
  return nonEmptyString(entry.displayName);
}

export function resolveCanonicalEnglishName(entry: Record<string, unknown>): string {
  const nameEn = nonEmptyString(entry.nameEn);
  if (nameEn) return nameEn;
  const localized = asRecord(entry.localized);
  const locName = asRecord(localized?.name);
  const enLoc = nonEmptyString(locName?.en);
  if (enLoc) return enLoc;
  const translations = asRecord(entry.translations);
  const trName = asRecord(translations?.name);
  const enTr = nonEmptyString(trName?.en);
  if (enTr) return enTr;
  const name = nonEmptyString(entry.name);
  if (name) return name;
  return nonEmptyString(entry.displayName);
}

export function resolveCanonicalRecipeResult(entry: Record<string, unknown>): {
  resultItemId: string;
  resultQuantity: number;
} {
  const resultItemId =
    nonEmptyString(entry.resultItemId) || nonEmptyString(entry.outputItemId);
  const rawQty =
    finiteNumber(entry.resultQuantity) ?? finiteNumber(entry.outputQuantity) ?? 1;
  return {
    resultItemId,
    resultQuantity: rawQty,
  };
}

export function resolveCanonicalAudioPath(entry: Record<string, unknown>): string {
  const raw =
    nonEmptyString(entry.audioPath) || nonEmptyString(entry.assetPath);
  return normalizeCanonicalAudioPath(raw);
}

export function normalizeSpawnTargetContentType(
  rawType: unknown
): WorldSpawnContentKind | null {
  if (typeof rawType !== 'string') return null;
  const lower = rawType.trim().toLowerCase();
  if (!lower || lower === 'spawns' || lower === 'spawn' || lower === 'unknown' || lower === 'data') {
    return null;
  }
  switch (lower) {
    case 'item':
    case 'items':
      return 'item';
    case 'weapon':
    case 'weapons':
      return 'weapon';
    case 'armor':
    case 'armors':
      return 'armor';
    case 'npc':
    case 'npcs':
    case 'character':
    case 'characters':
      return 'npc';
    case 'monster':
    case 'monsters':
    case 'creature':
    case 'creatures':
    case 'animal':
    case 'animals':
      return 'monster';
    case 'building':
    case 'buildings':
    case 'structure':
    case 'structures':
      return 'building';
    case 'world_object':
    case 'world_objects':
    case 'decoration':
    case 'decorations':
    case 'prop':
    case 'props':
      return 'world_object';
    default:
      return null;
  }
}

export function buildEntitySpawnKindIndex(
  contents?: Partial<ModContentDatabase>
): Map<string, WorldSpawnContentKind> {
  const index = new Map<string, WorldSpawnContentKind>();
  if (!contents) return index;
  for (const e of contents.items ?? []) if (e.id) index.set(e.id.trim(), 'item');
  for (const e of contents.weapons ?? []) if (e.id) index.set(e.id.trim(), 'weapon');
  for (const e of contents.armor ?? []) if (e.id) index.set(e.id.trim(), 'armor');
  for (const e of contents.npcs ?? []) if (e.id) index.set(e.id.trim(), 'npc');
  for (const e of contents.monsters ?? []) if (e.id) index.set(e.id.trim(), 'monster');
  for (const e of contents.buildings ?? []) if (e.id) index.set(e.id.trim(), 'building');
  for (const e of contents.worldObjects ?? []) if (e.id) index.set(e.id.trim(), 'world_object');
  return index;
}

export function resolveCanonicalSpawnTargetContentType(
  spawn: {
    entityId?: unknown;
    contentId?: unknown;
    targetContentType?: unknown;
    entityType?: unknown;
    contentType?: unknown;
  },
  ctx?: CanonicalSpawnResolutionContext
): WorldSpawnContentKind {
  const entityId =
    nonEmptyString(spawn.entityId) || nonEmptyString(spawn.contentId);
  if (entityId) {
    const indexed = ctx?.entityKindById?.get(entityId);
    if (indexed) return indexed;
    if (ctx?.contents) {
      const built = buildEntitySpawnKindIndex(ctx.contents);
      const hit = built.get(entityId);
      if (hit) return hit;
    }
  }

  const explicitTarget =
    normalizeSpawnTargetContentType(spawn.targetContentType) ??
    normalizeSpawnTargetContentType(spawn.entityType) ??
    normalizeSpawnTargetContentType(spawn.contentType);
  if (explicitTarget) return explicitTarget;

  const lowerId = entityId.toLowerCase();
  if (lowerId.includes(':npc') || lowerId.includes('npc_') || lowerId.includes('warden') || lowerId.includes('villager')) {
    return 'npc';
  }
  if (lowerId.includes('weapon') || lowerId.includes('sword') || lowerId.includes('blade') || lowerId.includes('bow')) {
    return 'weapon';
  }
  if (lowerId.includes('armor') || lowerId.includes('helm') || lowerId.includes('chestplate')) {
    return 'armor';
  }
  if (lowerId.includes('building') || lowerId.includes('shrine') || lowerId.includes('house') || lowerId.includes('tower')) {
    return 'building';
  }
  if (lowerId.includes('world_object') || lowerId.includes('chest') || lowerId.includes('crate') || lowerId.includes('prop')) {
    return 'world_object';
  }
  if (lowerId.includes('item') || lowerId.includes('shard') || lowerId.includes('potion') || lowerId.includes('tonic')) {
    return 'item';
  }
  return 'monster';
}

export function normalizeRegistryCategoryKey(rawCategory: unknown): string {
  const raw = nonEmptyString(rawCategory).toLowerCase();
  if (!raw) return '';
  if (raw === 'asset') return 'asset';
  if (raw === 'spawns' || raw === 'spawn') return 'spawns';
  if (raw === 'world_objects' || raw === 'world_object') return 'decorations';
  const canonical = normalizeCanonicalContentType(raw);
  if (canonical) {
    if (canonical === 'characters') return 'npcs';
    if (canonical === 'creatures' || canonical === 'animals') return 'monsters';
    if (canonical === 'structures') return 'buildings';
    return canonical;
  }
  return raw;
}

export function validateCanonicalRegistryEntry(
  rawEntry: unknown,
  idx: number,
  file = 'data/registry.json'
): CanonicalValidationError[] {
  const errors: CanonicalValidationError[] = [];
  const rec = asRecord(rawEntry);
  if (!rec) {
    errors.push({
      file,
      category: 'registry',
      entryId: `#${idx + 1}`,
      code: 'INVALID_REGISTRY_ENTRY',
      message: `${file} entry #${idx + 1} is not an object`,
    });
    return errors;
  }

  const id = nonEmptyString(rec.id);
  const rawCat = rec.type ?? rec.contentType ?? rec.category;
  const cat = normalizeRegistryCategoryKey(rawCat);

  if (!id) {
    errors.push({
      file,
      category: cat || 'registry',
      entryId: `#${idx + 1}`,
      code: 'MISSING_ENTRY_ID',
      message: `Skipped invalid ${cat || 'registry'} entry in ${file} (missing 'id')`,
    });
    return errors;
  }

  if (
    nonEmptyString(rec.category).toLowerCase() === 'data' ||
    nonEmptyString(rec.contentType).toLowerCase() === 'data' ||
    nonEmptyString(rec.type).toLowerCase() === 'data'
  ) {
    errors.push({
      file,
      category: cat || 'registry',
      entryId: id,
      code: 'INVALID_ASSET_CATEGORY',
      message: `Entry '${id}' in ${file} uses unsupported generic category 'data'`,
    });
  }

  const name = nonEmptyString(rec.name);
  const nameEn = resolveCanonicalEnglishName(rec);

  switch (cat) {
    case 'items':
    case 'weapons':
    case 'armor':
      if (!name) {
        errors.push({
          file,
          category: cat,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid ${cat} entry in ${file} (requires 'id' and 'name')`,
        });
      }
      break;
    case 'buildings':
    case 'decorations':
      if (!name && !nameEn) {
        errors.push({
          file,
          category: cat,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid ${cat} entry in ${file} (requires 'id' and 'nameEn'/'name')`,
        });
      }
      break;
    case 'loot_tables': {
      const entries = Array.isArray(rec.entries) ? rec.entries : [];
      if (!name || entries.length === 0) {
        errors.push({
          file,
          category: 'loot_tables',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid loot_tables entry in ${file} (requires 'id' and non-empty 'entries')`,
        });
      }
      break;
    }
    case 'quests': {
      const title = resolveCanonicalQuestTitle(rec);
      const giverNpcId = nonEmptyString(rec.giverNpcId);
      const objectives = Array.isArray(rec.objectives) ? rec.objectives : [];
      if (!title || !giverNpcId || objectives.length === 0) {
        errors.push({
          file,
          category: 'quests',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid quests entry in ${file} (requires 'id', 'title', 'giverNpcId', 'objectives')`,
        });
      }
      break;
    }
    case 'recipes': {
      const { resultItemId } = resolveCanonicalRecipeResult(rec);
      const ingredients = Array.isArray(rec.ingredients) ? rec.ingredients : [];
      if (!resultItemId || ingredients.length === 0) {
        errors.push({
          file,
          category: 'recipes',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid recipes entry in ${file} (requires 'id', 'resultItemId', and non-empty 'ingredients')`,
        });
      }
      break;
    }
    case 'sounds': {
      const audioPath = resolveCanonicalAudioPath(rec);
      if (!name || !audioPath) {
        errors.push({
          file,
          category: 'sounds',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Sound '${id}' in ${file} is missing 'name' or 'audioPath'`,
        });
      }
      break;
    }
    case 'spawns': {
      const targetCt = normalizeSpawnTargetContentType(rec.targetContentType ?? rec.entityType);
      if (!name || !nonEmptyString(rec.entityId) || !targetCt) {
        errors.push({
          file,
          category: 'spawns',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Spawn registry entry '${id}' in ${file} requires 'id', 'name', 'entityId', and valid 'targetContentType'`,
        });
      }
      break;
    }
    case 'monsters':
    case 'npcs':
    case 'materials':
    case 'animations':
    case 'dialogs':
    case 'prefabs':
    case 'behaviors':
    case 'world_maps':
    case 'procedural_rules':
    case 'logic_graphs':
    case 'events':
      if (!name) {
        errors.push({
          file,
          category: cat,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Invalid ${cat} entry '${id}' in ${file} (requires 'id' and 'name')`,
        });
      }
      break;
    case 'asset':
    case 'models_3d':
    case 'textures':
      if (!name && !nonEmptyString(rec.displayName)) {
        errors.push({
          file,
          category: cat,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Asset entry '${id}' in ${file} requires 'name' or 'displayName'`,
        });
      }
      break;
    default:
      if (!name) {
        errors.push({
          file,
          category: cat || 'unknown',
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Invalid ${cat || 'unknown'} entry '${id}' in ${file} (requires 'id' and 'name')`,
        });
      }
      break;
  }

  return errors;
}

export function validateCanonicalRegistryDocument(
  rawDoc: unknown,
  file = 'data/registry.json'
): {
  errors: CanonicalValidationError[];
  entries: Record<string, unknown>[];
  dataFiles: Record<string, string>;
} {
  const errors: CanonicalValidationError[] = [];
  const doc = asRecord(rawDoc);
  if (!doc) {
    return {
      errors: [
        {
          file,
          category: 'registry',
          entryId: 'root',
          code: 'INVALID_REGISTRY_SCHEMA',
          message: `${file} must be a JSON object`,
        },
      ],
      entries: [],
      dataFiles: {},
    };
  }

  const hasEntries = Array.isArray(doc.entries);
  const hasContent = Array.isArray(doc.content);

  if (!hasEntries && !hasContent) {
    errors.push({
      file,
      category: 'registry',
      entryId: 'root',
      code: 'INVALID_REGISTRY_SCHEMA',
      message: `${file} must contain a canonical 'entries' array`,
    });
    return { errors, entries: [], dataFiles: {} };
  }

  if (hasEntries && hasContent && (doc.content as unknown[]).length > 0) {
    errors.push({
      file,
      category: 'registry',
      entryId: 'root',
      code: 'DUPLICATE_REGISTRY_ARRAY',
      message: `${file} must not declare both non-empty 'content' and 'entries' arrays (causes duplicate registration)`,
    });
  }

  const entriesList = (hasEntries ? (doc.entries as unknown[]) : (doc.content as unknown[])).filter(
    (item): item is Record<string, unknown> => Boolean(asRecord(item))
  );

  const seenById = new Map<string, string>();
  for (let i = 0; i < entriesList.length; i++) {
    const rec = entriesList[i];
    errors.push(...validateCanonicalRegistryEntry(rec, i, file));
    const id = nonEmptyString(rec.id);
    if (!id) continue;
    const cat = normalizeRegistryCategoryKey(rec.type ?? rec.contentType ?? rec.category) || 'unknown';
    if (seenById.has(id)) {
      errors.push({
        file,
        category: cat,
        entryId: id,
        code: 'DUPLICATE_REGISTRY_ID',
        message: `${file}: Duplicate ${cat} ID ${id}`,
      });
    } else {
      seenById.set(id, cat);
    }
  }

  if (Array.isArray(doc.contentIndex)) {
    const seenIndexIds = new Set<string>();
    for (let i = 0; i < doc.contentIndex.length; i++) {
      const idxRec = asRecord(doc.contentIndex[i]);
      if (!idxRec) {
        errors.push({
          file,
          category: 'registry',
          entryId: `contentIndex#${i + 1}`,
          code: 'INVALID_REGISTRY_ENTRY',
          message: `${file} contentIndex #${i + 1} is not an object`,
        });
        continue;
      }
      const idxId = nonEmptyString(idxRec.id);
      const idxType = normalizeRegistryCategoryKey(idxRec.type ?? idxRec.contentType);
      if (!idxId) {
        errors.push({
          file,
          category: idxType || 'registry',
          entryId: `contentIndex#${i + 1}`,
          code: 'MISSING_ENTRY_ID',
          message: `${file} contentIndex #${i + 1} is missing 'id'`,
        });
        continue;
      }
      if (nonEmptyString(idxRec.contentType).toLowerCase() === 'spawns') {
        errors.push({
          file,
          category: 'spawns',
          entryId: idxId,
          code: 'UNSUPPORTED_SPAWN_CONTENT_TYPE',
          message: `${file} contentIndex entry '${idxId}' has unsupported contentType 'spawns'`,
        });
      }
      if (seenIndexIds.has(idxId)) {
        errors.push({
          file,
          category: idxType || 'registry',
          entryId: idxId,
          code: 'DUPLICATE_REGISTRY_ID',
          message: `${file}: Duplicate ${idxType || 'registry'} ID ${idxId}`,
        });
      } else {
        seenIndexIds.add(idxId);
      }
    }
  }

  const dataFiles: Record<string, string> = {};
  const rawDataFiles = asRecord(doc.dataFiles);
  if (rawDataFiles) {
    for (const [k, v] of Object.entries(rawDataFiles)) {
      if (typeof v === 'string' && v.trim()) {
        dataFiles[k] = v.trim();
      }
    }
  }

  return { errors, entries: entriesList, dataFiles };
}

export function validateCanonicalContentEntry(
  category: string,
  rawEntry: unknown,
  idx: number,
  file: string
): CanonicalValidationError[] {
  const errors: CanonicalValidationError[] = [];
  const rec = asRecord(rawEntry);
  if (!rec) {
    errors.push({
      file,
      category,
      entryId: `#${idx + 1}`,
      code: 'INVALID_ENTRY_OBJECT',
      message: `Entry #${idx + 1} in ${file} is not an object`,
    });
    return errors;
  }

  const id = nonEmptyString(rec.id);
  if (!id) {
    errors.push({
      file,
      category,
      entryId: `#${idx + 1}`,
      code: 'MISSING_ENTRY_ID',
      message: `Skipped invalid ${category} entry in ${file} (missing 'id')`,
    });
    return errors;
  }

  if (!NAMESPACED_ENTITY_ID_REGEX.test(id)) {
    errors.push({
      file,
      category,
      entryId: id,
      code: 'INVALID_ID_FORMAT',
      message: `Entry '${id}' in ${file} must follow <modNamespace>:<localId> format`,
    });
  }

  const name = nonEmptyString(rec.name);

  switch (category) {
    case 'items': {
      if (!name) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid items entry in ${file} (requires 'id' and 'name')`,
        });
      }
      break;
    }
    case 'weapons': {
      if (!name) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid weapons entry in ${file} (requires 'id' and 'name')`,
        });
      }
      const dmg = finiteNumber(rec.damage);
      if (dmg !== null && dmg <= 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'INVALID_WEAPON_STATS',
          message: `Weapon '${id}' in ${file} must have damage > 0`,
        });
      }
      const spd = finiteNumber(rec.attackSpeed);
      if (spd !== null && spd <= 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'INVALID_WEAPON_STATS',
          message: `Weapon '${id}' in ${file} must have attackSpeed > 0`,
        });
      }
      const rng = finiteNumber(rec.range);
      if (rng !== null && rng <= 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'INVALID_WEAPON_STATS',
          message: `Weapon '${id}' in ${file} must have range > 0`,
        });
      }
      break;
    }
    case 'armor': {
      if (!name) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid armor entry in ${file} (requires 'id' and 'name')`,
        });
      }
      const def = finiteNumber(rec.defense);
      if (def !== null && def < 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'INVALID_ARMOR_STATS',
          message: `Armor '${id}' in ${file} cannot have negative defense`,
        });
      }
      break;
    }
    case 'buildings':
    case 'decorations': {
      const nameEn = resolveCanonicalEnglishName(rec);
      if (!name && !nameEn) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid ${category} entry in ${file} (requires 'id' and 'nameEn'/'name')`,
        });
      }
      break;
    }
    case 'quests': {
      const title = resolveCanonicalQuestTitle(rec);
      const giverNpcId = nonEmptyString(rec.giverNpcId);
      const objectives = Array.isArray(rec.objectives) ? rec.objectives : [];
      if (!title || !giverNpcId || objectives.length === 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid quest entry in ${file} (requires 'id', 'title', 'giverNpcId', 'objectives')`,
        });
      } else {
        objectives.forEach((rawObj, objIdx) => {
          const obj = asRecord(rawObj);
          if (!obj || !nonEmptyString(obj.summary) || !nonEmptyString(obj.targetId)) {
            errors.push({
              file,
              category,
              entryId: id,
              code: 'INVALID_QUEST_OBJECTIVE',
              message: `Quest '${id}' objective #${objIdx + 1} in ${file} requires non-empty 'summary' and 'targetId'`,
            });
          }
          if (obj && (obj.type === 'kill' || obj.type === 'collect')) {
            const count = finiteNumber(obj.requiredCount);
            if (count === null || count < 1) {
              errors.push({
                file,
                category,
                entryId: id,
                code: 'INVALID_QUEST_OBJECTIVE',
                message: `Quest '${id}' objective #${objIdx + 1} in ${file} requires 'requiredCount' >= 1`,
              });
            }
          }
        });
      }
      break;
    }
    case 'recipes': {
      const { resultItemId, resultQuantity } = resolveCanonicalRecipeResult(rec);
      const ingredients = Array.isArray(rec.ingredients) ? rec.ingredients : [];
      if (!resultItemId || ingredients.length === 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid recipe entry in ${file} (requires 'id', 'resultItemId', and non-empty 'ingredients')`,
        });
      } else {
        if (!NAMESPACED_ENTITY_ID_REGEX.test(resultItemId)) {
          errors.push({
            file,
            category,
            entryId: id,
            code: 'INVALID_RECIPE_RESULT',
            message: `Recipe '${id}' resultItemId '${resultItemId}' must be a valid namespaced ID`,
          });
        }
        if (resultQuantity < 1) {
          errors.push({
            file,
            category,
            entryId: id,
            code: 'INVALID_RECIPE_RESULT',
            message: `Recipe '${id}' resultQuantity must be >= 1`,
          });
        }
        ingredients.forEach((rawIng, ingIdx) => {
          const ing = asRecord(rawIng);
          const ingId = ing ? nonEmptyString(ing.itemId) : '';
          const qty = ing ? finiteNumber(ing.quantity) : null;
          if (!ingId || !NAMESPACED_ENTITY_ID_REGEX.test(ingId) || qty === null || qty < 1) {
            errors.push({
              file,
              category,
              entryId: id,
              code: 'INVALID_RECIPE_INGREDIENT',
              message: `Recipe '${id}' ingredient #${ingIdx + 1} requires valid 'itemId' and 'quantity' >= 1`,
            });
          }
        });
      }
      break;
    }
    case 'loot_tables': {
      const entries = Array.isArray(rec.entries) ? rec.entries : [];
      if (!name || entries.length === 0) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid loot_table entry in ${file} (requires 'id', 'name', and non-empty 'entries')`,
        });
      } else {
        const rollsMin = finiteNumber(rec.rollsMin) ?? 1;
        const rollsMax = finiteNumber(rec.rollsMax) ?? rollsMin;
        if (rollsMin < 1 || rollsMax < rollsMin) {
          errors.push({
            file,
            category,
            entryId: id,
            code: 'INVALID_LOOT_ROLLS',
            message: `Loot table '${id}' in ${file} has invalid rollsMin/rollsMax range`,
          });
        }
        entries.forEach((rawDrop, dropIdx) => {
          const drop = asRecord(rawDrop);
          const dropItem = drop ? nonEmptyString(drop.itemId) : '';
          const minC = drop ? finiteNumber(drop.minCount) : null;
          const maxC = drop ? finiteNumber(drop.maxCount) : null;
          const chance = drop ? finiteNumber(drop.chance) : null;
          if (
            !dropItem ||
            !NAMESPACED_ENTITY_ID_REGEX.test(dropItem) ||
            minC === null ||
            minC < 1 ||
            maxC === null ||
            maxC < minC ||
            chance === null ||
            chance <= 0 ||
            chance > 100
          ) {
            errors.push({
              file,
              category,
              entryId: id,
              code: 'INVALID_LOOT_ROW',
              message: `Loot table '${id}' entry #${dropIdx + 1} has invalid itemId, count range, or chance`,
            });
          }
        });
      }
      break;
    }
    case 'spawns': {
      const rawCt = nonEmptyString(rec.contentType);
      const normCt = normalizeSpawnTargetContentType(rawCt);
      if (!normCt) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'UNSUPPORTED_SPAWN_CONTENT_TYPE',
          message: `Spawn rule '${id}' has unsupported contentType '${rawCt || '(missing)'}'`,
        });
      }
      const entityOrContentId = nonEmptyString(rec.contentId) || nonEmptyString(rec.entityId);
      if (!entityOrContentId) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_SPAWN_TARGET',
          message: `Spawn rule '${id}' in ${file} is missing target entityId/contentId`,
        });
      }

      const mode = nonEmptyString(rec.mode).toLowerCase();
      const isRelativeMode = mode === 'relative_reference' || mode === 'relative_to_object';
      const isCompiled =
        rec.ruleSource === 'content_spawn_config' ||
        rec.position !== undefined ||
        rec.x !== undefined ||
        rec.z !== undefined ||
        mode === 'absolute' ||
        mode === 'fixed' ||
        mode === 'exact_coordinates';

      const pos = asRecord(rec.position);
      const hasInvalidDirectCoord =
        (rec.x !== undefined && finiteNumber(rec.x) === null) ||
        (rec.z !== undefined && finiteNumber(rec.z) === null) ||
        (rec.y !== undefined && finiteNumber(rec.y) === null);
      const resolvedX = rec.x !== undefined ? finiteNumber(rec.x) : finiteNumber(pos?.x);
      const resolvedZ = rec.z !== undefined ? finiteNumber(rec.z) : finiteNumber(pos?.z);

      if (hasInvalidDirectCoord || (isCompiled && !isRelativeMode && (resolvedX === null || resolvedZ === null))) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'INVALID_SPAWN_COORDINATES',
          message: `Spawn rule '${id}' requires numeric 'x' and 'z' coordinates.`,
        });
      }

      if (rec.ruleSource === 'spawn_definition' || (!isCompiled && rec.ruleSource !== 'content_spawn_config')) {
        const pts = Array.isArray(rec.spawnPoints) ? rec.spawnPoints : [];
        const biomes = Array.isArray(rec.biomes) ? rec.biomes : [];
        if (pts.length === 0 || biomes.length === 0) {
          errors.push({
            file,
            category,
            entryId: id,
            code: 'INVALID_SPAWN_RULE',
            message: `Standalone spawn '${id}' in ${file} requires non-empty 'spawnPoints' and 'biomes'`,
          });
        } else {
          const invalidPoint = pts.some((rawPt) => {
            const pt = asRecord(rawPt);
            return !pt || finiteNumber(pt.x) === null || finiteNumber(pt.z) === null;
          });
          if (invalidPoint) {
            errors.push({
              file,
              category,
              entryId: id,
              code: 'INVALID_SPAWN_COORDINATES',
              message: `Spawn rule '${id}' requires numeric 'x' and 'z' coordinates.`,
            });
          }
        }
      }
      break;
    }
    case 'sounds': {
      const audioPath = resolveCanonicalAudioPath(rec);
      if (!name || !audioPath) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_AUDIO_PATH',
          message: `Sound '${id}' in ${file} is missing an audio path`,
        });
      }
      break;
    }
    default: {
      if (!name) {
        errors.push({
          file,
          category,
          entryId: id,
          code: 'MISSING_REQUIRED_FIELDS',
          message: `Skipped invalid ${category} entry '${id}' in ${file} (requires 'id' and 'name')`,
        });
      }
      break;
    }
  }

  return errors;
}

export class WoamodRuntimeRegistry {
  private readonly recordsById = new Map<string, RuntimeRegisteredRecord>();
  private readonly modIdsByMod = new Map<string, Set<string>>();
  private readonly modVersions = new Map<string, string>();
  private readonly loadedMods = new Map<string, RuntimeLoadedModSession>();
  private readonly modAssetsByMod = new Map<string, Map<string, Uint8Array>>();

  clear(): void {
    this.recordsById.clear();
    this.modIdsByMod.clear();
    this.modVersions.clear();
    this.loadedMods.clear();
    this.modAssetsByMod.clear();
  }

  getRegisteredIds(): string[] {
    return Array.from(this.recordsById.keys()).sort();
  }

  getRecord(id: string): RuntimeRegisteredRecord | undefined {
    return this.recordsById.get(id);
  }

  getEntriesByCategory(category: string): RuntimeRegisteredRecord[] {
    return Array.from(this.recordsById.values())
      .filter((r) => r.category === category)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  isModLoaded(modId: string): boolean {
    return this.loadedMods.has(modId);
  }

  getLoadedModSession(modId: string): RuntimeLoadedModSession | undefined {
    const session = this.loadedMods.get(modId);
    if (!session) return undefined;
    return {
      ...session,
      registeredIds: [...session.registeredIds],
      categoriesLoaded: { ...session.categoriesLoaded },
    };
  }

  getLoadedModIds(): string[] {
    return Array.from(this.loadedMods.keys()).sort();
  }

  unloadMod(modId: string): boolean {
    const hadMod = this.loadedMods.has(modId) || this.modIdsByMod.has(modId);
    this.removeModEntries(modId);
    return hadMod;
  }

  registerRecordIdempotent(input: {
    id: string;
    modId: string;
    category: string;
    dataFile: string;
    data: Record<string, unknown>;
  }): { status: 'registered' | 'idempotent'; record: RuntimeRegisteredRecord } {
    const fingerprint = canonicalStableStringify({
      category: input.category,
      data: input.data,
    });
    const candidate: RuntimeRegisteredRecord = {
      id: input.id,
      modId: input.modId,
      category: input.category,
      dataFile: input.dataFile,
      fingerprint,
      data: input.data,
    };

    const existing = this.recordsById.get(input.id);
    if (existing) {
      if (
        existing.modId === input.modId &&
        existing.category === input.category &&
        existing.fingerprint === fingerprint
      ) {
        return { status: 'idempotent', record: existing };
      }
      throw new Error(
        `Duplicate ${input.category} ID '${input.id}' conflicts with existing ${existing.category} definition from mod '${existing.modId}'`
      );
    }

    this.recordsById.set(input.id, candidate);
    let owned = this.modIdsByMod.get(input.modId);
    if (!owned) {
      owned = new Set<string>();
      this.modIdsByMod.set(input.modId, owned);
    }
    owned.add(input.id);
    return { status: 'registered', record: candidate };
  }

  private removeModEntries(modId: string): void {
    const owned = this.modIdsByMod.get(modId);
    if (owned) {
      for (const id of owned) {
        const rec = this.recordsById.get(id);
        if (rec && rec.modId === modId) {
          this.recordsById.delete(id);
        }
      }
    }
    this.modIdsByMod.delete(modId);
    this.modVersions.delete(modId);
    this.loadedMods.delete(modId);
    this.modAssetsByMod.delete(modId);
  }

  resolveModAsset(rawUri: string, defaultModId?: string): ResolvedModAsset {
    const parsed = parseCanonicalAssetUri(rawUri, defaultModId);
    if (parsed.isVerifiedBuiltin) {
      return {
        rawUri,
        modId: defaultModId ?? '',
        packagePath: parsed.packageRelativePath,
        isBuiltin: true,
        byteLength: 0,
      };
    }
    if (parsed.isExternalOrUnsafe) {
      throw new Error(
        `[ MISSING_MOD_ASSET ] Invalid asset URI "${rawUri}": ${parsed.unsafeReason ?? 'disallowed path'}`
      );
    }

    const candidates = Array.from(
      new Set(
        [
          parsed.packageRelativePath,
          parsed.workspaceRelativePath,
          ...parsed.alternatePackagePaths,
          ...parsed.alternateWorkspacePaths,
        ].filter(Boolean)
      )
    );

    const targetModId = parsed.modNamespace ?? defaultModId;
    const modIdsToSearch = targetModId
      ? [targetModId]
      : Array.from(this.modAssetsByMod.keys()).sort();

    let caseMismatchFound: { requestedPath: string; actualPath: string } | null = null;

    for (const candidateModId of modIdsToSearch) {
      const assetMap = this.modAssetsByMod.get(candidateModId);
      if (!assetMap) continue;
      const knownPaths = new Set(assetMap.keys());
      const knownLower = new Map<string, string>();
      for (const p of knownPaths) knownLower.set(p.toLowerCase(), p);
      const lookup = lookupExactOrCaseMismatch(candidates, knownPaths, knownLower);
      if (lookup.status === 'exact') {
        const data = assetMap.get(lookup.path);
        if (!data || data.byteLength === 0) {
          throw new Error(
            `[ EMPTY_PACKAGED_ASSET ] Packaged asset "${lookup.path}" in mod "${candidateModId}" is empty (0 bytes).`
          );
        }
        return {
          rawUri,
          modId: candidateModId,
          packagePath: lookup.path,
          isBuiltin: false,
          byteLength: data.byteLength,
          data,
        };
      }
      if (lookup.status === 'case_mismatch' && !caseMismatchFound) {
        caseMismatchFound = lookup;
      }
    }

    if (caseMismatchFound) {
      throw new Error(
        `[ CASE_MISMATCH_ASSET_PATH ] Missing asset "${rawUri}" (expected "${caseMismatchFound.requestedPath}", found "${caseMismatchFound.actualPath}" with different casing).`
      );
    }

    throw new Error(
      `[ MISSING_MOD_ASSET ] Missing asset "${rawUri}" (expected package path "${parsed.packageRelativePath || parsed.trimmed}")${targetModId ? ` in mod "${targetModId}"` : ''}.`
    );
  }

  loadModAssetBytes(rawUri: string, defaultModId?: string): Uint8Array {
    const resolved = this.resolveModAsset(rawUri, defaultModId);
    return resolved.data ?? new Uint8Array(0);
  }

  async reloadArchive(
    archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
    options?: {
      dependencyIds?: ReadonlySet<string>;
      allowSameModCrossRefWarnings?: boolean;
    }
  ): Promise<RuntimeModLoadResult> {
    return this.loadArchive(archiveSource, {
      ...options,
      forceReload: true,
      allowIdempotentReload: true,
    });
  }

  async loadArchive(
    archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
    options?: {
      dependencyIds?: ReadonlySet<string>;
      allowIdempotentReload?: boolean;
      forceReload?: boolean;
      allowSameModCrossRefWarnings?: boolean;
    }
  ): Promise<RuntimeModLoadResult> {
    const zip =
      archiveSource instanceof JSZip
        ? archiveSource
        : archiveSource instanceof Blob
          ? await JSZip.loadAsync(await archiveSource.arrayBuffer())
          : await JSZip.loadAsync(archiveSource);

    const errors: CanonicalValidationError[] = [];
    const warnings: string[] = [];
    const entriesByCategory: Record<string, Record<string, unknown>[]> = {};
    const categoriesLoaded: Record<string, number> = {};

    const zipPaths = new Set(
      Object.values(zip.files)
        .filter((f) => !f.dir)
        .map((f) => f.name.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/$/, ''))
    );
    const zipPathsLower = new Map<string, string>();
    for (const zp of zipPaths) {
      zipPathsLower.set(zp.toLowerCase(), zp);
    }

    // 1. Parse & validate mod.json
    const manifestFile = zip.file('mod.json') ?? zip.file('mod.manifest.json');
    if (!manifestFile) {
      errors.push({
        file: 'mod.json',
        category: 'manifest',
        entryId: 'manifest',
        code: 'MISSING_MANIFEST',
        message: 'Archive is missing mod.json manifest',
      });
      return {
        valid: false,
        modId: '',
        modName: '',
        version: '',
        registeredCount: 0,
        skippedCount: 0,
        alreadyLoaded: false,
        idempotentReloaded: false,
        errors,
        warnings,
        registryEntriesCount: 0,
        categoriesLoaded,
        entriesByCategory,
      };
    }

    let manifestObj: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(await manifestFile.async('string')) as unknown;
      const rec = asRecord(parsed);
      if (!rec) throw new Error('Manifest root must be an object');
      manifestObj = rec;
    } catch (err) {
      errors.push({
        file: manifestFile.name,
        category: 'manifest',
        entryId: 'manifest',
        code: 'MALFORMED_MANIFEST',
        message: `Malformed JSON in ${manifestFile.name}: ${err instanceof Error ? err.message : String(err)}`,
      });
      return {
        valid: false,
        modId: '',
        modName: '',
        version: '',
        registeredCount: 0,
        skippedCount: 0,
        alreadyLoaded: false,
        idempotentReloaded: false,
        errors,
        warnings,
        registryEntriesCount: 0,
        categoriesLoaded,
        entriesByCategory,
      };
    }

    const modId = nonEmptyString(manifestObj.modId);
    const modName = nonEmptyString(manifestObj.name);
    const version = nonEmptyString(manifestObj.version);
    const normApi = normalizeModManifest(manifestObj, {
      mode: 'runtime',
      maxSupportedModApiVersion: MAX_SUPPORTED_MOD_API_VERSION,
    });
    const modApiVersion = normApi.modApi.resolvedVersion;
    const schemaVersion =
      parseSchemaVersionNumber(manifestObj.schemaVersion ?? manifestObj.packageFormatVersion) ??
      undefined;

    if (!modId) {
      errors.push({
        file: manifestFile.name,
        category: 'manifest',
        entryId: 'modId',
        code: 'MISSING_MANIFEST_FIELD',
        message: `${manifestFile.name} is missing 'modId'`,
      });
    }
    if (!modName) {
      errors.push({
        file: manifestFile.name,
        category: 'manifest',
        entryId: 'name',
        code: 'MISSING_MANIFEST_FIELD',
        message: `${manifestFile.name} is missing 'name'`,
      });
    }
    if (!version) {
      errors.push({
        file: manifestFile.name,
        category: 'manifest',
        entryId: 'version',
        code: 'MISSING_MANIFEST_FIELD',
        message: `${manifestFile.name} is missing 'version'`,
      });
    }
    if (!normApi.modApi.compatible) {
      errors.push({
        file: manifestFile.name,
        category: 'manifest',
        entryId: 'modApiVersion',
        code: 'UNSUPPORTED_MOD_API_VERSION',
        message:
          normApi.modApi.errorMessage ||
          `Unsupported modApiVersion '${String(manifestObj.modApiVersion)}' (runtime supports up to ${MAX_SUPPORTED_MOD_API_VERSION})`,
      });
    }

    const declaredDeps = new Set<string>();
    if (Array.isArray(manifestObj.dependencies)) {
      for (const dep of manifestObj.dependencies) {
        if (typeof dep === 'string' && dep.trim()) {
          declaredDeps.add(dep.trim());
        } else {
          const depObj = asRecord(dep);
          const depModId = nonEmptyString(depObj?.modId);
          if (depModId) declaredDeps.add(depModId);
        }
      }
    }

    // 2. Parse & validate data/registry.json
    const regFile = zip.file('data/registry.json');
    let registryEntries: Record<string, unknown>[] = [];
    if (!regFile) {
      errors.push({
        file: 'data/registry.json',
        category: 'registry',
        entryId: 'root',
        code: 'MISSING_REGISTRY',
        message: 'Archive is missing data/registry.json',
      });
    } else {
      try {
        const regParsed = JSON.parse(await regFile.async('string')) as unknown;
        const regCheck = validateCanonicalRegistryDocument(regParsed, 'data/registry.json');
        errors.push(...regCheck.errors);
        registryEntries = regCheck.entries;
        for (const dfPath of Object.values(regCheck.dataFiles)) {
          if (CANONICAL_REGISTRY_PASSIVE_ALIAS_FILES.has(dfPath.toLowerCase())) {
            errors.push({
              file: 'data/registry.json',
              category: 'registry',
              entryId: dfPath,
              code: 'DUPLICATE_ALIAS_REGISTRY_FILE',
              message: `data/registry.json dataFiles must not register alias file '${dfPath}' alongside canonical registries`,
            });
          }
        }
      } catch (err) {
        errors.push({
          file: 'data/registry.json',
          category: 'registry',
          entryId: 'root',
          code: 'MALFORMED_REGISTRY_JSON',
          message: `Malformed JSON in data/registry.json: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    // Also inspect mod.json.registries so alias files are not double-registered
    const modJsonRegistries = asRecord(manifestObj.registries);
    if (modJsonRegistries) {
      for (const dfPath of Object.values(modJsonRegistries)) {
        if (
          typeof dfPath === 'string' &&
          CANONICAL_REGISTRY_PASSIVE_ALIAS_FILES.has(dfPath.trim().toLowerCase())
        ) {
          errors.push({
            file: manifestFile.name,
            category: 'manifest',
            entryId: dfPath,
            code: 'DUPLICATE_ALIAS_REGISTRY_FILE',
            message: `${manifestFile.name}.registries must not register alias file '${dfPath}' alongside canonical registries`,
          });
        }
      }
    }

    // 3. Parse & validate every canonical data file in deterministic category order
    const categoryFileOrder: Array<{ category: string; path: string }> = [
      { category: 'items', path: CANONICAL_DATA_FILE_MAP.items },
      { category: 'weapons', path: CANONICAL_DATA_FILE_MAP.weapons },
      { category: 'armor', path: CANONICAL_DATA_FILE_MAP.armor },
      { category: 'npcs', path: CANONICAL_DATA_FILE_MAP.npcs },
      { category: 'monsters', path: CANONICAL_DATA_FILE_MAP.monsters },
      { category: 'buildings', path: CANONICAL_DATA_FILE_MAP.buildings },
      { category: 'buildings', path: 'data/structures.json' },
      { category: 'decorations', path: CANONICAL_DATA_FILE_MAP.decorations },
      { category: 'decorations', path: 'data/decorations.json' },
      { category: 'materials', path: CANONICAL_DATA_FILE_MAP.materials },
      { category: 'animations', path: CANONICAL_DATA_FILE_MAP.animations },
      { category: 'sounds', path: CANONICAL_DATA_FILE_MAP.sounds },
      { category: 'loot_tables', path: CANONICAL_DATA_FILE_MAP.loot_tables },
      { category: 'dialogs', path: CANONICAL_DATA_FILE_MAP.dialogs },
      { category: 'quests', path: CANONICAL_DATA_FILE_MAP.quests },
      { category: 'recipes', path: CANONICAL_DATA_FILE_MAP.recipes },
      { category: 'prefabs', path: CANONICAL_DATA_FILE_MAP.prefabs },
      { category: 'behaviors', path: CANONICAL_DATA_FILE_MAP.behaviors },
      { category: 'world_maps', path: CANONICAL_DATA_FILE_MAP.world_maps },
      { category: 'procedural_rules', path: CANONICAL_DATA_FILE_MAP.procedural_rules },
      { category: 'logic_graphs', path: CANONICAL_DATA_FILE_MAP.logic_graphs },
      { category: 'events', path: CANONICAL_DATA_FILE_MAP.events },
      { category: 'spawns', path: CANONICAL_DATA_FILE_MAP.spawns },
    ];

    const pendingRecords: RuntimeRegisteredRecord[] = [];
    const seenIdsInArchive = new Map<string, RuntimeRegisteredRecord>();
    const entityIdsInArchive = new Set<string>();
    const assetRefsToVerify: Array<{ file: string; category: string; id: string; ref: string }> = [];

    for (const { category, path: filePath } of categoryFileOrder) {
      const zipEntry = zip.file(filePath);
      if (!zipEntry) continue;

      let parsedDoc: Record<string, unknown>;
      try {
        const raw = JSON.parse(await zipEntry.async('string')) as unknown;
        const rec = asRecord(raw);
        if (!rec || !Array.isArray(rec.entries)) {
          errors.push({
            file: filePath,
            category,
            entryId: 'root',
            code: 'INVALID_DATA_FILE_SCHEMA',
            message: `${filePath} must contain a JSON object with an 'entries' array`,
          });
          continue;
        }
        parsedDoc = rec;
      } catch (err) {
        errors.push({
          file: filePath,
          category,
          entryId: 'root',
          code: 'MALFORMED_DATA_JSON',
          message: `Malformed JSON in ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      const rawEntries = (parsedDoc.entries as unknown[]).slice();
      const normalizedList: Record<string, unknown>[] = [];

      rawEntries.forEach((rawItem, idx) => {
        const entryErrors = validateCanonicalContentEntry(category, rawItem, idx, filePath);
        errors.push(...entryErrors);
        const rec = asRecord(rawItem);
        if (!rec) return;
        const entryId = nonEmptyString(rec.id);
        if (!entryId) return;

        // Deduplicate check across archive: identical canonical object is idempotent,
        // whereas two distinct objects sharing the same ID are an explicit conflict.
        const fingerprint = canonicalStableStringify({
          category,
          data: rec,
        });
        const existing = seenIdsInArchive.get(entryId);
        if (existing) {
          if (existing.category === category && existing.fingerprint === fingerprint) {
            return;
          }
          errors.push({
            file: filePath,
            category,
            entryId,
            code: 'DUPLICATE_ENTITY_ID',
            message: `${filePath}: Duplicate ${category} ID ${entryId} (already defined in ${existing.dataFile})`,
          });
          return;
        }

        const recordObj: RuntimeRegisteredRecord = {
          id: entryId,
          modId,
          category,
          dataFile: filePath,
          fingerprint,
          data: rec,
        };
        seenIdsInArchive.set(entryId, recordObj);
        pendingRecords.push(recordObj);
        normalizedList.push(rec);
        entityIdsInArchive.add(entryId);

        // Collect asset refs inside entry
        for (const assetField of ['model', 'icon', 'texture', 'albedoTexture', 'normalTexture', 'aoTexture']) {
          const val = nonEmptyString(rec[assetField]);
          if (val) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: val });
        }
        if (category === 'sounds') {
          const audioPath = resolveCanonicalAudioPath(rec);
          if (audioPath) {
            assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: audioPath });
          }
        }
        if (category === 'weapons' && nonEmptyString(rec.sound)) {
          assetRefsToVerify.push({
            file: filePath,
            category,
            id: entryId,
            ref: nonEmptyString(rec.sound),
          });
        }
        if (category === 'buildings') {
          for (const subArrField of ['pieces', 'doors', 'windows']) {
            if (Array.isArray(rec[subArrField])) {
              for (const sub of rec[subArrField] as unknown[]) {
                const subRec = asRecord(sub);
                const m = nonEmptyString(subRec?.model);
                if (m) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: m });
              }
            }
          }
        }
        if (category === 'prefabs') {
          if (Array.isArray(rec.textures)) {
            for (const tp of rec.textures) {
              const s = nonEmptyString(tp);
              if (s) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: s });
            }
          }
          if (Array.isArray(rec.nodes)) {
            for (const rawNode of rec.nodes) {
              const n = asRecord(rawNode);
              const mp = nonEmptyString(n?.modelPath);
              if (mp) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: mp });
              const tp = nonEmptyString(n?.texturePath);
              if (tp) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: tp });
            }
          }
          const refsObj = asRecord(rec.references);
          if (refsObj && Array.isArray(refsObj.assetPaths)) {
            for (const ap of refsObj.assetPaths) {
              const s = nonEmptyString(ap);
              if (s) assetRefsToVerify.push({ file: filePath, category, id: entryId, ref: s });
            }
          }
        }
      });

      const mergedCategoryEntries = [...(entriesByCategory[category] ?? []), ...normalizedList].sort(
        (a, b) => nonEmptyString(a.id).localeCompare(nonEmptyString(b.id))
      );
      entriesByCategory[category] = mergedCategoryEntries;
      categoriesLoaded[category] = mergedCategoryEntries.length;
    }

    // 4. Verify all registry.json entries align cleanly with canonical data files
    // NOTE: data/*.json is the single authoritative registration source for typed entities;
    // data/registry.json entries do NOT register duplicate entities on top of data/*.json.
    for (const regRec of registryEntries) {
      const regId = nonEmptyString(regRec.id);
      const regCat = normalizeRegistryCategoryKey(regRec.type ?? regRec.contentType ?? regRec.category);
      const dataFile = nonEmptyString(regRec.dataFile);
      if (regId && dataFile && regCat !== 'asset') {
        if (!seenIdsInArchive.has(regId)) {
          errors.push({
            file: 'data/registry.json',
            category: regCat || 'registry',
            entryId: regId,
            code: 'ORPHAN_REGISTRY_ENTRY',
            message: `data/registry.json entry '${regId}' references dataFile '${dataFile}' where '${regId}' was not found`,
          });
        }
      }
    }

    // 5. Verify packaged assets strictly (canonical URIs, case-sensitive ZIP paths, non-empty, GLB/GLTF integrity & external deps)
    const packagedAssetBytes = new Map<string, Uint8Array>();
    const brokenPackagedAssets = new Set<string>();
    const inspectedModels = new Set<string>();

    const loadArchiveAssetBytes = async (path: string): Promise<Uint8Array | null> => {
      if (packagedAssetBytes.has(path)) return packagedAssetBytes.get(path)!;
      const zf = zip.file(path);
      if (!zf) return null;
      const bytes = await zf.async('uint8array');
      packagedAssetBytes.set(path, bytes);
      return bytes;
    };

    const inspectPackagedModel = async (
      modelPath: string,
      sourceFile: string,
      category: string,
      entryId: string
    ) => {
      if (inspectedModels.has(modelPath)) return;
      inspectedModels.add(modelPath);
      const lower = modelPath.toLowerCase();
      const bytes = await loadArchiveAssetBytes(modelPath);
      if (!bytes || bytes.byteLength === 0) return;

      if (lower.endsWith('.glb')) {
        const glbInspect = inspectGlbBinary(bytes, modelPath);
        if (!glbInspect.valid) {
          brokenPackagedAssets.add(modelPath);
          errors.push({
            file: sourceFile,
            category,
            entryId,
            code: 'CORRUPT_GLB_ASSET',
            message: `Corrupt GLB '${modelPath}' referenced by '${entryId}': ${glbInspect.errors.join(' ')}`,
          });
          return;
        }
        const baseDir = modelPath.includes('/') ? modelPath.split('/').slice(0, -1).join('/') : '';
        for (const bufUri of glbInspect.externalBufferUris) {
          const target = normalizeRelativeAssetPath(baseDir, bufUri);
          const lk = lookupExactOrCaseMismatch([target], zipPaths, zipPathsLower);
          if (lk.status === 'case_mismatch') {
            brokenPackagedAssets.add(modelPath);
            errors.push({
              file: sourceFile,
              category,
              entryId,
              code: 'CASE_MISMATCH_ASSET_PATH',
              message: `GLB '${modelPath}' buffer '${bufUri}' differs in letter casing from packaged '${lk.actualPath}'`,
            });
          } else if (lk.status === 'missing') {
            brokenPackagedAssets.add(modelPath);
            errors.push({
              file: sourceFile,
              category,
              entryId,
              code: 'MISSING_PACKAGED_ASSET',
              message: `[ MISSING_MOD_ASSET ] GLB '${modelPath}' references missing external buffer '${target}'`,
            });
          }
        }
        for (const imgUri of glbInspect.externalImageUris) {
          const direct = normalizeRelativeAssetPath(baseDir, imgUri);
          const fallback = `assets/textures/${imgUri.split('/').pop()}`;
          const lk = lookupExactOrCaseMismatch([direct, fallback], zipPaths, zipPathsLower);
          if (lk.status === 'case_mismatch') {
            brokenPackagedAssets.add(modelPath);
            errors.push({
              file: sourceFile,
              category,
              entryId,
              code: 'CASE_MISMATCH_ASSET_PATH',
              message: `GLB '${modelPath}' texture '${imgUri}' differs in letter casing from packaged '${lk.actualPath}'`,
            });
          } else if (lk.status === 'missing') {
            brokenPackagedAssets.add(modelPath);
            errors.push({
              file: sourceFile,
              category,
              entryId,
              code: 'MISSING_PACKAGED_ASSET',
              message: `[ MISSING_MOD_ASSET ] GLB '${modelPath}' references missing external texture '${direct}'`,
            });
          } else {
            const texBytes = await loadArchiveAssetBytes(lk.path);
            if (!texBytes || texBytes.byteLength === 0) {
              brokenPackagedAssets.add(modelPath);
              errors.push({
                file: sourceFile,
                category,
                entryId,
                code: 'EMPTY_PACKAGED_ASSET',
                message: `GLB '${modelPath}' external texture '${lk.path}' is empty (0 bytes)`,
              });
            }
          }
        }
      } else if (lower.endsWith('.gltf')) {
        try {
          const gltfJson = JSON.parse(new TextDecoder().decode(bytes)) as {
            asset?: { version?: string };
            meshes?: unknown[];
            buffers?: Array<{ uri?: string }>;
            images?: Array<{ uri?: string }>;
          };
          if (!gltfJson.asset?.version || !Array.isArray(gltfJson.meshes) || gltfJson.meshes.length === 0) {
            brokenPackagedAssets.add(modelPath);
            errors.push({
              file: sourceFile,
              category,
              entryId,
              code: 'CORRUPT_GLTF_ASSET',
              message: `Invalid glTF '${modelPath}' referenced by '${entryId}' (missing asset.version or meshes)`,
            });
            return;
          }
          const baseDir = modelPath.includes('/') ? modelPath.split('/').slice(0, -1).join('/') : '';
          for (const b of gltfJson.buffers ?? []) {
            if (b.uri && !b.uri.startsWith('data:')) {
              const target = normalizeRelativeAssetPath(baseDir, b.uri);
              const lk = lookupExactOrCaseMismatch([target], zipPaths, zipPathsLower);
              if (lk.status !== 'exact') {
                brokenPackagedAssets.add(modelPath);
                errors.push({
                  file: sourceFile,
                  category,
                  entryId,
                  code: lk.status === 'case_mismatch' ? 'CASE_MISMATCH_ASSET_PATH' : 'MISSING_PACKAGED_ASSET',
                  message: `glTF '${modelPath}' references ${lk.status === 'case_mismatch' ? `case-mismatched` : `missing`} buffer '${target}'`,
                });
              }
            }
          }
          for (const img of gltfJson.images ?? []) {
            if (img.uri && !img.uri.startsWith('data:')) {
              const direct = normalizeRelativeAssetPath(baseDir, img.uri);
              const fallback = `assets/textures/${img.uri.split('/').pop()}`;
              const lk = lookupExactOrCaseMismatch([direct, fallback], zipPaths, zipPathsLower);
              if (lk.status !== 'exact') {
                brokenPackagedAssets.add(modelPath);
                errors.push({
                  file: sourceFile,
                  category,
                  entryId,
                  code: lk.status === 'case_mismatch' ? 'CASE_MISMATCH_ASSET_PATH' : 'MISSING_PACKAGED_ASSET',
                  message: `glTF '${modelPath}' references ${lk.status === 'case_mismatch' ? `case-mismatched` : `missing`} texture '${direct}'`,
                });
              }
            }
          }
        } catch (err) {
          brokenPackagedAssets.add(modelPath);
          errors.push({
            file: sourceFile,
            category,
            entryId,
            code: 'CORRUPT_GLTF_ASSET',
            message: `Malformed glTF JSON in '${modelPath}': ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    };

    for (const refItem of assetRefsToVerify) {
      if (refItem.category === 'weapons' && entityIdsInArchive.has(refItem.ref)) {
        const target = seenIdsInArchive.get(refItem.ref);
        if (target?.category === 'sounds') continue;
      }
      const parsedUri = parseCanonicalAssetUri(refItem.ref, modId);
      if (parsedUri.isVerifiedBuiltin) continue;
      if (parsedUri.isExternalOrUnsafe) {
        errors.push({
          file: refItem.file,
          category: refItem.category,
          entryId: refItem.id,
          code: 'UNSAFE_ASSET_URI',
          message:
            parsedUri.unsafeReason ??
            `${refItem.category} '${refItem.id}' in ${refItem.file} references unsafe/external asset '${refItem.ref}'`,
        });
        continue;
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
      const lookup = lookupExactOrCaseMismatch(candidates, zipPaths, zipPathsLower);
      if (lookup.status === 'case_mismatch') {
        errors.push({
          file: refItem.file,
          category: refItem.category,
          entryId: refItem.id,
          code: 'CASE_MISMATCH_ASSET_PATH',
          message: `[ CASE_MISMATCH_ASSET_PATH ] ${refItem.category} '${refItem.id}' in ${refItem.file} references '${refItem.ref}' which differs in letter casing from packaged '${lookup.actualPath}'`,
        });
        continue;
      }
      if (lookup.status === 'missing') {
        errors.push({
          file: refItem.file,
          category: refItem.category,
          entryId: refItem.id,
          code: 'MISSING_PACKAGED_ASSET',
          message: `[ MISSING_MOD_ASSET ] Missing asset "${refItem.ref}" (expected package path "${parsedUri.packageRelativePath || refItem.ref}") referenced by "${refItem.id}" in ${refItem.file}`,
        });
        continue;
      }

      const bytes = await loadArchiveAssetBytes(lookup.path);
      if (!bytes || bytes.byteLength === 0) {
        brokenPackagedAssets.add(lookup.path);
        errors.push({
          file: refItem.file,
          category: refItem.category,
          entryId: refItem.id,
          code: 'EMPTY_PACKAGED_ASSET',
          message: `Asset '${lookup.path}' referenced by '${refItem.id}' is empty (0 bytes)`,
        });
        continue;
      }

      await inspectPackagedModel(lookup.path, refItem.file, refItem.category, refItem.id);
    }

    // Load all remaining packaged assets into memory cache for runtime resolution
    for (const zp of zipPaths) {
      if (zp.startsWith('assets/')) {
        const bytes = await loadArchiveAssetBytes(zp);
        if (bytes && bytes.byteLength === 0) {
          brokenPackagedAssets.add(zp);
          errors.push({
            file: zp,
            category: 'assets',
            entryId: zp,
            code: 'EMPTY_PACKAGED_ASSET',
            message: `Packaged asset '${zp}' is empty (0 bytes)`,
          });
        } else if (bytes && (zp.toLowerCase().endsWith('.glb') || zp.toLowerCase().endsWith('.gltf'))) {
          await inspectPackagedModel(zp, zp, 'assets', zp);
        }
      }
    }

    // 6. Cross-reference validation (quests, recipes, loot_tables, spawns, dialogues)
    const canResolveId = (targetId: string): boolean => {
      const clean = targetId.trim();
      if (!clean) return false;
      if (clean.startsWith('woa:')) return true;
      if (entityIdsInArchive.has(clean)) return true;
      if (options?.dependencyIds?.has(clean)) return true;
      const nsMatch = /^([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*):/.exec(clean);
      if (nsMatch && nsMatch[1] !== modId && declaredDeps.has(nsMatch[1])) {
        // Declared external dependency namespace: valid when runtime dependency IDs aren't preloaded
        if (!options?.dependencyIds) return true;
      }
      // Also allow resolving against other mods already loaded into this runtime registry
      const existingGlobal = this.recordsById.get(clean);
      if (existingGlobal && existingGlobal.modId !== modId) return true;
      return false;
    };

    const checkCrossRef = (file: string, category: string, entryId: string, prop: string, refId: string) => {
      const clean = refId.trim();
      if (!clean) return;
      if (!canResolveId(clean)) {
        const nsMatch = /^([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*):/.exec(clean);
        const isSameModRef = nsMatch?.[1] === modId;
        if (options?.allowSameModCrossRefWarnings && isSameModRef && category !== 'spawns') {
          warnings.push(`${category} '${entryId}' references unresolved ${prop} '${clean}'`);
          return;
        }
        errors.push({
          file,
          category,
          entryId,
          code: 'UNRESOLVED_CROSS_REFERENCE',
          message: `${category} '${entryId}' references unresolved ${prop} '${clean}'`,
        });
      }
    };

    for (const q of entriesByCategory.quests ?? []) {
      const qid = nonEmptyString(q.id);
      checkCrossRef(CANONICAL_DATA_FILE_MAP.quests, 'quests', qid, 'giverNpcId', nonEmptyString(q.giverNpcId));
      if (Array.isArray(q.objectives)) {
        q.objectives.forEach((rawObj, i) => {
          const o = asRecord(rawObj);
          if (o && o.type !== 'reach_location') {
            checkCrossRef(
              CANONICAL_DATA_FILE_MAP.quests,
              'quests',
              qid,
              `objectives[${i}].targetId`,
              nonEmptyString(o.targetId)
            );
          }
        });
      }
      const rewards = asRecord(q.rewards);
      if (rewards && Array.isArray(rewards.items)) {
        rewards.items.forEach((rawRi, i) => {
          const ri = asRecord(rawRi);
          if (ri) {
            checkCrossRef(
              CANONICAL_DATA_FILE_MAP.quests,
              'quests',
              qid,
              `rewards.items[${i}].itemId`,
              nonEmptyString(ri.itemId)
            );
          }
        });
      }
    }

    for (const r of entriesByCategory.recipes ?? []) {
      const rid = nonEmptyString(r.id);
      const { resultItemId } = resolveCanonicalRecipeResult(r);
      checkCrossRef(CANONICAL_DATA_FILE_MAP.recipes, 'recipes', rid, 'resultItemId', resultItemId);
      if (Array.isArray(r.ingredients)) {
        r.ingredients.forEach((rawIng, i) => {
          const ing = asRecord(rawIng);
          if (ing) {
            checkCrossRef(
              CANONICAL_DATA_FILE_MAP.recipes,
              'recipes',
              rid,
              `ingredients[${i}].itemId`,
              nonEmptyString(ing.itemId)
            );
          }
        });
      }
    }

    for (const lt of entriesByCategory.loot_tables ?? []) {
      const lid = nonEmptyString(lt.id);
      if (Array.isArray(lt.entries)) {
        lt.entries.forEach((rawDrop, i) => {
          const d = asRecord(rawDrop);
          if (d) {
            checkCrossRef(
              CANONICAL_DATA_FILE_MAP.loot_tables,
              'loot_tables',
              lid,
              `entries[${i}].itemId`,
              nonEmptyString(d.itemId)
            );
          }
        });
      }
    }

    for (const sp of entriesByCategory.spawns ?? []) {
      const sid = nonEmptyString(sp.id) || nonEmptyString(sp.spawnId);
      const targetId = nonEmptyString(sp.contentId) || nonEmptyString(sp.entityId);
      checkCrossRef(CANONICAL_DATA_FILE_MAP.spawns, 'spawns', sid, 'entityId', targetId);
      const targetEntity = seenIdsInArchive.get(targetId);
      if (targetEntity) {
        const entityModel = nonEmptyString(targetEntity.data.model);
        const entityIcon =
          nonEmptyString(targetEntity.data.icon) || nonEmptyString(targetEntity.data.iconPath);
        const entityVisual =
          entityModel || (targetEntity.category === 'items' ? entityIcon : '');
        if (!entityVisual) {
          errors.push({
            file: CANONICAL_DATA_FILE_MAP.spawns,
            category: 'spawns',
            entryId: sid,
            code: 'MISSING_SPAWN_MODEL_ASSET',
            message: `[ MISSING_SPAWN_MODEL_ASSET ] Spawn '${sid}' targets ${targetEntity.category} '${targetId}' which has no 'model' asset defined.`,
          });
        } else {
          const parsedModelUri = parseCanonicalAssetUri(entityVisual, modId);
          if (!parsedModelUri.isVerifiedBuiltin) {
            const lookup = lookupExactOrCaseMismatch(
              [
                parsedModelUri.packageRelativePath,
                parsedModelUri.workspaceRelativePath,
                ...parsedModelUri.alternatePackagePaths,
                ...parsedModelUri.alternateWorkspacePaths,
              ],
              zipPaths,
              zipPathsLower
            );
            if (lookup.status !== 'exact' || brokenPackagedAssets.has(lookup.path)) {
              errors.push({
                file: CANONICAL_DATA_FILE_MAP.spawns,
                category: 'spawns',
                entryId: sid,
                code: 'MISSING_SPAWN_MODEL_ASSET',
                message: `[ MISSING_SPAWN_MODEL_ASSET ] Spawn '${sid}' targets '${targetId}' whose model '${entityVisual}' cannot be resolved or is invalid in the mod archive.`,
              });
            }
          }
        }
      }
    }

    for (const dlg of entriesByCategory.dialogs ?? []) {
      const did = nonEmptyString(dlg.id);
      checkCrossRef(CANONICAL_DATA_FILE_MAP.dialogs, 'dialogs', did, 'npcId', nonEmptyString(dlg.npcId));
    }

    // 7. Registry conflict check + Transactional Idempotent Session Guard
    const allowIdempotent = options?.allowIdempotentReload !== false;
    const isReload = this.modIdsByMod.has(modId) || this.loadedMods.has(modId);
    if (isReload && !allowIdempotent && !options?.forceReload) {
      errors.push({
        file: manifestFile.name,
        category: 'registry',
        entryId: modId,
        code: 'MOD_ALREADY_LOADED',
        message: `Mod '${modId}' is already registered and idempotent reload is disabled`,
      });
    }

    for (const rec of pendingRecords) {
      const existingGlobal = this.recordsById.get(rec.id);
      if (existingGlobal && existingGlobal.modId !== modId) {
        errors.push({
          file: rec.dataFile,
          category: rec.category,
          entryId: rec.id,
          code: 'CROSS_MOD_DUPLICATE_ID',
          message: `Duplicate ${rec.category} ID '${rec.id}' conflicts with mod '${existingGlobal.modId}'`,
        });
      }
    }

    if (errors.length > 0) {
      return {
        valid: false,
        modId,
        modName,
        version,
        modApiVersion,
        schemaVersion,
        registeredCount: 0,
        skippedCount: 0,
        alreadyLoaded: false,
        idempotentReloaded: false,
        errors,
        warnings,
        registryEntriesCount: registryEntries.length,
        categoriesLoaded,
        entriesByCategory,
      };
    }

    const sortedRecords = [...pendingRecords].sort((a, b) => a.id.localeCompare(b.id));
    const assetFingerprints = Array.from(packagedAssetBytes.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, bytes]) => ({ path, byteLength: bytes.byteLength }));
    const archiveDigest = computeSimpleStringHash(
      canonicalStableStringify({
        modId,
        version,
        records: sortedRecords.map((r) => ({ id: r.id, category: r.category, fingerprint: r.fingerprint })),
        assets: assetFingerprints,
      })
    );

    const existingSession = this.loadedMods.get(modId);
    if (existingSession && !options?.forceReload && existingSession.digest === archiveDigest) {
      if (modId && !this.modAssetsByMod.has(modId)) {
        this.modAssetsByMod.set(modId, packagedAssetBytes);
      }
      return {
        valid: true,
        modId,
        modName,
        version,
        modApiVersion,
        schemaVersion,
        registeredCount: existingSession.registeredIds.length,
        skippedCount: 0,
        alreadyLoaded: true,
        idempotentReloaded: true,
        errors: [],
        warnings,
        registryEntriesCount: registryEntries.length,
        categoriesLoaded,
        entriesByCategory,
      };
    }

    // Atomic transactional commit (stage verified cleanly above; now update live registry cleanly)
    if (isReload) {
      this.removeModEntries(modId);
    }
    const ownedSet = new Set<string>();
    for (const rec of sortedRecords) {
      this.recordsById.set(rec.id, rec);
      ownedSet.add(rec.id);
    }
    if (modId) {
      this.modIdsByMod.set(modId, ownedSet);
      this.modVersions.set(modId, version);
      this.modAssetsByMod.set(modId, packagedAssetBytes);
      this.loadedMods.set(modId, {
        modId,
        modName,
        version,
        digest: archiveDigest,
        loadedAt: new Date().toISOString(),
        registeredIds: Array.from(ownedSet),
        categoriesLoaded: { ...categoriesLoaded },
      });
    }

    return {
      valid: true,
      modId,
      modName,
      version,
      modApiVersion,
      schemaVersion,
      registeredCount: sortedRecords.length,
      skippedCount: 0,
      alreadyLoaded: false,
      idempotentReloaded: isReload,
      errors: [],
      warnings,
      registryEntriesCount: registryEntries.length,
      categoriesLoaded,
      entriesByCategory,
    };
  }
}

export async function parseAndValidateWoamodArchive(
  archiveSource: Blob | ArrayBuffer | Uint8Array | JSZip,
  options?: {
    dependencyIds?: ReadonlySet<string>;
    allowSameModCrossRefWarnings?: boolean;
  }
): Promise<RuntimeModLoadResult> {
  const registry = new WoamodRuntimeRegistry();
  return registry.loadArchive(archiveSource, options);
}
