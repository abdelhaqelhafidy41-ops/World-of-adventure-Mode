import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import {
  areSemanticContentTypesCompatible,
  CanonicalContentType,
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  isDisallowedGenericDataCategory,
  isSupportedContentSchemaVersion,
  normalizeCanonicalContentType,
  parseSchemaVersionNumber,
  validateSupportedGameVersion,
} from '@/src/core/api/woaModApiSpec';
import { saveAssetBlob } from '@/src/core/storage/modRepository';
import {
  assertSafeLocalAssetSize,
  safeJsonParse,
  sanitizeSafeModId,
  stripPrototypePollution,
} from '@/src/core/security/importGuard';
import { t } from '@/src/i18n';
import {
  extractGlbAssetDependencies,
  inspectGlbBinary,
  isVerifiedBuiltinEngineUri,
  lookupExactOrCaseMismatch,
  parseCanonicalAssetUri,
  type GlbContainerInspectionResult,
  type ParsedCanonicalAssetUri,
} from './canonicalAssetUri';
export {
  extractGlbAssetDependencies,
  inspectGlbBinary,
  isVerifiedBuiltinEngineUri,
  lookupExactOrCaseMismatch,
  parseCanonicalAssetUri,
  type GlbContainerInspectionResult,
  type ParsedCanonicalAssetUri,
};
import {
  ASSET_MOD_CATEGORIES,
  AssetCollisionConfig,
  AssetMaterialConfig,
  AssetModCategory,
  AssetPresetKind,
  AssetTransform,
  ContentKind,
  ExtractedMaterialInfo,
  ModAsset,
  ModCategory,
  ModFileNode,
  ModNodeType,
  ModelDimensions,
  PivotMode,
} from '@/src/types/mod';

export type SupportedAssetCategory = '3d-model' | 'texture' | 'audio';

export interface AssetFormatSpec {
  ext: string;
  formatLabel: string;
  category: SupportedAssetCategory;
  targetDirectory: 'assets/models' | 'assets/textures' | 'assets/audio';
  nodeType: ModNodeType;
  defaultMime: string;
}

export const SUPPORTED_IMPORT_FORMATS: Record<string, AssetFormatSpec> = {
  glb: {
    ext: 'glb',
    formatLabel: 'GLB',
    category: '3d-model',
    targetDirectory: 'assets/models',
    nodeType: 'asset-3d',
    defaultMime: 'model/gltf-binary',
  },
  gltf: {
    ext: 'gltf',
    formatLabel: 'GLTF',
    category: '3d-model',
    targetDirectory: 'assets/models',
    nodeType: 'asset-3d',
    defaultMime: 'model/gltf+json',
  },
  obj: {
    ext: 'obj',
    formatLabel: 'OBJ',
    category: '3d-model',
    targetDirectory: 'assets/models',
    nodeType: 'asset-3d',
    defaultMime: 'text/plain',
  },
  woa3d: {
    ext: 'woa3d',
    formatLabel: 'WOA3D',
    category: '3d-model',
    targetDirectory: 'assets/models',
    nodeType: 'asset-3d',
    defaultMime: 'application/vnd.woa.model+json',
  },
  png: {
    ext: 'png',
    formatLabel: 'PNG',
    category: 'texture',
    targetDirectory: 'assets/textures',
    nodeType: 'texture',
    defaultMime: 'image/png',
  },
  jpg: {
    ext: 'jpg',
    formatLabel: 'JPG',
    category: 'texture',
    targetDirectory: 'assets/textures',
    nodeType: 'texture',
    defaultMime: 'image/jpeg',
  },
  jpeg: {
    ext: 'jpeg',
    formatLabel: 'JPG',
    category: 'texture',
    targetDirectory: 'assets/textures',
    nodeType: 'texture',
    defaultMime: 'image/jpeg',
  },
  webp: {
    ext: 'webp',
    formatLabel: 'WEBP',
    category: 'texture',
    targetDirectory: 'assets/textures',
    nodeType: 'texture',
    defaultMime: 'image/webp',
  },
  wav: {
    ext: 'wav',
    formatLabel: 'WAV',
    category: 'audio',
    targetDirectory: 'assets/audio',
    nodeType: 'audio',
    defaultMime: 'audio/wav',
  },
  ogg: {
    ext: 'ogg',
    formatLabel: 'OGG',
    category: 'audio',
    targetDirectory: 'assets/audio',
    nodeType: 'audio',
    defaultMime: 'audio/ogg',
  },
  mp3: {
    ext: 'mp3',
    formatLabel: 'MP3',
    category: 'audio',
    targetDirectory: 'assets/audio',
    nodeType: 'audio',
    defaultMime: 'audio/mpeg',
  },
};

export const SUPPORTED_PACKAGED_ASSET_EXTENSIONS = new Set(
  Object.keys(SUPPORTED_IMPORT_FORMATS)
);

export const ACCEPTED_ASSET_INPUT_EXTENSIONS =
  '.glb,.gltf,.obj,.woa3d,.png,.jpg,.jpeg,.webp,.wav,.ogg,.mp3';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function pureTsSha256Hex(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const withOne = bytes.length + 1;
  const padLen = (64 - ((withOne + 8) % 64)) % 64;
  const padded = new Uint8Array(withOne + padLen + 8);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(padded.length - 8, hi, false);
  view.setUint32(padded.length - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(
  input: ArrayBuffer | Uint8Array | string
): Promise<string> {
  const bytes =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback to pure TS SHA-256
  }
  return pureTsSha256Hex(bytes);
}

function normalizeGltfRelativePath(baseDir: string, uri: string): string {
  const rawParts = [...(baseDir ? baseDir.split('/') : []), ...uri.split('/')];
  const out: string[] = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function extractGltfAssetDependencies(
  rawText: string,
  baseDir: string,
  knownPaths: Set<string>
): string[] {
  const deps = new Set<string>();
  try {
    const parsed = safeJsonParse<{
      buffers?: { uri?: string }[];
      images?: { uri?: string }[];
    }>(rawText);
    for (const buf of parsed.buffers ?? []) {
      if (buf?.uri && !buf.uri.startsWith('data:')) {
        deps.add(normalizeGltfRelativePath(baseDir, buf.uri));
      }
    }
    for (const img of parsed.images ?? []) {
      if (img?.uri && !img.uri.startsWith('data:')) {
        const direct = normalizeGltfRelativePath(baseDir, img.uri);
        const fallback = `assets/textures/${img.uri.split('/').pop()}`;
        if (knownPaths.has(direct)) {
          deps.add(direct);
        } else if (knownPaths.has(fallback)) {
          deps.add(fallback);
        } else {
          deps.add(direct);
        }
      }
    }
  } catch {
    // ignore invalid GLTF JSON here (validated elsewhere)
  }
  return Array.from(deps);
}

export function getFileExtension(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function getAssetFormatSpec(filename: string): AssetFormatSpec | null {
  const ext = getFileExtension(filename);
  return SUPPORTED_IMPORT_FORMATS[ext] ?? null;
}

export function getExpectedAssetCategoryForPath(
  assetPath: string
): SupportedAssetCategory | null {
  const lower = assetPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (lower.startsWith('assets/models/')) return '3d-model';
  if (lower.startsWith('assets/textures/')) return 'texture';
  if (lower.startsWith('assets/audio/') || lower.startsWith('assets/sounds/')) {
    return 'audio';
  }
  return null;
}

export function isAssetInExpectedCategoryDirectory(
  assetPath: string,
  category: SupportedAssetCategory
): boolean {
  return getExpectedAssetCategoryForPath(assetPath) === category;
}

export function isSupportedAssetPath(path: string): boolean {
  const spec = getAssetFormatSpec(path);
  if (!spec) return false;
  const expectedCat = getExpectedAssetCategoryForPath(path);
  return expectedCat === null ? true : expectedCat === spec.category;
}

const VALID_WOA3D_PRESETS = new Set<AssetPresetKind>([
  'relic-sword',
  'crystal-obelisk',
  'frontier-crate',
  'clockwork-sentinel',
  'beacon-pedestal',
]);

const WOA3D_TRIANGLE_BY_PRESET: Record<AssetPresetKind, number> = {
  'relic-sword': 1420,
  'crystal-obelisk': 980,
  'frontier-crate': 640,
  'clockwork-sentinel': 2140,
  'beacon-pedestal': 1180,
};

const VALID_ASSET_MOD_CATEGORY_SET = new Set<string>(ASSET_MOD_CATEGORIES);
const VALID_COLLISION_SHAPES = new Set(['none', 'box', 'sphere', 'capsule']);

const ASSET_MOD_CATEGORY_ALIASES: Record<string, AssetModCategory> = {
  weapon: 'weapons',
  weapons: 'weapons',
  sword: 'weapons',
  blade: 'weapons',
  axe: 'weapons',
  bow: 'weapons',
  staff: 'weapons',
  item: 'items',
  items: 'items',
  misc: 'items',
  armor: 'armor',
  armors: 'armor',
  equipment: 'armor',
  tool: 'tools',
  tools: 'tools',
  consumable: 'consumables',
  consumables: 'consumables',
  resource: 'resources',
  resources: 'resources',
  material: 'resources',
  quest_item: 'items',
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
  boss: 'monsters',
  enemy: 'monsters',
  building: 'buildings',
  buildings: 'buildings',
  structure: 'structures',
  structures: 'structures',
  block: 'blocks',
  blocks: 'blocks',
  decoration: 'decorations',
  decorations: 'decorations',
  prop: 'decorations',
  props: 'decorations',
  world_object: 'decorations',
  world_objects: 'decorations',
  biome: 'decorations',
  biomes: 'decorations',
};

const PRESET_TO_ASSET_MOD_CATEGORY: Record<AssetPresetKind, AssetModCategory> = {
  'relic-sword': 'weapons',
  'clockwork-sentinel': 'monsters',
  'frontier-crate': 'decorations',
  'crystal-obelisk': 'buildings',
  'beacon-pedestal': 'items',
};

export function normalizeAssetModCategory(raw: unknown): AssetModCategory | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isDisallowedGenericDataCategory(trimmed)) return null;
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'data') return null;
  if (VALID_ASSET_MOD_CATEGORY_SET.has(normalized)) {
    return normalized as AssetModCategory;
  }
  return ASSET_MOD_CATEGORY_ALIASES[normalized] ?? null;
}

