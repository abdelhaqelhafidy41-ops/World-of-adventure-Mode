import '../scripts/load-dev-game-version.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { resolveGameVersionConfig } from '../scripts/resolve-game-version.mjs';

import {
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES,
  assertSafeArchiveEntryPath,
  assertSafeLocalAssetSize,
  assertSafeWoamodPackageLimits,
  getArchivePathViolation,
  isAllowedWoamodPackagePath,
  isBlockedExecutableFile,
  isDisallowedModPackageFile,
  safeJsonParse,
  sanitizeManifestEntryPoint,
  sanitizeSafeModId,
  stripPrototypePollution,
  validateZipArchiveLimits,
} from '../src/core/security/importGuard';
import {
  CURRENT_GAME_VERSION,
  CURRENT_MOD_CONTENT_SCHEMA_VERSION,
  DEFAULT_GAME_VERSION,
  MAX_SUPPORTED_MOD_API_VERSION,
  MIN_SUPPORTED_GAME_VERSION,
  SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS,
  WOA_MOD_API_VERSION,
  WOA_PACKAGE_FORMAT_VERSION,
  assessManifestCompatibilityAndMigration,
  compareGameVersions,
  enumeratePatchVersionsInRange,
  evaluateModCompatibility,
  incrementPatchVersion,
  isGameVersionInCompatibilityRange,
  migrateManifestGameCompatibility,
  normalizeModManifest,
  parseModApiVersion,
  parseSupportedGameVersionInput,
  resolveModGameVersionRange,
  validateMaxGameVersion,
  validateMinGameVersion,
  validateSupportedGameVersion,
} from '../src/core/api/woaModApiSpec';
import {
  computeSha256Hex,
  deriveAssetModCategoryFromContext,
  getAssetFormatSpec,
  importLocalAssetFile,
  isSupportedAssetPath,
  normalizeAssetModCategory,
  parseAndValidateWoa3dContent,
  serializeWoa3dAsset,
} from '../src/core/assets/assetPipeline';
import {
  SUPPORTED_GAME_VERSIONS,
  createModProject,
  createStarterSampleProject,
} from '../src/core/project/modScaffolder';
import {
  ExportBlockedError,
  diagnoseWoamodPackage,
  diagnoseWoamodSpawnArchive,
  exportModArchiveBlob,
  generateUniqueExportFilename,
  importModFromFile,
  isDevelopmentOnlyPath,
  parseBackupRecordFile,
  validateBackupRecord,
  verifyExportedWoamodArchive,
} from '../src/core/builder/modBuilder';
import { validateModProject } from '../src/core/validation/modValidator';
import {
  cloneSpawnConfig,
  createDefaultAnimation,
  createDefaultArmor,
  createDefaultAudioCue,
  createDefaultBuilding,
  createDefaultDialogueTree,
  createDefaultItem,
  createDefaultMaterial,
  createDefaultModEvent,
  createDefaultMonster,
  createDefaultNpc,
  createDefaultPrefab,
  createDefaultSpawnConfig,
  createDefaultSpawnLocation,
  createDefaultWeapon,
  createDefaultWorldObject,
  resolveProjectContents,
  syncContentFilesInProject,
  validateContentSpawnConfig,
} from '../src/core/content/contentRegistry';
import {
  DEFAULT_EDITOR_SETTINGS,
  getAssetBlobRecord,
  listProjects,
  saveProject,
  syncStoredLanguageFallback,
} from '../src/core/storage/modRepository';
import {
  EVENT_ACTION_CATALOG,
  EVENT_CONDITION_CATALOG,
  EVENT_TRIGGER_CATALOG,
  createEventFromTemplate,
} from '../src/core/events/eventCatalog';
import {
  createDefaultEventSimState,
  detectEventChainCycles,
  dispatchSandboxEvent,
  remapEventContentIds,
  resetSandboxEventStates,
  validateModEventConfig,
} from '../src/core/events/eventEngine';
import {
  detectFormFactor,
  detectRuntimePlatform,
  getPlatformCapabilities,
} from '../src/platform/detect';
import { STORAGE_SUBDIRS } from '../src/platform/types';
import {
  APP_ROOT_FOLDER_NAME,
  AndroidAccessDeniedError,
  classifyAndroidNativeError,
  createDefaultStorageConfig,
  detectAndroidStorageCapabilities,
  doesOperationRequireRuntimePermission,
  formatBackupTimestampFolder,
  generateUniqueFilename,
  getDefaultDeniedMessage,
  inferImportOperationFromAccept,
  parseScopedBlobKey,
  sanitizeFolderSegment,
} from '../src/platform/androidAccessManager';
import {
  APP_DISPLAY_NAME,
  APP_ID,
  APP_SHORT_NAME,
  APP_VERSION,
  APP_VERSION_CODE,
  GAME_COMPATIBILITY_CONFIG,
  getArtifactFileNames,
  getBuildMetadata,
  normalizeGameVersionTag,
} from '../src/core/version';
import { en } from '../src/i18n/locales/en';
import { ar } from '../src/i18n/locales/ar';
import type { ModAsset, ModFileNode, ModProject } from '../src/types/mod';

test('single version source matches version.json, package.json, and Android build.gradle', () => {
  const rootDir = process.cwd();
  const versionJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'version.json'), 'utf8'));
  const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const gradleRaw = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle'), 'utf8');

  assert.equal(APP_VERSION, versionJson.version);
  assert.equal(APP_VERSION_CODE, versionJson.versionCode);
  assert.equal(APP_DISPLAY_NAME, versionJson.appName);
  assert.equal(APP_SHORT_NAME, versionJson.shortName);
  assert.equal(APP_ID, versionJson.appId);
  assert.equal(pkgJson.version, versionJson.version);
  assert.match(gradleRaw, new RegExp(`versionCode\\s+${versionJson.versionCode}\\b`));
  assert.match(gradleRaw, new RegExp(`versionName\\s+"${versionJson.version}"`));
  const artifacts = getArtifactFileNames();
  assert.equal(artifacts.androidApk, `World-of-Adventure-Mod-Creator-v${versionJson.version}.apk`);
  assert.equal(
    artifacts.windowsPortable,
    `World-of-Adventure-Mod-Creator-v${versionJson.version}-Windows-Portable.exe`
  );
  assert.equal(
    artifacts.windowsSetup,
    `World-of-Adventure-Mod-Creator-v${versionJson.version}-Windows-Setup.exe`
  );
});

test('importGuard rejects path traversal, drive prefixes, and reserved Windows names', () => {
  assert.equal(getArchivePathViolation('assets/models/sword.glb'), null);
  assert.ok(getArchivePathViolation('../evil.json'));
  assert.ok(getArchivePathViolation('assets/../../evil.json'));
  assert.ok(getArchivePathViolation('/etc/passwd'));
  assert.ok(getArchivePathViolation('C:\\Windows\\System32\\cmd.exe'));
  assert.ok(getArchivePathViolation('assets/CON.json'));
  assert.ok(getArchivePathViolation('assets/nul.txt'));

  assert.throws(() => assertSafeArchiveEntryPath('../escape.txt'));
  assert.throws(() => assertSafeArchiveEntryPath('scripts/lpt1.ts'));
});

test('importGuard blocks dangerous executable extensions across archives and local assets', () => {
  for (const dangerous of ['payload.exe', 'lib.dll', 'native.so', 'mod.apk', 'run.sh', 'macro.ps1']) {
    assert.equal(isBlockedExecutableFile(dangerous), true, `Expected ${dangerous} to be blocked`);
    assert.throws(() => assertSafeArchiveEntryPath(`assets/${dangerous}`));
    assert.throws(() => assertSafeLocalAssetSize(dangerous, 1024));
  }

  assert.equal(isBlockedExecutableFile('models/hero_sword.glb'), false);
  assert.doesNotThrow(() => assertSafeLocalAssetSize('hero_sword.glb', 1024 * 1024));
});

test('importGuard strips prototype-pollution keys and sanitizes modId/entryPoint', () => {
  const maliciousJson = '{"name":"Safe","__proto__":{"polluted":true},"nested":{"constructor":{"prototype":{"evil":1}},"ok":42}}';
  const parsed = safeJsonParse<Record<string, unknown>>(maliciousJson);

  assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
  assert.equal((parsed as { polluted?: boolean }).polluted, undefined);
  assert.equal(
    Object.prototype.hasOwnProperty.call(parsed.nested as Record<string, unknown>, 'constructor'),
    false
  );
  assert.equal((parsed.nested as { ok: number }).ok, 42);

  const obj = { constructor: 'bad', prototype: 'bad', valid: 'good' };
  const stripped = stripPrototypePollution(obj);
  assert.deepEqual(stripped, { valid: 'good' });

  assert.equal(sanitizeSafeModId('My Awesome Mod!!'), 'my_awesome_mod');
  assert.throws(() => sanitizeSafeModId('..'));

  assert.equal(sanitizeManifestEntryPoint('scripts/main.ts'), 'scripts/main.ts');
  assert.equal(sanitizeManifestEntryPoint('assets/model.glb'), 'scripts/main.ts');
  assert.throws(() => sanitizeManifestEntryPoint('../hack.ts'));
});

test('validateZipArchiveLimits rejects oversized archives, entry bombs, and high compression ratios', () => {
  const safeZip = new JSZip();
  safeZip.file('mod.json', JSON.stringify({ modId: 'demo', name: 'Demo' }));
  assert.doesNotThrow(() => validateZipArchiveLimits(safeZip, 512));

  // Simulated zip bomb central-directory metadata
  const bombZip = {
    files: {
      'data/huge.json': {
        name: 'data/huge.json',
        dir: false,
        _data: {
          compressedSize: 1024,
          uncompressedSize: 20 * 1024 * 1024, // 20,000x ratio
        },
      },
    },
  } as unknown as JSZip;
  assert.throws(() => validateZipArchiveLimits(bombZip, 1024), /zip bomb/i);

  // Too many entries
  const manyEntries: Record<string, unknown> = {};
  for (let i = 0; i <= MAX_ARCHIVE_ENTRIES; i++) {
    manyEntries[`f_${i}.json`] = {
      name: `f_${i}.json`,
      dir: false,
      _data: { compressedSize: 10, uncompressedSize: 10 },
    };
  }
  assert.throws(
    () => validateZipArchiveLimits({ files: manyEntries } as unknown as JSZip, 1024),
    /too many entries/i
  );

  // Oversized single entry
  assert.throws(
    () =>
      validateZipArchiveLimits(
        {
          files: {
            'assets/giant.glb': {
              name: 'assets/giant.glb',
              dir: false,
              _data: {
                compressedSize: MAX_ARCHIVE_ENTRY_BYTES,
                uncompressedSize: MAX_ARCHIVE_ENTRY_BYTES + 1,
              },
            },
          },
        } as unknown as JSZip,
        1024
      ),
    /single-file size/i
  );

  // Total uncompressed cap
  const perEntry = Math.floor(MAX_ARCHIVE_ENTRY_BYTES * 0.9);
  const countForCap = Math.ceil((MAX_ARCHIVE_UNCOMPRESSED_BYTES + 1) / perEntry);
  const capEntries: Record<string, unknown> = {};
  for (let i = 0; i < countForCap; i++) {
    capEntries[`chunk_${i}.json`] = {
      name: `chunk_${i}.json`,
      dir: false,
      _data: { compressedSize: perEntry, uncompressedSize: perEntry },
    };
  }
  assert.throws(
    () => validateZipArchiveLimits({ files: capEntries } as unknown as JSZip, 1024),
    /decompressed size/i
  );
});

test('platform detection falls back safely in non-DOM/Web runtime and classifies form factors', () => {
  assert.equal(detectRuntimePlatform(), 'web');
  const webCaps = getPlatformCapabilities('web');
  assert.equal(webCaps.platform, 'web');
  assert.equal(webCaps.supportsHardwareBack, false);

  const winCaps = getPlatformCapabilities('windows');
  assert.equal(winCaps.hasNativeFilesystem, true);
  assert.equal(winCaps.hasKeyboardShortcuts, true);
  assert.equal(winCaps.hasDragAndDrop, true);

  const androidCaps = getPlatformCapabilities('android');
  assert.equal(androidCaps.hasStorageAccessFramework, true);
  assert.equal(androidCaps.supportsHardwareBack, true);
  assert.equal(androidCaps.isTouchPrimary, true);

  assert.equal(detectFormFactor(1440, 'windows', false), 'desktop');
  assert.equal(detectFormFactor(390, 'android', true), 'phone');
  assert.equal(detectFormFactor(820, 'android', true), 'tablet');
  assert.equal(detectFormFactor(375, 'web', true), 'phone');
  assert.equal(detectFormFactor(1280, 'web', false), 'desktop');
});

test('English and Arabic i18n dictionaries stay strictly aligned', () => {
  const enKeys = Object.keys(en).sort();
  const arKeys = Object.keys(ar).sort();
  assert.deepEqual(arKeys, enKeys);
});

test('data-driven .woamod package boundary blocks scripts, source code, dev configs, and executables', () => {
  assert.equal(isAllowedWoamodPackagePath('mod.json'), true);
  assert.equal(isAllowedWoamodPackagePath('compatibility.json'), true);
  assert.equal(isAllowedWoamodPackagePath('data/items.json'), true);
  assert.equal(isAllowedWoamodPackagePath('localization/ar.json'), true);
  assert.equal(isAllowedWoamodPackagePath('assets/models/relic_sword.woa3d'), true);
  assert.equal(isAllowedWoamodPackagePath('assets/textures/albedo.png'), true);
  assert.equal(isAllowedWoamodPackagePath('assets/sounds/chime.wav'), true);

  for (const disallowed of [
    'scripts/main.ts',
    'scripts/helper.js',
    'src/App.tsx',
    'electron/main.cjs',
    'package.json',
    'vite.config.ts',
    'README.md',
    'payload.exe',
    'lib.dll',
    'run.sh',
  ]) {
    assert.equal(isAllowedWoamodPackagePath(disallowed), false, `Expected ${disallowed} to be disallowed in .woamod`);
    assert.equal(isDevelopmentOnlyPath(disallowed), true, `Expected ${disallowed} to be pruned as dev/source file`);
  }

  assert.equal(isDisallowedModPackageFile('scripts/main.ts'), true);
  assert.equal(isDisallowedModPackageFile('evil.js'), true);
  assert.equal(isDisallowedModPackageFile('payload.exe'), true);
  assert.equal(isDisallowedModPackageFile('data/items.json'), false);
});

test('exportModArchiveBlob generates a clean data-driven .woamod free of scripts/dev files and round-trips through importModFromFile', async () => {
  const sample = createStarterSampleProject();
  // Inject extra development/source files into workspace to prove general boundary pruning
  sample.files.push(
    {
      id: 'file_dev_pkg',
      name: 'package.json',
      path: 'package.json',
      parentPath: null,
      type: 'data',
      content: '{"name":"dev"}',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'file_dev_vite',
      name: 'vite.config.ts',
      path: 'vite.config.ts',
      parentPath: null,
      type: 'script',
      content: 'export default {};',
      updatedAt: new Date().toISOString(),
    }
  );

  const { blob, filename, report } = await exportModArchiveBlob(sample, 'universal', {
    confirmWarnings: true,
  });
  assert.equal(filename, 'Skyreach-Relics.woamod');
  assert.equal(report.success, true);

  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const allEntries = Object.keys(zip.files);
  const fileEntries = Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => entry.name);

  assert.ok(fileEntries.includes('mod.json'));
  assert.ok(fileEntries.includes('compatibility.json'));
  assert.ok(fileEntries.includes('data/registry.json'));
  assert.ok(fileEntries.includes('data/recipes.json'));
  assert.ok(fileEntries.includes('data/quests.json'));
  assert.ok(fileEntries.includes('localization/en.json'));

  for (const entryName of allEntries) {
    assert.equal(entryName.startsWith('scripts'), false, `Unexpected scripts entry in .woamod: ${entryName}`);
  }
  for (const filePath of fileEntries) {
    assert.equal(isDisallowedModPackageFile(filePath), false, `Disallowed file in .woamod: ${filePath}`);
    assert.equal(isAllowedWoamodPackagePath(filePath), true, `Out-of-boundary file in .woamod: ${filePath}`);
  }

  const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.equal(modJson.entryPoint, undefined);
  assert.equal((modJson.directories as Record<string, unknown>).scripts, undefined);
  assert.equal((modJson.compatibility as Record<string, unknown>).executionModel, 'data-driven');
  assert.equal((modJson.compatibility as Record<string, unknown>).requiresNativeCode, false);

  assert.doesNotThrow(() => assertSafeWoamodPackageLimits(zip, blob.size));

  const exportedFile = new File([blob], filename, { type: 'application/octet-stream' });
  const importedProject = await importModFromFile(exportedFile);
  assert.equal(importedProject.manifest.modId, 'com.adventureforge.skyreach_relics');

  const postImportValidation = await validateModProject(importedProject, [importedProject], 'universal');
  assert.equal(postImportValidation.errorCount, 0, JSON.stringify(postImportValidation.issues));
});

test('importModFromFile rejects .woamod archives containing scripts/main.ts, arbitrary JS/TS, executables, or disguised workspace bundles', async () => {
  const maliciousPayloads = [
    { path: 'scripts/main.ts', content: 'console.log("hi")' },
    { path: 'evil.js', content: 'alert(1)' },
    { path: 'payload.exe', content: 'MZ' },
    { path: 'native/lib.dll', content: 'MZ' },
    { path: 'native/libmod.so', content: 'ELF' },
    { path: 'tools/install.bat', content: '@echo off' },
    { path: 'run.sh', content: '#!/bin/sh\nid' },
  ];

  for (const payload of maliciousPayloads) {
    const badZip = new JSZip();
    badZip.file('mod.json', JSON.stringify({ modId: 'com.test.bad', name: 'Bad Mod', version: '1.0.0' }));
    badZip.file(payload.path, payload.content);
    const badBlob = await badZip.generateAsync({ type: 'blob' });
    const badFile = new File([badBlob], 'malicious.woamod', { type: 'application/octet-stream' });
    await assert.rejects(() => importModFromFile(badFile), /Security violation|Blocked/i);
  }

  // Disguised .woamod containing woa-project.json + scripts/main.ts must still be blocked
  const disguisedZip = new JSZip();
  disguisedZip.file('woa-project.json', JSON.stringify({ project: { manifest: { modId: 'com.test.disguised' }, assets: [] } }));
  disguisedZip.file('scripts/main.ts', 'export function onModLoad() {}');
  const disguisedBlob = await disguisedZip.generateAsync({ type: 'blob' });
  const disguisedFile = new File([disguisedBlob], 'disguised.woamod', { type: 'application/octet-stream' });
  await assert.rejects(() => importModFromFile(disguisedFile), /Security violation|Blocked/i);
});

test('validateSupportedGameVersion enforces SemVer >= MIN_SUPPORTED_GAME_VERSION (1.1.24) against resolved CURRENT_GAME_VERSION', () => {
  assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');
  assert.ok(compareGameVersions(CURRENT_GAME_VERSION, MIN_SUPPORTED_GAME_VERSION) >= 0);
  assert.equal(DEFAULT_GAME_VERSION, CURRENT_GAME_VERSION);
  assert.equal(APP_VERSION, '1.0.0');
  assert.notEqual(CURRENT_GAME_VERSION, APP_VERSION);

  for (const validVer of [
    MIN_SUPPORTED_GAME_VERSION,
    ` ${MIN_SUPPORTED_GAME_VERSION} `,
    CURRENT_GAME_VERSION,
  ]) {
    const res = validateSupportedGameVersion(validVer);
    assert.equal(res.valid, true, `Expected ${validVer} to be valid`);
  }

  // SemVer prerelease is ordered before its release (1.1.25-preview >= 1.1.24 && <= 1.1.25)
  assert.equal(validateSupportedGameVersion('1.1.25-preview', '1.1.24', '1.1.25').valid, true);
  assert.equal(validateSupportedGameVersion('1.1.24-preview', '1.1.24', '1.1.25').code, 'below_minimum');

  const futureCandidates = [
    incrementPatchVersion(CURRENT_GAME_VERSION),
    '9.9.9',
    ...['1.2.0', '1.9.0', '2.0.0'].filter((ver) => compareGameVersions(ver, CURRENT_GAME_VERSION) > 0),
  ];
  for (const futureVer of futureCandidates) {
    const res = validateSupportedGameVersion(futureVer);
    assert.equal(res.valid, false, `Expected ${futureVer} to be rejected as above current`);
    assert.equal(res.code, 'above_current');
  }

  for (const lowVer of ['1.1.23', '1.1.3', '1.1.0', '1.0.0', '0.9.9']) {
    const res = validateSupportedGameVersion(lowVer);
    assert.equal(res.valid, false, `Expected ${lowVer} to be rejected`);
    assert.equal(res.code, 'below_minimum');
    assert.equal(res.error, `Game version must be ${MIN_SUPPORTED_GAME_VERSION} or higher.`);
  }

  for (const badVer of ['', '   ', 'abc', 'hello', '1', '1.1', '1.x.3', 'invalid-version', '1.9.x (Current)', '2.0-preview']) {
    const res = validateSupportedGameVersion(badVer);
    assert.equal(res.valid, false, `Expected "${badVer}" to be rejected`);
    assert.equal(res.error, `Enter a valid game version, for example ${MIN_SUPPORTED_GAME_VERSION}.`);
  }

  assert.equal(en['createMod.gameVersionLabel'], 'Game Version');
  assert.equal(
    en['createMod.gameVersionPlaceholder'],
    `Enter game version (minimum ${MIN_SUPPORTED_GAME_VERSION})`
  );
  assert.equal(
    en['createMod.errGameVersionMin'],
    `Game version must be ${MIN_SUPPORTED_GAME_VERSION} or higher.`
  );
  assert.equal(
    en['createMod.errGameVersionFormat'],
    `Enter a valid game version, for example ${MIN_SUPPORTED_GAME_VERSION}.`
  );
});

