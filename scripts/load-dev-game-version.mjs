import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGameVersionConfig } from './resolve-game-version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

export function ensureDevGameVersionEnv() {
  const resolved = resolveGameVersionConfig({ rootDir, env: process.env });
  if (!process.env.WOA_GAME_VERSION) {
    process.env.WOA_GAME_VERSION = resolved.currentGameVersion;
  }
  if (!process.env.VITE_WOA_GAME_VERSION) {
    process.env.VITE_WOA_GAME_VERSION = resolved.currentGameVersion;
  }
  if (!process.env.WOA_MIN_SUPPORTED_GAME_VERSION) {
    process.env.WOA_MIN_SUPPORTED_GAME_VERSION = resolved.minSupportedGameVersion;
  }
  if (!process.env.VITE_WOA_MIN_SUPPORTED_GAME_VERSION) {
    process.env.VITE_WOA_MIN_SUPPORTED_GAME_VERSION = resolved.minSupportedGameVersion;
  }
  if (!process.env.WOA_GAME_VERSION_SOURCE) {
    process.env.WOA_GAME_VERSION_SOURCE = resolved.source;
  }
  return resolved;
}

ensureDevGameVersionEnv();
