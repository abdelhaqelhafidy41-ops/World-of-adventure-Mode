import { safeJsonParse } from '@/src/core/security/importGuard';

export const GLB_MAGIC = 0x46546c67; // 'glTF'
export const GLB_VERSION = 2;
export const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
export const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'

export interface ParsedCanonicalAssetUri {
  raw: string;
  trimmed: string;
  modNamespace?: string;
  isWoaScheme: boolean;
  subPath: string;
  packageRelativePath: string;
  workspaceRelativePath: string;
  alternatePackagePaths: string[];
  alternateWorkspacePaths: string[];
  categoryHint: '3d-model' | 'texture' | 'audio' | 'unknown';
  extension: string;
  isVerifiedBuiltin: boolean;
  requiresPackagedFile: boolean;
  isExternalOrUnsafe: boolean;
  unsafeReason?: string;
}

const VERIFIED_BUILTIN_EXACT_URIS = new Set<string>([
  // Synthesized sandbox SFX cues (src/core/audio/sandboxAudio.ts)
  'woa:sfx_blade_hum',
  'woa:sfx_swing',
  'woa:sfx_impact',
  'woa:sfx_pickup',
  'woa:sfx_door',
  'woa:sfx_dialogue',
  'woa:sfx_error',
  'woa:sentinel_frame',
  // Engine built-in props & non-file IDs
  'woa:props/frontier_pine',
  'woa:glass_vial',
  'woa:npc_guide',
  'woa:npcs/villager_elder',
  // Template built-in icons & audio cues (src/core/project/modTemplates.ts)
  'woa:icons/ingot_gold.png',
  'woa:icons/sword_gold.png',
  'woa:icons/quest_seal.png',
  'woa:icons/stone_block.png',
  'woa:icons/crystal_blue.png',
  'woa:icons/armor_chest.png',
  'woa:icons/herb_green.png',
  'woa:icons/potion_amber.png',
  'woa:icons/ore_blue.png',
  'woa:icons/saber.png',
  'woa:audio/sword_heavy_swing.ogg',
  'woa:audio/wind_ridge_loop.ogg',
  'woa:audio/waystone_chime.ogg',
  'woa:audio/sword_swing.ogg',
  // Core engine abstract defaults & test fixtures
  'woa:icons/tonic',
  'woa:icons/sword',
  'woa:icons/armor',
  'woa:icons/gem',
  'woa:icons/shard',
  'woa:icons/relic_gem',
  'woa:icons/iron_sword',
  'woa:icons/legacy_potion',
  'woa:icons/coin',
  'woa:sfx/swing',
  'woa:sfx/weapon_swing',
  'woa:models/gate.glb',
  'woa:models/window.glb',
  'woa:models/props/crate.glb',
  'woa:textures/slate.png',
]);

const VERIFIED_BUILTIN_NON_ASSET_PREFIXES = [
  'woa:factions/',
  'woa:items/',
  'woa:blocks/',
  'woa:objects/',
  'woa:materials/',
  'woa:props/',
  'woa:npcs/',
];