test('createModProject preserves exact trimmed supportedGameVersion without legacy defaults', async () => {
  for (const enteredVersion of [MIN_SUPPORTED_GAME_VERSION, CURRENT_GAME_VERSION]) {
    const project = createModProject({
      modId: 'com.test.custom_ver',
      name: 'Custom Version Mod',
      version: '0.1.0',
      author: 'Tester',
      description: 'Validates custom SemVer preservation.',
      supportedGameVersion: `  ${enteredVersion}  `,
      categories: ['Items'],
      templateId: 'blank',
    });

    assert.equal(project.manifest.supportedGameVersion, enteredVersion);
    assert.equal(project.manifest.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
    assert.equal(project.manifest.maxGameVersion, CURRENT_GAME_VERSION);

    const manifestFile = project.files.find((f) => f.path === 'mod.manifest.json');
    assert.ok(manifestFile?.content);
    const parsedManifest = JSON.parse(manifestFile.content) as Record<string, unknown>;
    assert.equal(parsedManifest.supportedGameVersion, enteredVersion);

    const validation = await validateModProject(project, [project], 'universal');
    assert.equal(
      validation.issues.filter(
        (i) =>
          i.code === 'UNSUPPORTED_GAME_VERSION' ||
          i.code === 'MISSING_GAME_VERSION' ||
          i.code === 'TARGET_GAME_VERSION_AHEAD_OF_CURRENT'
      ).length,
      0
    );
  }
});

test('validator flags legacy "1.9.x (Current)", "< MIN_SUPPORTED_GAME_VERSION", and "> CURRENT_GAME_VERSION" while accepting <= CURRENT_GAME_VERSION SemVer', async () => {
  const legacyProject = createStarterSampleProject();
  legacyProject.manifest.supportedGameVersion = '1.9.x (Current)';
  const legacyValidation = await validateModProject(legacyProject, [legacyProject], 'universal');
  assert.ok(
    legacyValidation.issues.some(
      (i) => i.severity === 'error' && i.code === 'UNSUPPORTED_GAME_VERSION'
    )
  );

  const belowMinProject = createStarterSampleProject();
  belowMinProject.manifest.supportedGameVersion = '1.1.2';
  const belowMinValidation = await validateModProject(belowMinProject, [belowMinProject], 'universal');
  assert.ok(
    belowMinValidation.issues.some(
      (i) => i.severity === 'error' && i.code === 'UNSUPPORTED_GAME_VERSION'
    )
  );

  const futureProject = createStarterSampleProject();
  futureProject.manifest.supportedGameVersion = '1.9.0';
  const futureValidation = await validateModProject(futureProject, [futureProject], 'universal');
  assert.ok(
    futureValidation.issues.some(
      (i) => i.severity === 'error' && i.code === 'TARGET_GAME_VERSION_AHEAD_OF_CURRENT'
    )
  );

  const compatProject = createStarterSampleProject();
  compatProject.manifest.supportedGameVersion = CURRENT_GAME_VERSION;
  const compatValidation = await validateModProject(compatProject, [compatProject], 'universal');
  assert.equal(compatValidation.errorCount, 0, JSON.stringify(compatValidation.issues));
});

test('general .woa3d classification, serialization, import, and category/content rejection work across arbitrary filenames', async () => {
  const customSpec = getAssetFormatSpec('assets/models/arbitrary_custom_model.woa3d');
  assert.ok(customSpec);
  assert.equal(customSpec.category, '3d-model');
  assert.equal(customSpec.nodeType, 'asset-3d');
  assert.equal(customSpec.formatLabel, 'WOA3D');
  assert.equal(customSpec.targetDirectory, 'assets/models');

  assert.equal(isSupportedAssetPath('assets/models/arbitrary_custom_model.woa3d'), true);
  assert.equal(isSupportedAssetPath('assets/textures/arbitrary_custom_model.woa3d'), false);

  // Sample project round-trip preserves all 3 .woa3d assets + CURRENT_GAME_VERSION and emits generic compatibility range
  const sample = createStarterSampleProject();
  assert.equal(sample.manifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(sample.manifest.maxGameVersion, CURRENT_GAME_VERSION);
  const { blob, filename } = await exportModArchiveBlob(sample, 'universal', { confirmWarnings: true });
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.equal(modJson.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(modJson.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(modJson.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(modJson.maxGameVersion, CURRENT_GAME_VERSION);
  assert.equal(modJson.maxGameVersionExclusive, incrementPatchVersion(CURRENT_GAME_VERSION));
  assert.equal(modJson.schemaVersion, 2);

  const woa3dEntries = Object.keys(zip.files).filter((p) => p.endsWith('.woa3d'));
  assert.equal(woa3dEntries.length, 3);
  for (const woaPath of woa3dEntries) {
    const raw = await zip.file(woaPath)!.async('string');
    const parsed = parseAndValidateWoa3dContent(raw);
    assert.equal(parsed.format, 'WOA3D');
    assert.equal(parsed.type, '3d-model');
    assert.equal(parsed.category, '3d-model');
  }

  // Arbitrary custom .woa3d inside a .woamod package imports cleanly without any filename whitelist
  const customZip = new JSZip();
  customZip.file(
    'mod.json',
    JSON.stringify({
      modId: 'com.test.custom_models',
      name: 'Custom Models Mod',
      version: '1.0.0',
      author: 'Tester',
      supportedGameVersion: '1.2.5',
      categories: ['Items'],
    })
  );
  customZip.file(
    'assets/models/ancient_compass_custom.woa3d',
    serializeWoa3dAsset({
      format: 'WOA3D',
      preset: 'beacon-pedestal',
      modCategory: 'items',
      pivotMode: 'bottom-center',
      collision: { shape: 'box', scale: 1, offsetY: 0 },
      transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      material: { color: '#475569', accentColor: '#3B82F6', roughness: 0.4, metalness: 0.6, emissiveIntensity: 0.2, wireframe: false },
    })
  );
  customZip.file(
    'data/items.json',
    JSON.stringify({
      entries: [
        {
          id: 'com.test.custom_models:compass',
          name: 'Ancient Compass',
          description: 'Custom compass item.',
          category: 'Item',
          rarity: 'rare',
          stackSize: 1,
          value: 150,
          model: 'assets/models/ancient_compass_custom.woa3d',
        },
      ],
    })
  );
  const customBlob = await customZip.generateAsync({ type: 'blob' });
  const customFile = new File([customBlob], filename, { type: 'application/octet-stream' });
  const importedCustom = await importModFromFile(customFile);
  assert.equal(importedCustom.manifest.supportedGameVersion, '1.2.5');
  assert.equal(importedCustom.assets.length, 1);
  assert.equal(importedCustom.assets[0].type, '3d-model');
  assert.equal(importedCustom.assets[0].format, 'WOA3D');
  assert.equal(importedCustom.assets[0].path, 'assets/models/ancient_compass_custom.woa3d');
  assert.equal(importedCustom.contents?.items.length, 1);
  assert.equal(importedCustom.contents?.items[0].id, 'com.test.custom_models:compass');

  // Misplaced .woa3d under assets/textures/ is rejected as wrong_category
  const wrongCatZip = new JSZip();
  wrongCatZip.file(
    'mod.json',
    JSON.stringify({ modId: 'com.test.wrong_cat', name: 'Wrong Cat', version: '1.0.0', supportedGameVersion: CURRENT_GAME_VERSION })
  );
  wrongCatZip.file('assets/textures/misplaced_sword.woa3d', JSON.stringify({ format: 'WOA3D', preset: 'relic-sword' }));
  const wrongCatFile = new File([await wrongCatZip.generateAsync({ type: 'blob' })], 'wrong.woamod');
  await assert.rejects(() => importModFromFile(wrongCatFile), /wrong_category/i);

  // Corrupted .woa3d JSON is rejected cleanly
  const badWoaZip = new JSZip();
  badWoaZip.file(
    'mod.json',
    JSON.stringify({ modId: 'com.test.bad_woa3d', name: 'Bad WOA3D', version: '1.0.0', supportedGameVersion: CURRENT_GAME_VERSION })
  );
  badWoaZip.file('assets/models/broken.woa3d', '{not-valid-json');
  const badWoaFile = new File([await badWoaZip.generateAsync({ type: 'blob' })], 'broken.woamod');
  await assert.rejects(() => importModFromFile(badWoaFile), /Corrupted WOA3D JSON/i);
});

test('Android storage capability detection and runtime permission rules across API levels (Android 7 to 15+)', () => {
  const api24 = detectAndroidStorageCapabilities(24);
  assert.equal(api24.tier, 'legacy-external');
  assert.equal(api24.usesScopedStorage, false);
  assert.equal(api24.isAndroid13Plus, false);
  assert.equal(api24.requiresLegacyStoragePermission, true);

  const api28 = detectAndroidStorageCapabilities(28);
  assert.equal(api28.tier, 'legacy-external');
  assert.equal(api28.usesScopedStorage, false);

  const api29 = detectAndroidStorageCapabilities(29);
  assert.equal(api29.tier, 'scoped-pre13');
  assert.equal(api29.usesScopedStorage, true);
  assert.equal(api29.isAndroid13Plus, false);
  assert.equal(api29.requiresLegacyStoragePermission, false);

  const api32 = detectAndroidStorageCapabilities(32);
  assert.equal(api32.tier, 'scoped-pre13');
  assert.equal(api32.usesScopedStorage, true);
  assert.equal(api32.isAndroid13Plus, false);

  for (const sdk of [33, 35, 36]) {
    const caps = detectAndroidStorageCapabilities(sdk);
    assert.equal(caps.tier, 'scoped-android13-plus');
    assert.equal(caps.usesScopedStorage, true);
    assert.equal(caps.isAndroid13Plus, true);
    assert.equal(caps.requiresLegacyStoragePermission, false);
    assert.equal(caps.usesSafByDefault, true);
  }

  // App-private storage NEVER requires runtime permission at any API level
  for (const op of ['app-storage', 'open-project', 'save-project'] as const) {
    assert.equal(doesOperationRequireRuntimePermission(op, 24, true), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 29, true), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 33, true), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 36, true), false);
  }

  // SAF operations never require runtime permissions on API 29+/33+ or when using picker on API < 29
  for (const op of ['import-mod', 'export-mod', 'import-media', 'pick-directory', 'backup-export', 'backup-restore'] as const) {
    assert.equal(doesOperationRequireRuntimePermission(op, 24, false), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 24, true), true);
    assert.equal(doesOperationRequireRuntimePermission(op, 29, true), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 33, true), false);
    assert.equal(doesOperationRequireRuntimePermission(op, 35, true), false);
  }

  assert.equal(inferImportOperationFromAccept(['.woamod', '.zip']), 'import-mod');
  assert.equal(inferImportOperationFromAccept(['.png', '.glb', '.mp3']), 'import-media');
  assert.equal(inferImportOperationFromAccept(['.woabackup.json']), 'backup-restore');
});

test('Android error classification, localized denial strings, and native manifest/plugin contracts', () => {
  assert.equal(classifyAndroidNativeError('ACCESS_DENIED: File permission denied').code, 'ACCESS_DENIED');
  assert.equal(classifyAndroidNativeError('READ_FAILED: Unable to read stream').code, 'READ_FAILED');
  assert.equal(classifyAndroidNativeError('WRITE_FAILED: Disk full').code, 'WRITE_FAILED');
  assert.equal(classifyAndroidNativeError('PICKER_UNAVAILABLE: No activity').code, 'PICKER_UNAVAILABLE');
  assert.equal(classifyAndroidNativeError(new Error('java.lang.SecurityException: Permission Denial')).code, 'ACCESS_DENIED');

  const deniedErr = new AndroidAccessDeniedError('import-mod');
  assert.equal(
    deniedErr.message,
    'File access was denied. Please allow access or select the file again.'
  );
  assert.equal(
    getDefaultDeniedMessage(),
    'File access was denied. Please allow access or select the file again.'
  );
  assert.equal(
    en['android.fileAccessDenied'],
    'File access was denied. Please allow access or select the file again.'
  );
  assert.equal(
    ar['android.fileAccessDenied'],
    'تم رفض الوصول إلى الملف. يرجى السماح بالوصول أو اختيار الملف مرة أخرى.'
  );

  const rootDir = process.cwd();
  const manifestXml = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.match(manifestXml, /android\.permission\.INTERNET/);
  assert.match(
    manifestXml,
    /android:name="android\.permission\.READ_EXTERNAL_STORAGE"[^>]*android:maxSdkVersion="32"/
  );
  assert.match(
    manifestXml,
    /android:name="android\.permission\.WRITE_EXTERNAL_STORAGE"[^>]*android:maxSdkVersion="29"/
  );

  for (const forbidden of [
    'MANAGE_EXTERNAL_STORAGE',
    'READ_MEDIA_IMAGES',
    'READ_MEDIA_AUDIO',
    'READ_MEDIA_VIDEO',
    'android.permission.CAMERA',
    'ACCESS_FINE_LOCATION',
    'ACCESS_COARSE_LOCATION',
    'BLUETOOTH',
    'READ_CONTACTS',
    'READ_PHONE_STATE',
    'READ_SMS',
    'RECORD_AUDIO',
    'READ_CALL_LOG',
    'READ_CALENDAR',
  ]) {
    assert.equal(
      manifestXml.includes(forbidden),
      false,
      `AndroidManifest.xml must not request forbidden/unrelated permission ${forbidden}`
    );
  }

  const pluginJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/woa/modcreator/WoaStoragePlugin.java'),
    'utf8'
  );
  assert.match(pluginJava, /ACTION_OPEN_DOCUMENT\b/);
  assert.match(pluginJava, /ACTION_CREATE_DOCUMENT\b/);
  assert.match(pluginJava, /ACTION_OPEN_DOCUMENT_TREE\b/);
  assert.match(pluginJava, /takePersistableUriPermission\b/);
  assert.match(pluginJava, /ACTION_APPLICATION_DETAILS_SETTINGS\b/);
  assert.equal(pluginJava.includes('MANAGE_EXTERNAL_STORAGE'), false);
  assert.equal(pluginJava.includes('READ_MEDIA_'), false);
});

test('parseBackupRecordFile safely parses valid .woabackup.json, strips prototype pollution, and rejects invalid backups', async () => {
  const sample = createStarterSampleProject();
  const backupJson = JSON.stringify({
    id: 'bk_1',
    modId: sample.manifest.modId,
    modName: sample.manifest.name,
    version: sample.manifest.version,
    label: 'Manual Backup Test',
    createdAt: '2026-01-01T00:00:00.000Z',
    reason: 'manual',
    sizeBytes: 1024,
    __proto__: { polluted: true },
    project: sample,
  });
  const backupFile = new File([backupJson], 'skyreach.woabackup.json', {
    type: 'application/json',
  });
  const restored = await parseBackupRecordFile(backupFile);
  assert.equal(restored.modId, sample.manifest.modId);
  assert.equal(restored.label, 'Manual Backup Test');
  assert.equal(Object.prototype.hasOwnProperty.call(restored, '__proto__'), false);

  const badBackupFile = new File(['{"invalid": true}'], 'bad.woabackup.json', {
    type: 'application/json',
  });
  await assert.rejects(() => parseBackupRecordFile(badBackupFile));

  // Backup integrity checks reject incomplete project payloads directly
  assert.throws(() =>
    validateBackupRecord({
      id: 'bk_missing_name',
      modId: 'com.test.bad',
      modName: '',
      version: '1.0.0',
      label: 'Bad',
      createdAt: '2026-01-01T00:00:00.000Z',
      reason: 'manual',
      sizeBytes: 10,
      project: {
        ...sample,
        manifest: {
          ...sample.manifest,
          name: '   ',
        },
      },
    })
  );
  assert.throws(() =>
    validateBackupRecord({
      id: 'bk_traversal',
      modId: '..',
      modName: 'Bad',
      version: '1.0.0',
      label: 'Bad',
      createdAt: '2026-01-01T00:00:00.000Z',
      reason: 'manual',
      sizeBytes: 10,
      project: {
        ...sample,
        manifest: {
          ...sample.manifest,
          modId: '..',
        },
      },
    })
  );
  assert.throws(() =>
    validateBackupRecord({
      id: 'bk_bad_entry',
      modId: sample.manifest.modId,
      modName: 'Bad',
      version: '1.0.0',
      label: 'Bad',
      createdAt: '2026-01-01T00:00:00.000Z',
      reason: 'manual',
      sizeBytes: 10,
      project: {
        ...sample,
        manifest: {
          ...sample.manifest,
          entryPoint: '../evil.ts',
        },
      },
    })
  );
});

test('dedicated storage folder layout, scoped asset isolation, backup folder timestamps, and default storage config', () => {
  assert.equal(APP_ROOT_FOLDER_NAME, 'World of Adventure Mod Creator');
  for (const requiredDir of ['Projects', 'Exports', 'Backups', 'Assets', 'Settings'] as const) {
    assert.ok(
      STORAGE_SUBDIRS.includes(requiredDir),
      `Expected STORAGE_SUBDIRS to include ${requiredDir}`
    );
  }

  const defaultCfg = createDefaultStorageConfig();
  assert.equal(defaultCfg.safTreeUri, null);
  assert.equal(defaultCfg.safTreeLabel, null);
  assert.equal(defaultCfg.folderAccessValid, false);
  assert.equal(defaultCfg.folderAccessRevoked, false);
  assert.equal(defaultCfg.firstTimeSetupPrompted, false);
  assert.equal(defaultCfg.lastOpenedProjectId, null);
  assert.equal(defaultCfg.defaultExportMode, 'dedicated-folder');
  assert.equal(defaultCfg.exportConflictPolicy, 'ask');
  assert.equal(defaultCfg.autoBackupOnBuild, true);

  assert.equal(sanitizeFolderSegment('../Skyreach Relics!!'), 'Skyreach_Relics');
  assert.equal(sanitizeFolderSegment('   '), 'default_item');

  // Assets for two different mods stay isolated under Assets/<safeModId>/
  const modA = parseScopedBlobKey('com.author.mod_a/sword_albedo.png');
  const modB = parseScopedBlobKey('com.author.mod_b/sword_albedo.png');
  assert.equal(modA.projectSegment, 'com.author.mod_a');
  assert.equal(modB.projectSegment, 'com.author.mod_b');
  assert.notEqual(modA.projectSegment, modB.projectSegment);
  assert.equal(modA.assetSegment, 'sword_albedo.png');

  const legacyBlob = parseScopedBlobKey('legacy_texture.png');
  assert.equal(legacyBlob.projectSegment, null);
  assert.equal(legacyBlob.assetSegment, 'legacy_texture.png');

  const backupFolder = formatBackupTimestampFolder('2026-11-26T14:05:00');
  assert.match(backupFolder, /^backup-\d{4}-\d{2}-\d{2}-\d{4}$/);
  assert.equal(backupFolder, 'backup-2026-11-26-1405');
});

test('generateUniqueFilename and generateUniqueExportFilename avoid collisions cleanly', async () => {
  const existing = new Set(['Skyreach-Relics.woamod', 'Skyreach-Relics (2).woamod']);
  const nextExportName = await generateUniqueExportFilename('Skyreach-Relics.woamod', (name) =>
    existing.has(name)
  );
  assert.equal(nextExportName, 'Skyreach-Relics (3).woamod');

  const freshName = await generateUniqueFilename('NewMod.woamod', (name) => existing.has(name));
  assert.equal(freshName, 'NewMod.woamod');
});

test('Android WoaStoragePlugin native SAF dedicated folder methods, atomic temp staging, and revocation tracking exist without extra permissions', () => {
  const rootDir = process.cwd();
  const pluginJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/woa/modcreator/WoaStoragePlugin.java'),
    'utf8'
  );

  assert.match(pluginJava, /World of Adventure Mod Creator/);
  assert.match(pluginJava, /"Projects",\s*"Exports",\s*"Backups",\s*"Assets",\s*"Settings"/);
  assert.match(pluginJava, /PREF_SAF_REVOKED/);
  assert.match(pluginJava, /TEMP_SUFFIX\s*=\s*"\.woatmp"/);
  for (const methodName of [
    'checkDirectoryAccess',
    'ensureAppFolderStructure',
    'readTreeFile',
    'treeEntryExists',
    'deleteTreeEntry',
    'renameTreeEntry',
    'listTreeEntries',
    'openTreeSubfolder',
    'writeFileToTree',
  ]) {
    assert.match(pluginJava, new RegExp(`public\\s+void\\s+${methodName}\\s*\\(`));
  }
});

