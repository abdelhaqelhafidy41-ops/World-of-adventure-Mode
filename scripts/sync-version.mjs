#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareSemverVersions,
  normalizeGameVersionTag,
  resolveGameVersionConfig,
} from './resolve-game-version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const versionJsonPath = path.join(rootDir, 'version.json');
const pkgJsonPath = path.join(rootDir, 'package.json');
const androidGradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
const metaJsonPath = path.join(rootDir, 'metadata.json');

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const requireGameVersion = args.includes('--require-game-version');
const readFlagValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
};
const tagArg = readFlagValue('--verify-tag');
const appTagArg = readFlagValue('--verify-app-tag');
const gameMetaPathArg =
  readFlagValue('--game-metadata') || process.env.WOA_GAME_RELEASE_METADATA;
const gameVerArg =
  readFlagValue('--game-version') ||
  process.env.INPUT_GAME_VERSION ||
  process.env.WOA_GAME_VERSION ||
  process.env.WOA_CURRENT_GAME_VERSION;
const minGameVerArg =
  readFlagValue('--min-game-version') ||
  process.env.INPUT_MIN_GAME_VERSION ||
  process.env.WOA_MIN_SUPPORTED_GAME_VERSION;
const modApiVerArg =
  readFlagValue('--mod-api-version') || process.env.WOA_MOD_API_VERSION;

const versionMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));

const parseIntegerApiVersion = (raw) => {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const m = /^v?(0|[1-9]\d*)$/i.exec(raw.trim());
    return m ? Number(m[1]) : null;
  }
  return null;
};

if (!checkOnly && (minGameVerArg || modApiVerArg)) {
  const nextGameCompat = { ...(versionMeta.gameCompatibility ?? {}) };
  if (minGameVerArg) {
    const normMin = normalizeGameVersionTag(minGameVerArg);
    if (!normMin) {
      console.error(`Invalid minSupportedGameVersion: "${minGameVerArg}"`);
      process.exit(1);
    }
    nextGameCompat.minSupportedGameVersion = normMin;
  }
  if (modApiVerArg) {
    const normApi = parseIntegerApiVersion(modApiVerArg);
    if (normApi === null) {
      console.error(`Invalid modApiVersion: "${modApiVerArg}". Expected non-negative integer (e.g. 1).`);
      process.exit(1);
    }
    nextGameCompat.modApiVersion = normApi;
  }
  versionMeta.gameCompatibility = nextGameCompat;
  fs.writeFileSync(versionJsonPath, `${JSON.stringify(versionMeta, null, 2)}\n`, 'utf8');
}

const { version, versionCode, gameCompatibility } = versionMeta;

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`Invalid semver in version.json: "${version}"`);
  process.exit(1);
}
if (!Number.isInteger(versionCode) || versionCode < 1) {
  console.error(`Invalid versionCode in version.json: "${versionCode}"`);
  process.exit(1);
}

if (!gameCompatibility || typeof gameCompatibility !== 'object') {
  console.error('Missing gameCompatibility object in version.json');
  process.exit(1);
}
const {
  minSupportedGameVersion,
  modApiVersion,
  maximumSupportedModApiVersion,
  contentSchemaVersion,
} = gameCompatibility;
if (!normalizeGameVersionTag(minSupportedGameVersion)) {
  console.error(`Invalid gameCompatibility.minSupportedGameVersion: "${minSupportedGameVersion}"`);
  process.exit(1);
}
if (!Number.isInteger(modApiVersion) || modApiVersion < 0) {
  console.error(`Invalid gameCompatibility.modApiVersion: "${modApiVersion}". Expected non-negative integer.`);
  process.exit(1);
}
const effectiveMaxModApi = maximumSupportedModApiVersion ?? modApiVersion;
if (!Number.isInteger(effectiveMaxModApi) || effectiveMaxModApi < modApiVersion) {
  console.error(`Invalid gameCompatibility.maximumSupportedModApiVersion: "${effectiveMaxModApi}"`);
  process.exit(1);
}
if (!Number.isInteger(contentSchemaVersion) || contentSchemaVersion < 1) {
  console.error(`Invalid gameCompatibility.contentSchemaVersion: "${contentSchemaVersion}"`);
  process.exit(1);
}

