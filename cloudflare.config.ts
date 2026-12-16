import { bindings, defineConfig, exports } from 'cf/config';

const name = 'cf-stream';
const productionOrigin = 'https://cf-stream.richapis.workers.dev';

export default defineConfig(({ isPreview, mode }) => {
  const production = !isPreview && mode !== 'development' && mode !== 'test';
  return {
    worker: {
      name,
      entrypoint: './src/index.js',
      compatibilityDate: '2026-12-14',
      compatibilityFlags: ['global_fetch_strictly_public'],
      exports: {
        ArchiveRoom: exports.durableObject({ storage: 'sqlite' }),
        BotDesk: exports.durableObject({ storage: 'sqlite' }),
      },
      env: {
        WEBHOOK_ORIGIN: bindings.text(production ? productionOrigin : ''),
        ARCHIVES: bindings.durableObject({ worker: name, exportName: 'ArchiveRoom' }),
        DESK: bindings.durableObject({ worker: name, exportName: 'BotDesk' }),
        RELEASE: bindings.versionMetadata(),
      },
      observability: {
        enabled: true,
        headSamplingRate: 0.05,
        redactQueryString: true,
        logs: { enabled: true, headSamplingRate: 0.05, invocationLogs: true, persist: true },
        traces: { enabled: true, headSamplingRate: 0, persist: false },
      },
    },
  };
});
