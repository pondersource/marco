import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';

const prior = await readFile('atomic/marco-0.1.0.js', 'utf8');
const land = prior.match(/const landData\s*=\s*'([^']+)'/u)?.[1];
if (!land) throw new Error('Cannot find the bundled Natural Earth fallback');

const standaloneStorageStub = `
  function unavailable() { throw new Error('This build uses Atomic Drive for storage'); }
  export { unavailable as createRemoteStorage, unavailable as createStorageWidget };
`;

const built = await build({
  mode: 'production',
  define: { 'import.meta.env.VITE_MARCO_ATOMIC': '"true"' },
  plugins: [
    {
      name: 'marco-atomic-inputs',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'virtual:marco-land') return '\0marco-land';
        if (
          importer?.endsWith('/app/services/storage.js') &&
          id === '../utils/storage-backend'
        ) {
          return '\0marco-standalone-storage';
        }
        if (
          importer?.endsWith('/app/services/image-processor.js') &&
          id.endsWith('image-processor?worker')
        ) {
          return '\0marco-standalone-worker';
        }
      },
      load(id) {
        if (id === '\0marco-land')
          return `export default ${JSON.stringify(land)};`;
        if (
          id === '\0marco-standalone-storage' ||
          id.endsWith('/app/utils/storage-backend.js')
        )
          return standaloneStorageStub;
        if (id === '\0marco-standalone-worker')
          return 'export default undefined;';
      },
    },
  ],
  build: {
    write: false,
    minify: 'oxc',
    copyPublicDir: false,
    assetsInlineLimit: 1_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      input: { atomic: 'app/atomic-view.js' },
      preserveEntrySignatures: 'strict',
      output: { codeSplitting: false },
    },
  },
});
const output = (Array.isArray(built) ? built : [built]).flatMap(
  ({ output }) => output,
);
const chunks = output.filter((file) => file.type === 'chunk');
const chunk = chunks[0];
if (
  chunks.length !== 1 ||
  chunk?.exports.join() !== 'view' ||
  chunk.imports.length ||
  chunk.dynamicImports.some((name) => name !== chunk.fileName)
) {
  throw new Error(
    `Marco must produce a single self-contained view module: ${JSON.stringify(chunks.map(({ fileName, exports, imports, dynamicImports }) => ({ fileName, exports, imports, dynamicImports })))}`,
  );
}
const css = output
  .filter((file) => file.fileName.endsWith('.css'))
  .map(({ source }) => source)
  .join('\n');
if (!css) throw new Error('The hosted app styles are missing');
const code = `const marcoStyle = document.createElement('style');\nmarcoStyle.textContent = ${JSON.stringify(css)};\ndocument.head.append(marcoStyle);\n${chunk.code}`;
if (Buffer.byteLength(code) > 4 * 1024 * 1024)
  throw new Error('The Atomic bundle exceeds the 4 MiB limit');
const file = 'atomic/marco-0.2.0.js';
await writeFile(file, code);
const integrity = `sha384-${createHash('sha384').update(code).digest('base64')}`;
await writeFile(`${file}.integrity`, `${integrity}\n`);
console.log(`${file}: ${integrity}`);
