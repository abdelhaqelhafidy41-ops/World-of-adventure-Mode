import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {resolveGameVersionConfig} from './scripts/resolve-game-version.mjs';

export default defineConfig(({mode}) => {
  const loadedEnv = loadEnv(mode, __dirname, '');
  const mergedEnv = {...loadedEnv, ...process.env};
  const gameVersionConfig = resolveGameVersionConfig({
    rootDir: __dirname,
    env: mergedEnv,
  });
  const buildTimestamp = new Date().toISOString();

  const target = process.env.VITE_TARGET || 'web';
  const isNativeWrapper = target === 'electron' || target === 'capacitor';
  const disablePwa = isNativeWrapper || process.env.VITE_DISABLE_PWA === 'true';

  const rawBase =
    process.env.VITE_BASE_PATH || (isNativeWrapper ? './' : '/');
  const base =
    rawBase === './'
      ? './'
      : rawBase.endsWith('/')
        ? rawBase
        : `${rawBase}/`;
  const manifestPrefix = base === './' ? './' : base;

  return {
    base,
    define: {
      'import.meta.env.VITE_WOA_GAME_VERSION': JSON.stringify(
        gameVersionConfig.currentGameVersion
      ),
      'import.meta.env.VITE_WOA_MIN_SUPPORTED_GAME_VERSION': JSON.stringify(
        gameVersionConfig.minSupportedGameVersion
      ),
      'import.meta.env.VITE_WOA_GAME_VERSION_SOURCE': JSON.stringify(
        gameVersionConfig.source
      ),
      'import.meta.env.VITE_WOA_BUILD_TIMESTAMP': JSON.stringify(
        buildTimestamp
      ),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        disable: disablePwa,
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          id: manifestPrefix,
          name: 'World of Adventure Mod Creator',
          short_name: 'WoA Modder',
          description: 'Standalone offline-first 3D mod development studio for World of Adventure.',
          theme_color: '#0B0F17',
          background_color: '#0B0F17',
          display: 'standalone',
          start_url: manifestPrefix,
          scope: manifestPrefix,
          icons: [
            {
              src: `${manifestPrefix}pwa-192x192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${manifestPrefix}pwa-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${manifestPrefix}pwa-maskable-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(distDir)) {
            const versionJsonPath = path.resolve(__dirname, 'version.json');
            const rootMeta = fs.existsSync(versionJsonPath)
              ? JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'))
              : {};
            const compatMeta = rootMeta.gameCompatibility ?? {};
            const distVersionPayload = {
              version: rootMeta.version ?? '1.0.0',
              versionCode: rootMeta.versionCode ?? 10000,
              appName: rootMeta.appName ?? 'World of Adventure Mod Creator',
              shortName: rootMeta.shortName ?? 'WoA Modder',
              appId: rootMeta.appId ?? 'com.woa.modcreator',
              gameVersion: gameVersionConfig.currentGameVersion,
              currentGameVersion: gameVersionConfig.currentGameVersion,
              minimumSupportedGameVersion: gameVersionConfig.minSupportedGameVersion,
              minSupportedGameVersion: gameVersionConfig.minSupportedGameVersion,
              gameVersionSource: gameVersionConfig.source,
              modApiVersion: compatMeta.modApiVersion ?? 1,
              maximumSupportedModApiVersion:
                compatMeta.maximumSupportedModApiVersion ?? compatMeta.modApiVersion ?? 1,
              contentSchemaVersion: compatMeta.contentSchemaVersion ?? 2,
              packageFormatVersion: compatMeta.packageFormatVersion ?? 2,
              builtAt: buildTimestamp,
              gameCompatibility: {
                ...compatMeta,
                currentGameVersion: gameVersionConfig.currentGameVersion,
                minSupportedGameVersion: gameVersionConfig.minSupportedGameVersion,
                minimumSupportedGameVersion: gameVersionConfig.minSupportedGameVersion,
              },
            };
            fs.writeFileSync(
              path.resolve(distDir, 'version.json'),
              `${JSON.stringify(distVersionPayload, null, 2)}\n`,
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
