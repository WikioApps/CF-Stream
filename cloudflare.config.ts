import { bindings, defineConfig } from 'cf/config';

const usersNamespace = process.env.USERS_KV_ID;

export default defineConfig({
  worker: {
    name: 'cf-stream',
    entrypoint: './src/index.js',
    compatibilityDate: '2026-12-03',
    env: {
      USERS: usersNamespace ? bindings.kv({ id: usersNamespace }) : undefined,
    },
  },
});