export function isVerifiedBuiltinEngineUri(rawUri: string): boolean {
  const trimmed = rawUri.trim();
  if (!trimmed.startsWith('woa:')) return false;
  if (VERIFIED_BUILTIN_EXACT_URIS.has(trimmed)) return true;
  return VERIFIED_BUILTIN_NON_ASSET_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

function getExtLower(pathStr: string): string {
  const clean = pathStr.split('?')[0].split('#')[0];
  const base = clean.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function inferCategoryHint(subPath: string, ext: string): '3d-model' | 'texture' | 'audio' | 'unknown' {
  if (ext === 'glb' || ext === 'gltf' || ext === 'obj' || ext === 'woa3d') return '3d-model';
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') return 'texture';
  if (ext === 'wav' || ext === 'ogg' || ext === 'mp3') return 'audio';
  const lower = subPath.toLowerCase();
  if (lower.startsWith('models/') || lower.startsWith('assets/models/')) return '3d-model';
  if (
    lower.startsWith('textures/') ||
    lower.startsWith('icons/') ||
    lower.startsWith('assets/textures/')
  ) {
    return 'texture';
  }
  if (
    lower.startsWith('sounds/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('sfx/') ||
    lower.startsWith('sfx_') ||
    lower.startsWith('assets/sounds/') ||
    lower.startsWith('assets/audio/')
  ) {
    return 'audio';
  }
  return 'unknown';
}

function hasPathTraversal(pathStr: string): boolean {
  const segments = pathStr.replace(/\\/g, '/').split('/');
  return segments.some((seg) => seg === '..');
}

function mapSubPathToPackageAndWorkspace(subPath: string): {
  packagePath: string;
  workspacePath: string;
  altPackagePaths: string[];
  altWorkspacePaths: string[];
} {
  const clean = subPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const altPkg = new Set<string>();
  const altWs = new Set<string>();

  if (!clean) {
    return {
      packagePath: '',
      workspacePath: '',
      altPackagePaths: [],
      altWorkspacePaths: [],
    };
  }

  let pkg = clean;
  let ws = clean;

  if (clean.startsWith('assets/')) {
    if (clean.startsWith('assets/audio/')) {
      const rest = clean.slice('assets/audio/'.length);
      pkg = `assets/sounds/${rest}`;
      ws = clean;
      altPkg.add(pkg);
      altPkg.add(clean);
      altWs.add(ws);
      altWs.add(pkg);
    } else if (clean.startsWith('assets/sounds/')) {
      const rest = clean.slice('assets/sounds/'.length);
      pkg = clean;
      ws = `assets/audio/${rest}`;
      altPkg.add(pkg);
      altPkg.add(ws);
      altWs.add(ws);
      altWs.add(pkg);
    } else if (clean.startsWith('assets/sfx/')) {
      const rest = clean.slice('assets/sfx/'.length);
      pkg = `assets/sounds/${rest}`;
      ws = `assets/audio/${rest}`;
      altPkg.add(pkg);
      altPkg.add(ws);
      altPkg.add(clean);
      altWs.add(ws);
      altWs.add(pkg);
    } else {
      pkg = clean;
      ws = clean;
      altPkg.add(clean);
      altWs.add(clean);
    }
    altPkg.add(clean.slice('assets/'.length));
  } else if (clean.startsWith('models/') || clean.startsWith('textures/')) {
    pkg = `assets/${clean}`;
    ws = `assets/${clean}`;
    altPkg.add(pkg);
    altPkg.add(clean);
    altWs.add(ws);
    altWs.add(clean);
  } else if (clean.startsWith('icons/')) {
    pkg = `assets/textures/${clean}`;
    ws = `assets/textures/${clean}`;
    altPkg.add(pkg);
    altPkg.add(`assets/${clean}`);
    altPkg.add(clean);
    altWs.add(ws);
    altWs.add(`assets/${clean}`);
    altWs.add(clean);
  } else if (clean.startsWith('sounds/')) {
    const rest = clean.slice('sounds/'.length);
    pkg = `assets/sounds/${rest}`;
    ws = `assets/audio/${rest}`;
    altPkg.add(pkg);
    altPkg.add(`assets/audio/${rest}`);
    altPkg.add(clean);
    altWs.add(ws);
    altWs.add(pkg);
  } else if (clean.startsWith('audio/')) {
    const rest = clean.slice('audio/'.length);
    pkg = `assets/sounds/${rest}`;
    ws = `assets/audio/${rest}`;
    altPkg.add(pkg);
    altPkg.add(`assets/audio/${rest}`);
    altPkg.add(clean);
    altWs.add(ws);
    altWs.add(pkg);
  } else if (clean.startsWith('sfx/')) {
    const rest = clean.slice('sfx/'.length);
    pkg = `assets/sounds/${rest}`;
    ws = `assets/audio/${rest}`;
    altPkg.add(pkg);
    altPkg.add(`assets/audio/${rest}`);
    altPkg.add(`assets/sfx/${rest}`);
    altPkg.add(clean);
    altWs.add(ws);
    altWs.add(pkg);
    // Support extensionless woa:sfx/foo resolving to common audio extensions
    if (!getExtLower(rest)) {
      for (const ext of ['wav', 'ogg', 'mp3']) {
        altPkg.add(`assets/sounds/${rest}.${ext}`);
        altWs.add(`assets/audio/${rest}.${ext}`);
      }
    }
  } else {
    pkg = clean;
    ws = clean;
    altPkg.add(clean);
    altWs.add(clean);
  }

  return {
    packagePath: pkg,
    workspacePath: ws,
    altPackagePaths: Array.from(altPkg),
    altWorkspacePaths: Array.from(altWs),
  };
}

/**
 * Canonical asset URI parser shared across validator, bundler, runtime registry, and preview engine.
 * Supports:
 * - Relative archive paths: `assets/models/...`, `assets/textures/...`, `assets/sounds/...`, `assets/audio/...`
 * - Namespaced URIs: `<modId>://woa:models/...`, `<modId>://assets/models/...`, `<modId>://models/...`
 * - Engine/Mod URIs: `woa:models/...`, `woa:textures/...`, `woa:sfx/...`, `woa:audio/...`
 */
export function parseCanonicalAssetUri(
  rawUri: string,
  defaultModId?: string
): ParsedCanonicalAssetUri {
  const trimmed = (rawUri ?? '').trim();
  if (!trimmed) {
    return {
      raw: rawUri,
      trimmed: '',
      isWoaScheme: false,
      subPath: '',
      packageRelativePath: '',
      workspaceRelativePath: '',
      alternatePackagePaths: [],
      alternateWorkspacePaths: [],
      categoryHint: 'unknown',
      extension: '',
      isVerifiedBuiltin: false,
      requiresPackagedFile: false,
      isExternalOrUnsafe: false,
    };
  }

  // Detect external URLs / OS absolute file paths first
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^file:\/\//i.test(trimmed) ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    /^\\\\/.test(trimmed) ||
    trimmed.startsWith('/')
  ) {
    return {
      raw: rawUri,
      trimmed,
      isWoaScheme: false,
      subPath: trimmed,
      packageRelativePath: '',
      workspaceRelativePath: '',
      alternatePackagePaths: [],
      alternateWorkspacePaths: [],
      categoryHint: 'unknown',
      extension: getExtLower(trimmed),
      isVerifiedBuiltin: false,
      requiresPackagedFile: true,
      isExternalOrUnsafe: true,
      unsafeReason: `External or OS-absolute asset reference "${trimmed}" is not allowed in a portable .woamod archive.`,
    };
  }

  let modNamespace: string | undefined;
  let remainder = trimmed;

  const nsProtoMatch = /^([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*):\/\/(.*)$/i.exec(trimmed);
  if (nsProtoMatch) {
    modNamespace = nsProtoMatch[1];
    remainder = nsProtoMatch[2].replace(/^\/+/, '');
  }

  let isWoaScheme = false;
  let subPath = remainder;
  if (remainder.startsWith('woa:')) {
    isWoaScheme = true;
    subPath = remainder.slice('woa:'.length).replace(/^\/+/, '');
  }

  if (hasPathTraversal(subPath)) {
    return {
      raw: rawUri,
      trimmed,
      ...(modNamespace ? { modNamespace } : {}),
      isWoaScheme,
      subPath,
      packageRelativePath: '',
      workspaceRelativePath: '',
      alternatePackagePaths: [],
      alternateWorkspacePaths: [],
      categoryHint: 'unknown',
      extension: getExtLower(subPath),
      isVerifiedBuiltin: false,
      requiresPackagedFile: true,
      isExternalOrUnsafe: true,
      unsafeReason: `Asset reference "${trimmed}" contains disallowed path traversal ("..").`,
    };
  }

  if (isWoaScheme && !subPath) {
    return {
      raw: rawUri,
      trimmed,
      ...(modNamespace ? { modNamespace } : {}),
      isWoaScheme: true,
      subPath: '',
      packageRelativePath: '',
      workspaceRelativePath: '',
      alternatePackagePaths: [],
      alternateWorkspacePaths: [],
      categoryHint: 'unknown',
      extension: '',
      isVerifiedBuiltin: false,
      requiresPackagedFile: true,
      isExternalOrUnsafe: true,
      unsafeReason: `Incomplete "woa:" asset URI "${trimmed}".`,
    };
  }

  const ext = getExtLower(subPath);
  const categoryHint = inferCategoryHint(subPath, ext);
  const mapped = mapSubPathToPackageAndWorkspace(subPath);

  // Explicit `<modId>://...` ALWAYS addresses packaged mod content (never silently built-in)
  const isVerifiedBuiltin =
    !modNamespace && isWoaScheme && isVerifiedBuiltinEngineUri(`woa:${subPath}`);

  const requiresPackagedFile =
    Boolean(modNamespace && (!defaultModId || modNamespace === defaultModId)) ||
    !isVerifiedBuiltin;

  return {
    raw: rawUri,
    trimmed,
    ...(modNamespace ? { modNamespace } : {}),
    isWoaScheme,
    subPath,
    packageRelativePath: mapped.packagePath,
    workspaceRelativePath: mapped.workspacePath,
    alternatePackagePaths: mapped.altPackagePaths,
    alternateWorkspacePaths: mapped.altWorkspacePaths,
    categoryHint,
    extension: ext,
    isVerifiedBuiltin,
    requiresPackagedFile,
    isExternalOrUnsafe: false,
  };
}

export type CaseSensitiveLookupResult =
  | { status: 'exact'; path: string }
  | { status: 'case_mismatch'; requestedPath: string; actualPath: string }
  | { status: 'missing' };

export function lookupExactOrCaseMismatch(
  candidatePaths: string[],
  knownPaths: ReadonlySet<string>,
  knownPathsLower: ReadonlyMap<string, string>
): CaseSensitiveLookupResult {
  for (const candidate of candidatePaths) {
    if (!candidate) continue;
    if (knownPaths.has(candidate)) {
      return { status: 'exact', path: candidate };
    }
  }
  for (const candidate of candidatePaths) {
    if (!candidate) continue;
    const lowerMatch = knownPathsLower.get(candidate.toLowerCase());
    if (lowerMatch && lowerMatch !== candidate) {
      return {
        status: 'case_mismatch',
        requestedPath: candidate,
        actualPath: lowerMatch,
      };
    }
  }
  return { status: 'missing' };
}

export function normalizeRelativeAssetPath(baseDir: string, uri: string): string {
  const cleanUri = uri.replace(/\\/g, '/').split('?')[0].split('#')[0];
  const rawParts = [...(baseDir ? baseDir.split('/') : []), ...cleanUri.split('/')];
  const out: string[] = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export interface GlbContainerInspectionResult {
  valid: boolean;
  errors: string[];
  version: number;
  totalLength: number;
  hasBinChunk: boolean;
  binChunkByteLength: number;
  meshCount: number;
  primitiveCount: number;
  embeddedImageCount: number;
  externalBufferUris: string[];
  externalImageUris: string[];
  dependencies: string[];
}

export function inspectGlbBinary(
  input: ArrayBuffer | Uint8Array,
  assetPath = 'model.glb'
): GlbContainerInspectionResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const errors: string[] = [];

  if (bytes.byteLength < 12) {
    return {
      valid: false,
      errors: [`GLB file "${assetPath}" is too small (${bytes.byteLength} bytes; expected >= 12-byte header).`],
      version: 0,
      totalLength: bytes.byteLength,
      hasBinChunk: false,
      binChunkByteLength: 0,
      meshCount: 0,
      primitiveCount: 0,
      embeddedImageCount: 0,
      externalBufferUris: [],
      externalImageUris: [],
      dependencies: [],
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalLength = view.getUint32(8, true);

  if (magic !== GLB_MAGIC) {
    errors.push(`Invalid GLB magic header in "${assetPath}" (expected 'glTF').`);
  }
  if (version !== GLB_VERSION) {
    errors.push(`Unsupported GLB version ${version} in "${assetPath}" (expected version 2).`);
  }
  if (totalLength < 12 || totalLength > bytes.byteLength) {
    errors.push(
      `Corrupted GLB header length (${totalLength}) in "${assetPath}" (buffer length ${bytes.byteLength}).`
    );
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      version,
      totalLength,
      hasBinChunk: false,
      binChunkByteLength: 0,
      meshCount: 0,
      primitiveCount: 0,
      embeddedImageCount: 0,
      externalBufferUris: [],
      externalImageUris: [],
      dependencies: [],
    };
  }

  let offset = 12;
  let jsonText: string | null = null;
  let hasBinChunk = false;
  let binChunkByteLength = 0;

  while (offset + 8 <= totalLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + chunkLen;
    if (bodyEnd > totalLength) {
      errors.push(`GLB chunk overflow in "${assetPath}" at offset ${offset}.`);
      break;
    }
    if (chunkType === GLB_CHUNK_JSON && jsonText === null) {
      jsonText = new TextDecoder().decode(bytes.subarray(bodyStart, bodyEnd)).replace(/\0+$/, '').trim();
    } else if (chunkType === GLB_CHUNK_BIN) {
      hasBinChunk = true;
      binChunkByteLength = chunkLen;
    }
    offset = bodyEnd;
  }

  if (!jsonText) {
    errors.push(`GLB file "${assetPath}" is missing the required JSON chunk.`);
    return {
      valid: false,
      errors,
      version,
      totalLength,
      hasBinChunk,
      binChunkByteLength,
      meshCount: 0,
      primitiveCount: 0,
      embeddedImageCount: 0,
      externalBufferUris: [],
      externalImageUris: [],
      dependencies: [],
    };
  }

  let gltfJson: {
    asset?: { version?: string };
    meshes?: Array<{ primitives?: unknown[] }>;
    buffers?: Array<{ uri?: string; byteLength?: number }>;
    bufferViews?: unknown[];
    images?: Array<{ uri?: string; bufferView?: number; name?: string }>;
  };

  try {
    gltfJson = safeJsonParse(jsonText);
  } catch (err) {
    errors.push(
      `Invalid GLB JSON chunk in "${assetPath}": ${err instanceof Error ? err.message : String(err)}`
    );
    return {
      valid: false,
      errors,
      version,
      totalLength,
      hasBinChunk,
      binChunkByteLength,
      meshCount: 0,
      primitiveCount: 0,
      embeddedImageCount: 0,
      externalBufferUris: [],
      externalImageUris: [],
      dependencies: [],
    };
  }

  if (!gltfJson || typeof gltfJson !== 'object') {
    errors.push(`GLB JSON chunk in "${assetPath}" must be an object.`);
    return {
      valid: false,
      errors,
      version,
      totalLength,
      hasBinChunk,
      binChunkByteLength,
      meshCount: 0,
      primitiveCount: 0,
      embeddedImageCount: 0,
      externalBufferUris: [],
      externalImageUris: [],
      dependencies: [],
    };
  }

  if (!gltfJson.asset?.version) {
    errors.push(`GLB "${assetPath}" is missing glTF asset.version.`);
  }

  const meshes = Array.isArray(gltfJson.meshes) ? gltfJson.meshes : [];
  let primitiveCount = 0;
  for (const m of meshes) {
    if (Array.isArray(m?.primitives)) {
      primitiveCount += m.primitives.length;
    }
  }
  if (meshes.length === 0 || primitiveCount === 0) {
    errors.push(`GLB "${assetPath}" contains no valid mesh geometry.`);
  }

  const baseDir = assetPath.includes('/') ? assetPath.split('/').slice(0, -1).join('/') : '';
  const externalBufferUris: string[] = [];
  const externalImageUris: string[] = [];
  const deps = new Set<string>();
  let embeddedImageCount = 0;

  for (const buf of gltfJson.buffers ?? []) {
    if (!buf) continue;
    if (!buf.uri) {
      if (!hasBinChunk) {
        errors.push(`GLB "${assetPath}" declares an internal buffer without a BIN chunk.`);
      } else if (typeof buf.byteLength === 'number' && buf.byteLength > binChunkByteLength) {
        errors.push(
          `GLB "${assetPath}" BIN chunk (${binChunkByteLength} bytes) is smaller than buffer.byteLength (${buf.byteLength}).`
        );
      }
    } else if (!buf.uri.startsWith('data:')) {
      externalBufferUris.push(buf.uri);
      deps.add(normalizeRelativeAssetPath(baseDir, buf.uri));
    }
  }

  const bufferViewCount = Array.isArray(gltfJson.bufferViews) ? gltfJson.bufferViews.length : 0;
  for (const img of gltfJson.images ?? []) {
    if (!img) continue;
    if (typeof img.bufferView === 'number') {
      if (img.bufferView < 0 || img.bufferView >= bufferViewCount) {
        errors.push(`GLB "${assetPath}" image references out-of-range bufferView ${img.bufferView}.`);
      } else {
        embeddedImageCount++;
      }
    } else if (typeof img.uri === 'string') {
      if (img.uri.startsWith('data:')) {
        embeddedImageCount++;
      } else if (img.uri.trim()) {
        externalImageUris.push(img.uri.trim());
        deps.add(normalizeRelativeAssetPath(baseDir, img.uri.trim()));
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    version,
    totalLength,
    hasBinChunk,
    binChunkByteLength,
    meshCount: meshes.length,
    primitiveCount,
    embeddedImageCount,
    externalBufferUris,
    externalImageUris,
    dependencies: Array.from(deps),
  };
}

export function extractGlbAssetDependencies(
  input: ArrayBuffer | Uint8Array,
  baseDir: string,
  knownPaths: ReadonlySet<string>
): string[] {
  const inspection = inspectGlbBinary(input, baseDir ? `${baseDir}/model.glb` : 'model.glb');
  const deps = new Set<string>();

  for (const bufUri of inspection.externalBufferUris) {
    deps.add(normalizeRelativeAssetPath(baseDir, bufUri));
  }
  for (const imgUri of inspection.externalImageUris) {
    const direct = normalizeRelativeAssetPath(baseDir, imgUri);
    const basename = imgUri.split('/').pop() ?? imgUri;
    const fallback = `assets/textures/${basename}`;
    if (knownPaths.has(direct)) {
      deps.add(direct);
    } else if (knownPaths.has(fallback)) {
      deps.add(fallback);
    } else {
      deps.add(direct);
    }
  }
  return Array.from(deps);
}