export function deriveAssetModCategoryFromContext(options: {
  modCategory?: unknown;
  contentType?: unknown;
  preset?: AssetPresetKind;
  modCategories?: ModCategory[];
  fallback?: AssetModCategory;
}): AssetModCategory {
  const explicit = normalizeAssetModCategory(options.modCategory);
  if (explicit) return explicit;

  const fromContentType = normalizeAssetModCategory(options.contentType);
  if (fromContentType) return fromContentType;

  if (options.preset && PRESET_TO_ASSET_MOD_CATEGORY[options.preset]) {
    return PRESET_TO_ASSET_MOD_CATEGORY[options.preset];
  }

  const modCats = options.modCategories ?? [];
  if (modCats.includes('Weapons')) return 'weapons';
  if (modCats.includes('Entities')) return 'monsters';
  if (modCats.includes('Blocks')) return 'buildings';
  if (modCats.includes('Biomes')) return 'decorations';
  if (modCats.includes('Items')) return 'items';

  return options.fallback ?? 'items';
}

export function getExpectedAssetCategoriesForContentKind(
  kind: ContentKind | CanonicalContentType | string
): AssetModCategory[] {
  const canonical = normalizeCanonicalContentType(kind);
  switch (canonical) {
    case 'weapons':
      return ['weapons'];
    case 'armor':
      return ['armor', 'items'];
    case 'tools':
      return ['tools', 'items'];
    case 'consumables':
      return ['consumables', 'items'];
    case 'resources':
      return ['resources', 'items'];
    case 'npcs':
      return ['npcs', 'characters'];
    case 'characters':
      return ['characters', 'npcs'];
    case 'monsters':
      return ['monsters', 'creatures'];
    case 'creatures':
      return ['creatures', 'monsters', 'animals'];
    case 'animals':
      return ['animals', 'creatures'];
    case 'buildings':
      return ['buildings'];
    case 'structures':
      return ['structures'];
    case 'decorations':
      return ['decorations'];
    case 'blocks':
      return ['blocks'];
    case 'biomes':
      return ['decorations', 'blocks'];
    case 'items':
      return ['items', 'tools', 'consumables', 'resources'];
    default:
      return [...ASSET_MOD_CATEGORIES];
  }
}

export function getExpectedAssetCategoriesForRegistryCategory(
  rawCategory: unknown
): AssetModCategory[] | null {
  if (typeof rawCategory !== 'string' || !rawCategory.trim()) return null;
  if (isDisallowedGenericDataCategory(rawCategory)) return null;
  const canonical = normalizeCanonicalContentType(rawCategory);
  if (canonical) {
    const expected = getExpectedAssetCategoriesForContentKind(canonical);
    if (expected.length < ASSET_MOD_CATEGORIES.length) {
      return expected;
    }
  }
  const norm = normalizeAssetModCategory(rawCategory);
  return norm ? [norm] : null;
}

const DEFAULT_WOA3D_TRANSFORM: AssetTransform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
};

const DEFAULT_WOA3D_MATERIAL: AssetMaterialConfig = {
  color: '#475569',
  accentColor: '#3B82F6',
  roughness: 0.35,
  metalness: 0.65,
  emissiveIntensity: 0.3,
  wireframe: false,
};

const DEFAULT_WOA3D_COLLISION: AssetCollisionConfig = {
  shape: 'box',
  scale: 1,
  offsetY: 0,
};

function isFiniteVec3(val: unknown): val is { x: number; y: number; z: number } {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  return (
    typeof rec.x === 'number' &&
    Number.isFinite(rec.x) &&
    typeof rec.y === 'number' &&
    Number.isFinite(rec.y) &&
    typeof rec.z === 'number' &&
    Number.isFinite(rec.z)
  );
}

export interface ParsedWoa3dAsset {
  $schema?: string;
  schemaVersion?: number;
  id?: string;
  name?: string;
  path?: string;
  format: 'WOA3D';
  assetType: 'model3d';
  type: '3d-model';
  category: '3d-model';
  contentType?: CanonicalContentType | string;
  supportedContentReferences?: CanonicalContentType[];
  ownerId?: string;
  ownerIds?: string[];
  preset: AssetPresetKind;
  rawPreset: string;
  modCategory: AssetModCategory;
  pivotMode: PivotMode;
  origin?: PivotMode;
  collision: AssetCollisionConfig;
  transform: AssetTransform;
  material: AssetMaterialConfig;
  materials?: string[];
  textures?: string[];
  animations?: string[];
  lod?: { levels: number; distances?: number[] };
  physics?: { enabled: boolean; mass?: number; static?: boolean };
  triangleEstimate: number;
  sceneState?: ModAsset['sceneState'];
  locked?: boolean;
  hidden?: boolean;
  collection?: string;
  metadata?: Record<string, string | number | boolean>;
  extensions?: Record<string, unknown>;
}

