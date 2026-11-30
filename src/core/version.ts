import versionMeta from '../../version.json';

export const APP_VERSION: string = versionMeta.version;
export const APP_VERSION_CODE: number = versionMeta.versionCode;
export const APP_DISPLAY_NAME: string = versionMeta.appName;
export const APP_SHORT_NAME: string = versionMeta.shortName;
export const APP_ID: string = versionMeta.appId;

const SEMVER_TAG_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function normalizeGameVersionTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  candidate = candidate.replace(/^refs\/tags\//i, '');
  candidate = candidate.replace(/^(?:woa|game)[-_]?/i, '');
  candidate = candidate.replace(/^v(?=\d)/i, '');
  return SEMVER_TAG_REGEX.test(candidate) ? candidate : null;
}

function readInjectedViteEnv(key: keyof ImportMetaEnv): string | undefined {
  try {
    const metaEnv = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
    const raw = metaEnv?.[key];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
}

function readNodeProcessEnv(key: string): string | undefined {
  try {
    if (typeof process === 'undefined' || !process.env) return undefined;
    const raw = process.env[key];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
}

function resolveRuntimeCurrentGameVersion(): { version: string; source: string } {
  const viteVal = readInjectedViteEnv('VITE_WOA_GAME_VERSION');
  if (viteVal) {
    const normalized = normalizeGameVersionTag(viteVal);
    if (!normalized) {
      throw new Error(
        `Invalid build-injected VITE_WOA_GAME_VERSION="${viteVal}". Expected SemVer (e.g. 1.1.3).`
      );
    }
    return {
      version: normalized,
      source: readInjectedViteEnv('VITE_WOA_GAME_VERSION_SOURCE') ?? 'vite-build-env',
    };
  }

  const procVal =
    readNodeProcessEnv('WOA_GAME_VERSION') ??
    readNodeProcessEnv('VITE_WOA_GAME_VERSION') ??
    readNodeProcessEnv('WOA_CURRENT_GAME_VERSION');
  if (procVal) {
    const normalized = normalizeGameVersionTag(procVal);
    if (!normalized) {
      throw new Error(
        `Invalid WOA_GAME_VERSION="${procVal}". Expected SemVer (e.g. 1.1.3 or tag v1.1.3).`
      );
    }
    return {
      version: normalized,
      source: readNodeProcessEnv('WOA_GAME_VERSION_SOURCE') ?? 'process-env',
    };
  }

  throw new Error(
    'World of Adventure game version (WOA_GAME_VERSION / VITE_WOA_GAME_VERSION) is not configured. Inject WOA_GAME_VERSION at build time or configure .env for local development.'
  );
}

function resolveRuntimeMinSupportedGameVersion(): string {
  const overrideRaw =
    readInjectedViteEnv('VITE_WOA_MIN_SUPPORTED_GAME_VERSION') ??
    readNodeProcessEnv('WOA_MIN_SUPPORTED_GAME_VERSION') ??
    readNodeProcessEnv('VITE_WOA_MIN_SUPPORTED_GAME_VERSION');
  if (overrideRaw) {
    const normalized = normalizeGameVersionTag(overrideRaw);
    if (normalized) return normalized;
  }
  const fromConfig = normalizeGameVersionTag(
    versionMeta.gameCompatibility.minSupportedGameVersion
  );
  if (!fromConfig) {
    throw new Error(
      `Invalid minSupportedGameVersion in version.json: "${versionMeta.gameCompatibility.minSupportedGameVersion}".`
    );
  }
  return fromConfig;
}

function resolveRuntimeModApiConfig(): {
  modApiVersion: number;
  maximumSupportedModApiVersion: number;
} {
  const rawApi = versionMeta.gameCompatibility.modApiVersion;
  const rawMax =
    (versionMeta.gameCompatibility as { maximumSupportedModApiVersion?: unknown })
      .maximumSupportedModApiVersion ?? rawApi;
  if (typeof rawApi !== 'number' || !Number.isInteger(rawApi) || rawApi < 0) {
    throw new Error(
      `Invalid gameCompatibility.modApiVersion in version.json: "${String(rawApi)}". Expected non-negative integer.`
    );
  }
  if (typeof rawMax !== 'number' || !Number.isInteger(rawMax) || rawMax < rawApi) {
    throw new Error(
      `Invalid gameCompatibility.maximumSupportedModApiVersion in version.json: "${String(rawMax)}".`
    );
  }
  return {
    modApiVersion: rawApi,
    maximumSupportedModApiVersion: rawMax,
  };
}

export interface GameCompatibilityConfig {
  readonly currentGameVersion: string;
  readonly minSupportedGameVersion: string;
  readonly modApiVersion: number;
  readonly maximumSupportedModApiVersion: number;
  readonly contentSchemaVersion: number;
  readonly supportedContentSchemaVersions: readonly number[];
  readonly packageFormatVersion: number;
  readonly compatiblePackageFormats: readonly number[];
  readonly gameVersionSource: string;
  readonly builtAt?: string;
}

export interface BuildMetadataSummary {
  readonly currentGameVersion: string;
  readonly minSupportedGameVersion: string;
  readonly modCreatorVersion: string;
  readonly modApiVersion: number;
  readonly maximumSupportedModApiVersion: number;
  readonly contentSchemaVersion: number;
  readonly packageFormatVersion: number;
  readonly gameVersionSource: string;
  readonly builtAt?: string;
}

const resolvedGame = resolveRuntimeCurrentGameVersion();
const resolvedMin = resolveRuntimeMinSupportedGameVersion();
const resolvedModApi = resolveRuntimeModApiConfig();

function compareSemverCore(a: string, b: string): number {
  const ma = SEMVER_TAG_REGEX.exec(a);
  const mb = SEMVER_TAG_REGEX.exec(b);
  if (!ma || !mb) return 0;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  if (ma[4] && !mb[4]) return -1;
  if (!ma[4] && mb[4]) return 1;
  return 0;
}

if (compareSemverCore(resolvedMin, resolvedGame.version) > 0) {
  throw new Error(
    `Invalid game compatibility range: minimumSupportedGameVersion (${resolvedMin}) exceeds currentGameVersion (${resolvedGame.version}).`
  );
}

const resolvedBuiltAt =
  readInjectedViteEnv('VITE_WOA_BUILD_TIMESTAMP') ??
  readNodeProcessEnv('WOA_BUILD_TIMESTAMP');

export const GAME_COMPATIBILITY_CONFIG: GameCompatibilityConfig = {
  currentGameVersion: resolvedGame.version,
  minSupportedGameVersion: resolvedMin,
  modApiVersion: resolvedModApi.modApiVersion,
  maximumSupportedModApiVersion: resolvedModApi.maximumSupportedModApiVersion,
  contentSchemaVersion: Number(versionMeta.gameCompatibility.contentSchemaVersion ?? 2),
  supportedContentSchemaVersions:
    versionMeta.gameCompatibility.supportedContentSchemaVersions ?? [1, 2],
  packageFormatVersion: Number(versionMeta.gameCompatibility.packageFormatVersion ?? 2),
  compatiblePackageFormats:
    versionMeta.gameCompatibility.compatiblePackageFormats ?? [1, 2],
  gameVersionSource: resolvedGame.source,
  ...(resolvedBuiltAt ? { builtAt: resolvedBuiltAt } : {}),
};

export function getBuildMetadata(): BuildMetadataSummary {
  return {
    currentGameVersion: GAME_COMPATIBILITY_CONFIG.currentGameVersion,
    minSupportedGameVersion: GAME_COMPATIBILITY_CONFIG.minSupportedGameVersion,
    modCreatorVersion: APP_VERSION,
    modApiVersion: GAME_COMPATIBILITY_CONFIG.modApiVersion,
    maximumSupportedModApiVersion: GAME_COMPATIBILITY_CONFIG.maximumSupportedModApiVersion,
    contentSchemaVersion: GAME_COMPATIBILITY_CONFIG.contentSchemaVersion,
    packageFormatVersion: GAME_COMPATIBILITY_CONFIG.packageFormatVersion,
    gameVersionSource: GAME_COMPATIBILITY_CONFIG.gameVersionSource,
    ...(GAME_COMPATIBILITY_CONFIG.builtAt
      ? { builtAt: GAME_COMPATIBILITY_CONFIG.builtAt }
      : {}),
  };
}

export function getArtifactFileNames(version: string = APP_VERSION) {
  return {
    androidApk: `World-of-Adventure-Mod-Creator-v${version}.apk`,
    windowsPortable: `World-of-Adventure-Mod-Creator-v${version}-Windows-Portable.exe`,
    windowsSetup: `World-of-Adventure-Mod-Creator-v${version}-Windows-Setup.exe`,
  };
}
