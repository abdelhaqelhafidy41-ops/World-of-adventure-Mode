/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WOA_GAME_VERSION?: string;
  readonly VITE_WOA_MIN_SUPPORTED_GAME_VERSION?: string;
  readonly VITE_WOA_GAME_VERSION_SOURCE?: string;
  readonly VITE_WOA_BUILD_TIMESTAMP?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