const KNOWN_WOA3D_KEYS = new Set([
  '$schema',
  'schemaVersion',
  'id',
  'name',
  'path',
  'format',
  'assetType',
  'type',
  'category',
  'contentType',
  'supportedContentReferences',
  'ownerId',
  'ownerIds',
  'preset',
  'modCategory',
  'pivotMode',
  'origin',
  'scale',
  'rotation',
  'collision',
  'transform',
  'material',
  'materials',
  'textures',
  'animations',
  'lod',
  'physics',
  'triangleEstimate',
  'sceneState',
  'locked',
  'hidden',
  'collection',
  'metadata',
  'extensions',
  'supportedGameVersion',
  'minGameVersion',
]);

const VALID_WOA3D_SCHEMAS = new Set([
  'woa.asset3d.v1',
  'woa.asset3d.v2',
  'woa.asset3d.v1.json',
  'woa.asset3d.v2.json',
]);

export function parseAndValidateWoa3dContent(rawText: string): ParsedWoa3dAsset {
  if (!rawText || !rawText.trim()) {
    throw new Error('WOA3D asset file is empty.');
  }

  let parsed: unknown;
  try {
    parsed = safeJsonParse<unknown>(rawText);
  } catch (err) {
    throw new Error(
      `Corrupted WOA3D JSON: ${err instanceof Error ? err.message : 'Invalid JSON'}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('WOA3D root payload must be a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;

  let resolvedSchema: string | undefined;
  if (obj.$schema !== undefined) {
    if (typeof obj.$schema !== 'string' || !VALID_WOA3D_SCHEMAS.has(obj.$schema.trim().toLowerCase())) {
      throw new Error(`Unsupported WOA3D $schema: "${String(obj.$schema)}".`);
    }
    resolvedSchema = obj.$schema.trim();
  }

  let resolvedSchemaVersion: number | undefined;
  if (obj.schemaVersion !== undefined) {
    if (!isSupportedContentSchemaVersion(obj.schemaVersion)) {
      throw new Error(
        `Unsupported WOA3D schemaVersion: "${String(obj.schemaVersion)}" (supported: v1, v2).`
      );
    }
    resolvedSchemaVersion = parseSchemaVersionNumber(obj.schemaVersion) ?? undefined;
  } else if (resolvedSchema) {
    const schemaMatch = /\.v(\d+)/i.exec(resolvedSchema);
    if (schemaMatch) {
      resolvedSchemaVersion = Number(schemaMatch[1]);
    }
  }

  if (obj.supportedGameVersion !== undefined) {
    if (typeof obj.supportedGameVersion !== 'string') {
      throw new Error('WOA3D "supportedGameVersion" must be a SemVer string.');
    }
    const verCheck = validateSupportedGameVersion(obj.supportedGameVersion);
    if (!verCheck.valid) {
      throw new Error(
        `Incompatible WOA3D supportedGameVersion "${obj.supportedGameVersion}": ${verCheck.error ?? 'invalid version'}`
      );
    }
  }

  if (obj.minGameVersion !== undefined) {
    if (typeof obj.minGameVersion !== 'string') {
      throw new Error('WOA3D "minGameVersion" must be a SemVer string.');
    }
    const minCheck = validateSupportedGameVersion(obj.minGameVersion);
    if (!minCheck.valid) {
      throw new Error(
        `Incompatible WOA3D minGameVersion "${obj.minGameVersion}": ${minCheck.error ?? 'invalid version'}`
      );
    }
  }

  if (obj.format !== undefined) {
    if (typeof obj.format !== 'string' || obj.format.trim().toUpperCase() !== 'WOA3D') {
      throw new Error(`Invalid WOA3D format field: "${String(obj.format)}".`);
    }
  }

  if (obj.assetType !== undefined) {
    if (
      typeof obj.assetType !== 'string' ||
      (obj.assetType.trim() !== 'model3d' && obj.assetType.trim() !== '3d-model')
    ) {
      throw new Error(
        `Incompatible WOA3D assetType: "${String(obj.assetType)}" (expected "model3d").`
      );
    }
  }

  if (obj.type !== undefined) {
    if (typeof obj.type !== 'string' || obj.type.trim() !== '3d-model') {
      throw new Error(`Incompatible WOA3D asset type: "${String(obj.type)}" (expected "3d-model").`);
    }
  }

  if (obj.category !== undefined) {
    if (typeof obj.category !== 'string' || obj.category.trim() !== '3d-model') {
      throw new Error(
        `Incompatible WOA3D asset category: "${String(obj.category)}" (expected "3d-model").`
      );
    }
  }

  if (typeof obj.preset !== 'string' || !obj.preset.trim() || /[\r\n<>]/.test(obj.preset)) {
    throw new Error('WOA3D definition is missing a valid geometry "preset".');
  }
  const rawPreset = obj.preset.trim();
  const preset: AssetPresetKind = VALID_WOA3D_PRESETS.has(rawPreset as AssetPresetKind)
    ? (rawPreset as AssetPresetKind)
    : 'beacon-pedestal';

  let resolvedContentType: CanonicalContentType | string | undefined;
  if (obj.contentType !== undefined) {
    if (isDisallowedGenericDataCategory(obj.contentType)) {
      throw new Error(
        'Incompatible WOA3D contentType "data": generic "data" is not a valid runtime asset category.'
      );
    }
    if (typeof obj.contentType === 'string' && obj.contentType.trim()) {
      const normalizedCt = normalizeCanonicalContentType(obj.contentType);
      if (!normalizedCt) {
        throw new Error(
          `Unsupported WOA3D contentType "${obj.contentType}".`
        );
      }
      resolvedContentType = normalizedCt;
    }
  }

  let modCategory: AssetModCategory;
  if (obj.modCategory !== undefined) {
    if (isDisallowedGenericDataCategory(obj.modCategory)) {
      throw new Error(
        'Incompatible WOA3D modCategory "data": generic "data" is not a valid runtime asset category.'
      );
    }
    const normalizedModCat = normalizeAssetModCategory(obj.modCategory);
    if (!normalizedModCat) {
      throw new Error(
        `Incompatible WOA3D modCategory "${String(obj.modCategory)}" (wrong_category: expected one of ${ASSET_MOD_CATEGORIES.join(', ')}).`
      );
    }
    modCategory = normalizedModCat;
  } else {
    modCategory = deriveAssetModCategoryFromContext({
      contentType: resolvedContentType,
      preset,
    });
  }

  if (
    resolvedContentType &&
    !areSemanticContentTypesCompatible(modCategory, resolvedContentType)
  ) {
    throw new Error(
      `Incompatible WOA3D semantic types: modCategory "${modCategory}" does not match contentType "${resolvedContentType}".`
    );
  }

  const pivotMode: PivotMode =
    obj.pivotMode === 'center' || obj.pivotMode === 'bottom-center'
      ? obj.pivotMode
      : 'bottom-center';

  let collision: AssetCollisionConfig = { ...DEFAULT_WOA3D_COLLISION };
  if (obj.collision !== undefined) {
    if (!obj.collision || typeof obj.collision !== 'object' || Array.isArray(obj.collision)) {
      throw new Error('WOA3D "collision" field must be an object.');
    }
    const c = obj.collision as Record<string, unknown>;
    collision = {
      shape:
        typeof c.shape === 'string' && VALID_COLLISION_SHAPES.has(c.shape)
          ? (c.shape as AssetCollisionConfig['shape'])
          : DEFAULT_WOA3D_COLLISION.shape,
      scale:
        typeof c.scale === 'number' && Number.isFinite(c.scale) && c.scale > 0
          ? c.scale
          : DEFAULT_WOA3D_COLLISION.scale,
      offsetY:
        typeof c.offsetY === 'number' && Number.isFinite(c.offsetY)
          ? c.offsetY
          : DEFAULT_WOA3D_COLLISION.offsetY,
    };
  }

  let transform: AssetTransform = {
    position: { ...DEFAULT_WOA3D_TRANSFORM.position },
    rotation: { ...DEFAULT_WOA3D_TRANSFORM.rotation },
    scale: { ...DEFAULT_WOA3D_TRANSFORM.scale },
  };
  if (obj.transform !== undefined) {
    if (!obj.transform || typeof obj.transform !== 'object' || Array.isArray(obj.transform)) {
      throw new Error('WOA3D "transform" field must be an object.');
    }
    const tr = obj.transform as Record<string, unknown>;
    if (tr.position !== undefined && !isFiniteVec3(tr.position)) {
      throw new Error('WOA3D "transform.position" must have numeric x, y, z coordinates.');
    }
    if (tr.rotation !== undefined && !isFiniteVec3(tr.rotation)) {
      throw new Error('WOA3D "transform.rotation" must have numeric x, y, z angles.');
    }
    if (tr.scale !== undefined && !isFiniteVec3(tr.scale)) {
      throw new Error('WOA3D "transform.scale" must have numeric x, y, z values.');
    }
    transform = {
      position: isFiniteVec3(tr.position) ? { ...tr.position } : transform.position,
      rotation: isFiniteVec3(tr.rotation) ? { ...tr.rotation } : transform.rotation,
      scale: isFiniteVec3(tr.scale) ? { ...tr.scale } : transform.scale,
    };
  }

  let material: AssetMaterialConfig = { ...DEFAULT_WOA3D_MATERIAL };
  if (obj.material !== undefined) {
    if (!obj.material || typeof obj.material !== 'object' || Array.isArray(obj.material)) {
      throw new Error('WOA3D "material" field must be an object.');
    }
    const mat = obj.material as Record<string, unknown>;
    material = {
      color: typeof mat.color === 'string' && mat.color.trim() ? mat.color.trim() : material.color,
      accentColor:
        typeof mat.accentColor === 'string' && mat.accentColor.trim()
          ? mat.accentColor.trim()
          : material.accentColor,
      roughness:
        typeof mat.roughness === 'number' && Number.isFinite(mat.roughness)
          ? mat.roughness
          : material.roughness,
      metalness:
        typeof mat.metalness === 'number' && Number.isFinite(mat.metalness)
          ? mat.metalness
          : material.metalness,
      emissiveIntensity:
        typeof mat.emissiveIntensity === 'number' && Number.isFinite(mat.emissiveIntensity)
          ? mat.emissiveIntensity
          : material.emissiveIntensity,
      wireframe: typeof mat.wireframe === 'boolean' ? mat.wireframe : material.wireframe,
    };
  }

  const extensions: Record<string, unknown> =
    obj.extensions && typeof obj.extensions === 'object' && !Array.isArray(obj.extensions)
      ? { ...(stripPrototypePollution(obj.extensions) as Record<string, unknown>) }
      : {};
  for (const [key, val] of Object.entries(obj)) {
    if (KNOWN_WOA3D_KEYS.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    extensions[key] = stripPrototypePollution(val);
  }

  const parsedMetadata =
    obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? (Object.fromEntries(
          Object.entries(obj.metadata as Record<string, unknown>).filter(
            ([k, v]) =>
              k !== '__proto__' &&
              k !== 'constructor' &&
              k !== 'prototype' &&
              (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
          )
        ) as Record<string, string | number | boolean>)
      : undefined;

  const parsedOwnerId =
    typeof obj.ownerId === 'string' && obj.ownerId.trim() ? obj.ownerId.trim() : undefined;
  const parsedOwnerIds = Array.isArray(obj.ownerIds)
    ? Array.from(
        new Set(
          obj.ownerIds
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim())
        )
      )
    : undefined;

  const parsedSupportedRefs = Array.isArray(obj.supportedContentReferences)
    ? Array.from(
        new Set(
          obj.supportedContentReferences
            .map((r) => normalizeCanonicalContentType(r))
            .filter((r): r is CanonicalContentType => r !== null)
        )
      )
    : undefined;
  const parsedMaterialsList = Array.isArray(obj.materials)
    ? Array.from(
        new Set(
          obj.materials.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map((m) => m.trim())
        )
      )
    : undefined;
  const parsedTexturesList = Array.isArray(obj.textures)
    ? Array.from(
        new Set(
          obj.textures.filter((tx): tx is string => typeof tx === 'string' && tx.trim().length > 0).map((tx) => tx.trim())
        )
      )
    : undefined;
  const parsedAnimationsList = Array.isArray(obj.animations)
    ? Array.from(
        new Set(
          obj.animations.filter((an): an is string => typeof an === 'string' && an.trim().length > 0).map((an) => an.trim())
        )
      )
    : undefined;
  const parsedLod =
    obj.lod && typeof obj.lod === 'object' && !Array.isArray(obj.lod)
      ? (stripPrototypePollution(obj.lod) as ParsedWoa3dAsset['lod'])
      : undefined;
  const parsedPhysics =
    obj.physics && typeof obj.physics === 'object' && !Array.isArray(obj.physics)
      ? (stripPrototypePollution(obj.physics) as ParsedWoa3dAsset['physics'])
      : undefined;

  return {
    ...(resolvedSchema ? { $schema: resolvedSchema } : {}),
    ...(resolvedSchemaVersion !== undefined ? { schemaVersion: resolvedSchemaVersion } : {}),
    ...(typeof obj.id === 'string' && obj.id.trim() ? { id: obj.id.trim() } : {}),
    ...(typeof obj.name === 'string' && obj.name.trim() ? { name: obj.name.trim() } : {}),
    ...(typeof obj.path === 'string' && obj.path.trim() ? { path: obj.path.trim() } : {}),
    format: 'WOA3D',
    assetType: 'model3d',
    type: '3d-model',
    category: '3d-model',
    ...(resolvedContentType ? { contentType: resolvedContentType } : {}),
    ...(parsedSupportedRefs && parsedSupportedRefs.length > 0
      ? { supportedContentReferences: parsedSupportedRefs }
      : {}),
    ...(parsedOwnerId ? { ownerId: parsedOwnerId } : {}),
    ...(parsedOwnerIds && parsedOwnerIds.length > 0 ? { ownerIds: parsedOwnerIds } : {}),
    preset,
    rawPreset,
    modCategory,
    pivotMode,
    origin: pivotMode,
    collision,
    transform,
    material,
    ...(parsedMaterialsList && parsedMaterialsList.length > 0 ? { materials: parsedMaterialsList } : {}),
    ...(parsedTexturesList && parsedTexturesList.length > 0 ? { textures: parsedTexturesList } : {}),
    ...(parsedAnimationsList && parsedAnimationsList.length > 0 ? { animations: parsedAnimationsList } : {}),
    ...(parsedLod ? { lod: parsedLod } : {}),
    ...(parsedPhysics ? { physics: parsedPhysics } : {}),
    triangleEstimate: WOA3D_TRIANGLE_BY_PRESET[preset] ?? 1180,
    ...(obj.sceneState && typeof obj.sceneState === 'object' && !Array.isArray(obj.sceneState)
      ? { sceneState: stripPrototypePollution(obj.sceneState) as ModAsset['sceneState'] }
      : {}),
    ...(typeof obj.locked === 'boolean' ? { locked: obj.locked } : {}),
    ...(typeof obj.hidden === 'boolean' ? { hidden: obj.hidden } : {}),
    ...(typeof obj.collection === 'string' && obj.collection.trim()
      ? { collection: obj.collection.trim() }
      : {}),
    ...(parsedMetadata && Object.keys(parsedMetadata).length > 0 ? { metadata: parsedMetadata } : {}),
    ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
  };
}

export function serializeWoa3dAsset(
  asset: Pick<
    ModAsset,
    'format' | 'preset' | 'modCategory' | 'pivotMode' | 'collision' | 'transform' | 'material'
  > &
    Partial<
      Pick<
        ModAsset,
        | 'id'
        | 'name'
        | 'path'
        | 'contentType'
        | 'supportedContentReferences'
        | 'materials'
        | 'textures'
        | 'animations'
        | 'lod'
        | 'physics'
        | 'sceneState'
        | 'locked'
        | 'hidden'
        | 'collection'
        | 'metadata'
        | 'extensions'
      >
    > & {
      schemaVersion?: number;
      $schema?: string;
      ownerId?: string;
      ownerIds?: string[];
    }
): string {
  const schemaVersion =
    asset.schemaVersion ??
    (asset.$schema?.toLowerCase().includes('.v1') ? 1 : CURRENT_MOD_CONTENT_SCHEMA_VERSION);
  const schemaId =
    asset.$schema ??
    (schemaVersion === 1 ? 'woa.asset3d.v1' : 'woa.asset3d.v2');
  const resolvedModCategory = deriveAssetModCategoryFromContext({
    modCategory: asset.modCategory,
    contentType: asset.contentType,
    preset: asset.preset,
  });
  const resolvedContentType =
    normalizeCanonicalContentType(asset.contentType) ??
    normalizeCanonicalContentType(resolvedModCategory) ??
    'models_3d';
  const supportedContentReferences =
    asset.supportedContentReferences && asset.supportedContentReferences.length > 0
      ? Array.from(
          new Set(
            asset.supportedContentReferences
              .map((r) => normalizeCanonicalContentType(r))
              .filter((r): r is CanonicalContentType => r !== null)
          )
        )
      : [resolvedContentType];
  const ownerIds =
    asset.ownerIds && asset.ownerIds.length > 0
      ? Array.from(new Set(asset.ownerIds.filter((id) => id.trim().length > 0)))
      : undefined;
  const resolvedOwnerId = asset.ownerId?.trim() || ownerIds?.[0];
  const sceneTextures: string[] = [];
  if (asset.sceneState?.nodeSnapshots) {
    Object.values(asset.sceneState.nodeSnapshots).forEach((snap) => {
      const ov = snap.materialOverride;
      if (!ov) return;
      for (const ref of [ov.textureAssetId, ov.normalTextureAssetId, ov.aoTextureAssetId]) {
        if (typeof ref === 'string' && ref.trim().startsWith('assets/')) {
          sceneTextures.push(ref.trim());
        }
      }
    });
  }
  const textures = Array.from(
    new Set([...(asset.textures ?? []), ...sceneTextures].filter((tPath) => tPath.trim().length > 0))
  );
  const materials = Array.from(
    new Set((asset.materials ?? []).filter((m) => m.trim().length > 0))
  );
  const animations = Array.from(
    new Set((asset.animations ?? []).filter((an) => an.trim().length > 0))
  );
  const resolvedPivot = asset.pivotMode ?? 'bottom-center';

  const safeExt =
    asset.extensions && typeof asset.extensions === 'object'
      ? (stripPrototypePollution(asset.extensions) as Record<string, unknown>)
      : undefined;

  return JSON.stringify(
    {
      ...(safeExt ?? {}),
      $schema: schemaId,
      schemaVersion,
      ...(asset.id ? { id: asset.id } : {}),
      ...(asset.name ? { name: asset.name } : {}),
      ...(asset.path ? { path: asset.path } : {}),
      format: asset.format || 'WOA3D',
      assetType: 'model3d',
      type: '3d-model',
      category: '3d-model',
      contentType: resolvedContentType,
      modCategory: resolvedModCategory,
      supportedContentReferences,
      ...(resolvedOwnerId ? { ownerId: resolvedOwnerId } : {}),
      ...(ownerIds && ownerIds.length > 0 ? { ownerIds } : {}),
      preset: asset.preset ?? 'beacon-pedestal',
      pivotMode: resolvedPivot,
      origin: resolvedPivot,
      scale: asset.transform.scale,
      rotation: asset.transform.rotation,
      collision: asset.collision ?? DEFAULT_WOA3D_COLLISION,
      transform: asset.transform,
      material: asset.material,
      materials,
      textures,
      animations,
      ...(asset.lod ? { lod: asset.lod } : {}),
      ...(asset.physics ? { physics: asset.physics } : {}),
      ...(asset.sceneState ? { sceneState: asset.sceneState } : {}),
      ...(asset.locked !== undefined ? { locked: asset.locked } : {}),
      ...(asset.hidden !== undefined ? { hidden: asset.hidden } : {}),
      ...(asset.collection ? { collection: asset.collection } : {}),
      ...(asset.metadata && Object.keys(asset.metadata).length > 0 ? { metadata: asset.metadata } : {}),
      ...(safeExt && Object.keys(safeExt).length > 0 ? { extensions: safeExt } : {}),
    },
    null,
    2
  );
}

export function sanitizeFileName(rawName: string, ext: string): string {
  const base = rawName
    .replace(/\.[^.]+$/, '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'asset';
  return `${base}.${ext}`;
}

export function getUniqueAssetPath(
  dir: string,
  desiredFileName: string,
  existingPaths: string[]
): { fileName: string; path: string } {
  const ext = getFileExtension(desiredFileName);
  const stem = desiredFileName.replace(/\.[^.]+$/, '');
  const used = new Set(existingPaths.map((p) => p.toLowerCase()));

  let candidate = desiredFileName;
  let counter = 1;
  while (used.has(`${dir}/${candidate}`.toLowerCase())) {
    candidate = `${stem}_${counter}.${ext}`;
    counter++;
  }
  return { fileName: candidate, path: `${dir}/${candidate}` };
}

export function extractModelStats(object: THREE.Object3D): {
  dimensions: ModelDimensions;
  triangleEstimate: number;
  materials: ExtractedMaterialInfo[];
  meshCount: number;
} {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getSize(size);
  }

  let triangles = 0;
  let meshCount = 0;
  const matMap = new Map<string, ExtractedMaterialInfo>();

  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshCount++;
      const geo = child.geometry as THREE.BufferGeometry | undefined;
      if (geo) {
        if (geo.index) {
          triangles += Math.round(geo.index.count / 3);
        } else {
          const pos = geo.getAttribute('position');
          if (pos) {
            triangles += Math.round(pos.count / 3);
          }
        }
      }

      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m, idx) => {
        if (!m) return;
        const std = m as THREE.MeshStandardMaterial;
        const name = m.name?.trim() || `Material_${matMap.size + 1 + idx}`;
        const colorHex =
          std.color instanceof THREE.Color ? `#${std.color.getHexString()}` : '#94a3b8';
        const key = `${name}_${m.type}_${colorHex}`;
        if (!matMap.has(key)) {
          matMap.set(key, {
            name,
            type: m.type.replace('Mesh', '').replace('Material', '') || 'Standard',
            color: colorHex,
            roughness:
              typeof std.roughness === 'number'
                ? Number(std.roughness.toFixed(2))
                : undefined,
            metalness:
              typeof std.metalness === 'number'
                ? Number(std.metalness.toFixed(2))
                : undefined,
            hasTexture: Boolean(std.map || std.normalMap || std.roughnessMap),
          });
        }
      });
    }
  });

  return {
    dimensions: {
      width: Number(size.x.toFixed(2)),
      height: Number(size.y.toFixed(2)),
      depth: Number(size.z.toFixed(2)),
    },
    triangleEstimate: triangles,
    materials: Array.from(matMap.values()),
    meshCount,
  };
}