test('validator separates resolved game version from Mod Creator app version (1.0.0) and rejects 2.x maxGameVersion', async () => {
  const modCurrent = createModProject({
    modId: 'com.test.woa_current',
    name: 'Frontier Current Mod',
    version: '0.2.0',
    author: 'Tester',
    description: 'Validates current game version and schema v2 alignment.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'blank',
  });

  assert.equal(modCurrent.manifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(modCurrent.manifest.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(modCurrent.manifest.maxGameVersion, CURRENT_GAME_VERSION);

  const report = await validateModProject(modCurrent, [modCurrent], 'universal');
  assert.equal(report.errorCount, 0, JSON.stringify(report.issues));
  assert.equal(report.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(report.minSupportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(report.targetGameVersion, CURRENT_GAME_VERSION);
  assert.equal(report.compatibilityRangeDisplay, `${MIN_SUPPORTED_GAME_VERSION} - ${CURRENT_GAME_VERSION}`);
  assert.equal(
    report.compatibilityRangeExpression,
    `>= ${MIN_SUPPORTED_GAME_VERSION} < ${incrementPatchVersion(CURRENT_GAME_VERSION)}`
  );
  assert.equal(report.compatibility?.compatible, true);
  assert.equal(report.modCreatorVersion, '1.0.0');
  assert.equal(report.contentSchemaVersion, 2);
  assert.equal(CURRENT_MOD_CONTENT_SCHEMA_VERSION, 2);
  assert.deepEqual([...SUPPORTED_MOD_CONTENT_SCHEMA_VERSIONS], [1, 2]);

  // Below-minimum version error reports CURRENT_GAME_VERSION (never Mod Creator 1.0.0)
  const lowVerMod = createModProject({
    modId: 'com.test.woa_low',
    name: 'Legacy Low Mod',
    version: '0.1.0',
    author: 'Tester',
    description: 'Verifies below-minimum version error text does not confuse 1.0.0.',
    supportedGameVersion: '1.0.0',
    categories: ['Items'],
    templateId: 'blank',
  });
  const lowReport = await validateModProject(lowVerMod, [lowVerMod], 'universal');
  const verIssue = lowReport.issues.find((i) => i.code === 'UNSUPPORTED_GAME_VERSION');
  assert.ok(verIssue, 'Expected UNSUPPORTED_GAME_VERSION for 1.0.0');
  assert.ok(verIssue.problem.includes(CURRENT_GAME_VERSION));
  assert.doesNotMatch(verIssue.problem, /current.*1\.0\.0/i);

  // maxGameVersion validation: wildcard "2.x" and above-current "2.0.0" rejected; omitted or <= CURRENT_GAME_VERSION accepted
  assert.equal(validateMaxGameVersion(undefined, CURRENT_GAME_VERSION).valid, true);
  assert.equal(validateMaxGameVersion(CURRENT_GAME_VERSION, CURRENT_GAME_VERSION).valid, true);
  assert.equal(validateMaxGameVersion('2.0.0', CURRENT_GAME_VERSION).valid, false);
  assert.equal(validateMaxGameVersion('2.0.0', CURRENT_GAME_VERSION).code, 'above_current');
  assert.equal(validateMaxGameVersion('2.x', CURRENT_GAME_VERSION).valid, false);
  assert.equal(validateMaxGameVersion('1.1.2', CURRENT_GAME_VERSION).valid, false);

  const badMaxMod = createModProject({
    modId: 'com.test.bad_max',
    name: 'Bad Max Cap Mod',
    version: '0.1.0',
    author: 'Tester',
    description: 'Verifies invalid maxGameVersion wildcard is caught by validator.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'blank',
  });
  badMaxMod.manifest.maxGameVersion = '2.x';
  const badMaxReport = await validateModProject(badMaxMod, [badMaxMod], 'universal');
  assert.ok(badMaxReport.issues.some((i) => i.code === 'INVALID_MAX_GAME_VERSION'));
});

test('schemaVersion v1 (backward-compatible) and v2 pass validation while preserving original game version', async () => {
  const v1Zip = new JSZip();
  v1Zip.file(
    'mod.json',
    JSON.stringify({
      $schema: 'woa.mod.v1',
      schemaVersion: 1,
      packageFormatVersion: 1,
      modId: 'com.test.legacy_v1',
      name: 'Legacy V1 Mod',
      version: '1.0.0',
      author: 'LegacyAuthor',
      description: 'Backward compatible schema v1 mod.',
      supportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      categories: ['Items'],
    })
  );
  v1Zip.file(
    'data/registry.json',
    JSON.stringify({
      schemaVersion: 1,
      modId: 'com.test.legacy_v1',
      categories: ['Items'],
      entries: [],
    })
  );

  const v1File = new File([await v1Zip.generateAsync({ type: 'blob' })], 'legacy-v1.woamod');
  const importedV1 = await importModFromFile(v1File);
  // Original project supportedGameVersion is NOT silently overwritten
  assert.equal(importedV1.manifest.supportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(importedV1.manifest.maxGameVersion, undefined);
  assert.equal(importedV1.manifest.packageFormatVersion, 1);

  const v1Validation = await validateModProject(importedV1, [importedV1], 'universal');
  assert.equal(v1Validation.errorCount, 0, JSON.stringify(v1Validation.issues));
  assert.equal(v1Validation.contentSchemaVersion, 1);

  // Unsupported schemaVersion 99 is rejected on import
  const badSchemaZip = new JSZip();
  badSchemaZip.file(
    'mod.json',
    JSON.stringify({
      schemaVersion: 99,
      modId: 'com.test.bad_schema',
      name: 'Unsupported Schema',
      version: '1.0.0',
      supportedGameVersion: CURRENT_GAME_VERSION,
    })
  );
  const badSchemaFile = new File([await badSchemaZip.generateAsync({ type: 'blob' })], 'bad-schema.woamod');
  await assert.rejects(() => importModFromFile(badSchemaFile), /Unsupported mod schemaVersion/i);
});

test('Entities mod with assets/models/clockwork_sentinel.woa3d (v1 & v2) validates, exports, and re-imports cleanly', async () => {
  const sentinelProject = createModProject({
    modId: 'com.test.clockwork_mod',
    name: 'Clockwork Guardians',
    version: '0.1.0',
    author: 'Tester',
    description: 'Includes clockwork_sentinel.woa3d entity model for World of Adventure.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Entities'],
    templateId: 'blank',
  });

  const sentinelAsset = sentinelProject.assets.find(
    (a) => a.path === 'assets/models/clockwork_sentinel.woa3d'
  );
  assert.ok(sentinelAsset, 'Expected clockwork_sentinel.woa3d asset to be scaffolded');

  // Upgrade the .woa3d payload to schema v2 and verify validator + export preserve it without error
  const sentinelNode = sentinelProject.files.find(
    (f) => f.path === 'assets/models/clockwork_sentinel.woa3d'
  );
  assert.ok(sentinelNode?.content);
  const parsedV1 = parseAndValidateWoa3dContent(sentinelNode.content);
  sentinelNode.content = serializeWoa3dAsset({
    $schema: 'woa.asset3d.v2',
    schemaVersion: 2,
    format: 'WOA3D',
    preset: parsedV1.preset,
    modCategory: parsedV1.modCategory,
    pivotMode: parsedV1.pivotMode,
    collision: parsedV1.collision,
    transform: parsedV1.transform,
    material: parsedV1.material,
  });

  const validation = await validateModProject(sentinelProject, [sentinelProject], 'universal');
  assert.equal(validation.errorCount, 0, JSON.stringify(validation.issues));

  const exported = await exportModArchiveBlob(sentinelProject, 'universal', { confirmWarnings: true });
  const exportedZip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
  const sentinelEntry = exportedZip.file('assets/models/clockwork_sentinel.woa3d');
  assert.ok(sentinelEntry, 'Expected exported .woamod to preserve assets/models/clockwork_sentinel.woa3d');
  const exportedWoa3d = parseAndValidateWoa3dContent(await sentinelEntry.async('string'));
  assert.equal(exportedWoa3d.$schema, 'woa.asset3d.v2');
  assert.equal(exportedWoa3d.schemaVersion, 2);

  // Re-import and re-export without scripts/main.ts — registry modelAsset keeps clockwork_sentinel.woa3d intact
  const reimported = await importModFromFile(
    new File([exported.blob], exported.filename, { type: 'application/octet-stream' })
  );
  assert.equal(reimported.manifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(reimported.manifest.maxGameVersion, CURRENT_GAME_VERSION);
  assert.ok(
    reimported.assets.some((a) => a.path === 'assets/models/clockwork_sentinel.woa3d'),
    'Expected re-imported project to retain clockwork_sentinel.woa3d'
  );
  const reValidation = await validateModProject(reimported, [reimported], 'universal');
  assert.equal(reValidation.errorCount, 0, JSON.stringify(reValidation.issues));

  const reExported = await exportModArchiveBlob(reimported, 'universal', { confirmWarnings: true });
  const reExportZip = await JSZip.loadAsync(await reExported.blob.arrayBuffer());
  assert.ok(
    reExportZip.file('assets/models/clockwork_sentinel.woa3d'),
    'Expected re-exported .woamod to retain clockwork_sentinel.woa3d'
  );
});

test('WOA3D category derivation, legacy aliases, invalid category rejection, and content-vs-model cross-validation', async () => {
  // Preset & category derivation never silently coerces clockwork-sentinel or Entities to items
  assert.equal(deriveAssetModCategoryFromContext({ preset: 'clockwork-sentinel' }), 'monsters');
  assert.equal(deriveAssetModCategoryFromContext({ preset: 'relic-sword' }), 'weapons');
  assert.equal(deriveAssetModCategoryFromContext({ preset: 'frontier-crate' }), 'decorations');
  assert.equal(deriveAssetModCategoryFromContext({ preset: 'crystal-obelisk' }), 'buildings');
  assert.equal(deriveAssetModCategoryFromContext({ modCategories: ['Biomes'] }), 'decorations');

  // Legacy category alias mapping for backward compatibility -> canonical lowercase plural
  assert.equal(normalizeAssetModCategory('monster'), 'monsters');
  assert.equal(normalizeAssetModCategory('creature'), 'creatures');
  assert.equal(normalizeAssetModCategory('entity'), 'creatures');
  assert.equal(normalizeAssetModCategory('prop'), 'decorations');
  assert.equal(normalizeAssetModCategory('npc'), 'npcs');
  assert.equal(normalizeAssetModCategory('bogus_category'), null);

  // Unknown modCategory inside .woa3d throws wrong_category error
  assert.throws(
    () =>
      parseAndValidateWoa3dContent(
        JSON.stringify({
          format: 'WOA3D',
          preset: 'clockwork-sentinel',
          modCategory: 'bogus_category',
        })
      ),
    /wrong_category/i
  );

  // Omitted modCategory derives accurately from preset/contentType
  const inferredFromPreset = parseAndValidateWoa3dContent(
    JSON.stringify({ format: 'WOA3D', preset: 'clockwork-sentinel' })
  );
  assert.equal(inferredFromPreset.modCategory, 'monsters');

  const inferredFromAlias = parseAndValidateWoa3dContent(
    JSON.stringify({ format: 'WOA3D', preset: 'beacon-pedestal', modCategory: 'creature' })
  );
  assert.equal(inferredFromAlias.modCategory, 'creatures');

  // Entities mod with clockwork_sentinel.woa3d defaults to monsters + schemaVersion 2
  const entityMod = createModProject({
    modId: 'com.test.sentinel_match',
    name: 'Sentinel Match Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies monsters content + monsters clockwork_sentinel.woa3d passes validation.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Entities'],
    templateId: 'biome-creature',
  });
  const sentinelModel = entityMod.assets.find((a) => a.preset === 'clockwork-sentinel');
  assert.ok(sentinelModel);
  assert.equal(sentinelModel.modCategory, 'monsters');
  const sentinelNode = entityMod.files.find((f) => f.path === sentinelModel.path);
  assert.ok(sentinelNode?.content);
  const parsedSentinel = parseAndValidateWoa3dContent(sentinelNode.content);
  assert.equal(parsedSentinel.modCategory, 'monsters');
  assert.equal(parsedSentinel.schemaVersion, 2);

  // Matching monsters -> monsters .woa3d passes cleanly
  const matchingReport = await validateModProject(entityMod, [entityMod], 'universal');
  assert.equal(matchingReport.errorCount, 0, JSON.stringify(matchingReport.issues));
  assert.equal(APP_VERSION, '1.0.0');

  // Mismatched monster referencing a weapons .woa3d fails with INVALID_ASSET_CATEGORY
  const mismatchedMod = createModProject({
    modId: 'com.test.sentinel_mismatch',
    name: 'Sentinel Mismatch Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies monster referencing weapons model fails validation.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Entities'],
    templateId: 'biome-creature',
  });
  const targetModel = mismatchedMod.assets.find((a) => a.preset === 'clockwork-sentinel')!;
  targetModel.modCategory = 'weapons';
  const targetNode = mismatchedMod.files.find((f) => f.path === targetModel.path)!;
  targetNode.content = serializeWoa3dAsset({ ...targetModel, schemaVersion: 2 });

  const mismatchReport = await validateModProject(mismatchedMod, [mismatchedMod], 'universal');
  assert.ok(
    mismatchReport.issues.some(
      (i) => i.severity === 'error' && i.code === 'INVALID_ASSET_CATEGORY'
    ),
    `Expected INVALID_ASSET_CATEGORY for monsters->weapons model mismatch, got ${JSON.stringify(mismatchReport.issues)}`
  );

  // All built-in mod templates scaffold and validate cleanly with 0 errors for 1.1.25
  for (const templateId of [
    'blank',
    'weapon-pack',
    'quest-npc',
    'building-dungeon',
    'biome-creature',
    'character-mod',
    'npc-mod',
    'quest-mod',
    'item-mod',
    'audio-mod',
    'complete-mod',
  ] as const) {
    const tplProject = createModProject({
      modId: `com.test.tpl_${templateId.replace(/-/g, '_')}`,
      name: `Template ${templateId}`,
      version: '0.1.0',
      author: 'Tester',
      description: `Validates ${templateId} template for 1.1.25.`,
      supportedGameVersion: CURRENT_GAME_VERSION,
      categories: templateId === 'weapon-pack' ? ['Weapons', 'Items'] : ['Items'],
      templateId,
    });
    const tplReport = await validateModProject(tplProject, [tplProject], 'universal');
    assert.equal(
      tplReport.errorCount,
      0,
      `Template ${templateId} failed validation: ${JSON.stringify(tplReport.issues)}`
    );
  }
});

test('World Spawning supports exact decimal/negative coordinates, modes, behaviors, and .woamod round-trip', async () => {
  const project = createModProject({
    modId: 'com.test.worldspawn',
    name: 'World Spawn Test Mod',
    version: '1.2.0',
    author: 'Tester',
    description: 'Verifies exact world spawn coordinates across weapons, NPCs, monsters, items, and buildings.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons', 'Entities', 'Blocks'],
    templateId: 'complete-mod',
  });

  const findModel = (cat: string) =>
    project.assets.find((a) => a.type === '3d-model' && a.modCategory === cat) ??
    project.assets.find((a) => a.type === '3d-model');
  const weaponModel = findModel('weapons');
  const npcModel = findModel('npcs');
  const monsterModel = findModel('monsters');
  const buildingModel = findModel('buildings');
  assert.ok(weaponModel);
  assert.ok(npcModel);
  assert.ok(monsterModel);
  assert.ok(buildingModel);
  const iconRef = 'woa:icons/relic_gem';

  const db = resolveProjectContents(project);

  // 1. Weapon with exact negative & decimal coordinates, rotation, scale + pickup behavior
  const relicWeapon = createDefaultWeapon(
    project.manifest.modId,
    new Set(db.weapons.map((w) => w.id)),
    weaponModel.path,
    iconRef,
    'woa:sfx/weapon_swing'
  );
  relicWeapon.name = 'Stormblade Relic';
  relicWeapon.spawnConfig = {
    enabled: true,
    mode: 'absolute',
    behavior: {
      pickupAvailable: true,
      respawnEnabled: false,
      respawnDelaySeconds: 120,
      visualFloat: true,
      visualRotate: true,
    },
    locations: [
      createDefaultSpawnLocation(0, {
        spawnId: 'stormblade_pedestal_01',
        label: 'Sunken Pedestal',
        enabled: true,
        quantity: 1,
        position: { x: -142.375, y: 19.625, z: -88.125 },
        rotation: { x: 12.5, y: -135.75, z: 3.25 },
        scale: { x: 1.35, y: 1.35, z: 1.35 },
      }),
    ],
  };

  // 2. Inventory-only item without spawnConfig remains completely valid
  const pouchItem = createDefaultItem(
    project.manifest.modId,
    new Set(db.items.map((i) => i.id)),
    iconRef
  );
  pouchItem.name = 'Traveler Ration';

  // 3. Item with world pickup + respawn
  const worldGem = createDefaultItem(
    project.manifest.modId,
    new Set([...db.items.map((i) => i.id), pouchItem.id]),
    iconRef
  );
  worldGem.name = 'Sunstone Shard';
  worldGem.spawnConfig = createDefaultSpawnConfig(
    'item',
    { x: 14.25, y: 3.5, z: -9.75 },
    { x: 0, y: 45, z: 0 },
    { x: 1, y: 1, z: 1 }
  );
  worldGem.spawnConfig.locations[0].spawnId = 'sunstone_pickup_01';
  worldGem.spawnConfig.locations[0].quantity = 3;
  worldGem.spawnConfig.behavior = {
    pickupAvailable: true,
    respawnEnabled: true,
    respawnDelaySeconds: 90,
    visualFloat: false,
    visualRotate: true,
  };

  // 4. NPC with exact spawn position, facing rotation, stationary + uniquePersistent
  const npc = createDefaultNpc(
    project.manifest.modId,
    new Set(db.npcs.map((n) => n.id)),
    npcModel.path
  );
  npc.name = 'Elder Veyra';
  npc.spawnConfig = createDefaultSpawnConfig(
    'npc',
    { x: -24.5, y: 64.0, z: 108.25 },
    { x: 0, y: -90, z: 0 }
  );
  npc.spawnConfig.mode = 'relative_world_spawn';
  npc.spawnConfig.locations[0].spawnId = 'elder_veyra_watchpost';
  npc.spawnConfig.behavior = {
    npcBehavior: 'stationary',
    uniquePersistent: true,
    dialogueAvailable: true,
  };

  // 5. Monster with multiple locations & random_area bounds
  const monster = createDefaultMonster(
    project.manifest.modId,
    new Set(db.monsters.map((m) => m.id)),
    monsterModel.path
  );
  monster.name = 'Ash Stalker';
  monster.spawnConfig = {
    enabled: true,
    mode: 'random_area',
    behavior: {
      maxActiveInstances: 6,
      respawnEnabled: true,
      respawnDelaySeconds: 240,
      groupBehavior: 'pack',
    },
    locations: [
      createDefaultSpawnLocation(0, {
        spawnId: 'ash_stalker_pack_north',
        label: 'North Caldera Pack',
        position: { x: 200, y: 12, z: -150 },
        area: {
          minX: 170,
          maxX: 230,
          minY: 10,
          maxY: 22,
          minZ: -180,
          maxZ: -120,
          minDistance: 8,
          maxInstances: 4,
          deterministicSeedOffset: 42,
        },
      }),
      createDefaultSpawnLocation(1, {
        spawnId: 'ash_stalker_pack_south',
        label: 'South Caldera Pack',
        position: { x: 240, y: 14, z: 95 },
        area: {
          minX: 220,
          maxX: 260,
          minY: 10,
          maxY: 24,
          minZ: 75,
          maxZ: 115,
          minDistance: 6,
          maxInstances: 2,
          deterministicSeedOffset: 7,
        },
      }),
    ],
  };

  // 6. Building placement coordinates & terrain alignment
  const watchtower = createDefaultBuilding(
    project.manifest.modId,
    new Set(db.buildings.map((b) => b.id)),
    buildingModel.path
  );
  watchtower.name = 'Frontier Watchtower';
  watchtower.spawnConfig = createDefaultSpawnConfig(
    'building',
    { x: -300.5, y: 18.25, z: 420.75 },
    { x: 0, y: 180, z: 0 }
  );
  watchtower.spawnConfig.locations[0].spawnId = 'frontier_watchtower_site';
  watchtower.spawnConfig.behavior = {
    terrainAlignment: 'flatten',
    validateCollisionOverlap: true,
    footprintRadius: 5.5,
  };

  const nextDb = {
    ...db,
    items: [...db.items, pouchItem, worldGem],
    weapons: [...db.weapons, relicWeapon],
    npcs: [...db.npcs, npc],
    monsters: [...db.monsters, monster],
    buildings: [...db.buildings, watchtower],
  };
  const updatedProject = syncContentFilesInProject(project, nextDb);

  // Project validation should have zero errors
  const report = await validateModProject(updatedProject, [updatedProject], 'universal');
  assert.equal(report.errorCount, 0, JSON.stringify(report.issues));

  // Export .woamod archive and re-import to verify round-trip precision
  const { blob } = await exportModArchiveBlob(updatedProject, 'universal', {
    confirmWarnings: true,
  });
  const file = new File([await blob.arrayBuffer()], 'world_spawn_test.woamod', {
    type: 'application/zip',
  });
  const imported = await importModFromFile(file);
  const importedDb = resolveProjectContents(imported);

  const importedWeapon = importedDb.weapons.find((w) => w.id === relicWeapon.id);
  assert.ok(importedWeapon?.spawnConfig);
  assert.equal(importedWeapon.spawnConfig.enabled, true);
  assert.equal(importedWeapon.spawnConfig.mode, 'absolute');
  assert.equal(importedWeapon.spawnConfig.locations[0].position.x, -142.375);
  assert.equal(importedWeapon.spawnConfig.locations[0].position.y, 19.625);
  assert.equal(importedWeapon.spawnConfig.locations[0].position.z, -88.125);
  assert.equal(importedWeapon.spawnConfig.locations[0].rotation.y, -135.75);
  assert.deepEqual(importedWeapon.spawnConfig.locations[0].scale, { x: 1.35, y: 1.35, z: 1.35 });
  assert.equal(importedWeapon.spawnConfig.behavior?.visualFloat, true);

  const importedInventoryOnly = importedDb.items.find((i) => i.id === pouchItem.id);
  assert.equal(importedInventoryOnly?.spawnConfig, undefined);

  const importedNpc = importedDb.npcs.find((n) => n.id === npc.id);
  assert.equal(importedNpc?.spawnConfig?.mode, 'relative_world_spawn');
  assert.equal(importedNpc?.spawnConfig?.behavior?.npcBehavior, 'stationary');
  assert.equal(importedNpc?.spawnConfig?.behavior?.uniquePersistent, true);

  const importedMonster = importedDb.monsters.find((m) => m.id === monster.id);
  assert.equal(importedMonster?.spawnConfig?.locations.length, 2);
  assert.equal(importedMonster?.spawnConfig?.locations[0].area?.deterministicSeedOffset, 42);

  const importedTower = importedDb.buildings.find((b) => b.id === watchtower.id);
  assert.equal(importedTower?.spawnConfig?.behavior?.terrainAlignment, 'flatten');
  assert.equal(importedTower?.spawnConfig?.locations[0].position.z, 420.75);

  // Clone preserves spawn config independently with updated spawnIds
  const cloned = cloneSpawnConfig(relicWeapon.spawnConfig);
  assert.ok(cloned);
  assert.notEqual(cloned.locations[0].spawnId, relicWeapon.spawnConfig.locations[0].spawnId);
  assert.equal(cloned.locations[0].position.x, -142.375);
});

test('World Spawning validation catches invalid coordinates, duplicate IDs, bad area bounds, and structure overlaps', async () => {
  const badCfg = createDefaultSpawnConfig('monster', { x: Number.NaN, y: 0, z: 0 });
  badCfg.mode = 'relative_reference';
  badCfg.referenceObjectId = '';
  badCfg.locations[0].scale = { x: 0, y: 1, z: 1 };
  badCfg.locations[0].conditions.minPlayerDistance = 50;
  badCfg.locations[0].conditions.maxPlayerDistance = 10;
  badCfg.locations.push(
    createDefaultSpawnLocation(1, {
      spawnId: badCfg.locations[0].spawnId,
      area: {
        minX: 20,
        maxX: 5,
        minY: 0,
        maxY: 4,
        minZ: 0,
        maxZ: 4,
        minDistance: -1,
        maxInstances: 0,
      },
    })
  );
  const issues = validateContentSpawnConfig(badCfg, 'monster', 'com.test.overlap');
  assert.ok(issues.some((i) => i.field === 'spawnConfig.referenceObjectId'));
  assert.ok(issues.some((i) => i.field === 'spawnConfig.locations.0.position'));
  assert.ok(issues.some((i) => i.field === 'spawnConfig.locations.0.scale'));
  assert.ok(issues.some((i) => i.field === 'spawnConfig.locations.0.conditions.minPlayerDistance'));
  assert.ok(issues.some((i) => i.field === 'spawnConfig.locations.1.spawnId'));

  badCfg.mode = 'random_area';
  const areaIssues = validateContentSpawnConfig(badCfg, 'monster', 'com.test.overlap');
  assert.ok(areaIssues.some((i) => i.field === 'spawnConfig.locations.1.area'));

  const unsupported = createDefaultSpawnConfig('item');
  (unsupported as unknown as { mode: string }).mode = 'telepathic_matrix';
  const modeIssues = validateContentSpawnConfig(unsupported, 'item', 'com.test.overlap');
  assert.ok(modeIssues.some((i) => i.field === 'spawnConfig.mode'));

  // Cross-entry duplicate spawnId + structure overlap warning
  const project = createModProject({
    modId: 'com.test.overlap',
    name: 'Overlap Validation Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies cross-entry duplicate spawnId and structure overlap detection.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Blocks'],
    templateId: 'building-dungeon',
  });
  const modelAsset = project.assets.find((a) => a.type === '3d-model')!;
  const db = resolveProjectContents(project);
  const b1 = createDefaultBuilding(
    project.manifest.modId,
    new Set(db.buildings.map((b) => b.id)),
    modelAsset.path
  );
  b1.name = 'Keep One';
  b1.spawnConfig = createDefaultSpawnConfig('building', { x: 100, y: 0, z: 100 });
  b1.spawnConfig.locations[0].spawnId = 'shared_structure_spawn';
  b1.spawnConfig.behavior = { terrainAlignment: 'conform_terrain', validateCollisionOverlap: true, footprintRadius: 6 };

  const b2 = createDefaultBuilding(
    project.manifest.modId,
    new Set([...db.buildings.map((b) => b.id), b1.id]),
    modelAsset.path
  );
  b2.name = 'Keep Two';
  b2.spawnConfig = createDefaultSpawnConfig('building', { x: 103, y: 0, z: 102 });
  b2.spawnConfig.locations[0].spawnId = 'shared_structure_spawn';
  b2.spawnConfig.behavior = { terrainAlignment: 'conform_terrain', validateCollisionOverlap: true, footprintRadius: 6 };

  const nextDb = { ...db, buildings: [...db.buildings, b1, b2] };
  const synced = syncContentFilesInProject(project, nextDb);
  const report = await validateModProject(synced, [synced], 'universal');

  assert.ok(
    report.issues.some((i) => i.code === 'DUPLICATE_OBJECT_ID' && i.problem.includes('shared_structure_spawn')),
    `Expected duplicate spawnId error, got ${JSON.stringify(report.issues)}`
  );
  assert.ok(
    report.issues.some((i) => i.severity === 'warning' && i.targetType === 'content' && i.problem.includes('overlap')),
    `Expected structure overlap warning, got ${JSON.stringify(report.issues)}`
  );
});

test('Backward compatibility: v1 and v2 .woamod archives without spawnConfig import cleanly', async () => {
  for (const schemaVer of [1, 2] as const) {
    const zip = new JSZip();
    const manifest = {
      $schema: `woa.mod.v${schemaVer}`,
      schemaVersion: schemaVer,
      packageFormatVersion: schemaVer,
      ...(schemaVer >= 2 ? { modApiVersion: 1 } : {}),
      modId: `com.test.legacy_v${schemaVer}`,
      name: `Legacy v${schemaVer} Mod`,
      version: '1.0.0',
      author: 'Tester',
      description: 'Legacy package without spawnConfig.',
      supportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      categories: ['Items'],
      dependencies: [],
    };
    zip.file('mod.json', JSON.stringify(manifest, null, 2));
    zip.file(
      'data/registry.json',
      JSON.stringify({
        schemaVersion: schemaVer,
        modId: manifest.modId,
        categories: ['Items'],
        entries: [
          {
            id: `${manifest.modId}:legacy_potion`,
            kind: 'item',
            name: 'Legacy Potion',
          },
        ],
      })
    );
    zip.file(
      'data/items.json',
      JSON.stringify(
        {
          schemaVersion: schemaVer,
          modId: manifest.modId,
          entries: [
            {
              id: `${manifest.modId}:legacy_potion`,
              name: 'Legacy Potion',
              description: 'No spawnConfig defined.',
              category: 'consumable',
              rarity: 'common',
              stackSize: 10,
              weight: 0.2,
              value: 15,
              icon: 'woa:icons/legacy_potion',
            },
          ],
        },
        null,
        2
      )
    );

    const blob = await zip.generateAsync({ type: 'blob' });
    const file = new File([await blob.arrayBuffer()], `legacy_v${schemaVer}.woamod`, {
      type: 'application/zip',
    });
    const imported = await importModFromFile(file);
    const db = resolveProjectContents(imported);
    assert.equal(db.items.length, 1);
    assert.equal(db.items[0].spawnConfig, undefined);
    const report = await validateModProject(imported, [imported], 'universal');
    assert.equal(report.errorCount, 0, JSON.stringify(report.issues));
  }
});

// ============================================================================
// EVENTS, TRIGGERS, CONDITIONS & REWARDS TESTS
// ============================================================================

test('Event catalogs expose all 40 triggers, 15 conditions, and 20 actions with EN/AR 1:1 parity', () => {
  assert.equal(EVENT_TRIGGER_CATALOG.length, 40);
  assert.equal(EVENT_CONDITION_CATALOG.length, 15);
  assert.equal(EVENT_ACTION_CATALOG.length, 20);

  const enKeys = Object.keys(en).sort();
  const arKeys = Object.keys(ar).sort();
  assert.deepEqual(enKeys, arKeys, 'English and Arabic translation dictionaries must have 1:1 key parity');

  for (const td of EVENT_TRIGGER_CATALOG) {
    assert.ok(`events.trigger.${td.type}` in en, `Missing EN key for trigger ${td.type}`);
    assert.ok(`events.trigger.${td.type}` in ar, `Missing AR key for trigger ${td.type}`);
  }
  for (const cd of EVENT_CONDITION_CATALOG) {
    assert.ok(`events.cond.${cd.field}` in en, `Missing EN key for condition ${cd.field}`);
  }
  for (const ad of EVENT_ACTION_CATALOG) {
    assert.ok(`events.action.${ad.type}` in en, `Missing EN key for action ${ad.type}`);
  }
});

test('Events sandbox simulation: starter sword, NPC dialogue/choice, monster & animal kills, destruction & gathering', () => {
  const modId = 'com.test.events_sim';
  const db = resolveProjectContents(
    createModProject({
      modId,
      name: 'Events Sim Mod',
      version: '1.0.0',
      author: 'Tester',
      description: 'Tests sandbox event engine.',
      supportedGameVersion: CURRENT_GAME_VERSION,
      categories: ['Weapons', 'Items', 'Quests'],
      templateId: 'weapon-pack',
    })
  );

  const weaponId = db.weapons[0]?.id ?? `${modId}:starter_blade`;
  const itemId = db.items[0]?.id ?? `${modId}:med_herb`;

  // 1. Starter Sword (auto-equip on new world)
  const starterEv = createEventFromTemplate('starter_sword', modId, new Set(), db);
  starterEv.actions[0] = {
    ...starterEv.actions[0],
    targetId: weaponId,
    equipAutomatically: true,
  };

  // 2. NPC talk + NPC dialogue choice reward
  const npcTalkEv = createDefaultModEvent(modId, new Set([starterEv.id]), db);
  npcTalkEv.id = `${modId}:npc_greet`;
  npcTalkEv.trigger = { type: 'on_npc_talk', targetMode: 'specific_id', targetId: `${modId}:elder_kael` };
  npcTalkEv.actions = [{ id: 'a_xp', type: 'give_xp', amount: 100 }];

  const choiceEv = createEventFromTemplate('npc_reward', modId, new Set([starterEv.id, npcTalkEv.id]), db);
  choiceEv.id = `${modId}:dialogue_choice_gift`;
  choiceEv.trigger = {
    type: 'on_dialogue_choice_selected',
    targetMode: 'specific_id',
    targetId: `${modId}:elder_dialogue`,
    secondaryTargetId: 'choice_accept_oath',
  };
  choiceEv.conditionGroups = [
    {
      id: 'g1',
      logic: 'and',
      rules: [
        { id: 'r1', field: 'player_level', operator: '>=', value: 2 },
      ],
    },
  ];
  choiceEv.actions = [{ id: 'a_gift', type: 'give_item', targetId: itemId, quantity: 3 }];

  // 3. Monster kill + weapon kill + Animal kill
  const monsterEv = createEventFromTemplate('monster_loot', modId, new Set(), db);
  monsterEv.id = `${modId}:slay_shadow`;
  monsterEv.trigger = { type: 'on_monster_killed', targetMode: 'specific_id', targetId: `${modId}:shadow_beast` };
  monsterEv.actions = [{ id: 'a_gold', type: 'give_currency', amount: 75 }];

  const animalEv = createEventFromTemplate('animal_loot', modId, new Set(), db);
  animalEv.id = `${modId}:hunt_animal`;
  animalEv.actions = [{ id: 'a_hide', type: 'give_item', targetId: 'woa:items/raw_hide', quantity: 2 }];

  // 4. Block broken & Object destroyed & Container destroyed
  const blockEv = createDefaultModEvent(modId, new Set(), db);
  blockEv.id = `${modId}:mine_crate`;
  blockEv.trigger = { type: 'on_block_broken', targetMode: 'specific_id', targetId: 'woa:blocks/stone_crate' };
  blockEv.actions = [{ id: 'a_shard', type: 'give_item', targetId: 'woa:items/relic_shard', quantity: 1 }];

  const objEv = createEventFromTemplate('destruction_reward', modId, new Set(), db);
  objEv.id = `${modId}:smash_barrel`;
  objEv.trigger = { type: 'on_object_destroyed', targetMode: 'specific_id', targetId: 'woa:objects/wooden_barrel' };
  objEv.actions = [{ id: 'a_drop', type: 'drop_reward_in_world', targetId: itemId, quantity: 2, position: { x: 4, y: 1, z: -2 } }];

  const events = [starterEv, npcTalkEv, choiceEv, monsterEv, animalEv, blockEv, objEv];
  let sim = createDefaultEventSimState({ playerLevel: 1 });

  // Fire on_new_world_created -> equips weapon & sends notification
  let res = dispatchSandboxEvent(events, sim, { type: 'on_new_world_created' }, db);
  sim = res.nextState;
  assert.equal(sim.inventory[weaponId], 1);
  assert.equal(sim.equippedWeaponId, weaponId);
  assert.equal(sim.notifications.length, 1);

  // Fire on_new_world_created again in SAME world -> blocked_limit (once_per_player_per_world)
  res = dispatchSandboxEvent(events, sim, { type: 'on_new_world_created' }, db);
  assert.equal(res.outcomes.find((o) => o.eventId === starterEv.id)?.status, 'blocked_limit');

  // Switch to a DIFFERENT worldId -> fires again!
  sim = { ...res.nextState, worldId: 'world_beta' };
  res = dispatchSandboxEvent(events, sim, { type: 'on_new_world_created' }, db);
  sim = res.nextState;
  assert.equal(sim.inventory[weaponId], 2);

  // NPC talk
  res = dispatchSandboxEvent(events, sim, { type: 'on_npc_talk', targetId: `${modId}:elder_kael` }, db);
  sim = res.nextState;
  assert.equal(sim.xp, 100);

  // Dialogue choice when playerLevel is 1 -> blocked_condition
  res = dispatchSandboxEvent(events, sim, {
    type: 'on_dialogue_choice_selected',
    targetId: `${modId}:elder_dialogue`,
    secondaryTargetId: 'choice_accept_oath',
  }, db);
  sim = res.nextState;
  assert.equal(res.outcomes.find((o) => o.eventId === choiceEv.id)?.status, 'blocked_condition');

  // Level up to 3 -> dialogue choice passes!
  sim = { ...sim, playerLevel: 3 };
  res = dispatchSandboxEvent(events, sim, {
    type: 'on_dialogue_choice_selected',
    targetId: `${modId}:elder_dialogue`,
    secondaryTargetId: 'choice_accept_oath',
  }, db);
  sim = res.nextState;
  assert.equal(sim.inventory[itemId], 3);

  // Monster kill, animal kill, block broken, object destroyed
  sim = dispatchSandboxEvent(events, sim, {
    type: 'on_monster_killed',
    targetId: `${modId}:shadow_beast`,
    triggerInstanceId: 'mob_1',
  }, db).nextState;
  assert.equal(sim.currency, 75);

  sim = dispatchSandboxEvent(events, sim, {
    type: 'on_animal_killed',
    targetCategory: 'animal',
    triggerInstanceId: 'boar_1',
  }, db).nextState;
  assert.equal(sim.inventory['woa:items/raw_hide'], 2);

  sim = dispatchSandboxEvent(events, sim, {
    type: 'on_block_broken',
    targetId: 'woa:blocks/stone_crate',
    triggerInstanceId: 'blk_1',
  }, db).nextState;
  assert.equal(sim.inventory['woa:items/relic_shard'], 1);

  sim = dispatchSandboxEvent(events, sim, {
    type: 'on_object_destroyed',
    targetId: 'woa:objects/wooden_barrel',
    triggerInstanceId: 'obj_1',
  }, db).nextState;
  assert.equal(sim.droppedRewards.length, 1);
  assert.equal(sim.droppedRewards[0].quantity, 2);
});

test('Events execution cooldown, scopes, and reset behaviors work accurately', () => {
  const modId = 'com.test.cooldown';
  const cdEv = createDefaultModEvent(modId, new Set());
  cdEv.id = `${modId}:respawn_buff`;
  cdEv.trigger = { type: 'on_player_respawn', targetMode: 'any' };
  cdEv.actions = [{ id: 'a1', type: 'give_currency', amount: 10 }];
  cdEv.execution = {
    scope: 'repeatable_cooldown',
    maxExecutions: null,
    cooldownSeconds: 30,
    persistentState: true,
    resetBehavior: 'on_player_respawn',
  };

  const onceEv = createDefaultModEvent(modId, new Set([cdEv.id]));
  onceEv.id = `${modId}:once_world_flag`;
  onceEv.trigger = { type: 'on_world_loaded', targetMode: 'any' };
  onceEv.actions = [{ id: 'a2', type: 'set_world_flag', targetId: 'initialized', flagValue: true }];
  onceEv.execution = {
    scope: 'once_per_world',
    maxExecutions: 1,
    cooldownSeconds: 0,
    persistentState: true,
    resetBehavior: 'on_world_reset',
  };

  let sim = createDefaultEventSimState({ nowSeconds: 100 });
  sim = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_player_respawn' }).nextState;
  assert.equal(sim.currency, 10);

  // Advance 10s (still within 30s cooldown) -> blocked_cooldown
  sim = { ...sim, nowSeconds: 110 };
  let res = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_player_respawn' });
  assert.equal(res.outcomes[0].status, 'blocked_cooldown');
  assert.equal(res.nextState.currency, 10);

  // Advance 25s (total +35s >= 30s) -> executes again
  sim = { ...res.nextState, nowSeconds: 135 };
  sim = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_player_respawn' }).nextState;
  assert.equal(sim.currency, 20);

  // once_per_world fires once then blocks until world reset
  sim = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_world_loaded' }).nextState;
  assert.equal(sim.worldFlags['initialized'], true);
  res = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_world_loaded' });
  assert.equal(res.outcomes[0].status, 'blocked_limit');

  sim = resetSandboxEventStates([cdEv, onceEv], sim, 'on_world_reset');
  res = dispatchSandboxEvent([cdEv, onceEv], sim, { type: 'on_world_loaded' });
  assert.equal(res.outcomes[0].status, 'executed');
});

test('Events serialize to data/events.json, survive .woamod export/re-import, and stay backward-compatible without data/events.json', async () => {
  const project = createModProject({
    modId: 'com.test.events_pkg',
    name: 'Events Export Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies data/events.json export, localization, and re-import.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons', 'Items'],
    templateId: 'weapon-pack',
  });
  const modId = project.manifest.modId;
  const db = resolveProjectContents(project);

  const ev = createEventFromTemplate('starter_sword', modId, new Set(), db);
  ev.name = 'Starter Blade Blessing';
  ev.description = 'Equips the starter weapon on world creation.';
  ev.translations = {
    name: { en: 'Starter Blade Blessing', ar: 'بركة سيف البداية' },
    description: { en: 'Equips the starter weapon on world creation.', ar: 'يجهز سلاح البداية عند إنشاء العالم.' },
  };
  const nextDb = { ...db, events: [ev] };
  const synced = syncContentFilesInProject(project, nextDb);

  const eventsFile = synced.files.find((f) => f.path === 'data/events.json');
  assert.ok(eventsFile, 'data/events.json must be synced into project files');

  const report = await validateModProject(synced, [synced], 'universal');
  assert.equal(report.errorCount, 0, JSON.stringify(report.issues));

  const { blob: exportedBlob } = await exportModArchiveBlob(synced, 'universal', {
    confirmWarnings: true,
  });
  const zip = await JSZip.loadAsync(await exportedBlob.arrayBuffer());
  const manifestJson = JSON.parse(await zip.file('mod.json')!.async('string'));
  const eventsJson = JSON.parse(await zip.file('data/events.json')!.async('string'));
  const registryJson = JSON.parse(await zip.file('data/registry.json')!.async('string'));
  const enJson = JSON.parse(await zip.file('localization/en.json')!.async('string'));
  const arJson = JSON.parse(await zip.file('localization/ar.json')!.async('string'));

  assert.equal(manifestJson.registries.events, 'data/events.json');
  assert.equal(eventsJson.entries.length, 1);
  assert.equal(eventsJson.entries[0].id, ev.id);
  assert.equal(registryJson.entries.some((e: { id: string }) => e.id === ev.id), false);
  assert.ok(registryJson.contentIndex.some((e: { type: string; id: string }) => e.type === 'events' && e.id === ev.id));
  assert.equal(enJson.strings[`event.starter_sword_grant.name`], 'Starter Blade Blessing');
  assert.equal(arJson.strings[`event.starter_sword_grant.name`], 'بركة سيف البداية');

  // Re-import exported .woamod
  const reimportedFile = new File([await exportedBlob.arrayBuffer()], 'events_export.woamod', {
    type: 'application/zip',
  });
  const reimported = await importModFromFile(reimportedFile);
  const reimportedDb = resolveProjectContents(reimported);
  assert.equal(reimportedDb.events?.length, 1);
  assert.equal(reimportedDb.events?.[0].id, ev.id);
  assert.equal(reimportedDb.events?.[0].trigger.type, 'on_new_world_created');
  assert.equal(reimportedDb.events?.[0].actions[0].equipAutomatically, true);

  // Backward compatibility: .woamod archive without data/events.json imports cleanly with 0 events
  zip.remove('data/events.json');
  const legacyBlob = await zip.generateAsync({ type: 'blob' });
  const legacyFile = new File([await legacyBlob.arrayBuffer()], 'no_events.woamod', {
    type: 'application/zip',
  });
  const legacyProject = await importModFromFile(legacyFile);
  const legacyDb = resolveProjectContents(legacyProject);
  assert.equal(legacyDb.events?.length ?? 0, 0);
});

