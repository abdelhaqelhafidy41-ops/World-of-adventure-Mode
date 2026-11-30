#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function normalizeGameVersionTag(raw) {
  if (typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  candidate = candidate.replace(/^refs\/tags\//i, '');
  candidate = candidate.replace(/^(?:woa|game)[-_]?/i, '');
  candidate = candidate.replace(/^v(?=\d)/i, '');
  const match = SEMVER_REGEX.exec(candidate);
  return match ? candidate : null;
}

export function parseSemverVersion(raw) {
  const normalized = normalizeGameVersionTag(raw);
  if (!normalized) return null;
  const match = SEMVER_REGEX.exec(normalized);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || undefined,
  };
}

export function compareSemverVersions(aRaw, bRaw) {
  const a = parseSemverVersion(aRaw);
  const b = parseSemverVersion(bRaw);
  if (!a || !b) {
    throw new Error(`Cannot compare invalid SemVer version(s): "${aRaw}" vs "${bRaw}".`);
  }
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

export function parseDotEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function resolveGameVersionConfig(options = {}) {
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const env = options.env ?? process.env;
  const releaseMode =
    options.releaseMode ??
    (String(env.WOA_RELEASE_BUILD || '').toLowerCase() === 'true' ||
      String(env.REQUIRE_WOA_GAME_VERSION || '').toLowerCase() === 'true');

  const versionJsonPath = path.join(rootDir, 'version.json');
  const versionMeta = fs.existsSync(versionJsonPath)
    ? JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'))
    : {};
  const compatMeta = versionMeta.gameCompatibility ?? {};

  const devEnvFiles = ['.env', '.env.local', '.env.development', '.env.development.local'];
  const mergedDevFileEnv = {};
  for (const fname of devEnvFiles) {
    Object.assign(mergedDevFileEnv, parseDotEnvFile(path.join(rootDir, fname)));
  }
  const exampleEnv = parseDotEnvFile(path.join(rootDir, '.env.example'));

  let currentGameVersion = null;
  let source = '';

  const isTagRef =
    typeof env.GITHUB_REF === 'string' && env.GITHUB_REF.startsWith('refs/tags/');

  const candidateChecks = [
    { raw: options.gameVersion, src: 'cli:game-version', strict: true },
    { raw: env.INPUT_GAME_VERSION, src: 'env:INPUT_GAME_VERSION', strict: true },
    { raw: options.tag, src: 'git-tag', strict: true },
    { raw: env.WOA_GAME_TAG, src: 'git-tag', strict: true },
    {
      raw: isTagRef ? env.GITHUB_REF_NAME || env.GITHUB_REF : undefined,
      src: 'git-tag',
      strict: true,
    },
    { raw: env.WOA_GAME_VERSION, src: 'env:WOA_GAME_VERSION', strict: true },
    { raw: env.VITE_WOA_GAME_VERSION, src: 'env:VITE_WOA_GAME_VERSION', strict: true },
    { raw: env.WOA_CURRENT_GAME_VERSION, src: 'env:WOA_CURRENT_GAME_VERSION', strict: true },
    {
      raw: !isTagRef ? env.VAR_WOA_GAME_VERSION : undefined,
      src: 'env:VAR_WOA_GAME_VERSION',
      strict: true,
    },
  ];

  for (const item of candidateChecks) {
    if (typeof item.raw === 'string' && item.raw.trim()) {
      const normalized = normalizeGameVersionTag(item.raw);
      if (!normalized) {
        throw new Error(
          `Invalid World of Adventure game version "${item.raw}" from ${item.src}. Expected SemVer such as 1.1.3 or tag v1.1.3.`
        );
      }
      currentGameVersion = normalized;
      source = item.src;
      break;
    }
  }

  const metadataPath = options.gameMetadataPath || env.WOA_GAME_RELEASE_METADATA;
  if (!currentGameVersion && typeof metadataPath === 'string' && metadataPath.trim()) {
    const resolvedMeta = path.resolve(rootDir, metadataPath.trim());
    if (!fs.existsSync(resolvedMeta)) {
      throw new Error(`Game release metadata file not found: ${resolvedMeta}`);
    }
    const extMeta = JSON.parse(fs.readFileSync(resolvedMeta, 'utf8'));
    const rawMetaVer =
      extMeta.currentGameVersion ?? extMeta.gameVersion ?? extMeta.version;
    const normalized = normalizeGameVersionTag(String(rawMetaVer ?? ''));
    if (!normalized) {
      throw new Error(
        `Invalid game version "${rawMetaVer}" in metadata file: ${resolvedMeta}`
      );
    }
    currentGameVersion = normalized;
    source = 'release-metadata';
  }

  if (!currentGameVersion && !releaseMode) {
    const devOverride =
      mergedDevFileEnv.WOA_GAME_VERSION ||
      mergedDevFileEnv.VITE_WOA_GAME_VERSION ||
      mergedDevFileEnv.WOA_CURRENT_GAME_VERSION;
    if (devOverride && devOverride.trim()) {
      const normalized = normalizeGameVersionTag(devOverride);
      if (!normalized) {
        throw new Error(`Invalid WOA_GAME_VERSION="${devOverride}" in local .env configuration.`);
      }
      currentGameVersion = normalized;
      source = 'dev-env-file';
    } else if (exampleEnv.WOA_GAME_VERSION && exampleEnv.WOA_GAME_VERSION.trim()) {
      const normalized = normalizeGameVersionTag(exampleEnv.WOA_GAME_VERSION);
      if (!normalized) {
        throw new Error(
          `Invalid WOA_GAME_VERSION="${exampleEnv.WOA_GAME_VERSION}" in .env.example.`
        );
      }
      currentGameVersion = normalized;
      source = 'dev-example-fallback';
    }
  }

  if (!currentGameVersion) {
    throw new Error(
      'Release/build requires a valid World of Adventure game version via WOA_GAME_VERSION (or Git tag such as v1.1.3). No hardcoded production fallback is allowed.'
    );
  }

  const rawMinCandidate =
    options.minSupportedGameVersion ||
    env.INPUT_MIN_GAME_VERSION ||
    env.WOA_MIN_SUPPORTED_GAME_VERSION ||
    env.VITE_WOA_MIN_SUPPORTED_GAME_VERSION ||
    (!releaseMode
      ? mergedDevFileEnv.WOA_MIN_SUPPORTED_GAME_VERSION ||
        mergedDevFileEnv.VITE_WOA_MIN_SUPPORTED_GAME_VERSION
      : undefined) ||
    compatMeta.minSupportedGameVersion ||
    (!releaseMode ? exampleEnv.WOA_MIN_SUPPORTED_GAME_VERSION : undefined);

  const minSupportedGameVersion = normalizeGameVersionTag(String(rawMinCandidate ?? ''));
  if (!minSupportedGameVersion) {
    throw new Error(
      `Invalid or missing minimumSupportedGameVersion ("${rawMinCandidate}").`
    );
  }

  if (compareSemverVersions(minSupportedGameVersion, currentGameVersion) > 0) {
    throw new Error(
      `Invalid game compatibility range: minimumSupportedGameVersion (${minSupportedGameVersion}) exceeds currentGameVersion (${currentGameVersion}).`
    );
  }

  return {
    currentGameVersion,
    minSupportedGameVersion,
    source,
    releaseMode,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const readFlag = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const resolved = resolveGameVersionConfig({
    tag: readFlag('--tag'),
    gameVersion: readFlag('--game-version'),
    minSupportedGameVersion: readFlag('--min-game-version'),
    gameMetadataPath: readFlag('--game-metadata'),
    releaseMode:
      args.includes('--require') || args.includes('--release')
        ? true
        : undefined,
  });

  if (args.includes('--write-github-env') && process.env.GITHUB_ENV) {
    fs.appendFileSync(
      process.env.GITHUB_ENV,
      [
        `WOA_GAME_VERSION=${resolved.currentGameVersion}`,
        `VITE_WOA_GAME_VERSION=${resolved.currentGameVersion}`,
        `WOA_MIN_SUPPORTED_GAME_VERSION=${resolved.minSupportedGameVersion}`,
        `VITE_WOA_MIN_SUPPORTED_GAME_VERSION=${resolved.minSupportedGameVersion}`,
        `WOA_GAME_VERSION_SOURCE=${resolved.source}`,
      ].join('\n') + '\n',
      'utf8'
    );
  }
  if (args.includes('--write-github-output') && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `woa_game_version=${resolved.currentGameVersion}`,
        `min_supported_game_version=${resolved.minSupportedGameVersion}`,
        `game_version_source=${resolved.source}`,
      ].join('\n') + '\n',
      'utf8'
    );
  }

  const format = readFlag('--format') || 'json';
  if (format === 'env') {
    process.stdout.write(
      `WOA_GAME_VERSION=${resolved.currentGameVersion}\nWOA_MIN_SUPPORTED_GAME_VERSION=${resolved.minSupportedGameVersion}\nWOA_GAME_VERSION_SOURCE=${resolved.source}\n`
    );
  } else if (format === 'version') {
    process.stdout.write(`${resolved.currentGameVersion}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(resolved, null, 2)}\n`);
  }
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  try {
    runCli();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
