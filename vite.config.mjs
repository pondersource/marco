import { defineConfig } from 'vite';
import { extensions, ember } from '@embroider/vite';
import { babel } from '@rollup/plugin-babel';

export default defineConfig({
  server: {
    host: '0.0.0.0',
  },
  plugins: [
    ember(),
    {
      name: 'marco-standalone-inputs',
      resolveId(id) {
        if (id === 'virtual:marco-land') return '\0marco-empty-land';
      },
      load(id) {
        if (id === '\0marco-empty-land') return 'export default null;';
      },
    },
    // extra plugins here
    babel({
      babelHelpers: 'runtime',
      extensions,
    }),
  ],
});
