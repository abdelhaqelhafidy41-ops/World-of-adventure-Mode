#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGameVersionConfig } from './resolve-game-version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const resolved = resolveGameVersionConfig({ rootDir, env: process.env });

const env = {
  ...process.env,
  WOA_GAME_VERSION: resolved.currentGameVersion,
  VITE_WOA_GAME_VERSION: resolved.currentGameVersion,
  WOA_MIN_SUPPORTED_GAME_VERSION: resolved.minSupportedGameVersion,
  VITE_WOA_MIN_SUPPORTED_GAME_VERSION: resolved.minSupportedGameVersion,
  WOA_GAME_VERSION_SOURCE: resolved.source,
};

const result = spawnSync(
  process.execPath,
  [
    path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    '--test',
    'tests/crossPlatform.test.ts',
    'tests/losslessPreservation.test.ts',
    'tests/canonicalWoamodSchema.test.ts',
    'tests/assetPipeline.test.ts',
    ...process.argv.slice(2),
  ],
  {
    cwd: rootDir,
    env,
    stdio: 'inherit',
  }
);

process.exit(result.status ?? 1);
