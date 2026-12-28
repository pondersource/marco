import { defineConfig } from 'vite';
import { extensions, ember } from '@embroider/vite';
import { babel } from '@rollup/plugin-babel';
import { fileURLToPath } from 'node:url';

// The browser tests replace rs.js, see acceptance/rs-stub/README.md.
const stub = fileURLToPath(
  new URL('./acceptance/rs-stub/index.mjs', import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: process.env.RS_STUB
      ? [{ find: /^remotestoragejs$/, replacement: stub }]
      : [],
  },
  server: {
    host: '0.0.0.0',
  },
  plugins: [
    ember(),
    // extra plugins here
    babel({
      babelHelpers: 'runtime',
      extensions,
    }),
  ],
});
