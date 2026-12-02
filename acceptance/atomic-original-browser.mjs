import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';

const { chromium } = await import(
  process.env.MARCO_PLAYWRIGHT_MODULE ?? 'playwright'
);
const code = await readFile('atomic/marco-0.2.0.js', 'utf8');
const origin = 'https://marco.test';
const prefix = 'marco-place/v1:';
const property = (key) => `https://atomicdata.dev/properties/${key}`;
const row = {
  [property('parent')]: 'places-table',
  [property('isA')]: ['place-row'],
  [property('name')]: 'Nijmegen',
  [property('description')]:
    prefix +
    JSON.stringify({
      lat: 51.8449,
      lon: 5.8611,
      list: 'Cities',
      notes: 'Good coffee',
    }),
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 800 },
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const endpoint = request.url();
    if (endpoint === origin + '/host') {
      await route.fulfill({
        contentType: 'text/html',
        body: '<iframe title="Marco" sandbox="allow-scripts allow-modals" width="1090" height="790" src="/frame"></iframe>',
      });
    } else if (endpoint === origin + '/app.js') {
      await route.fulfill({
        contentType: 'text/javascript',
        headers: { 'access-control-allow-origin': '*' },
        body: code,
      });
    } else if (endpoint === origin + '/frame') {
      await route.fulfill({
        contentType: 'text/html',
        headers: {
          'content-security-policy':
            "default-src 'none'; script-src 'nonce-marco-test'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; font-src data:; base-uri 'none'; object-src 'none'",
        },
        body: `<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" nonce="marco-test">
          import { view } from ${JSON.stringify(origin + '/app.js')};
          const row = ${JSON.stringify(row)};
          const resource = () => ({
            subject: 'legacy', get: (name) => row[name],
            set: (name, value) => (row[name] = value),
            save: async () => { document.documentElement.dataset.savedTitle = row[${JSON.stringify(property('name'))}]; },
          });
          const store = {
            getData: async () => ({ table: 'places-table', rowClass: 'place-row' }),
            query: async () => ['legacy'], getMany: async () => [resource()],
            getResource: async () => resource(),
          };
          await view({ root: document.getElementById('root'), store });
        </script>`,
      });
    } else {
      await route.abort();
    }
  });
  await page.goto(origin + '/host');
  const frame = page.frameLocator('iframe[title="Marco"]');
  await frame
    .getByRole('searchbox', { name: 'Search places' })
    .waitFor({ timeout: 15_000 });
  await frame.getByRole('button', { name: 'Menu', exact: true }).click();
  await frame.getByRole('button', { name: 'Saved Places' }).click();
  await frame.getByRole('button', { name: /Cities/ }).click();
  await frame.getByText('Nijmegen', { exact: true }).click();
  await frame.getByRole('button', { name: 'Edit', exact: true }).click();
  await frame.getByLabel('Title').fill('Nijmegen centre');
  await frame.getByRole('button', { name: 'Save', exact: true }).click();
  await frame.getByRole('heading', { name: 'Nijmegen centre' }).waitFor();
  assert.equal(
    await frame.locator('html').getAttribute('data-saved-title'),
    'Nijmegen centre',
  );
  assert.equal(await frame.locator('.rs-widget').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'Original Marco loaded and edited a legacy place in an opaque CSP frame.',
  );
} finally {
  await browser.close();
}