test('Event validation rejects unsupported multiplayer_authority, script injection, invalid params, circular loops, and undeclared deps, and remaps IDs cleanly', async () => {
  const modId = 'com.test.ev_val';
  const baseEv = createDefaultModEvent(modId, new Set());

  // Unsupported condition, negative qty, cooldown <= 0 with repeatable_cooldown, script injection
  const badEv = {
    ...baseEv,
    id: `${modId}:bad_ev`,
    name: '<script>alert(1)</script>',
    conditionGroups: [
      {
        id: 'g1',
        logic: 'and' as const,
        rules: [
          { id: 'r1', field: 'multiplayer_authority' as const, operator: '==' as const, value: 'server' },
        ],
      },
    ],
    actions: [{ id: 'a1', type: 'give_item' as const, targetId: `${modId}:missing_item`, quantity: 0 }],
    execution: {
      scope: 'repeatable_cooldown' as const,
      maxExecutions: 0,
      cooldownSeconds: 0,
      persistentState: false,
      resetBehavior: 'never' as const,
    },
  };

  const evIssues = validateModEventConfig(badEv, modId);
  assert.ok(evIssues.some((i) => i.field === 'security'));
  assert.ok(evIssues.some((i) => i.field.includes('conditionGroups.0.rules.0.field')));
  assert.ok(evIssues.some((i) => i.field === 'actions.0.quantity'));
  assert.ok(evIssues.some((i) => i.field === 'execution.cooldownSeconds'));
  assert.ok(evIssues.some((i) => i.field === 'execution.maxExecutions'));

  // Sandbox dispatch cleanly rejects multiplayer_authority without faking support
  const simRes = dispatchSandboxEvent([badEv], createDefaultEventSimState(), {
    type: badEv.trigger.type,
  });
  assert.equal(simRes.outcomes[0].status, 'rejected_unsupported');

  // Circular event chain detection (EvA -> EvB -> EvA)
  const evA = createDefaultModEvent(modId, new Set());
  evA.id = `${modId}:loop_a`;
  evA.trigger = { type: 'on_quest_started', targetMode: 'specific_id', targetId: `${modId}:q1` };
  evA.actions = [{ id: 'a1', type: 'complete_quest', targetId: `${modId}:q1` }];
  evA.execution.scope = 'repeatable';
  evA.execution.maxExecutions = null;

  const evB = createDefaultModEvent(modId, new Set([evA.id]));
  evB.id = `${modId}:loop_b`;
  evB.trigger = { type: 'on_quest_completed', targetMode: 'specific_id', targetId: `${modId}:q1` };
  evB.actions = [{ id: 'a2', type: 'start_quest', targetId: `${modId}:q1` }];
  evB.execution.scope = 'repeatable';
  evB.execution.maxExecutions = null;

  const cycles = detectEventChainCycles([evA, evB]);
  assert.ok(cycles.length >= 1, 'Expected circular event chain A -> B -> A');

  // Project validator catches CIRCULAR_EVENT_CHAIN, UNDECLARED_DEPENDENCY, and SCRIPT_INJECTION
  const proj = createModProject({
    modId,
    name: 'Event Validation Project',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies event project validation rules.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'weapon-pack',
  });
  const db = resolveProjectContents(proj);
  const crossModEv = createDefaultModEvent(modId, new Set());
  crossModEv.id = `${modId}:cross_ref`;
  crossModEv.trigger = { type: 'on_new_world_created', targetMode: 'any' };
  crossModEv.actions = [{ id: 'a3', type: 'give_item', targetId: 'com.other.mod:emerald_gem', quantity: 1 }];

  const synced = syncContentFilesInProject(proj, { ...db, events: [badEv, evA, evB, crossModEv] });
  const projReport = await validateModProject(synced, [synced], 'universal');
  assert.ok(projReport.issues.some((i) => i.code === 'CIRCULAR_EVENT_CHAIN'));
  assert.ok(projReport.issues.some((i) => i.code === 'EVENT_SCRIPT_INJECTION'));
  assert.ok(projReport.issues.some((i) => i.code === 'UNDECLARED_DEPENDENCY' && i.problem.includes('com.other.mod')));

  // Remap IDs on rename/duplicate
  const remapped = remapEventContentIds(
    {
      ...evA,
      actions: [
        ...evA.actions,
        {
          id: 'b1',
          type: 'give_multiple_items',
          bundleItems: [{ id: 'bi1', itemId: `${modId}:ruby`, quantity: 2 }],
        },
      ],
    },
    `${modId}:`,
    'com.test.renamed:'
  );
  assert.equal(remapped.id, 'com.test.renamed:loop_a');
  assert.equal(remapped.trigger.targetId, 'com.test.renamed:q1');
  assert.equal(remapped.actions[0].targetId, 'com.test.renamed:q1');
  assert.equal(remapped.actions[1].bundleItems?.[0].itemId, 'com.test.renamed:ruby');
});

// ============================================================================
// WORLD SPAWN EXPORT SERIALIZATION & ARCHIVE DIAGNOSTICS TESTS
// ============================================================================

test('E2E Single Custom Weapon Mod: spawnConfig persists through save/reload, compiles to data/spawns.json, survives re-import, and passes archive diagnostics', async () => {
  const baseProject = createModProject({
    modId: 'com.test.sword_spawn_e2e',
    name: 'E2E Custom Sword Spawn Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies single custom sword with world spawn config exports cleanly into data/spawns.json.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons'],
    templateId: 'weapon-pack',
  });
  const modId = baseProject.manifest.modId;
  const initialDb = resolveProjectContents(baseProject);

  const modelAsset =
    baseProject.assets.find((a) => a.type === '3d-model' && a.modCategory === 'weapons') ??
    baseProject.assets.find((a) => a.type === '3d-model');
  assert.ok(modelAsset, 'Weapon pack should include a 3D model asset');

  const customSword = createDefaultWeapon(
    modId,
    new Set(),
    modelAsset.path,
    'woa:icons/iron_sword',
    'woa:sfx/weapon_swing'
  );
  customSword.id = `${modId}:sunfire_blade`;
  customSword.name = 'Sunfire Blade';
  customSword.spawnConfig = {
    enabled: true,
    mode: 'absolute',
    referenceObjectId: '',
    locations: [
      createDefaultSpawnLocation(0, {
        spawnId: 'sunfire_altar_pedestal',
        label: 'Sunfire Altar',
        enabled: true,
        position: { x: 124.5, y: 18.25, z: -42.75 },
        rotation: { x: 0, y: 135, z: 0 },
        scale: { x: 1.25, y: 1.25, z: 1.25 },
        quantity: 1,
        conditions: {
          onNewWorld: true,
          onWorldLoadIfUnspawned: true,
          onChunkLoad: true,
          onPlayerEnterArea: false,
          enterAreaRadius: 24,
          biomes: ['desert', 'sun_ruins'],
          timeOfDay: 'day',
          weather: 'clear',
          requiredQuestId: '',
          worldCondition: '',
          preventDuplicateOnChunkReload: true,
        },
      }),
    ],
    behavior: {
      respawnEnabled: false,
      respawnDelaySeconds: 120,
      maxActiveInstances: 1,
      pickupAvailable: true,
      visualFloat: true,
      visualRotate: false,
    },
  };

  // No events configured (pure world spawn configuration)
  const editedDb = {
    ...initialDb,
    items: [],
    weapons: [customSword],
    spawns: [],
    events: [],
  };

  const syncedProject = syncContentFilesInProject(baseProject, editedDb);

  // Check synced project data/spawns.json before even running export
  const syncedSpawnsNode = syncedProject.files.find((f) => f.path === 'data/spawns.json');
  assert.ok(syncedSpawnsNode?.content, 'Synced project must contain data/spawns.json');
  const syncedSpawnsJson = JSON.parse(syncedSpawnsNode.content);
  assert.equal(syncedSpawnsJson.entries.length, 1);
  assert.equal(syncedSpawnsJson.worldSpawnCount, 1);

  // Simulate indexedDB save/reload (full JSON clone without shared refs, drop contents cache)
  const serializedProject = JSON.parse(JSON.stringify(syncedProject)) as typeof syncedProject;
  delete (serializedProject as { contents?: unknown }).contents;
  const reloadedProject = syncContentFilesInProject(
    serializedProject,
    resolveProjectContents(serializedProject)
  );

  // Export .woamod
  const { blob, report } = await exportModArchiveBlob(reloadedProject, 'universal', {
    confirmWarnings: true,
  });
  assert.equal(report.success, true);
  assert.ok(report.spawnDiagnostics, 'BuildReport must include post-export spawnDiagnostics');
  assert.equal(report.spawnDiagnostics.valid, true);
  assert.equal(report.spawnDiagnostics.totalRules, 1);
  assert.equal(report.spawnDiagnostics.spawnsJsonRuleCount, 1);
  assert.equal(report.spawnDiagnostics.inlineEntityRuleCount, 1);
  assert.equal(
    report.spawnDiagnostics.summaryAr,
    'يحتوي هذا المود على 1 قاعدة ظهور مخصصة في العالم.'
  );
  assert.notEqual(
    report.spawnDiagnostics.summaryAr,
    'لا يحتوي هذا المود على قواعد ظهور مخصصة في العالم.'
  );

  // Inspect actual zip payload
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const modJson = JSON.parse(await zip.file('mod.json')!.async('string'));
  const spawnsJson = JSON.parse(await zip.file('data/spawns.json')!.async('string'));
  const weaponsJson = JSON.parse(await zip.file('data/weapons.json')!.async('string'));

  assert.equal(modJson.stats.worldSpawnRuleCount, 1);
  assert.equal(modJson.stats.totalSpawnRuleCount, 1);
  assert.equal(spawnsJson.worldSpawnCount, 1);
  assert.equal(spawnsJson.worldSpawns.length, 1);
  assert.equal(spawnsJson.entries.length, 1);
  assert.equal(spawnsJson.entries[0].spawnId, 'sunfire_altar_pedestal');
  assert.equal(spawnsJson.entries[0].contentId, `${modId}:sunfire_blade`);
  assert.deepEqual(spawnsJson.entries[0].position, { x: 124.5, y: 18.25, z: -42.75 });
  assert.deepEqual(spawnsJson.entries[0].rotation, { x: 0, y: 135, z: 0 });
  assert.deepEqual(spawnsJson.entries[0].scale, { x: 1.25, y: 1.25, z: 1.25 });
  assert.equal(spawnsJson.entries[0].quantity, 1);
  assert.deepEqual(spawnsJson.entries[0].conditions.biomes, ['desert', 'sun_ruins']);
  assert.equal(spawnsJson.entries[0].conditions.timeOfDay, 'day');
  assert.equal(spawnsJson.entries[0].conditions.weather, 'clear');

  assert.equal(weaponsJson.entries[0].spawnConfig.enabled, true);
  assert.deepEqual(
    weaponsJson.entries[0].spawnConfig.locations[0].position,
    { x: 124.5, y: 18.25, z: -42.75 }
  );

  // Direct archive verifier
  const verifiedDiag = await verifyExportedWoamodArchive(blob, reloadedProject);
  assert.equal(verifiedDiag.totalRules, 1);
  assert.equal(verifiedDiag.valid, true);

  // Re-import .woamod -> verify round-trip does NOT duplicate spawnConfig into contents.spawns
  const reimportedFile = new File([await blob.arrayBuffer()], 'e2e_sword_spawn.woamod', {
    type: 'application/zip',
  });
  const reimportedProject = await importModFromFile(reimportedFile);
  const reimportedDb = resolveProjectContents(reimportedProject);
  assert.equal(reimportedDb.spawns.length, 0, 'Compiled world spawn rules must not duplicate into standalone spawns');
  assert.equal(reimportedDb.weapons.length, 1);
  assert.equal(reimportedDb.weapons[0].spawnConfig?.enabled, true);
  assert.equal(reimportedDb.weapons[0].spawnConfig?.locations[0].spawnId, 'sunfire_altar_pedestal');
  assert.deepEqual(reimportedDb.weapons[0].spawnConfig?.locations[0].position, {
    x: 124.5,
    y: 18.25,
    z: -42.75,
  });
});