function disposeParsedObject(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => {
        if (!m) return;
        const anyMat = m as unknown as Record<string, unknown>;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          const tex = anyMat[key];
          if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
            (tex as THREE.Texture).dispose();
          }
        }
        m.dispose();
      });
    }
  });
}

function extractGltfJsonStatsFallback(gltfJson: Record<string, unknown>): {
  dimensions: ModelDimensions;
  triangleEstimate: number;
  materials: ExtractedMaterialInfo[];
  meshCount: number;
} {
  const meshes = Array.isArray(gltfJson.meshes) ? (gltfJson.meshes as Array<Record<string, unknown>>) : [];
  const accessors = Array.isArray(gltfJson.accessors)
    ? (gltfJson.accessors as Array<Record<string, unknown>>)
    : [];
  const rawMaterials = Array.isArray(gltfJson.materials)
    ? (gltfJson.materials as Array<Record<string, unknown>>)
    : [];

  let triangleEstimate = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const mesh of meshes) {
    const prims = Array.isArray(mesh?.primitives)
      ? (mesh.primitives as Array<Record<string, unknown>>)
      : [];
    for (const prim of prims) {
      const attrs =
        prim?.attributes && typeof prim.attributes === 'object'
          ? (prim.attributes as Record<string, unknown>)
          : undefined;
      const posIdx = typeof attrs?.POSITION === 'number' ? attrs.POSITION : undefined;
      const idxAccIdx = typeof prim?.indices === 'number' ? prim.indices : undefined;

      if (idxAccIdx !== undefined && accessors[idxAccIdx]) {
        const cnt = Number(accessors[idxAccIdx].count ?? 0);
        if (Number.isFinite(cnt) && cnt > 0) triangleEstimate += Math.round(cnt / 3);
      } else if (posIdx !== undefined && accessors[posIdx]) {
        const cnt = Number(accessors[posIdx].count ?? 0);
        if (Number.isFinite(cnt) && cnt > 0) triangleEstimate += Math.round(cnt / 3);
      }

      if (posIdx !== undefined && accessors[posIdx]) {
        const acc = accessors[posIdx];
        if (Array.isArray(acc.min) && acc.min.length >= 3) {
          minX = Math.min(minX, Number(acc.min[0]));
          minY = Math.min(minY, Number(acc.min[1]));
          minZ = Math.min(minZ, Number(acc.min[2]));
        }
        if (Array.isArray(acc.max) && acc.max.length >= 3) {
          maxX = Math.max(maxX, Number(acc.max[0]));
          maxY = Math.max(maxY, Number(acc.max[1]));
          maxZ = Math.max(maxZ, Number(acc.max[2]));
        }
      }
    }
  }

  const hasBounds = Number.isFinite(minX) && Number.isFinite(maxX);
  const dimensions: ModelDimensions = hasBounds
    ? {
        width: Number(Math.max(0.01, maxX - minX).toFixed(3)),
        height: Number(Math.max(0.01, maxY - minY).toFixed(3)),
        depth: Number(Math.max(0.01, maxZ - minZ).toFixed(3)),
      }
    : { width: 1, height: 1, depth: 1 };

  const materials: ExtractedMaterialInfo[] = rawMaterials.map((m, idx) => {
    const pbr =
      m?.pbrMetallicRoughness && typeof m.pbrMetallicRoughness === 'object'
        ? (m.pbrMetallicRoughness as Record<string, unknown>)
        : {};
    let color = '#64748B';
    if (Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length >= 3) {
      const toHex = (v: unknown) =>
        Math.max(0, Math.min(255, Math.round(Number(v ?? 0.5) * 255)))
          .toString(16)
          .padStart(2, '0');
      color = `#${toHex(pbr.baseColorFactor[0])}${toHex(pbr.baseColorFactor[1])}${toHex(pbr.baseColorFactor[2])}`;
    }
    return {
      name: typeof m?.name === 'string' && m.name.trim() ? m.name.trim() : `Material_${idx + 1}`,
      type: 'MeshStandardMaterial',
      color,
      roughness: typeof pbr.roughnessFactor === 'number' ? Number(pbr.roughnessFactor.toFixed(2)) : 0.5,
      metalness: typeof pbr.metallicFactor === 'number' ? Number(pbr.metallicFactor.toFixed(2)) : 0.3,
      hasTexture: Boolean(pbr.baseColorTexture || m?.normalTexture || m?.emissiveTexture),
    };
  });

  return {
    dimensions,
    triangleEstimate,
    materials,
    meshCount: meshes.length,
  };
}

