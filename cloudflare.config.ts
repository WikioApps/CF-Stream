import { bindings, defineConfig, exports } from 'cf/config';

const name = 'cf-stream';
export default defineConfig({
  worker: {
    name,
    entrypoint: './src/index.js',
    compatibilityDate: '2026-12-14',
    exports: {
      ArchiveRoom: exports.durableObject({ storage: 'sqlite' }),
      BotDesk: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      TELEGRAM_TOKEN: bindings.secret(),
      OWNER_IDS: bindings.secret(),
      SECRET: bindings.secret(),
      ARCHIVES: bindings.durableObject({ worker: name, exportName: 'ArchiveRoom' }),
      DESK: bindings.durableObject({ worker: name, exportName: 'BotDesk' }),
      RELEASE: bindings.versionMetadata(),
    },
    observability: {
      enabled: true,
      headSamplingRate: 0.05,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 0, persist: false },
    },
  },
});