const resolvedGame = resolveGameVersionConfig({
  rootDir,
  tag: tagArg,
  gameVersion: gameVerArg,
  minSupportedGameVersion: minGameVerArg,
  gameMetadataPath: gameMetaPathArg,
  releaseMode: requireGameVersion ? true : undefined,
});

if (compareSemverVersions(resolvedGame.minSupportedGameVersion, resolvedGame.currentGameVersion) > 0) {
  console.error(
    `Invalid game compatibility range: minSupportedGameVersion ("${resolvedGame.minSupportedGameVersion}") > currentGameVersion ("${resolvedGame.currentGameVersion}")`
  );
  process.exit(1);
}

if (tagArg) {
  const normalizedTag = normalizeGameVersionTag(tagArg);
  if (!normalizedTag) {
    console.error(`Invalid release tag SemVer: "${tagArg}"`);
    process.exit(1);
  }
  if (normalizedTag !== resolvedGame.currentGameVersion) {
    console.error(
      `Release tag mismatch: tag="${tagArg}" (normalized="${normalizedTag}") !== resolved WOA_GAME_VERSION="${resolvedGame.currentGameVersion}"`
    );
    process.exit(1);
  }
  console.log(
    `Release tag ${tagArg} normalized to WOA_GAME_VERSION=${resolvedGame.currentGameVersion}.`
  );
}

if (appTagArg) {
  const normalizedAppTag = normalizeGameVersionTag(appTagArg);
  if (normalizedAppTag !== version) {
    console.error(
      `App tag mismatch: tag="${appTagArg}" (normalized="${normalizedAppTag}") does not match version.json version="${version}"`
    );
    process.exit(1);
  }
}

let hasMismatch = false;

// 1. Sync package.json
const pkgRaw = fs.readFileSync(pkgJsonPath, 'utf8');
const pkg = JSON.parse(pkgRaw);
if (pkg.version !== version) {
  if (checkOnly) {
    console.error(`package.json version "${pkg.version}" !== version.json "${version}"`);
    hasMismatch = true;
  } else {
    pkg.version = version;
    fs.writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    console.log(`Updated package.json version -> ${version}`);
  }
}

// 2. Sync android/app/build.gradle if it exists
if (fs.existsSync(androidGradlePath)) {
  const gradleRaw = fs.readFileSync(androidGradlePath, 'utf8');
  let nextGradle = gradleRaw;

  nextGradle = nextGradle.replace(/(versionCode\s+)\d+/, `$1${versionCode}`);
  nextGradle = nextGradle.replace(/(versionName\s+)"[^"]+"/, `$1"${version}"`);

  if (nextGradle !== gradleRaw) {
    if (checkOnly) {
      console.error(`android/app/build.gradle versionName/versionCode out of sync with version.json`);
      hasMismatch = true;
    } else {
      fs.writeFileSync(androidGradlePath, nextGradle, 'utf8');
      console.log(
        `Updated android/app/build.gradle -> versionName "${version}", versionCode ${versionCode}`
      );
    }
  }
}

// 3. Check metadata.json
if (fs.existsSync(metaJsonPath)) {
  const meta = JSON.parse(fs.readFileSync(metaJsonPath, 'utf8'));
  if (meta.version && meta.version !== version) {
    if (checkOnly) {
      console.error(`metadata.json version "${meta.version}" !== "${version}"`);
      hasMismatch = true;
    } else {
      meta.version = version;
      fs.writeFileSync(metaJsonPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
    }
  }
}

if (checkOnly && hasMismatch) {
  console.error('Run "node scripts/sync-version.mjs" to synchronize versions.');
  process.exit(1);
}

console.log(
  `Version sync check complete: app v${version} (code ${versionCode}), game ${resolvedGame.currentGameVersion} (min ${resolvedGame.minSupportedGameVersion}, source=${resolvedGame.source}, API v${modApiVersion}, schema v${contentSchemaVersion})`
);