function buildHeadlessSafeGlbClone(buffer: ArrayBuffer): {
  glbCopy: ArrayBuffer;
  gltfJson: Record<string, unknown> | null;
} | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return null;
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || 20 + jsonLen > bytes.byteLength) return null;
  try {
    const rawJson = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)).replace(/\0+$/, '').trim();
    const gltfJson = safeJsonParse<Record<string, unknown>>(rawJson);
    const hasExternalImages = Array.isArray(gltfJson.images) && gltfJson.images.length > 0;
    const hasExternalBuffers =
      Array.isArray(gltfJson.buffers) &&
      gltfJson.buffers.some((b) => Boolean((b as { uri?: string })?.uri && !(b as { uri?: string }).uri!.startsWith('data:')));
    if (hasExternalBuffers) {
      return { glbCopy: buffer.slice(0), gltfJson };
    }
    if (!hasExternalImages) {
      return { glbCopy: buffer.slice(0), gltfJson };
    }
    // Strip texture/image bindings on an ephemeral clone so GLTFLoader measures real BIN geometry without browser DOM image APIs
    const cloneJson: Record<string, unknown> = { ...gltfJson };
    delete cloneJson.images;
    delete cloneJson.textures;
    delete cloneJson.samplers;
    if (Array.isArray(cloneJson.materials)) {
      cloneJson.materials = cloneJson.materials.map((mat) => {
        if (!mat || typeof mat !== 'object') return mat;
        const nextMat = { ...(mat as Record<string, unknown>) };
        delete nextMat.normalTexture;
        delete nextMat.occlusionTexture;
        delete nextMat.emissiveTexture;
        if (nextMat.pbrMetallicRoughness && typeof nextMat.pbrMetallicRoughness === 'object') {
          const nextPbr = { ...(nextMat.pbrMetallicRoughness as Record<string, unknown>) };
          delete nextPbr.baseColorTexture;
          delete nextPbr.metallicRoughnessTexture;
          nextMat.pbrMetallicRoughness = nextPbr;
        }
        return nextMat;
      });
    }
    const jsonBytes = new TextEncoder().encode(JSON.stringify(cloneJson));
    const pad = (4 - (jsonBytes.length % 4)) % 4;
    const newJsonChunkLen = jsonBytes.length + pad;
    const restBytes = bytes.subarray(20 + jsonLen);
    const outLen = 12 + 8 + newJsonChunkLen + restBytes.length;
    const out = new ArrayBuffer(outLen);
    const outView = new DataView(out);
    const outBytes = new Uint8Array(out);
    outView.setUint32(0, view.getUint32(0, true), true);
    outView.setUint32(4, view.getUint32(4, true), true);
    outView.setUint32(8, outLen, true);
    outView.setUint32(12, newJsonChunkLen, true);
    outView.setUint32(16, jsonType, true);
    outBytes.set(jsonBytes, 20);
    for (let i = 0; i < pad; i++) outBytes[20 + jsonBytes.length + i] = 0x20;
    outBytes.set(restBytes, 20 + newJsonChunkLen);
    return { glbCopy: out, gltfJson };
  } catch {
    return null;
  }
}