test('Archive spawn diagnostics detect empty data/spawns.json, invalid coords/quantity, duplicate spawnId, and missing target entities', async () => {
  const baseProject = createModProject({
    modId: 'com.test.broken_spawn_diag',
    name: 'Broken Spawn Diag Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies archive diagnostics catch broken or empty spawn payloads.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons'],
    templateId: 'weapon-pack',
  });
  const modId = baseProject.manifest.modId;
  const db = resolveProjectContents(baseProject);
  const wpn = db.weapons[0];
  assert.ok(wpn);
  wpn.spawnConfig = {
    ...createDefaultSpawnConfig('weapon'),
    enabled: true,
  };
  wpn.spawnConfig.locations[0].spawnId = 'altar_bad_check';
  const synced = syncContentFilesInProject(baseProject, { ...db, weapons: [wpn] });
  const { blob } = await exportModArchiveBlob(synced, 'universal', { confirmWarnings: true });

  // Case A: Simulate the historical bug — data/spawns.json stripped to entries: []
  const brokenEmptyZip = await JSZip.loadAsync(await blob.arrayBuffer());
  brokenEmptyZip.file(
    'data/spawns.json',
    JSON.stringify({
      $schema: 'woa.content.v1',
      schemaVersion: 2,
      modId,
      contentType: 'spawn',
      entries: [],
    })
  );
  const emptyDiag = await diagnoseWoamodSpawnArchive(brokenEmptyZip, synced);
  assert.equal(emptyDiag.valid, false);
  assert.equal(emptyDiag.totalRules, 0);
  assert.equal(emptyDiag.spawnsJsonRuleCount, 0);
  assert.equal(emptyDiag.inlineEntityRuleCount, 1);
  assert.equal(emptyDiag.summaryAr, 'لا يحتوي هذا المود على قواعد ظهور مخصصة في العالم.');
  assert.ok(emptyDiag.errors.some((e) => e.includes('not serialized into data/spawns.json')));
  await assert.rejects(() => verifyExportedWoamodArchive(brokenEmptyZip, synced));

  // Case B: Invalid quantity (0), duplicate spawnId, and missing contentId inside data/spawns.json
  const corruptedZip = await JSZip.loadAsync(await blob.arrayBuffer());
  corruptedZip.file(
    'data/spawns.json',
    JSON.stringify({
      $schema: 'woa.content.v1',
      schemaVersion: 2,
      modId,
      contentType: 'spawn',
      entries: [
        {
          id: `${modId}:dup_rule`,
          spawnId: 'dup_rule',
          ruleSource: 'content_spawn_config',
          contentId: wpn.id,
          contentType: 'weapon',
          enabled: true,
          position: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          quantity: 0,
        },
        {
          id: `${modId}:dup_rule_2`,
          spawnId: 'dup_rule',
          ruleSource: 'content_spawn_config',
          contentId: `${modId}:ghost_missing_entity`,
          contentType: 'weapon',
          enabled: true,
          position: { x: 'bad', y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 0, y: 1, z: 1 },
          quantity: 1,
        },
      ],
    })
  );
  const corruptDiag = await diagnoseWoamodSpawnArchive(corruptedZip);
  assert.equal(corruptDiag.valid, false);
  assert.ok(corruptDiag.errors.some((e) => e.includes('invalid quantity')));
  assert.ok(corruptDiag.errors.some((e) => e.includes('Duplicate spawnId')));
  assert.ok(corruptDiag.errors.some((e) => e.includes('missing packaged contentId')));
  assert.ok(corruptDiag.errors.some((e) => e.includes('non-finite coordinates')));
  assert.ok(corruptDiag.errors.some((e) => e.includes('invalid scale')));
});

test('Multi-entity generic world spawn export covers all supported types and excludes disabled configs from active rules while keeping entity data', async () => {
  const baseProject = createModProject({
    modId: 'com.test.multi_spawn_types',
    name: 'Multi Spawn Types Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies generic world spawn compilation across item, weapon, armor, npc, monster, building, world_object.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items', 'Weapons', 'Entities', 'Blocks'],
    templateId: 'complete-mod',
  });
  const modId = baseProject.manifest.modId;
  const db = resolveProjectContents(baseProject);

  const findModel = (cat: string, builtInFallback = 'woa:models/props/crate.glb') =>
    baseProject.assets.find((a) => a.type === '3d-model' && a.modCategory === cat)?.path ??
    builtInFallback;

  const makeSpawn = (
    kind: 'item' | 'weapon' | 'armor' | 'npc' | 'monster' | 'building' | 'world_object',
    spawnId: string,
    x: number,
    enabled = true
  ) => {
    const cfg = createDefaultSpawnConfig(kind, { x, y: 2, z: -x });
    cfg.enabled = enabled;
    cfg.locations[0].spawnId = spawnId;
    return cfg;
  };

  const item = createDefaultItem(modId, new Set(), 'woa:icons/relic_gem');
  item.spawnConfig = makeSpawn('item', 'spawn_item_active', 10, true);

  const weapon = createDefaultWeapon(
    modId,
    new Set(),
    findModel('weapons'),
    'woa:icons/relic_gem',
    'woa:sfx/weapon_swing'
  );
  weapon.spawnConfig = makeSpawn('weapon', 'spawn_weapon_active', 20, true);

  const armor = createDefaultArmor(
    modId,
    new Set(),
    findModel('armor'),
    'woa:icons/relic_gem'
  );
  armor.spawnConfig = makeSpawn('armor', 'spawn_armor_disabled', 30, false); // disabled -> should stay on armor, not compile to active spawns

  const npc = createDefaultNpc(modId, new Set(), findModel('npcs'));
  npc.spawnConfig = makeSpawn('npc', 'spawn_npc_active', 40, true);

  const monster = createDefaultMonster(modId, new Set(), findModel('monsters'));
  monster.spawnConfig = makeSpawn('monster', 'spawn_monster_active', 50, true);

  const building = createDefaultBuilding(modId, new Set(), findModel('buildings'));
  building.spawnConfig = makeSpawn('building', 'spawn_building_active', 60, true);

  const worldObject = createDefaultWorldObject(modId, new Set(), findModel('decorations'));
  worldObject.spawnConfig = makeSpawn('world_object', 'spawn_wobj_active', 70, true);

  const nextDb = {
    ...db,
    items: [item],
    weapons: [weapon],
    armor: [armor],
    npcs: [npc],
    monsters: [monster],
    buildings: [building],
    worldObjects: [worldObject],
    spawns: [],
  };

  const synced = syncContentFilesInProject(baseProject, nextDb);
  const valReport = await validateModProject(synced, [synced], 'universal');
  assert.equal(valReport.errorCount, 0, JSON.stringify(valReport.issues));

  const { blob, report } = await exportModArchiveBlob(synced, 'universal', {
    confirmWarnings: true,
  });
  assert.equal(report.success, true);
  assert.equal(report.spawnDiagnostics?.valid, true);
  // 6 active rules (item, weapon, npc, monster, building, world_object); armor is disabled
  assert.equal(report.spawnDiagnostics?.totalRules, 6);
  assert.equal(
    report.spawnDiagnostics?.summaryAr,
    'يحتوي هذا المود على 6 قواعد ظهور مخصصة في العالم.'
  );

  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const spawnsJson = JSON.parse(await zip.file('data/spawns.json')!.async('string'));
  const armorJson = JSON.parse(await zip.file('data/armor.json')!.async('string'));
  assert.equal(spawnsJson.entries.length, 6);
  assert.equal(spawnsJson.worldSpawnCount, 6);
  assert.equal(armorJson.entries[0].spawnConfig.enabled, false);
  assert.equal(
    armorJson.entries[0].spawnConfig.locations[0].spawnId,
    'spawn_armor_disabled'
  );
});

// ============================================================================
// LOSSLESS MOD DATA, ASSET PRESERVATION & FINAL ACCEPTANCE SUITE
// ============================================================================

