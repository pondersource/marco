const { defineConfig } = require('@playwright/test');

const app = (name, port, env) => ({
  command: `pnpm exec vite build --outDir acceptance/build/${name} --logLevel error && pnpm exec vite preview --outDir acceptance/build/${name} --host 127.0.0.1 --port ${port} --strictPort`,
  cwd: '..',
  env,
  url: `http://127.0.0.1:${port}`,
  timeout: 240_000,
  stderr: 'ignore',
});

module.exports = defineConfig({
  testDir: '.',
  testMatch: '*.spec.cjs',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  use: { locale: 'en-US', serviceWorkers: 'block', actionTimeout: 15_000 },
  projects: [
    {
      name: 'stub',
      testIgnore: 'remotestorage.spec.cjs',
      use: { baseURL: 'http://127.0.0.1:8290' },
    },
    {
      name: 'real rs.js',
      testMatch: 'remotestorage.spec.cjs',
      use: { baseURL: 'http://127.0.0.1:8291' },
    },
  ],
  webServer: [
    // RS_STUB replaces rs.js with rs-stub/, see vite.config.mjs.
    app('stub', 8290, { RS_STUB: '1' }),
    app('real', 8291, {}),
    {
      command: 'node rs-stub/storage-server.cjs 8292',
      url: 'http://127.0.0.1:8292',
    },
  ],
});