export async function inspect3DBuffer(
  buffer: ArrayBuffer,
  ext: string
): Promise<{
  dimensions: ModelDimensions;
  triangleEstimate: number;
  materials: ExtractedMaterialInfo[];
  meshCount: number;
}> {
  if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const loader = new OBJLoader();
    const obj = loader.parse(text);
    const stats = extractModelStats(obj);
    disposeParsedObject(obj);
    return stats;
  }

  const loader = new GLTFLoader();
  let parseInput: ArrayBuffer | string;
  let fallbackJson: Record<string, unknown> | null = null;

  if (ext === 'gltf') {
    const rawText = new TextDecoder().decode(buffer);
    const parsedJson = safeJsonParse<Record<string, unknown>>(rawText);
    fallbackJson = parsedJson;
    const hasExternalBuffers =
      Array.isArray(parsedJson.buffers) &&
      parsedJson.buffers.some((b) => Boolean((b as { uri?: string })?.uri && !(b as { uri?: string }).uri!.startsWith('data:')));
    const hasExternalImages = Array.isArray(parsedJson.images) && parsedJson.images.length > 0;
    if (hasExternalBuffers || (hasExternalImages && typeof window === 'undefined')) {
      return extractGltfJsonStatsFallback(parsedJson);
    }
    parseInput = JSON.stringify(parsedJson);
  } else {
    const prep = buildHeadlessSafeGlbClone(buffer);
    fallbackJson = prep?.gltfJson ?? null;
    const hasExternalBuffers =
      Array.isArray(fallbackJson?.buffers) &&
      fallbackJson!.buffers.some((b) => Boolean((b as { uri?: string })?.uri && !(b as { uri?: string }).uri!.startsWith('data:')));
    if (hasExternalBuffers && fallbackJson) {
      return extractGltfJsonStatsFallback(fallbackJson);
    }
    parseInput = prep ? prep.glbCopy : buffer.slice(0);
  }

  return await new Promise((resolve, reject) => {
    try {
      loader.parse(
        parseInput,
        '',
        (gltf) => {
          const stats = extractModelStats(gltf.scene);
          disposeParsedObject(gltf.scene);
          resolve(stats);
        },
        (err) => {
          if (fallbackJson) {
            resolve(extractGltfJsonStatsFallback(fallbackJson));
            return;
          }
          reject(err instanceof Error ? err : new Error(t('core.assetParseFailed')));
        }
      );
    } catch (err) {
      if (fallbackJson) {
        resolve(extractGltfJsonStatsFallback(fallbackJson));
        return;
      }
      reject(err instanceof Error ? err : new Error(t('core.assetParseFailed')));
    }
  });
}