function makeMinimalValidPngBuffer(): ArrayBuffer {
  // Valid 1x1 RGBA PNG
  const bytes = Uint8Array.from([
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
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function makeMinimalValidWavBuffer(): ArrayBuffer {
  // Valid 44-byte PCM WAV header + 4 silent bytes
  const buf = new ArrayBuffer(48);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 40, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt 
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 44100, true);
  view.setUint32(28, 88200, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, 4, true);
  return buf;
}

test('Backward v1 fallback and forward-compatible extensions/sceneState round-trip without prototype pollution', async () => {
  const baseProject = createModProject({
    modId: 'com.test.lossless_compat',
    name: 'Lossless Compat Mod',
    version: '1.2.0',
    author: 'Tester',
    description: 'Verifies backward v1 fallback and forward extensions preservation.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons'],
    templateId: 'weapon-pack',
  });
  const modId = baseProject.manifest.modId;
  const db = resolveProjectContents(baseProject);
  const weapon = db.weapons[0];
  assert.ok(weapon);

  // Attach future unknown fields across manifest, entity, spawnConfig, and .woa3d asset
  baseProject.manifest.extensions = {
    futureRuntimeFlag: true,
    customLoadHints: { tier: 3, zoneTags: ['sky', 'ruin'] },
  };
  weapon.extensions = {
    futureWeaponEffect: { elementalType: 'solar', intensity: 2.5 },
  };
  weapon.spawnConfig = {
    ...createDefaultSpawnConfig('weapon'),
    enabled: true,
    extensions: { futureSpawnBehavior: 'pedestal_glow' },
  };
  weapon.spawnConfig.locations[0].extensions = { pedestalStyle: 'obsidian' };
  weapon.spawnConfig.locations[0].conditions.extensions = { moonPhase: 'full' };

  const modelAsset = baseProject.assets.find((a) => a.path === weapon.model);
  assert.ok(modelAsset);
  modelAsset.sceneState = {
    revision: 2,
    deletedNodeIds: [],
    nodeSnapshots: {},
    customGroups: [],
    duplicatedNodes: [
      {
        id: 'dup_1',
        sourceNodeId: 'mesh_0',
        parentId: null,
        name: 'Shadow Blade',
        transform: {
          position: { x: 1, y: 0, z: 0 },
          rotation: { x: 0, y: 45, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        visible: true,
        locked: false,
        collection: 'HeroWeapons',
      },
    ],
  };
  modelAsset.locked = true;
  modelAsset.collection = 'HeroWeapons';
  modelAsset.extensions = { futureShaderHint: 'anisotropic_gold' };

  const synced = syncContentFilesInProject(baseProject, { ...db, weapons: [weapon] });
  const { blob } = await exportModArchiveBlob(synced, 'universal', { confirmWarnings: true });

  // Verify v2 round-trip preserves all extensions, sceneState, locked, collection
  const v2Imported = await importModFromFile(
    new File([await blob.arrayBuffer()], 'compat_v2.woamod', { type: 'application/zip' })
  );
  assert.deepEqual(v2Imported.manifest.extensions, baseProject.manifest.extensions);
  const v2Db = resolveProjectContents(v2Imported);
  assert.deepEqual(v2Db.weapons[0].extensions, weapon.extensions);
  assert.deepEqual(v2Db.weapons[0].spawnConfig?.extensions, weapon.spawnConfig.extensions);
  assert.deepEqual(
    v2Db.weapons[0].spawnConfig?.locations[0].extensions,
    weapon.spawnConfig.locations[0].extensions
  );
  assert.deepEqual(
    v2Db.weapons[0].spawnConfig?.locations[0].conditions.extensions,
    weapon.spawnConfig.locations[0].conditions.extensions
  );
  const v2Model = v2Imported.assets.find((a) => a.path === weapon.model);
  assert.ok(v2Model);
  assert.deepEqual(v2Model.sceneState, modelAsset.sceneState);
  assert.equal(v2Model.locked, true);
  assert.equal(v2Model.collection, 'HeroWeapons');
  assert.deepEqual(v2Model.extensions, modelAsset.extensions);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  // Strip data/assets.json & downgrade mod.json to packageFormatVersion: 1 (simulate legacy v1 archive)
  const v1Zip = await JSZip.loadAsync(await blob.arrayBuffer());
  v1Zip.remove('data/assets.json');
  const legacyModJson = JSON.parse(await v1Zip.file('mod.json')!.async('string'));
  legacyModJson.packageFormatVersion = 1;
  legacyModJson.schemaVersion = 1;
  delete legacyModJson.registries.assets;
  v1Zip.file('mod.json', JSON.stringify(legacyModJson, null, 2));

  const legacyPkgDiag = await diagnoseWoamodPackage(v1Zip);
  assert.equal(legacyPkgDiag.valid, true);
  assert.equal(legacyPkgDiag.assetCounts.hasAssetManifest, false);
  assert.ok(legacyPkgDiag.warnings.some((w) => w.includes('data/assets.json')));

  const legacyBlob = await v1Zip.generateAsync({ type: 'blob' });
  const v1Imported = await importModFromFile(
    new File([await legacyBlob.arrayBuffer()], 'legacy_v1.woamod', { type: 'application/zip' })
  );
  const v1Db = resolveProjectContents(v1Imported);
  assert.equal(v1Db.weapons.length, 1);
  assert.equal(v1Db.weapons[0].id, `${modId}:${weapon.id.split(':')[1]}`);
  assert.ok(v1Imported.assets.some((a) => a.path === weapon.model));
});

test('Validation blocks OS paths in customProperties, extensions, and catches broken prefab nodes[].modelPath', async () => {
  const baseProject = createModProject({
    modId: 'com.test.custom_props_val',
    name: 'Custom Props Validation Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies validation catches OS paths and broken prefab refs.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'complete-mod',
  });
  const modId = baseProject.manifest.modId;
  const db = resolveProjectContents(baseProject);
  const item = db.items[0];
  assert.ok(item);

  // Valid + invalid customProperties & extension
  item.customProperties = {
    fire_affinity: 42,
    is_mythic: true,
    lore_tag: 'ancient_relic',
    leaked_os_path: 'C:\\Users\\Dev\\secret.glb',
  };
  item.extensions = {
    nestedBadRef: 'file:///Users/dev/icon.png',
  };

  const brokenPrefab = createDefaultPrefab(modId, new Set());
  brokenPrefab.nodes = [
    {
      id: 'pnode_missing',
      name: 'Missing Mesh Node',
      parentId: null,
      type: 'Mesh',
      modelPath: 'assets/models/does_not_exist_prefab.woa3d',
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
      properties: {
        color: '#ffffff',
      },
    },
  ];

  const brokenProject = syncContentFilesInProject(baseProject, {
    ...db,
    items: [item],
    prefabs: [brokenPrefab],
  });
  const badReport = await validateModProject(brokenProject, [brokenProject], 'universal');
  assert.ok(
    badReport.issues.some((i) => i.severity === 'error' && i.property.includes('leaked_os_path')),
    'Should reject Windows/OS path inside customProperties'
  );
  assert.ok(
    badReport.issues.some(
      (i) => i.severity === 'error' && i.code === 'EXTERNAL_ASSET_REFERENCE' && i.property.includes('nestedBadRef')
    ),
    'Should reject file:// URL inside extensions'
  );
  assert.ok(
    badReport.issues.some(
      (i) => i.severity === 'error' && i.code === 'BROKEN_ASSET_REFERENCE' && i.property === 'nodes[0].modelPath'
    ),
    'Should detect missing prefab node modelPath'
  );

  // Clean project & verify valid customProperties survive export/import cleanly
  item.customProperties = {
    fire_affinity: 42,
    is_mythic: true,
    lore_tag: 'ancient_relic',
  };
  delete item.extensions;
  const cleanProject = syncContentFilesInProject(baseProject, {
    ...db,
    items: [item],
    prefabs: [],
  });
  const cleanReport = await validateModProject(cleanProject, [cleanProject], 'universal');
  assert.equal(cleanReport.errorCount, 0, JSON.stringify(cleanReport.issues));

  const { blob, report } = await exportModArchiveBlob(cleanProject, 'universal', {
    confirmWarnings: true,
  });
  assert.equal(report.success, true);
  assert.ok((report.packageDiagnostics?.contentCounts.customPropertiesCount ?? 0) >= 3);

  const reimported = await importModFromFile(
    new File([await blob.arrayBuffer()], 'custom_props.woamod', { type: 'application/zip' })
  );
  const reimportedDb = resolveProjectContents(reimported);
  assert.deepEqual(reimportedDb.items[0].customProperties, {
    fire_affinity: 42,
    is_mythic: true,
    lore_tag: 'ancient_relic',
  });
});

test('SHA-256 tamper detection flags modified binary asset bytes with same byte length', async () => {
  const baseProject = createModProject({
    modId: 'com.test.sha_tamper',
    name: 'SHA Tamper Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies SHA-256 integrity checks catch tampered asset bytes.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'complete-mod',
  });
  const modId = baseProject.manifest.modId;
  const pngFile = new File([makeMinimalValidPngBuffer()], 'relic_icon.png', { type: 'image/png' });
  const importedAsset = await importLocalAssetFile(
    baseProject.id,
    pngFile,
    baseProject.assets.map((a) => a.path)
  );
  baseProject.assets.push(importedAsset.asset);
  baseProject.files.push(importedAsset.fileNode);

  const db = resolveProjectContents(baseProject);
  const item = db.items[0];
  item.icon = importedAsset.asset.path;
  const synced = syncContentFilesInProject(baseProject, { ...db, items: [item] });
  const { blob } = await exportModArchiveBlob(synced, 'universal', { confirmWarnings: true });

  // Flip 1 byte in the packaged PNG while preserving exact byte length
  const tamperedZip = await JSZip.loadAsync(await blob.arrayBuffer());
  const origBytes = await tamperedZip.file(importedAsset.asset.path)!.async('uint8array');
  const modifiedBytes = new Uint8Array(origBytes);
  modifiedBytes[modifiedBytes.length - 1] ^= 0xff;
  tamperedZip.file(importedAsset.asset.path, modifiedBytes);

  const diag = await diagnoseWoamodPackage(tamperedZip);
  assert.equal(diag.valid, false);
  assert.equal(diag.assetCounts.hashMismatches, 1);
  assert.ok(diag.errors.some((e) => e.includes('SHA-256 checksum mismatch')));

  const tamperedBlob = await tamperedZip.generateAsync({ type: 'blob' });
  await assert.rejects(
    () =>
      importModFromFile(
        new File([tamperedBlob], `${modId}.woamod`, { type: 'application/zip' })
      ),
    /SHA-256 mismatch/
  );
});

test('FINAL ACCEPTANCE TEST MOD: Full Save -> Reload -> Export -> Inspect -> Import -> Deep Equality across weapon, item, npc, 3d model, texture, icon, sound, spawn, event, dialogue, reward, condition, and custom property', async () => {
  const baseProject = createModProject({
    modId: 'com.acceptance.solaris_chronicle',
    name: 'Solaris Chronicle Acceptance Mod',
    version: '2.1.0',
    author: 'QA Engineer',
    description: 'End-to-end acceptance package containing all content, asset, spawn, dialogue, event, and custom property systems.',
    supportedGameVersion: CURRENT_GAME_VERSION,
    categories: ['Weapons', 'Items', 'Quests', 'Entities'],
    templateId: 'complete-mod',
  });
  const modId = baseProject.manifest.modId;
  const existingPaths = baseProject.assets.map((a) => a.path);

  // 1. Real Texture (.png), Icon (.png), and Sound (.wav) assets persisted via blob store
  const textureImport = await importLocalAssetFile(
    baseProject.id,
    new File([makeMinimalValidPngBuffer()], 'solaris_blade_albedo.png', { type: 'image/png' }),
    existingPaths
  );
  existingPaths.push(textureImport.asset.path);

  const iconImport = await importLocalAssetFile(
    baseProject.id,
    new File([makeMinimalValidPngBuffer()], 'solaris_blade_icon.png', { type: 'image/png' }),
    existingPaths
  );
  existingPaths.push(iconImport.asset.path);

  const soundImport = await importLocalAssetFile(
    baseProject.id,
    new File([makeMinimalValidWavBuffer()], 'solaris_slash.wav', { type: 'audio/wav' }),
    existingPaths
  );
  existingPaths.push(soundImport.asset.path);

  baseProject.assets.push(textureImport.asset, iconImport.asset, soundImport.asset);
  baseProject.files.push(textureImport.fileNode, iconImport.fileNode, soundImport.fileNode);

  // 2. Customize 3D Model (.woa3d) with transform, material, pivot, collision, sceneState
  const weaponModelAsset =
    baseProject.assets.find((a) => a.type === '3d-model' && a.modCategory === 'weapons') ??
    baseProject.assets.find((a) => a.type === '3d-model')!;
  assert.ok(weaponModelAsset);
  weaponModelAsset.transform = {
    position: { x: 0.1, y: 0.5, z: -0.2 },
    rotation: { x: 15, y: 45, z: 0 },
    scale: { x: 1.15, y: 1.15, z: 1.15 },
  };
  weaponModelAsset.material = {
    color: '#F59E0B',
    accentColor: '#EA580C',
    metalness: 0.85,
    roughness: 0.22,
    emissiveIntensity: 0.65,
    wireframe: false,
  };
  weaponModelAsset.pivotMode = 'center';
  weaponModelAsset.collision = {
    shape: 'box',
    scale: 1.25,
    offsetY: 0.15,
  };
  weaponModelAsset.sceneState = {
    revision: 3,
    deletedNodeIds: [],
    nodeSnapshots: {},
    customGroups: [],
    duplicatedNodes: [],
    rootMirror: { x: false, y: false, z: false },
  };
  weaponModelAsset.locked = false;
  weaponModelAsset.collection = 'AcceptanceWeapons';

  const weaponModelNode = baseProject.files.find((f) => f.path === weaponModelAsset.path);
  assert.ok(weaponModelNode);
  weaponModelNode.content = serializeWoa3dAsset(weaponModelAsset);

  const npcModelAsset =
    baseProject.assets.find((a) => a.type === '3d-model' && a.modCategory === 'npcs') ??
    weaponModelAsset;

  // 3. Author 1 Weapon (+ Spawn Location), 1 Item, 1 NPC, 1 Dialogue Tree, 1 Event (+ Condition + Reward), and Custom Properties
  const customWeapon = createDefaultWeapon(
    modId,
    new Set(),
    weaponModelAsset.path,
    iconImport.asset.path,
    soundImport.asset.path
  );
  customWeapon.id = `${modId}:solaris_greatsword`;
  customWeapon.name = 'Solaris Greatsword';
  customWeapon.description = 'A blazing relic forged under the desert sun.';
  customWeapon.translations = {
    name: { en: 'Solaris Greatsword', ar: 'سيف سولاريس العظيم' },
    description: {
      en: 'A blazing relic forged under the desert sun.',
      ar: 'سيف أسطوري متوهج صُنع تحت شمس الصحراء.',
    },
  };
  customWeapon.damage = 78;
  customWeapon.attackSpeed = 1.35;
  customWeapon.customProperties = {
    arcane_tier: 5,
    soulbound: true,
    forged_by: 'solaris_smith',
    albedo_texture_path: textureImport.asset.path,
  };
  customWeapon.spawnConfig = {
    enabled: true,
    mode: 'absolute',
    referenceObjectId: '',
    locations: [
      createDefaultSpawnLocation(0, {
        spawnId: 'solaris_shrine_pedestal',
        label: 'Solaris Shrine Pedestal',
        enabled: true,
        position: { x: 256.5, y: 42.25, z: -128.75 },
        rotation: { x: 5, y: 90, z: 0 },
        scale: { x: 1.5, y: 1.5, z: 1.5 },
        quantity: 2,
        conditions: {
          onNewWorld: true,
          onWorldLoadIfUnspawned: true,
          onChunkLoad: true,
          onPlayerEnterArea: false,
          enterAreaRadius: 18,
          biomes: ['desert', 'sky_islands'],
          timeOfDay: 'dawn',
          weather: 'clear',
          requiredQuestId: '',
          worldCondition: 'solaris_awakened == true',
          preventDuplicateOnChunkReload: true,
        },
      }),
    ],
    behavior: {
      respawnEnabled: false,
      respawnDelaySeconds: 180,
      maxActiveInstances: 2,
      pickupAvailable: true,
      visualFloat: true,
      visualRotate: true,
    },
  };

  const customItem = createDefaultItem(modId, new Set(), iconImport.asset.path);
  customItem.id = `${modId}:sunfire_ember`;
  customItem.name = 'Sunfire Ember';
  customItem.translations = {
    name: { en: 'Sunfire Ember', ar: 'جمرة نار الشمس' },
    description: { en: 'Radiant crafting catalyst.', ar: 'محفز تصنيع متوهج.' },
  };
  customItem.customProperties = {
    alchemical_potency: 900,
    consumable: false,
  };

  const customNpc = createDefaultNpc(modId, new Set(), npcModelAsset.path);
  customNpc.id = `${modId}:archivist_kael`;
  customNpc.name = 'Archivist Kael';
  customNpc.translations = {
    name: { en: 'Archivist Kael', ar: 'المؤرخ كيل' },
    description: { en: 'Keeper of the Solaris Shrine.', ar: 'حارس معبد سولاريس.' },
  };
  customNpc.dialogue = [
    {
      id: 'kael_greeting',
      speakerMood: 'quest',
      text: 'The Solaris Greatsword awaits a worthy champion.',
      textTranslations: {
        en: 'The Solaris Greatsword awaits a worthy champion.',
        ar: 'سيف سولاريس العظيم ينتظر بطلاً جديراً به.',
      },
    },
  ];
  customNpc.customProperties = {
    faction_rank: 'elder',
    immortal: true,
  };

  const customDialogue = createDefaultDialogueTree(modId, new Set(), customNpc.id);
  customDialogue.id = `${modId}:kael_shrine_dialogue`;
  customDialogue.name = 'Kael Shrine Dialogue';
  customDialogue.nodes[0].text = 'Have you come to claim the Solaris Greatsword?';
  customDialogue.nodes[0].textTranslations = {
    en: 'Have you come to claim the Solaris Greatsword?',
    ar: 'هل أتيت للمطالبة بسيف سولاريس العظيم؟',
  };
  customDialogue.nodes[0].choices = [
    {
      id: 'choice_claim',
      label: 'I am ready.',
      labelTranslations: { en: 'I am ready.', ar: 'أنا مستعد.' },
      nextNodeId: '',
    },
  ];
  customDialogue.customProperties = { dialogue_priority: 10 };

  const customEvent = createDefaultModEvent(modId, new Set());
  customEvent.id = `${modId}:grant_solaris_on_kael_talk`;
  customEvent.name = 'Grant Solaris Greatsword';
  customEvent.category = 'npc_dialogue';
  customEvent.trigger = {
    type: 'on_npc_talk',
    targetMode: 'specific_id',
    targetId: customNpc.id,
  };
  customEvent.conditionGroups = [
    {
      id: 'cg_1',
      logic: 'and',
      rules: [
        {
          id: 'cr_level',
          field: 'player_level',
          operator: '>=',
          value: 3,
        },
      ],
    },
  ];
  customEvent.actions = [
    {
      id: 'act_reward_sword',
      type: 'give_weapon',
      targetId: customWeapon.id,
      quantity: 1,
      equipAutomatically: true,
    },
    {
      id: 'act_notify',
      type: 'show_notification',
      message: 'Solaris Greatsword bestowed!',
      messageTranslations: {
        en: 'Solaris Greatsword bestowed!',
        ar: 'تم منحك سيف سولاريس العظيم!',
      },
    },
  ];
  customEvent.customProperties = { reward_tier: 'legendary' };

  const authoredDb = {
    ...resolveProjectContents(baseProject),
    items: [customItem],
    weapons: [customWeapon],
    armor: [],
    npcs: [customNpc],
    monsters: [],
    quests: [],
    recipes: [],
    buildings: [],
    spawns: [],
    dialogues: [customDialogue],
    lootTables: [],
    worldObjects: [],
    animations: [],
    audioCues: [],
    materials: [],
    prefabs: [],
    aiBehaviors: [],
    worldMaps: [],
    proceduralRules: [],
    visualLogicGraphs: [],
    events: [customEvent],
  };

  // Sync project, save to repository, reload from repository (simulating Save -> Close -> Reopen)
  const syncedWithTex = syncContentFilesInProject(baseProject, authoredDb);

  const valReport = await validateModProject(syncedWithTex, [syncedWithTex], 'universal');
  assert.equal(valReport.errorCount, 0, JSON.stringify(valReport.issues));

  await saveProject(syncedWithTex);
  const storedProjects = await listProjects();
  const reloadedFromRepo = storedProjects.find((p) => p.id === syncedWithTex.id);
  assert.ok(reloadedFromRepo, 'Saved project must reload from local repository');

  // Drop in-memory contents cache to verify hydration from workspace files
  const cleanReloaded: typeof reloadedFromRepo = JSON.parse(JSON.stringify(reloadedFromRepo));
  delete (cleanReloaded as { contents?: unknown }).contents;
  const hydratedAfterReload = syncContentFilesInProject(
    cleanReloaded,
    resolveProjectContents(cleanReloaded)
  );
  const postReloadReport = await validateModProject(
    hydratedAfterReload,
    [hydratedAfterReload],
    'universal'
  );
  assert.equal(postReloadReport.errorCount, 0, JSON.stringify(postReloadReport.issues));

  // Export .woamod
  let exportResult: Awaited<ReturnType<typeof exportModArchiveBlob>>;
  try {
    exportResult = await exportModArchiveBlob(hydratedAfterReload, 'universal', {
      confirmWarnings: true,
    });
  } catch (err) {
    const blockedReport = (err as { report?: { diagnostics?: unknown; pipelineSteps?: unknown } }).report;
    assert.fail(
      `exportModArchiveBlob blocked: ${err instanceof Error ? err.message : String(err)} | diagnostics=${JSON.stringify(blockedReport?.diagnostics ?? null)}`
    );
  }
  const { blob, report } = exportResult;
  assert.equal(report.success, true);
  assert.ok(report.packageDiagnostics);
  assert.equal(report.packageDiagnostics.valid, true);
  assert.equal(report.packageDiagnostics.contentCounts.weapons, 1);
  assert.equal(report.packageDiagnostics.contentCounts.items, 1);
  assert.equal(report.packageDiagnostics.contentCounts.npcs, 1);
  assert.equal(report.packageDiagnostics.contentCounts.dialogues, 1);
  assert.equal(report.packageDiagnostics.contentCounts.events, 1);
  assert.equal(report.packageDiagnostics.contentCounts.activeWorldSpawns, 1);
  assert.ok(report.packageDiagnostics.contentCounts.customPropertiesCount >= 8);
  assert.equal(report.packageDiagnostics.assetCounts.hasAssetManifest, true);
  assert.equal(report.packageDiagnostics.assetCounts.hashMismatches, 0);
  assert.ok(report.packageDiagnostics.assetCounts.hashesVerified >= 4);
  assert.equal(report.packageDiagnostics.leakedOsPaths.length, 0);

  // Inspect raw archive contents + verify every SHA-256 hash in data/assets.json
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const assetsManifest = JSON.parse(await zip.file('data/assets.json')!.async('string'));
  assert.ok(Array.isArray(assetsManifest.assets) && assetsManifest.assets.length >= 4);
  for (const manifestEntry of assetsManifest.assets) {
    const rawZipFile = zip.file(manifestEntry.path);
    assert.ok(rawZipFile, `Packaged archive missing ${manifestEntry.path}`);
    const zipBytes = await rawZipFile.async('uint8array');
    const actualSha = await computeSha256Hex(zipBytes);
    assert.equal(actualSha, manifestEntry.hash, `SHA-256 mismatch for ${manifestEntry.path}`);
    assert.equal(zipBytes.byteLength, manifestEntry.sizeBytes);
  }

  const locEn = JSON.parse(await zip.file('localization/en.json')!.async('string'));
  const locAr = JSON.parse(await zip.file('localization/ar.json')!.async('string'));
  assert.equal(locEn.strings['weapon.solaris_greatsword.name'], 'Solaris Greatsword');
  assert.equal(locAr.strings['weapon.solaris_greatsword.name'], 'سيف سولاريس العظيم');
  assert.equal(
    locAr.strings[`dialogue.kael_shrine_dialogue.node.${customDialogue.nodes[0].id}.choice.0`],
    'أنا مستعد.'
  );
  assert.equal(
    locAr.strings['event.grant_solaris_on_kael_talk.action.1.message'],
    'تم منحك سيف سولاريس العظيم!'
  );

  // Import .woamod and perform Deep Equality comparison
  const importedProject = await importModFromFile(
    new File([await blob.arrayBuffer()], 'solaris_chronicle.woamod', { type: 'application/zip' })
  );
  const importedDb = resolveProjectContents(importedProject);

  assert.equal(importedProject.manifest.modId, modId);
  assert.equal(importedProject.manifest.version, '2.1.0');
  assert.equal(importedDb.weapons.length, 1);
  assert.equal(importedDb.items.length, 1);
  assert.equal(importedDb.npcs.length, 1);
  assert.equal(importedDb.dialogues?.length, 1);
  assert.equal(importedDb.events?.length, 1);

  const reWeapon = importedDb.weapons[0];
  assert.equal(reWeapon.id, customWeapon.id);
  assert.equal(reWeapon.damage, 78);
  assert.equal(reWeapon.attackSpeed, 1.35);
  assert.deepEqual(reWeapon.translations, customWeapon.translations);
  assert.deepEqual(reWeapon.customProperties, customWeapon.customProperties);
  assert.deepEqual(reWeapon.spawnConfig, customWeapon.spawnConfig);

  const reItem = importedDb.items[0];
  assert.equal(reItem.id, customItem.id);
  assert.deepEqual(reItem.translations, customItem.translations);
  assert.deepEqual(reItem.customProperties, customItem.customProperties);

  const stripExportLocalized = <T>(val: T): T => {
    if (Array.isArray(val)) return val.map(stripExportLocalized) as unknown as T;
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (k === 'localized') continue;
        out[k] = stripExportLocalized(v);
      }
      return out as T;
    }
    return val;
  };

  const reNpc = importedDb.npcs[0];
  assert.equal(reNpc.id, customNpc.id);
  assert.deepEqual(reNpc.translations, customNpc.translations);
  assert.deepEqual(stripExportLocalized(reNpc.dialogue), customNpc.dialogue);
  assert.deepEqual(reNpc.customProperties, customNpc.customProperties);

  const reDialogue = importedDb.dialogues![0];
  assert.equal(reDialogue.id, customDialogue.id);
  assert.equal(reDialogue.npcId, customNpc.id);
  assert.deepEqual(stripExportLocalized(reDialogue.nodes), customDialogue.nodes);
  assert.deepEqual(reDialogue.customProperties, customDialogue.customProperties);

  const reEvent = importedDb.events![0];
  assert.equal(reEvent.id, customEvent.id);
  assert.deepEqual(reEvent.trigger, customEvent.trigger);
  assert.deepEqual(reEvent.conditionGroups, customEvent.conditionGroups);
  assert.deepEqual(stripExportLocalized(reEvent.actions), customEvent.actions);
  assert.deepEqual(reEvent.customProperties, customEvent.customProperties);

  // Verify restored 3D model, texture, icon, and sound assets + blobs
  const reModelAsset = importedProject.assets.find((a) => a.path === weaponModelAsset.path);
  assert.ok(reModelAsset);
  assert.deepEqual(reModelAsset.transform, weaponModelAsset.transform);
  assert.deepEqual(reModelAsset.material, weaponModelAsset.material);
  assert.equal(reModelAsset.pivotMode, 'center');
  assert.deepEqual(reModelAsset.collision, weaponModelAsset.collision);
  assert.deepEqual(reModelAsset.sceneState, weaponModelAsset.sceneState);
  assert.equal(reModelAsset.collection, 'AcceptanceWeapons');

  const reTextureAsset = importedProject.assets.find((a) => a.path === textureImport.asset.path);
  const reIconAsset = importedProject.assets.find((a) => a.path === iconImport.asset.path);
  const reSoundAsset = importedProject.assets.find(
    (a) => a.type === 'audio' && a.originalFileName === soundImport.asset.originalFileName
  );
  assert.ok(reTextureAsset?.blobKey && (await getAssetBlobRecord(reTextureAsset.blobKey)));
  assert.ok(reIconAsset?.blobKey && (await getAssetBlobRecord(reIconAsset.blobKey)));
  assert.ok(reSoundAsset?.blobKey && (await getAssetBlobRecord(reSoundAsset.blobKey)));
});

test('GENERIC VERSIONING & COMPATIBILITY SUITE: single source of truth, numeric SemVer (1.1.9 < 1.1.10), dynamic ranges, capabilities, and backward compat', async () => {
  // 1. Single source of truth & settings auto-upgrade
  assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');
  assert.ok(compareGameVersions(CURRENT_GAME_VERSION, MIN_SUPPORTED_GAME_VERSION) >= 0);
  assert.equal(DEFAULT_GAME_VERSION, CURRENT_GAME_VERSION);
  assert.equal(APP_VERSION, '1.0.0');
  assert.deepEqual(
    SUPPORTED_GAME_VERSIONS,
    enumeratePatchVersionsInRange(MIN_SUPPORTED_GAME_VERSION, CURRENT_GAME_VERSION)
  );

  const upgradedSettings = syncStoredLanguageFallback({
    ...DEFAULT_EDITOR_SETTINGS,
    defaultGameVersion: '1.1.23',
    knownCurrentGameVersion: '1.1.23',
  });
  assert.equal(upgradedSettings.defaultGameVersion, CURRENT_GAME_VERSION);
  assert.equal(upgradedSettings.knownCurrentGameVersion, CURRENT_GAME_VERSION);

  // Stale invalid or future defaultGameVersion resets cleanly to CURRENT_GAME_VERSION
  const customSettings = syncStoredLanguageFallback({
    ...DEFAULT_EDITOR_SETTINGS,
    defaultGameVersion: '9.9.0',
    knownCurrentGameVersion: '1.1.23',
  });
  assert.equal(customSettings.defaultGameVersion, CURRENT_GAME_VERSION);
  assert.equal(customSettings.knownCurrentGameVersion, CURRENT_GAME_VERSION);

  // 2. Numeric SemVer comparator (never lexicographical string ordering)
  assert.ok(compareGameVersions('1.1.3', '1.1.24') < 0);
  assert.ok(compareGameVersions('1.1.9', '1.1.10') < 0);
  assert.ok(compareGameVersions('1.1.10', '1.1.9') > 0);
  assert.ok(compareGameVersions('1.1.24', '1.1.25') < 0);
  assert.ok(compareGameVersions('1.1.25', '1.1.26') < 0);
  assert.ok(compareGameVersions('1.1.26', '1.1.27') < 0);
  assert.ok(compareGameVersions('1.1.26', '1.1.31') < 0);
  assert.ok(compareGameVersions('1.1.26-beta.1', '1.1.26') < 0);
  assert.ok(compareGameVersions('1.1.26-alpha.2', '1.1.26-alpha.10') < 0);
  assert.equal(incrementPatchVersion('1.1.3'), '1.1.4');
  assert.equal(incrementPatchVersion('1.1.26'), '1.1.27');
  assert.equal(incrementPatchVersion('1.1.31'), '1.1.32');

  // 2b. Independent host 1.1.3 + minSupported 1.1.24: mod requiring 1.1.24 is incompatible on 1.1.3 host
  const mod124OnHost113 = evaluateModCompatibility(
    { manifest: { supportedGameVersion: '1.1.24', minGameVersion: '1.1.24' } },
    { currentGameVersion: '1.1.3', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(mod124OnHost113.compatible, false);
  assert.equal(mod124OnHost113.gameVersionCompatible, false);
  assert.ok(mod124OnHost113.reasons.some((r) => /1\.1\.24/.test(r) && /1\.1\.3/.test(r)));

  const mod113OnHost113 = evaluateModCompatibility(
    { manifest: { supportedGameVersion: '1.1.3', minGameVersion: '1.1.3' } },
    { currentGameVersion: '1.1.3', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(mod113OnHost113.compatible, false);
  assert.equal(mod113OnHost113.gameVersionCompatible, false);

  // 3. Parameterized Game 1.1.26 compatibility range (>= 1.1.24 < 1.1.27)
  const range26 = resolveModGameVersionRange(
    { supportedGameVersion: '1.1.26', minGameVersion: '1.1.24' },
    { currentGameVersion: '1.1.26', minSupportedGameVersion: '1.1.24' }
  );
  assert.deepEqual(range26, {
    min: '1.1.24',
    max: '1.1.26',
    maxExclusive: '1.1.27',
    expression: '>= 1.1.24 < 1.1.27',
    display: '1.1.24 - 1.1.26',
  });
  assert.equal(isGameVersionInCompatibilityRange('1.1.23', range26), false);
  assert.equal(isGameVersionInCompatibilityRange('1.1.24', range26), true);
  assert.equal(isGameVersionInCompatibilityRange('1.1.25', range26), true);
  assert.equal(isGameVersionInCompatibilityRange('1.1.26', range26), true);
  assert.equal(isGameVersionInCompatibilityRange('1.1.27', range26), false);

  for (const modVer of ['1.1.24', '1.1.25', '1.1.26']) {
    const evalRes = evaluateModCompatibility(
      { manifest: { supportedGameVersion: modVer, minGameVersion: '1.1.24' } },
      { currentGameVersion: '1.1.26', minSupportedGameVersion: '1.1.24' }
    );
    assert.equal(evalRes.compatible, true, `Expected mod ${modVer} compatible with host 1.1.26`);
    assert.equal(evalRes.gameVersionCompatible, true);
  }
  const modTooNew27 = evaluateModCompatibility(
    { manifest: { supportedGameVersion: '1.1.27', minGameVersion: '1.1.24' } },
    { currentGameVersion: '1.1.26', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(modTooNew27.compatible, false);
  assert.equal(modTooNew27.gameVersionCompatible, false);

  // 4. Future Game 1.1.27 & 1.1.30 automatic scaling (no hardcoding)
  const range27 = resolveModGameVersionRange(
    { supportedGameVersion: '1.1.27', minGameVersion: '1.1.24' },
    { currentGameVersion: '1.1.27', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(range27.expression, '>= 1.1.24 < 1.1.28');
  assert.equal(range27.display, '1.1.24 - 1.1.27');
  assert.deepEqual(enumeratePatchVersionsInRange(range27.min, range27.max), [
    '1.1.24',
    '1.1.25',
    '1.1.26',
    '1.1.27',
  ]);
  for (const modVer of ['1.1.24', '1.1.25', '1.1.26', '1.1.27']) {
    const evalRes = evaluateModCompatibility(
      { manifest: { supportedGameVersion: modVer, minGameVersion: '1.1.24' } },
      { currentGameVersion: '1.1.27', minSupportedGameVersion: '1.1.24' }
    );
    assert.equal(evalRes.compatible, true, `Expected mod ${modVer} compatible with host 1.1.27`);
  }
  const modTooNew28 = evaluateModCompatibility(
    { manifest: { supportedGameVersion: '1.1.28', minGameVersion: '1.1.24' } },
    { currentGameVersion: '1.1.27', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(modTooNew28.compatible, false);
  assert.equal(modTooNew28.gameVersionCompatible, false);

  const range30 = resolveModGameVersionRange(
    { supportedGameVersion: '1.1.30', minGameVersion: '1.1.24' },
    { currentGameVersion: '1.1.30', minSupportedGameVersion: '1.1.24' }
  );
  assert.equal(range30.expression, '>= 1.1.24 < 1.1.31');
  assert.equal(isGameVersionInCompatibilityRange('1.1.30', range30), true);
  assert.equal(isGameVersionInCompatibilityRange('1.1.31', range30), false);

  // 5. Capability / Mod API compatibility checks independent of numeric game version
  const capFailProject = createModProject({
    modId: 'com.test.cap_incompatible',
    name: 'Capability Check Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Targets MIN_SUPPORTED_GAME_VERSION numerically but requires an unsupported API & capability.',
    supportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minGameVersion: MIN_SUPPORTED_GAME_VERSION,
    minModApiVersion: 2,
    requiredCapabilities: ['future.hologram.engine'],
    categories: ['Items'],
    templateId: 'blank',
  });
  const capEval = evaluateModCompatibility({ manifest: capFailProject.manifest });
  assert.equal(capEval.gameVersionCompatible, true);
  assert.equal(capEval.modApiCompatible, false);
  assert.equal(capEval.capabilitiesCompatible, false);
  assert.equal(capEval.compatible, false);

  const capReport = await validateModProject(capFailProject, [capFailProject], 'universal');
  assert.ok(capReport.issues.some((i) => i.code === 'INCOMPATIBLE_MOD_API_VERSION'));
  assert.ok(capReport.issues.some((i) => i.code === 'UNSUPPORTED_API_CAPABILITY'));
  assert.equal(capReport.compatibility?.compatible, false);

  // 6. Legacy string supportedGameVersion import without rewriting source manifest
  const legacyZip = new JSZip();
  legacyZip.file(
    'mod.json',
    JSON.stringify({
      $schema: 'woa.mod.v1',
      schemaVersion: 2,
      modApiVersion: 1,
      modId: 'com.test.legacy_string_compat',
      name: 'Legacy String Compatibility Mod',
      version: '1.0.0',
      author: 'Tester',
      description: 'Uses string supportedGameVersion without min/max fields.',
      supportedGameVersion: CURRENT_GAME_VERSION,
      categories: ['Items'],
    })
  );
  legacyZip.file(
    'data/registry.json',
    JSON.stringify({
      schemaVersion: 2,
      modId: 'com.test.legacy_string_compat',
      categories: ['Items'],
      entries: [],
    })
  );
  const importedLegacy = await importModFromFile(
    new File([await legacyZip.generateAsync({ type: 'blob' })], 'legacy-string.woamod')
  );
  assert.equal(importedLegacy.manifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(importedLegacy.manifest.maxGameVersion, undefined);
  const legacyReport = await validateModProject(importedLegacy, [importedLegacy], 'universal');
  assert.equal(legacyReport.errorCount, 0, JSON.stringify(legacyReport.issues));
  assert.equal(legacyReport.compatibility?.compatible, true);

  // Object-form supportedGameVersion parsing
  const parsedObj = parseSupportedGameVersionInput({
    min: '1.1.3',
    max: '1.1.4',
    target: '1.1.4',
  });
  assert.deepEqual(parsedObj, {
    supportedGameVersion: '1.1.4',
    minGameVersion: '1.1.3',
    maxGameVersion: '1.1.4',
  });

  // 7. End-to-end new mod export -> .woamod inspection for resolved CURRENT_GAME_VERSION
  const expectedNextPatch = incrementPatchVersion(CURRENT_GAME_VERSION);
  const expectedVersions = enumeratePatchVersionsInRange(MIN_SUPPORTED_GAME_VERSION, CURRENT_GAME_VERSION);
  const freshMod = createModProject({
    modId: 'com.test.generic_export_current',
    name: 'Generic Range Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies exported .woamod manifest compatibility range automatically.',
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'blank',
  });
  const exportedFresh = await exportModArchiveBlob(freshMod, 'universal', { confirmWarnings: true });
  const freshZip = await JSZip.loadAsync(await exportedFresh.blob.arrayBuffer());
  const freshModJson = JSON.parse(await freshZip.file('mod.json')!.async('string')) as Record<string, unknown>;
  const freshCompatJson = JSON.parse(await freshZip.file('compatibility.json')!.async('string')) as Record<string, unknown>;

  assert.equal(freshModJson.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshModJson.targetGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshModJson.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshModJson.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(freshModJson.maxGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshModJson.maxGameVersionExclusive, expectedNextPatch);
  assert.equal(freshModJson.modCreatorVersion, '1.0.0');
  assert.equal(freshModJson.modApiVersion, WOA_MOD_API_VERSION);
  assert.deepEqual(freshModJson.supportedGameVersions, expectedVersions);
  assert.deepEqual(freshModJson.compatibilityRange, {
    min: MIN_SUPPORTED_GAME_VERSION,
    max: CURRENT_GAME_VERSION,
    maxExclusive: expectedNextPatch,
    expression: `>= ${MIN_SUPPORTED_GAME_VERSION} < ${expectedNextPatch}`,
    display: `${MIN_SUPPORTED_GAME_VERSION} - ${CURRENT_GAME_VERSION}`,
  });
  assert.equal(
    (freshModJson.buildMetadata as Record<string, unknown>)?.currentGameVersion,
    CURRENT_GAME_VERSION
  );
  assert.equal(freshCompatJson.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshCompatJson.targetGameVersion, CURRENT_GAME_VERSION);
  assert.equal(freshCompatJson.maxGameVersionExclusive, expectedNextPatch);
  assert.deepEqual(freshCompatJson.compatibilityRange, freshModJson.compatibilityRange);
});

test('ARCHITECTURAL SUITE: canonical plural types across all 10 scenarios, WebP & rich .woa3d metadata, clean capabilities, legacy migration, and mismatch blockers', async () => {
  const modId = 'com.test.arch_compliance_suite';
  const now = new Date().toISOString();
  const baseProject = createModProject({
    modId,
    name: 'Architectural Compliance Suite',
    nameAr: 'اختبار التوافق المعماري الشامل',
    version: '1.0.0',
    author: 'QA Suite',
    description: 'Verifies weapons, npcs, monsters, buildings, structures, decorations, items, WebP textures, events, spawns, and negative mismatch rejections.',
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Weapons', 'Items', 'Entities', 'Blocks', 'Biomes', 'Audio'],
  });

  // Minimal 30-byte lossless WebP (VP8L 1x1)
  const webpBytes = new Uint8Array(30);
  webpBytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  webpBytes.set([0x16, 0x00, 0x00, 0x00], 4);
  webpBytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  webpBytes.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
  webpBytes.set([0x0a, 0x00, 0x00, 0x00], 16);
  webpBytes[20] = 0x2f;

  const existingPaths = baseProject.files.map((f) => f.path);
  const pngImport = await importLocalAssetFile(
    modId,
    new File([makeMinimalValidPngBuffer()], 'relic_icon.png', { type: 'image/png' }),
    existingPaths
  );
  existingPaths.push(pngImport.fileNode.path);
  const webpImport = await importLocalAssetFile(
    modId,
    new File([webpBytes.buffer], 'surface_albedo.webp', { type: 'image/webp' }),
    existingPaths
  );
  existingPaths.push(webpImport.fileNode.path);
  const wavImport = await importLocalAssetFile(
    modId,
    new File([makeMinimalValidWavBuffer()], 'relic_chime.wav', { type: 'audio/wav' }),
    existingPaths
  );
  existingPaths.push(wavImport.fileNode.path);

  const makeWoa3dPair = (
    id: string,
    name: string,
    path: string,
    modCategory: ModAsset['modCategory'],
    preset: ModAsset['preset']
  ): { asset: ModAsset; fileNode: ModFileNode } => {
    const baseModel = baseProject.assets[0];
    const asset: ModAsset = {
      ...baseModel,
      id,
      name,
      path,
      format: 'woa3d',
      type: '3d-model',
      preset,
      modCategory,
      contentType: modCategory,
      isImported: true,
      supportedContentReferences: [modCategory!],
      materials: [`${modId}:arch_mat`],
      textures: [webpImport.asset.path, pngImport.asset.path],
      animations: [`${modId}:arch_anim`],
      lod: { levels: 2, distances: [0, 35] },
      physics: { enabled: true, mass: 12, static: false },
      updatedAt: now,
    };
    const fileNode: ModFileNode = {
      id: `file_${id}`,
      name: path.split('/').pop()!,
      path,
      parentPath: 'assets/models',
      type: 'asset-3d',
      assetId: id,
      content: serializeWoa3dAsset(asset),
      updatedAt: now,
    };
    return { asset, fileNode };
  };

  const mWeapon = makeWoa3dPair('m_wpn', 'Arch Blade', 'assets/models/arch_blade.woa3d', 'weapons', 'relic-sword');
  const mNpc = makeWoa3dPair('m_npc', 'Arch Envoy', 'assets/models/arch_envoy.woa3d', 'npcs', 'clockwork-sentinel');
  const mMonster = makeWoa3dPair('m_mon', 'Arch Construct', 'assets/models/arch_construct.woa3d', 'monsters', 'clockwork-sentinel');
  const mBuilding = makeWoa3dPair('m_bld', 'Arch Citadel', 'assets/models/arch_citadel.woa3d', 'buildings', 'crystal-obelisk');
  const mStructure = makeWoa3dPair('m_str', 'Arch Obelisk', 'assets/models/arch_obelisk.woa3d', 'structures', 'crystal-obelisk');
  const mDecoration = makeWoa3dPair('m_dec', 'Arch Brazier', 'assets/models/arch_brazier.woa3d', 'decorations', 'frontier-crate');
  const mItem = makeWoa3dPair('m_itm', 'Arch Relic', 'assets/models/arch_relic.woa3d', 'items', 'beacon-pedestal');

  const ids = new Set<string>();
  const weapon = createDefaultWeapon(modId, ids, mWeapon.asset.path, pngImport.asset.path, wavImport.asset.path);
  weapon.id = `${modId}:arch_blade`;
  ids.add(weapon.id);
  weapon.spawnConfig = createDefaultSpawnConfig(
    'weapon',
    { x: 18.5, y: 4.25, z: -12.75 },
    { x: 0, y: 90, z: 0 },
    { x: 1.2, y: 1.2, z: 1.2 },
    true
  );

  const npc = createDefaultNpc(modId, ids, mNpc.asset.path);
  npc.id = `${modId}:arch_envoy`;
  ids.add(npc.id);

  const monster = createDefaultMonster(modId, ids, mMonster.asset.path);
  monster.id = `${modId}:arch_construct`;
  ids.add(monster.id);

  const building = createDefaultBuilding(modId, ids, mBuilding.asset.path);
  building.id = `${modId}:arch_citadel`;
  ids.add(building.id);

  const decoration = createDefaultWorldObject(modId, ids, mDecoration.asset.path);
  decoration.id = `${modId}:arch_brazier`;
  ids.add(decoration.id);

  const item = createDefaultItem(modId, ids, pngImport.asset.path);
  item.id = `${modId}:arch_relic`;
  item.extensions = { model: mItem.asset.path };
  ids.add(item.id);

  const matCfg = createDefaultMaterial(modId, ids, webpImport.asset.path);
  matCfg.id = `${modId}:arch_mat`;
  ids.add(matCfg.id);

  const animCfg = createDefaultAnimation(modId, ids);
  animCfg.id = `${modId}:arch_anim`;
  animCfg.soundCueId = `${modId}:arch_chime`;
  ids.add(animCfg.id);

  const audioCue = createDefaultAudioCue(modId, ids, wavImport.asset.path);
  audioCue.id = `${modId}:arch_chime`;
  ids.add(audioCue.id);

  const contents = resolveProjectContents(baseProject);
  contents.weapons = [weapon];
  contents.npcs = [npc];
  contents.monsters = [monster];
  contents.buildings = [building];
  contents.worldObjects = [decoration];
  contents.items = [item];
  contents.materials = [matCfg];
  contents.animations = [animCfg];
  contents.audioCues = [audioCue];
  contents.spawns = [];

  const rewardEvent = createDefaultModEvent(modId, ids, contents);
  rewardEvent.id = `${modId}:arch_reward_event`;
  ids.add(rewardEvent.id);
  rewardEvent.trigger = { type: 'on_npc_talk', targetMode: 'specific_id', targetId: npc.id };
  rewardEvent.actions = [{ id: 'act_1', type: 'give_item', targetId: item.id, quantity: 1 }];
  rewardEvent.execution = { ...rewardEvent.execution, cooldownSeconds: 45, maxExecutions: 1 };
  contents.events = [rewardEvent];

  const structuresJsonNode: ModFileNode = {
    id: 'file_data_structures',
    name: 'structures.json',
    path: 'data/structures.json',
    parentPath: 'data',
    type: 'data',
    updatedAt: now,
    content: JSON.stringify(
      {
        $schema: 'woa.content.v2',
        schemaVersion: 2,
        modId,
        contentType: 'structures',
        entries: [
          {
            id: `${modId}:arch_obelisk_structure`,
            contentType: 'structures',
            name: 'Arch Obelisk Structure',
            model: mStructure.asset.path,
          },
        ],
      },
      null,
      2
    ),
  };

  const fullProject = syncContentFilesInProject(
    {
      ...baseProject,
      assets: [
        mWeapon.asset,
        mNpc.asset,
        mMonster.asset,
        mBuilding.asset,
        mStructure.asset,
        mDecoration.asset,
        mItem.asset,
        pngImport.asset,
        webpImport.asset,
        wavImport.asset,
      ],
      files: [
        ...baseProject.files.filter(
          (f) => !f.path.startsWith('assets/models/') && f.path !== 'scripts/main.ts'
        ),
        mWeapon.fileNode,
        mNpc.fileNode,
        mMonster.fileNode,
        mBuilding.fileNode,
        mStructure.fileNode,
        mDecoration.fileNode,
        mItem.fileNode,
        pngImport.fileNode,
        webpImport.fileNode,
        wavImport.fileNode,
        structuresJsonNode,
      ],
    },
    contents
  );

  const valReport = await validateModProject(fullProject, [fullProject], 'universal');
  assert.equal(valReport.errorCount, 0, JSON.stringify(valReport.issues));
  assert.equal(typeof valReport.infoCount, 'number');

  const exported = await exportModArchiveBlob(fullProject, 'universal', { confirmWarnings: true });
  assert.equal(exported.report.success, true);

  const zipBytes = new Uint8Array(await exported.blob.arrayBuffer());
  const pkgDiag = await diagnoseWoamodPackage(zipBytes);
  assert.equal(pkgDiag.valid, true, JSON.stringify(pkgDiag.errors));

  const zip = await JSZip.loadAsync(zipBytes);
  const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.deepEqual(modJson.requiredCapabilities, []);
  assert.equal(modJson.gameVersion, CURRENT_GAME_VERSION);
  assert.equal(modJson.minimumGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(modJson.minSupportedGameVersion, MIN_SUPPORTED_GAME_VERSION);

  // Verify standalone data/structures.json preserved & registered
  assert.ok(zip.file('data/structures.json'));
  assert.equal((modJson.registries as Record<string, string>).structures, 'data/structures.json');

  // Verify canonical plural lowercase contentType & .woa3d metadata
  const woa3dWeapon = JSON.parse(await zip.file(mWeapon.asset.path)!.async('string')) as Record<string, unknown>;
  assert.equal(woa3dWeapon.modCategory, 'weapons');
  assert.equal(woa3dWeapon.contentType, 'weapons');
  assert.deepEqual(woa3dWeapon.supportedContentReferences, ['weapons']);
  assert.ok(Array.isArray(woa3dWeapon.materials) && woa3dWeapon.materials.length === 1);
  assert.ok(Array.isArray(woa3dWeapon.textures) && woa3dWeapon.textures.length === 2);
  assert.ok(Array.isArray(woa3dWeapon.animations) && woa3dWeapon.animations.length === 1);
  assert.ok(woa3dWeapon.lod && typeof woa3dWeapon.lod === 'object');
  assert.ok(woa3dWeapon.physics && typeof woa3dWeapon.physics === 'object');

  const structuresOut = JSON.parse(await zip.file('data/structures.json')!.async('string')) as { contentType: string };
  assert.equal(structuresOut.contentType, 'structures');
  const weaponsOut = JSON.parse(await zip.file('data/weapons.json')!.async('string')) as { contentType: string };
  assert.equal(weaponsOut.contentType, 'weapons');

  // Re-import lossless round-trip (preserves WebP, structures.json, events, spawns, rich .woa3d fields)
  const zipBuffer = zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength);
  const reimported = await importModFromFile(
    new File([zipBuffer], 'arch_compliance.woamod', { type: 'application/zip' })
  );
  const reWeaponAsset = reimported.assets.find((a) => a.path === mWeapon.asset.path);
  assert.deepEqual(reWeaponAsset?.supportedContentReferences, ['weapons']);
  assert.equal(reWeaponAsset?.materials?.length, 1);
  assert.equal(reWeaponAsset?.textures?.length, 2);
  assert.equal(reWeaponAsset?.animations?.length, 1);
  assert.ok(reimported.assets.some((a) => a.path === webpImport.asset.path));
  assert.ok(reimported.files.some((f) => f.path === 'data/structures.json'));

  // Negative 1: Decoration model used inside buildings MUST fail with INVALID_ASSET_CATEGORY
  const decoInBuilding = syncContentFilesInProject(fullProject, {
    ...contents,
    buildings: [{ ...building, model: mDecoration.asset.path }],
  });
  const decoInBuildingVal = await validateModProject(decoInBuilding, [decoInBuilding], 'universal');
  assert.ok(
    decoInBuildingVal.issues.some((i) => i.severity === 'error' && i.code === 'INVALID_ASSET_CATEGORY')
  );

  // Negative 2: Decoration model used inside data/structures.json MUST fail with INVALID_ASSET_CATEGORY
  const decoInStructures: ModProject = {
    ...fullProject,
    files: fullProject.files.map((f) =>
      f.path === 'data/structures.json'
        ? {
            ...f,
            content: JSON.stringify({
              $schema: 'woa.content.v2',
              schemaVersion: 2,
              modId,
              contentType: 'structures',
              entries: [
                {
                  id: `${modId}:bad_structure`,
                  contentType: 'structures',
                  name: 'Bad Structure',
                  model: mDecoration.asset.path,
                },
              ],
            }),
          }
        : f
    ),
  };
  const decoInStructuresVal = await validateModProject(decoInStructures, [decoInStructures], 'universal');
  assert.ok(
    decoInStructuresVal.issues.some((i) => i.severity === 'error' && i.code === 'INVALID_ASSET_CATEGORY')
  );

  // Negative 3: Unsupported runtime capabilities fail BOTH validateModProject AND diagnoseWoamodPackage
  const badCapsProject: ModProject = {
    ...fullProject,
    manifest: {
      ...fullProject.manifest,
      requiredCapabilities: ['content.core', 'content.schema.v2', 'world.spawning', 'events.engine', 'audio.spatial'],
    },
  };
  const badCapsVal = await validateModProject(badCapsProject, [badCapsProject], 'universal');
  assert.ok(badCapsVal.issues.some((i) => i.severity === 'error' && i.code === 'UNSUPPORTED_API_CAPABILITY'));

  const tamperedCapsZip = await JSZip.loadAsync(zipBytes);
  tamperedCapsZip.file(
    'mod.json',
    JSON.stringify({
      ...modJson,
      requiredCapabilities: ['content.core', 'world.spawning', 'audio.spatial'],
    })
  );
  const badCapsDiag = await diagnoseWoamodPackage(
    await tamperedCapsZip.generateAsync({ type: 'uint8array' })
  );
  assert.equal(badCapsDiag.valid, false);
  assert.ok(badCapsDiag.errors.some((e) => /unsupported runtime capabilities/i.test(e)));

  // Negative 4: minimumGameVersion > CURRENT_GAME_VERSION fails validation
  const futureMinProject: ModProject = {
    ...fullProject,
    manifest: {
      ...fullProject.manifest,
      minimumGameVersion: '9.9.9',
    },
  };
  const futureMinVal = await validateModProject(futureMinProject, [futureMinProject], 'universal');
  assert.ok(futureMinVal.issues.some((i) => i.severity === 'error' && i.code === 'UNSUPPORTED_GAME_VERSION'));

  // Backward compat: Legacy v1 TitleCase .woamod imports cleanly in memory without mutating source ZIP
  const legacyV1Zip = new JSZip();
  legacyV1Zip.file(
    'mod.json',
    JSON.stringify({
      modId: 'com.test.legacy_v1_pkg',
      name: 'Legacy V1 Mod',
      version: '1.0.0',
      author: 'Legacy Author',
      description: 'Legacy v1 package with TitleCase asset category.',
      supportedGameVersion: '1.1.24',
    })
  );
  legacyV1Zip.file(
    'assets/models/legacy_sword.woa3d',
    JSON.stringify({
      format: 'WOA3D',
      preset: 'relic-sword',
      modCategory: 'Weapon',
    })
  );
  legacyV1Zip.file(
    'data/weapons.json',
    JSON.stringify({
      schemaVersion: 1,
      contentType: 'weapon',
      entries: [
        {
          id: 'com.test.legacy_v1_pkg:old_blade',
          name: 'Old Blade',
          model: 'assets/models/legacy_sword.woa3d',
        },
      ],
    })
  );
  const legacyV1Buf = await legacyV1Zip.generateAsync({ type: 'uint8array' });
  const legacyV1ArrayBuf = new ArrayBuffer(legacyV1Buf.byteLength);
  new Uint8Array(legacyV1ArrayBuf).set(legacyV1Buf);
  const importedLegacyV1 = await importModFromFile(
    new File([legacyV1ArrayBuf], 'legacy_v1.woamod', { type: 'application/zip' })
  );
  const migratedAsset = importedLegacyV1.assets.find((a) => a.path === 'assets/models/legacy_sword.woa3d');
  assert.equal(migratedAsset?.modCategory, 'weapons');
  // Original source archive remains untouched
  const rawLegacySword = JSON.parse(
    await (await JSZip.loadAsync(legacyV1Buf)).file('assets/models/legacy_sword.woa3d')!.async('string')
  ) as { modCategory: string };
  assert.equal(rawLegacySword.modCategory, 'Weapon');
});

test('COMPATIBILITY REDESIGN SUITE: single source of truth, blocking future-version checks, range integrity, archive guard, and non-destructive legacy migration', async () => {
  const rootDir = process.cwd();
  const versionJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'version.json'), 'utf8')) as {
    gameCompatibility: {
      currentGameVersion?: string;
      minSupportedGameVersion: string;
      modApiVersion: number;
      maximumSupportedModApiVersion: number;
      contentSchemaVersion: number;
      packageFormatVersion: number;
    };
  };

  // 1. Single Source of Truth chain: injected WOA_GAME_VERSION -> GAME_COMPATIBILITY_CONFIG -> woaModApiSpec
  assert.equal('currentGameVersion' in versionJson.gameCompatibility, false);
  assert.equal(GAME_COMPATIBILITY_CONFIG.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(GAME_COMPATIBILITY_CONFIG.minSupportedGameVersion, versionJson.gameCompatibility.minSupportedGameVersion);
  assert.equal(GAME_COMPATIBILITY_CONFIG.modApiVersion, versionJson.gameCompatibility.modApiVersion);
  assert.equal(
    GAME_COMPATIBILITY_CONFIG.maximumSupportedModApiVersion,
    versionJson.gameCompatibility.maximumSupportedModApiVersion
  );
  assert.equal(GAME_COMPATIBILITY_CONFIG.contentSchemaVersion, versionJson.gameCompatibility.contentSchemaVersion);
  assert.equal(GAME_COMPATIBILITY_CONFIG.packageFormatVersion, versionJson.gameCompatibility.packageFormatVersion);
  assert.ok(GAME_COMPATIBILITY_CONFIG.gameVersionSource.length > 0);
  const buildMeta = getBuildMetadata();
  assert.equal(buildMeta.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(buildMeta.minSupportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(buildMeta.modCreatorVersion, APP_VERSION);
  assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');
  assert.equal(WOA_MOD_API_VERSION, GAME_COMPATIBILITY_CONFIG.modApiVersion);
  assert.equal(MAX_SUPPORTED_MOD_API_VERSION, GAME_COMPATIBILITY_CONFIG.maximumSupportedModApiVersion);
  assert.equal(CURRENT_MOD_CONTENT_SCHEMA_VERSION, GAME_COMPATIBILITY_CONFIG.contentSchemaVersion);
  assert.equal(WOA_PACKAGE_FORMAT_VERSION, GAME_COMPATIBILITY_CONFIG.packageFormatVersion);

  const nextFutureVersion = incrementPatchVersion(CURRENT_GAME_VERSION);

  // 2. New Mod Defaults: min=MIN_SUPPORTED_GAME_VERSION (1.1.24), target=CURRENT_GAME_VERSION, max=CURRENT_GAME_VERSION (never > CURRENT_GAME_VERSION)
  const fresh = createModProject({
    modId: 'com.test.compat_defaults',
    name: 'Compat Defaults Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies default compatibility bounds for new mods.',
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'blank',
  });
  assert.equal(fresh.manifest.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(fresh.manifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(fresh.manifest.maxGameVersion, CURRENT_GAME_VERSION);

  // 3. Valid versions on resolved host (MIN_SUPPORTED_GAME_VERSION..CURRENT_GAME_VERSION) pass validation and export clean .woamod
  for (const targetVer of enumeratePatchVersionsInRange(MIN_SUPPORTED_GAME_VERSION, CURRENT_GAME_VERSION)) {
    const validMod = createModProject({
      modId: `com.test.compat_${targetVer.replace(/\./g, '_')}`,
      name: `Compat ${targetVer}`,
      version: '1.0.0',
      author: 'Tester',
      description: `Targets ${targetVer} safely within ${MIN_SUPPORTED_GAME_VERSION}..${CURRENT_GAME_VERSION}.`,
      supportedGameVersion: targetVer,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      categories: ['Items'],
      templateId: 'blank',
    });
    const val = await validateModProject(validMod, [validMod], 'universal');
    assert.equal(val.errorCount, 0, JSON.stringify(val.issues));
    const exp = await exportModArchiveBlob(validMod, 'universal', { confirmWarnings: true });
    const bytes = new Uint8Array(await exp.blob.arrayBuffer());
    const diag = await diagnoseWoamodPackage(bytes);
    assert.equal(diag.valid, true, JSON.stringify(diag.errors));
    assert.equal(diag.currentGameVersion, CURRENT_GAME_VERSION);
    assert.equal(diag.targetGameVersion, targetVer);
    const zip = await JSZip.loadAsync(bytes);
    const modJson = JSON.parse(await zip.file('mod.json')!.async('string')) as Record<string, unknown>;
    assert.equal(modJson.supportedGameVersion, targetVer);
    assert.equal(modJson.targetGameVersion, targetVer);
    assert.equal(modJson.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
    assert.equal(modJson.maxGameVersion, CURRENT_GAME_VERSION);
  }

  // 4. Future versions (> CURRENT_GAME_VERSION) MUST produce blocking ERRORS and block export
  const futureTargetMod = {
    ...fresh,
    manifest: { ...fresh.manifest, supportedGameVersion: nextFutureVersion },
  };
  const futureTargetVal = await validateModProject(futureTargetMod, [futureTargetMod], 'universal');
  assert.ok(
    futureTargetVal.issues.some(
      (i) => i.severity === 'error' && i.code === 'TARGET_GAME_VERSION_AHEAD_OF_CURRENT'
    ),
    JSON.stringify(futureTargetVal.issues)
  );
  await assert.rejects(
    () => exportModArchiveBlob(futureTargetMod, 'universal', { confirmWarnings: true }),
    ExportBlockedError
  );

  const futureMaxMod = {
    ...fresh,
    manifest: { ...fresh.manifest, maxGameVersion: nextFutureVersion },
  };
  const futureMaxVal = await validateModProject(futureMaxMod, [futureMaxMod], 'universal');
  assert.ok(
    futureMaxVal.issues.some(
      (i) => i.severity === 'error' && i.code === 'INVALID_MAX_GAME_VERSION'
    ),
    JSON.stringify(futureMaxVal.issues)
  );
  await assert.rejects(
    () => exportModArchiveBlob(futureMaxMod, 'universal', { confirmWarnings: true }),
    ExportBlockedError
  );

  const futureMinMod = {
    ...fresh,
    manifest: { ...fresh.manifest, minGameVersion: nextFutureVersion, supportedGameVersion: CURRENT_GAME_VERSION },
  };
  const futureMinVal = await validateModProject(futureMinMod, [futureMinMod], 'universal');
  assert.ok(futureMinVal.errorCount > 0);
  await assert.rejects(
    () => exportModArchiveBlob(futureMinMod, 'universal', { confirmWarnings: true }),
    ExportBlockedError
  );

  // Inverted range (min > target) & (max < target)
  assert.equal(validateMinGameVersion('1.1.4', '1.1.3', '1.1.3', '1.1.4').valid, false);
  assert.equal(validateMinGameVersion('1.1.4', '1.1.3', '1.1.3', '1.1.4').code, 'above_target');
  const invertedMinMod = {
    ...fresh,
    manifest: {
      ...fresh.manifest,
      minGameVersion: incrementPatchVersion(CURRENT_GAME_VERSION),
      supportedGameVersion: CURRENT_GAME_VERSION,
      maxGameVersion: CURRENT_GAME_VERSION,
    },
  };
  const invertedMinVal = await validateModProject(invertedMinMod, [invertedMinMod], 'universal');
  assert.ok(
    invertedMinVal.issues.some(
      (i) => i.severity === 'error' && (i.code === 'INVALID_GAME_VERSION_RANGE' || i.code === 'UNSUPPORTED_GAME_VERSION')
    )
  );

  // 5. Tampered .woamod package claiming nextFutureVersion fails runtime diagnostics
  const validExp = await exportModArchiveBlob(fresh, 'universal', { confirmWarnings: true });
  const validBytes = new Uint8Array(await validExp.blob.arrayBuffer());
  const tamperedZip = await JSZip.loadAsync(validBytes);
  const baseModJson = JSON.parse(await tamperedZip.file('mod.json')!.async('string')) as Record<string, unknown>;
  tamperedZip.file(
    'mod.json',
    JSON.stringify({ ...baseModJson, supportedGameVersion: nextFutureVersion, maxGameVersion: nextFutureVersion })
  );
  const tamperedDiag = await diagnoseWoamodPackage(
    await tamperedZip.generateAsync({ type: 'uint8array' })
  );
  assert.equal(tamperedDiag.valid, false);
  assert.ok(tamperedDiag.errors.some((e) => e.includes(nextFutureVersion) && e.includes(CURRENT_GAME_VERSION)));

  // 6. Dynamic host 1.1.27 (no hardcoding): accepts 1.1.24..1.1.27, rejects 1.1.28
  assert.equal(validateSupportedGameVersion('1.1.27', '1.1.24', '1.1.27').valid, true);
  assert.equal(validateSupportedGameVersion('1.1.28', '1.1.24', '1.1.27').code, 'above_current');
  assert.equal(
    evaluateModCompatibility(
      { manifest: { supportedGameVersion: '1.1.27', minGameVersion: '1.1.24', maxGameVersion: '1.1.27' } },
      { currentGameVersion: '1.1.27', minSupportedGameVersion: '1.1.24' }
    ).compatible,
    true
  );

  // 7. Older / Future-tampered mod non-destructive preservation & explicit migration
  const oldZip = new JSZip();
  oldZip.file(
    'mod.json',
    JSON.stringify({
      $schema: 'woa.mod.v1',
      schemaVersion: 1,
      packageFormatVersion: 1,
      modId: 'com.test.older_mod_preserve',
      name: 'Older Relic Pack',
      version: '1.0.0',
      author: 'OldCreator',
      description: 'Targets MIN_SUPPORTED_GAME_VERSION without maxGameVersion; must preserve data on import and migrate cleanly.',
      supportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      categories: ['Weapons'],
    })
  );
  oldZip.file(
    'data/weapons.json',
    JSON.stringify({
      schemaVersion: 1,
      contentType: 'weapons',
      entries: [{ id: 'com.test.older_mod_preserve:sun_blade', name: 'Sun Blade', damage: 52 }],
    })
  );
  const importedOld = await importModFromFile(
    new File([await oldZip.generateAsync({ type: 'blob' })], 'older.woamod')
  );
  assert.equal(importedOld.manifest.supportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(importedOld.manifest.maxGameVersion, undefined);

  const assessment = assessManifestCompatibilityAndMigration(importedOld.manifest);
  assert.equal(assessment.status, 'migration_recommended');

  const migratedManifest = migrateManifestGameCompatibility(importedOld.manifest);
  assert.equal(migratedManifest.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(migratedManifest.supportedGameVersion, CURRENT_GAME_VERSION);
  assert.equal(migratedManifest.maxGameVersion, CURRENT_GAME_VERSION);
  const migratedProject = { ...importedOld, manifest: migratedManifest };
  const migratedContents = resolveProjectContents(migratedProject);
  assert.equal(migratedContents.weapons.length, 1);
  assert.equal(migratedContents.weapons[0].name, 'Sun Blade');
});

test('DYNAMIC BUILD-TIME GAME VERSION RESOLUTION: independent min=1.1.24 with workflow inputs 1.1.3, 1.1.4, 1.1.31, 1.1.32, 1.2.0, 2.0.0, and invalid-version', () => {
  const rootDir = process.cwd();

  // 1. Tag normalization across supported formats
  assert.equal(normalizeGameVersionTag('1.1.3'), '1.1.3');
  assert.equal(normalizeGameVersionTag('v1.1.3'), '1.1.3');
  assert.equal(normalizeGameVersionTag('v1.1.31'), '1.1.31');
  assert.equal(normalizeGameVersionTag('refs/tags/v1.1.4'), '1.1.4');
  assert.equal(normalizeGameVersionTag('woa-v1.2.0'), '1.2.0');
  assert.equal(normalizeGameVersionTag('2.0.0'), '2.0.0');
  assert.equal(normalizeGameVersionTag('1.9.x'), null);
  assert.equal(normalizeGameVersionTag('v1.2'), null);
  assert.equal(normalizeGameVersionTag('invalid-version'), null);
  assert.equal(normalizeGameVersionTag('abc'), null);
  assert.equal(normalizeGameVersionTag('hello'), null);
  assert.equal(normalizeGameVersionTag('1'), null);
  assert.equal(normalizeGameVersionTag('1.x.3'), null);
  assert.equal(normalizeGameVersionTag(''), null);

  // 2. Release mode MUST fail explicitly if no game version is supplied (never fall back silently)
  assert.throws(
    () => resolveGameVersionConfig({ rootDir, releaseMode: true, env: {} }),
    /Release\/build requires a valid World of Adventure game version/i
  );

  // 3. TESTS 1-6: Independent minimumSupportedGameVersion=1.1.24 with any valid SemVer INPUT_GAME_VERSION
  for (const ver of ['1.1.3', '1.1.4', '1.1.31', '1.1.32', '1.2.0', '2.0.0']) {
    const resolved = resolveGameVersionConfig({
      rootDir,
      releaseMode: true,
      env: { INPUT_GAME_VERSION: ver },
    });
    assert.equal(resolved.currentGameVersion, ver);
    assert.equal(resolved.minSupportedGameVersion, '1.1.24');
    assert.equal(resolved.source, 'env:INPUT_GAME_VERSION');
  }

  // TEST 7: Invalid SemVer values fail with a clear invalid-SemVer error
  for (const badInput of ['invalid-version', 'abc', 'hello', '1', '1.x.3']) {
    assert.throws(
      () =>
        resolveGameVersionConfig({
          rootDir,
          releaseMode: true,
          env: { INPUT_GAME_VERSION: badInput },
        }),
      /Invalid World of Adventure game version/i
    );
  }

  const resolvedTag200 = resolveGameVersionConfig({
    rootDir,
    releaseMode: true,
    tag: 'refs/tags/v2.0.0',
    env: {},
  });
  assert.equal(resolvedTag200.currentGameVersion, '2.0.0');
  assert.equal(resolvedTag200.minSupportedGameVersion, '1.1.24');
  assert.equal(resolvedTag200.source, 'git-tag');

  // 4. Isolated subprocess check for 1.1.3 & 1.1.4 (< 1.1.24): runtime loads cleanly,
  //    preserves both values independently, and evaluates 1.1.24 mods as incompatible.
  for (const oldVer of ['1.1.3', '1.1.4']) {
    const compatProbe = [
      "import assert from 'node:assert/strict';",
      "import { CURRENT_GAME_VERSION, MIN_SUPPORTED_GAME_VERSION, evaluateModCompatibility } from './src/core/api/woaModApiSpec.ts';",
      "import { getBuildMetadata } from './src/core/version.ts';",
      "const expected = process.env.EXPECTED_VER;",
      "assert.equal(CURRENT_GAME_VERSION, expected);",
      "assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');",
      "const meta = getBuildMetadata();",
      "assert.equal(meta.currentGameVersion, expected);",
      "assert.equal(meta.minSupportedGameVersion, '1.1.24');",
      "const res = evaluateModCompatibility({ manifest: { supportedGameVersion: '1.1.24', minGameVersion: '1.1.24' } });",
      "assert.equal(res.compatible, false);",
      "assert.equal(res.gameVersionCompatible, false);",
      "console.log('OK_OLD:' + expected);",
    ].join('\n');

    const oldOut = execFileSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', compatProbe],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          WOA_GAME_VERSION: oldVer,
          WOA_MIN_SUPPORTED_GAME_VERSION: '1.1.24',
          WOA_RELEASE_BUILD: 'true',
          WOA_GAME_VERSION_SOURCE: 'env:INPUT_GAME_VERSION',
          EXPECTED_VER: oldVer,
        },
        encoding: 'utf8',
      }
    );
    assert.match(oldOut, new RegExp(`OK_OLD:${oldVer.replace(/\./g, '\\.')}`));
  }

  // 5. End-to-end simulated releases (>= 1.1.24: 1.1.31, 1.1.32, 1.2.0, 2.0.0) in fresh isolated processes
  for (const expectedVer of ['1.1.31', '1.1.32', '1.2.0', '2.0.0']) {
    const probeScript = [
      "import assert from 'node:assert/strict';",
      "import JSZip from 'jszip';",
      "import { CURRENT_GAME_VERSION, MIN_SUPPORTED_GAME_VERSION, evaluateModCompatibility, incrementPatchVersion } from './src/core/api/woaModApiSpec.ts';",
      "import { createModProject } from './src/core/project/modScaffolder.ts';",
      "import { exportModArchiveBlob, diagnoseWoamodPackage } from './src/core/builder/modBuilder.ts';",
      "import { getBuildMetadata } from './src/core/version.ts';",
      "const expected = process.env.EXPECTED_VER;",
      "assert.equal(CURRENT_GAME_VERSION, expected);",
      "assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');",
      "const meta = getBuildMetadata();",
      "assert.equal(meta.currentGameVersion, expected);",
      "assert.equal(meta.minSupportedGameVersion, '1.1.24');",
      "assert.equal(meta.modCreatorVersion, '1.0.0');",
      "const mod = createModProject({ modId: 'com.test.sim_release', name: 'Sim Release Mod', version: '1.0.0', author: 'CI', description: 'Simulated release check.', supportedGameVersion: CURRENT_GAME_VERSION, categories: ['Items'], templateId: 'blank' });",
      "assert.equal(mod.manifest.supportedGameVersion, expected);",
      "assert.equal(mod.manifest.maxGameVersion, expected);",
      "assert.equal(mod.manifest.minGameVersion, '1.1.24');",
      "const exp = await exportModArchiveBlob(mod, 'universal', { confirmWarnings: true });",
      "const bytes = new Uint8Array(await exp.blob.arrayBuffer());",
      "const zip = await JSZip.loadAsync(bytes);",
      "const modJson = JSON.parse(await zip.file('mod.json').async('string'));",
      "assert.equal(modJson.currentGameVersion, expected);",
      "assert.equal(modJson.supportedGameVersion, expected);",
      "assert.equal(modJson.targetGameVersion, expected);",
      "assert.equal(modJson.minimumGameVersion, '1.1.24');",
      "assert.equal(modJson.maximumGameVersion, expected);",
      "assert.equal(modJson.buildMetadata.currentGameVersion, expected);",
      "const diag = await diagnoseWoamodPackage(bytes);",
      "assert.equal(diag.valid, true);",
      "assert.equal(diag.currentGameVersion, expected);",
      "const nextVer = incrementPatchVersion(expected);",
      "assert.equal(evaluateModCompatibility({ manifest: { supportedGameVersion: expected, minGameVersion: '1.1.24' } }).compatible, true);",
      "assert.equal(evaluateModCompatibility({ manifest: { supportedGameVersion: nextVer, minGameVersion: '1.1.24' } }).compatible, false);",
      "console.log('OK:' + expected);",
    ].join('\n');

    const output = execFileSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', probeScript],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          WOA_GAME_VERSION: `v${expectedVer}`,
          WOA_MIN_SUPPORTED_GAME_VERSION: '1.1.24',
          WOA_RELEASE_BUILD: 'true',
          WOA_GAME_VERSION_SOURCE: 'git-tag',
          EXPECTED_VER: expectedVer,
        },
        encoding: 'utf8',
      }
    );
    assert.match(output, new RegExp(`OK:${expectedVer.replace(/\./g, '\\.')}`));
  }
});

test('MOD API VERSION NORMALIZATION & COMPATIBILITY SUITE (Tests A-G + Skyreach Relics & Content Preservation)', async () => {
  // Test A: New mod creation + Skyreach Relics starter mod receive numeric integer modApiVersion === 1
  assert.equal(typeof WOA_MOD_API_VERSION, 'number');
  assert.equal(WOA_MOD_API_VERSION, 1);
  assert.equal(MAX_SUPPORTED_MOD_API_VERSION, 1);

  const created = createModProject({
    modId: 'com.test.api_new_mod',
    name: 'API Integer New Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'Verifies numeric integer modApiVersion = 1.',
    supportedGameVersion: DEFAULT_GAME_VERSION,
    categories: ['Items'],
    templateId: 'blank',
  });
  assert.equal(created.manifest.modApiVersion, 1);
  assert.equal(typeof created.manifest.modApiVersion, 'number');

  const createdExp = await exportModArchiveBlob(created, 'universal', { confirmWarnings: true });
  const createdZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
  const createdModJson = JSON.parse(await createdZip.file('mod.json')!.async('string')) as Record<string, unknown>;
  const createdCompatJson = JSON.parse(await createdZip.file('compatibility.json')!.async('string')) as Record<string, unknown>;
  assert.equal(createdModJson.modApiVersion, 1);
  assert.equal(createdModJson.minModApiVersion, 1);
  assert.equal(typeof createdModJson.modApiVersion, 'number');
  assert.equal(createdCompatJson.modApiVersion, 1);
  assert.equal(createdCompatJson.maximumSupportedModApiVersion, 1);

  // Test B: Imported .woamod with modApiVersion: 1 passes against runtime max 1
  const reimportedCreated = await importModFromFile(
    new File([await createdExp.blob.arrayBuffer()], 'api_new_mod.woamod', { type: 'application/zip' })
  );
  assert.equal(reimportedCreated.manifest.modApiVersion, 1);
  const reimportedVal = await validateModProject(reimportedCreated, [reimportedCreated], 'universal');
  assert.equal(reimportedVal.errorCount, 0, JSON.stringify(reimportedVal.issues));
  assert.equal(reimportedVal.modApiVersion, 1);
  assert.equal(reimportedVal.compatibility?.modApiCompatible, true);
  const reimportedDiag = await diagnoseWoamodPackage(new Uint8Array(await createdExp.blob.arrayBuffer()));
  assert.equal(reimportedDiag.valid, true, JSON.stringify(reimportedDiag.errors));
  assert.equal(reimportedDiag.modApiVersion, 1);

  // Test C: Higher unsupported API version (modApiVersion: 2) rejected against runtime max 1
  const futureApiCompat = evaluateModCompatibility({
    manifest: {
      supportedGameVersion: CURRENT_GAME_VERSION,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      modApiVersion: 2,
      schemaVersion: 2,
      packageFormatVersion: 2,
    },
  });
  assert.equal(futureApiCompat.modApiCompatible, false);
  assert.equal(futureApiCompat.compatible, false);
  assert.ok(futureApiCompat.reasons.some((r) => /Mod API v2.*v1/i.test(r)), JSON.stringify(futureApiCompat.reasons));

  const futureApiProj: ModProject = {
    ...created,
    manifest: { ...created.manifest, modApiVersion: 2 },
    files: created.files.map((f) =>
      f.path === 'mod.manifest.json'
        ? { ...f, content: JSON.stringify({ ...created.manifest, modApiVersion: 2 }, null, 2) }
        : f
    ),
  };
  const futureApiVal = await validateModProject(futureApiProj, [futureApiProj], 'universal');
  assert.ok(
    futureApiVal.issues.some((i) => i.severity === 'error' && i.code === 'INCOMPATIBLE_MOD_API_VERSION'),
    JSON.stringify(futureApiVal.issues)
  );
  await assert.rejects(
    () => exportModArchiveBlob(futureApiProj, 'universal', { confirmWarnings: true }),
    ExportBlockedError
  );

  const futureApiZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
  futureApiZip.file('mod.json', JSON.stringify({ ...createdModJson, modApiVersion: 2 }));
  const futureApiDiag = await diagnoseWoamodPackage(await futureApiZip.generateAsync({ type: 'uint8array' }));
  assert.equal(futureApiDiag.valid, false);
  assert.equal(futureApiDiag.modApiVersion, 2);
  assert.ok(futureApiDiag.errors.some((e) => /Mod API v2.*v1/i.test(e)), JSON.stringify(futureApiDiag.errors));

  // Test D: Invalid modApiVersion (-1, "-1", "v-1", NaN, 1.5, "abc", null) reported cleanly, never "v-1"
  const invalidValues: unknown[] = [-1, '-1', 'v-1', Number.NaN, 1.5, 'abc', null];
  for (const badVal of invalidValues) {
    const parsedBad = parseModApiVersion(badVal);
    assert.equal(parsedBad.status, 'invalid', `Expected ${String(badVal)} to be invalid`);

    const badEval = evaluateModCompatibility({
      manifest: {
        supportedGameVersion: CURRENT_GAME_VERSION,
        minGameVersion: MIN_SUPPORTED_GAME_VERSION,
        modApiVersion: badVal as number,
        schemaVersion: 2,
        packageFormatVersion: 2,
      },
    });
    assert.equal(badEval.modApiCompatible, false);
    assert.equal(badEval.compatible, false);
    assert.ok(
      badEval.reasons.some((r) => /invalid or missing Mod API version/i.test(r)),
      `Unexpected reason for ${String(badVal)}: ${JSON.stringify(badEval.reasons)}`
    );
    assert.ok(
      !badEval.reasons.some((r) => /v-1/i.test(r)),
      `Must never emit v-1 for ${String(badVal)}: ${JSON.stringify(badEval.reasons)}`
    );

    const badProj: ModProject = {
      ...created,
      manifest: { ...created.manifest, modApiVersion: badVal as number },
      files: created.files.map((f) =>
        f.path === 'mod.manifest.json'
          ? {
              ...f,
              content: JSON.stringify(
                { ...created.manifest, modApiVersion: Number.isNaN(badVal as number) ? 'NaN' : badVal },
                null,
                2
              ),
            }
          : f
      ),
    };
    const badValReport = await validateModProject(badProj, [badProj], 'universal');
    assert.ok(
      badValReport.issues.some((i) => i.severity === 'error' && i.code === 'INVALID_MOD_API_VERSION'),
      `Expected INVALID_MOD_API_VERSION for ${String(badVal)}: ${JSON.stringify(badValReport.issues)}`
    );
    assert.ok(
      !badValReport.issues.some((i) => /v-1/i.test(i.problem)),
      `Validator must never emit v-1 for ${String(badVal)}`
    );
    await assert.rejects(
      () => exportModArchiveBlob(badProj, 'universal', { confirmWarnings: true }),
      ExportBlockedError
    );

    const tamperedZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
    tamperedZip.file(
      'mod.json',
      JSON.stringify({
        ...createdModJson,
        modApiVersion: Number.isNaN(badVal as number) ? 'NaN' : badVal,
      })
    );
    const badDiag = await diagnoseWoamodPackage(await tamperedZip.generateAsync({ type: 'uint8array' }));
    assert.equal(badDiag.valid, false);
    assert.equal(badDiag.modApiVersion, undefined);
    assert.ok(
      badDiag.errors.some((e) => /invalid or missing Mod API version/i.test(e)),
      `Expected diagnostic invalid/missing error for ${String(badVal)}: ${JSON.stringify(badDiag.errors)}`
    );
    assert.ok(!badDiag.errors.some((e) => /v-1/i.test(e)));
  }

  // Test E: Missing modApiVersion -> legacy v1 applies policy (1), v2 rejects clearly as missing (never -1)
  const legacyMissingZip = new JSZip();
  legacyMissingZip.file(
    'mod.json',
    JSON.stringify({
      $schema: 'woa.mod.v1',
      schemaVersion: 1,
      packageFormatVersion: 1,
      modId: 'com.test.legacy_missing_api',
      name: 'Legacy Missing API',
      version: '1.0.0',
      author: 'OldDev',
      description: 'Legacy v1 package omitting modApiVersion.',
      supportedGameVersion: MIN_SUPPORTED_GAME_VERSION,
      minGameVersion: MIN_SUPPORTED_GAME_VERSION,
      categories: ['Items'],
    })
  );
  legacyMissingZip.file(
    'data/registry.json',
    JSON.stringify({
      schemaVersion: 1,
      modId: 'com.test.legacy_missing_api',
      categories: ['Items'],
      entries: [],
    })
  );
  legacyMissingZip.file(
    'data/items.json',
    JSON.stringify({
      schemaVersion: 1,
      contentType: 'items',
      entries: [
        {
          id: 'com.test.legacy_missing_api:coin',
          name: 'Old Coin',
          description: 'An ancient coin from v1.',
          icon: 'woa:icons/coin',
          category: 'consumable',
          rarity: 'common',
          stackSize: 64,
          weight: 0.1,
          value: 10,
        },
      ],
    })
  );
  const legacyMissingBytes = await legacyMissingZip.generateAsync({ type: 'uint8array' });
  const legacyMissingDiag = await diagnoseWoamodPackage(legacyMissingBytes);
  assert.equal(legacyMissingDiag.valid, true, JSON.stringify(legacyMissingDiag.errors));
  assert.equal(legacyMissingDiag.modApiVersion, 1);

  const importedLegacyMissing = await importModFromFile(
    new File([await legacyMissingZip.generateAsync({ type: 'blob' })], 'legacy_missing.woamod')
  );
  assert.equal(importedLegacyMissing.manifest.modApiVersion, 1);
  assert.equal(importedLegacyMissing.manifest.supportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(importedLegacyMissing.manifest.minGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.equal(importedLegacyMissing.manifest.maxGameVersion, undefined);
  const legacyReExported = await exportModArchiveBlob(importedLegacyMissing, 'universal', { confirmWarnings: true });
  const legacyReExportZip = await JSZip.loadAsync(await legacyReExported.blob.arrayBuffer());
  const legacyReExportJson = JSON.parse(await legacyReExportZip.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.equal(legacyReExportJson.modApiVersion, 1);

  // Missing modApiVersion on v2 manifest must fail cleanly as MISSING_MOD_API_VERSION (never -1)
  const v2MissingNorm = normalizeModManifest(
    {
      schemaVersion: 2,
      packageFormatVersion: 2,
      modId: 'com.test.v2_missing_api',
      supportedGameVersion: CURRENT_GAME_VERSION,
    },
    { mode: 'runtime' }
  );
  assert.equal(v2MissingNorm.modApi.compatible, false);
  assert.equal(v2MissingNorm.modApi.errorCode, 'MISSING_MOD_API_VERSION');
  assert.equal(v2MissingNorm.modApi.resolvedVersion, undefined);

  const v2MissingZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
  const v2MissingManifest = { ...createdModJson };
  delete v2MissingManifest.modApiVersion;
  delete v2MissingManifest.modApiSchema;
  v2MissingZip.file('mod.json', JSON.stringify(v2MissingManifest));
  const v2MissingDiag = await diagnoseWoamodPackage(await v2MissingZip.generateAsync({ type: 'uint8array' }));
  assert.equal(v2MissingDiag.valid, false);
  assert.ok(v2MissingDiag.errors.some((e) => /invalid or missing Mod API version/i.test(e)));
  assert.ok(!v2MissingDiag.errors.some((e) => /v-1/i.test(e)));

  // Test F: Round-trip preservation (including modApiVersion: 0 and legacy "1.0.0" upgrade on import)
  const apiZeroZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
  apiZeroZip.file('mod.json', JSON.stringify({ ...createdModJson, modApiVersion: 0, minModApiVersion: 0 }));
  const importedZero = await importModFromFile(
    new File([await apiZeroZip.generateAsync({ type: 'blob' })], 'api_zero.woamod')
  );
  assert.equal(importedZero.manifest.modApiVersion, 0);
  const zeroVal = await validateModProject(importedZero, [importedZero], 'universal');
  assert.equal(zeroVal.errorCount, 0, JSON.stringify(zeroVal.issues));
  assert.equal(zeroVal.modApiVersion, 0);

  const legacySemverZip = await JSZip.loadAsync(await createdExp.blob.arrayBuffer());
  legacySemverZip.file('mod.json', JSON.stringify({ ...createdModJson, modApiVersion: '1.0.0', minModApiVersion: '1.0.0' }));
  const importedSemver = await importModFromFile(
    new File([await legacySemverZip.generateAsync({ type: 'blob' })], 'legacy_semver.woamod')
  );
  assert.equal(importedSemver.manifest.modApiVersion, 1);
  assert.equal(importedSemver.manifest.minModApiVersion, 1);

  // Test G: Game version, creator version, schema version remain decoupled from integer modApiVersion
  assert.equal(APP_VERSION, '1.0.0');
  assert.equal(MIN_SUPPORTED_GAME_VERSION, '1.1.24');
  assert.equal(CURRENT_MOD_CONTENT_SCHEMA_VERSION, 2);
  assert.equal(WOA_MOD_API_VERSION, 1);

  // Skyreach Relics full pipeline + preservation of all content categories & directories
  const skyreach = createStarterSampleProject();
  assert.equal(skyreach.manifest.modApiVersion, 1);
  const skyreachVal = await validateModProject(skyreach, [skyreach], 'universal');
  assert.equal(skyreachVal.errorCount, 0, JSON.stringify(skyreachVal.issues));
  assert.equal(skyreachVal.modApiVersion, 1);
  const skyreachExp = await exportModArchiveBlob(skyreach, 'universal', { confirmWarnings: true });
  const skyreachBytes = new Uint8Array(await skyreachExp.blob.arrayBuffer());
  const skyreachDiag = await diagnoseWoamodPackage(skyreachBytes, skyreach);
  assert.equal(skyreachDiag.valid, true, JSON.stringify(skyreachDiag.errors));
  assert.equal(skyreachDiag.modApiVersion, 1);
  assert.ok(skyreachDiag.contentCounts.weapons > 0);
  assert.ok(skyreachDiag.contentCounts.items > 0);
  assert.ok(skyreachDiag.contentCounts.npcs > 0);
  assert.ok(skyreachDiag.contentCounts.buildings > 0);
  assert.ok(skyreachDiag.contentCounts.quests > 0);

  const skyreachZip = await JSZip.loadAsync(skyreachBytes);
  const skyreachModJson = JSON.parse(await skyreachZip.file('mod.json')!.async('string')) as Record<string, unknown>;
  assert.equal(skyreachModJson.modApiVersion, 1);
  assert.equal(skyreachModJson.currentGameVersion, CURRENT_GAME_VERSION);
  assert.equal(skyreachModJson.minSupportedGameVersion, MIN_SUPPORTED_GAME_VERSION);
  assert.ok(skyreachZip.file('data/weapons.json'));
  assert.ok(skyreachZip.file('data/items.json'));
  assert.ok(skyreachZip.file('data/npcs.json'));
  assert.ok(skyreachZip.file('data/buildings.json'));
  assert.ok(skyreachZip.file('data/quests.json'));
  assert.ok(skyreachZip.file('localization/en.json'));

  const reimportedSkyreach = await importModFromFile(
    new File([skyreachBytes.buffer], 'skyreach_relics.woamod', { type: 'application/zip' })
  );
  assert.equal(reimportedSkyreach.manifest.modApiVersion, 1);
  const reimportedSkyreachVal = await validateModProject(reimportedSkyreach, [reimportedSkyreach], 'universal');
  assert.equal(reimportedSkyreachVal.errorCount, 0, JSON.stringify(reimportedSkyreachVal.issues));
  assert.equal(reimportedSkyreachVal.modApiVersion, 1);
});