function parseImageDimensionsFromHeader(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG signature + IHDR width/height (big-endian uint32 at offsets 16 and 20)
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return {
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
    };
  }
  // GIF87a / GIF89a header (little-endian uint16 at offsets 6 and 8)
  if (
    bytes.byteLength >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  ) {
    return {
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    };
  }
  // RIFF WEBP (VP8X / VP8L / VP8 )
  if (
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X' && bytes.byteLength >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8L' && bytes.byteLength >= 25 && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && bytes.byteLength >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    }
  }
  // JPEG SOF0..SOF3
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return {
          height: view.getUint16(offset + 5, false),
          width: view.getUint16(offset + 7, false),
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = view.getUint16(offset + 2, false);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }
  return { width: 0, height: 0 };
}

function parseWavDurationFromHeader(bytes: Uint8Array): number {
  if (
    bytes.byteLength < 44 ||
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x41 ||
    bytes[10] !== 0x56 ||
    bytes[11] !== 0x45
  ) {
    return 0;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let byteRate = 0;
  let dataBytes = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;
    if (id === 'fmt ' && bodyOffset + 12 <= bytes.byteLength) {
      byteRate = view.getUint32(bodyOffset + 8, true);
    } else if (id === 'data') {
      dataBytes = chunkSize;
    }
    if (chunkSize === 0 && offset + 8 >= bytes.byteLength) break;
    offset = bodyOffset + chunkSize + (chunkSize % 2);
  }
  if (byteRate > 0 && dataBytes > 0) {
    return Number(Math.max(0.01, dataBytes / byteRate).toFixed(2));
  }
  return 0;
}

export async function inspectImageBlob(
  blob: Blob
): Promise<{ width: number; height: number }> {
  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return parseImageDimensionsFromHeader(bytes);
  }
  return await new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const res = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(res);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0 });
    };
    img.src = url;
  });
}

export async function inspectAudioBlob(blob: Blob): Promise<number> {
  if (
    typeof Audio === 'undefined' ||
    typeof window === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return parseWavDurationFromHeader(bytes);
  }
  return await new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      resolve(0);
    }, 2000);

    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      const duration = Number.isFinite(audio.duration)
        ? Number(audio.duration.toFixed(2))
        : 0;
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    audio.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(0);
    };
    audio.src = url;
  });
}

export async function importLocalAssetFile(
  projectId: string,
  file: File,
  existingPaths: string[],
  replaceAsset?: ModAsset
): Promise<{ asset: ModAsset; fileNode: ModFileNode }> {
  assertSafeLocalAssetSize(file.name, file.size);
  const spec = getAssetFormatSpec(file.name);
  if (!spec) {
    throw new Error(t('core.assetUnsupportedFormat', { filename: file.name }));
  }

  // Create a clean project-local binary copy so the user's original file is never touched
  const buffer = await file.arrayBuffer();
  assertSafeLocalAssetSize(file.name, buffer.byteLength);
  const safeBuffer = buffer.slice(0);
  const mimeType = file.type || spec.defaultMime;
  const now = new Date().toISOString();

  const safeProjectId = sanitizeSafeModId(projectId);
  const assetId = replaceAsset?.id ?? `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const sanitizedName = sanitizeFileName(file.name, spec.ext);
  let targetFileName = sanitizedName;
  let targetPath = `${spec.targetDirectory}/${sanitizedName}`;

  if (replaceAsset) {
    const otherPaths = existingPaths.filter((p) => p !== replaceAsset.path);
    const unique = getUniqueAssetPath(spec.targetDirectory, sanitizedName, otherPaths);
    targetFileName = unique.fileName;
    targetPath = unique.path;
  } else {
    const unique = getUniqueAssetPath(spec.targetDirectory, sanitizedName, existingPaths);
    targetFileName = unique.fileName;
    targetPath = unique.path;
  }

  const displayName =
    replaceAsset?.name ??
    (file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || targetFileName);

  if (spec.ext === 'woa3d') {
    const rawText = new TextDecoder().decode(safeBuffer);
    const parsedWoa3d = parseAndValidateWoa3dContent(rawText);
    const resolvedSchemaVersion =
      parsedWoa3d.schemaVersion ?? CURRENT_MOD_CONTENT_SCHEMA_VERSION;
    const resolvedName = replaceAsset?.name ?? parsedWoa3d.name ?? displayName;
    const resolvedModCat = replaceAsset?.modCategory ?? parsedWoa3d.modCategory;
    const resolvedContentType =
      normalizeCanonicalContentType(replaceAsset?.contentType) ??
      normalizeCanonicalContentType(parsedWoa3d.contentType) ??
      normalizeCanonicalContentType(resolvedModCat) ??
      'models_3d';
    const serialized = serializeWoa3dAsset({
      $schema:
        parsedWoa3d.$schema ??
        (resolvedSchemaVersion === 1 ? 'woa.asset3d.v1' : 'woa.asset3d.v2'),
      schemaVersion: resolvedSchemaVersion,
      id: assetId,
      name: resolvedName,
      path: targetPath,
      format: 'WOA3D',
      preset: parsedWoa3d.preset,
      contentType: resolvedContentType,
      modCategory: resolvedModCat,
      supportedContentReferences: parsedWoa3d.supportedContentReferences,
      materials: parsedWoa3d.materials,
      textures: parsedWoa3d.textures,
      animations: parsedWoa3d.animations,
      lod: parsedWoa3d.lod,
      physics: parsedWoa3d.physics,
      ownerId: parsedWoa3d.ownerId,
      ownerIds: parsedWoa3d.ownerIds,
      pivotMode: replaceAsset?.pivotMode ?? parsedWoa3d.pivotMode,
      collision: replaceAsset?.collision ?? parsedWoa3d.collision,
      transform: parsedWoa3d.transform,
      material: parsedWoa3d.material,
      sceneState: replaceAsset?.sceneState ?? parsedWoa3d.sceneState,
      locked: replaceAsset?.locked ?? parsedWoa3d.locked,
      hidden: replaceAsset?.hidden ?? parsedWoa3d.hidden,
      collection: replaceAsset?.collection ?? parsedWoa3d.collection,
      metadata: parsedWoa3d.metadata,
      extensions: parsedWoa3d.extensions,
    });
    const sha256 = await computeSha256Hex(serialized);

    const asset: ModAsset = {
      id: assetId,
      name: resolvedName,
      path: targetPath,
      type: '3d-model',
      contentType: resolvedContentType,
      modCategory: resolvedModCat,
      ...(parsedWoa3d.supportedContentReferences
        ? { supportedContentReferences: parsedWoa3d.supportedContentReferences }
        : {}),
      ...(parsedWoa3d.materials ? { materials: parsedWoa3d.materials } : {}),
      ...(parsedWoa3d.textures ? { textures: parsedWoa3d.textures } : {}),
      ...(parsedWoa3d.animations ? { animations: parsedWoa3d.animations } : {}),
      ...(parsedWoa3d.lod ? { lod: parsedWoa3d.lod } : {}),
      ...(parsedWoa3d.physics ? { physics: parsedWoa3d.physics } : {}),
      preset: parsedWoa3d.preset,
      originalFileName: file.name,
      isImported: false,
      format: spec.formatLabel,
      sizeBytes: new TextEncoder().encode(serialized).length,
      sha256,
      triangleEstimate: parsedWoa3d.triangleEstimate,
      pivotMode: replaceAsset?.pivotMode ?? parsedWoa3d.pivotMode,
      collision: replaceAsset?.collision ?? parsedWoa3d.collision,
      transform: parsedWoa3d.transform,
      material: parsedWoa3d.material,
      ...(replaceAsset?.sceneState ?? parsedWoa3d.sceneState
        ? { sceneState: replaceAsset?.sceneState ?? parsedWoa3d.sceneState }
        : {}),
      ...(replaceAsset?.locked ?? parsedWoa3d.locked !== undefined
        ? { locked: replaceAsset?.locked ?? parsedWoa3d.locked }
        : {}),
      ...(replaceAsset?.hidden ?? parsedWoa3d.hidden !== undefined
        ? { hidden: replaceAsset?.hidden ?? parsedWoa3d.hidden }
        : {}),
      ...(replaceAsset?.collection ?? parsedWoa3d.collection
        ? { collection: replaceAsset?.collection ?? parsedWoa3d.collection }
        : {}),
      ...(parsedWoa3d.extensions ? { extensions: parsedWoa3d.extensions } : {}),
      metadata: {
        ...(parsedWoa3d.metadata ?? {}),
        source: 'woa3d-import',
        originalFile: file.name,
      },
      createdAt: replaceAsset?.createdAt ?? now,
      updatedAt: now,
    };

    const fileNode: ModFileNode = {
      id: `file_${assetId}`,
      name: targetFileName,
      path: targetPath,
      parentPath: spec.targetDirectory,
      type: spec.nodeType,
      content: serialized,
      assetId,
      updatedAt: now,
    };

    return { asset, fileNode };
  }

  const blobKey = `${safeProjectId}/${assetId}`;
  await saveAssetBlob(blobKey, safeBuffer, mimeType);
  const sha256 = await computeSha256Hex(safeBuffer);

  let dimensions: ModAsset['dimensions'];
  let triangleEstimate = 0;
  let extractedMaterials: ExtractedMaterialInfo[] | undefined;
  let resolution: ModAsset['resolution'];
  let durationSeconds: number | undefined;
  let meshCount = 0;
  let dependencies: string[] | undefined;

  if (spec.category === '3d-model') {
    const stats = await inspect3DBuffer(safeBuffer, spec.ext);
    dimensions = stats.dimensions;
    triangleEstimate = stats.triangleEstimate;
    extractedMaterials = stats.materials;
    meshCount = stats.meshCount;
    const baseDir = targetPath.split('/').slice(0, -1).join('/');
    if (spec.ext === 'gltf') {
      dependencies = extractGltfAssetDependencies(
        new TextDecoder().decode(safeBuffer),
        baseDir,
        new Set(existingPaths)
      );
    } else if (spec.ext === 'glb') {
      const glbCheck = inspectGlbBinary(safeBuffer, targetPath);
      if (!glbCheck.valid) {
        throw new Error(glbCheck.errors[0] || `Invalid GLB container "${targetPath}".`);
      }
      dependencies = extractGlbAssetDependencies(
        safeBuffer,
        baseDir,
        new Set(existingPaths)
      );
    }
  } else if (spec.category === 'texture') {
    const blob = new Blob([safeBuffer], { type: mimeType });
    resolution = await inspectImageBlob(blob);
  } else if (spec.category === 'audio') {
    const blob = new Blob([safeBuffer], { type: mimeType });
    durationSeconds = await inspectAudioBlob(blob);
  }

  const fallbackBinaryContentType: CanonicalContentType =
    spec.category === '3d-model'
      ? 'models_3d'
      : spec.category === 'audio'
        ? 'sounds'
        : 'textures';

  const asset: ModAsset = {
    id: assetId,
    name: displayName,
    path: targetPath,
    type: spec.category,
    contentType: replaceAsset?.contentType ?? fallbackBinaryContentType,
    ...(replaceAsset?.modCategory ? { modCategory: replaceAsset.modCategory } : {}),
    blobKey,
    mimeType,
    originalFileName: file.name,
    isImported: true,
    format: spec.formatLabel,
    sizeBytes: safeBuffer.byteLength,
    sha256,
    ...(dependencies && dependencies.length > 0 ? { dependencies } : {}),
    triangleEstimate,
    dimensions,
    resolution,
    durationSeconds,
    extractedMaterials,
    pivotMode: replaceAsset?.pivotMode ?? 'bottom-center',
    collision: replaceAsset?.collision ?? { shape: 'box', scale: 1, offsetY: 0 },
    transform: replaceAsset?.transform ?? {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
    material: replaceAsset?.material ?? {
      color: extractedMaterials?.[0]?.color ?? '#64748B',
      accentColor: '#3B82F6',
      roughness: extractedMaterials?.[0]?.roughness ?? 0.45,
      metalness: extractedMaterials?.[0]?.metalness ?? 0.35,
      emissiveIntensity: 0.25,
      wireframe: false,
    },
    metadata: {
      source: 'local-import',
      originalFile: file.name,
      meshes: meshCount,
      localCopyStored: true,
    },
    createdAt: replaceAsset?.createdAt ?? now,
    updatedAt: now,
  };

  const fileNode: ModFileNode = {
    id: `file_${assetId}`,
    name: targetFileName,
    path: targetPath,
    parentPath: spec.targetDirectory,
    type: spec.nodeType,
    assetId,
    updatedAt: now,
  };

  return { asset, fileNode };
}
