// Stands in for the map, search and OpenStreetMap servers, and holds the steps
// that several tests share.
const { expect } = require('@playwright/test');

const bakery = { id: 4242, name: 'Corner Bakery', lat: 52.0907, lon: 5.1214 };

const photonResult = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [bakery.lon, bakery.lat] },
  properties: {
    osm_id: bakery.id,
    osm_type: 'N',
    osm_key: 'shop',
    osm_value: 'bakery',
    name: bakery.name,
    city: 'Utrecht',
  },
};

const osmNode = {
  type: 'node',
  id: bakery.id,
  lat: bakery.lat,
  lon: bakery.lon,
  tags: { name: bakery.name, shop: 'bakery' },
};

const answers = {
  'tiles.openfreemap.org': () => ({ version: 8, sources: {}, layers: [] }),
  'photon.komoot.io': (url) => ({
    type: 'FeatureCollection',
    features: url.searchParams.get('q').toLowerCase().includes('bakery')
      ? [photonResult]
      : [],
  }),
  'www.openstreetmap.org': (url) =>
    url.pathname === `/api/0.6/node/${bakery.id}.json`
      ? { elements: [osmNode] }
      : undefined,
};

const ownHosts = ['127.0.0.1', 'localhost', 'storage.test'];
const isOutside = (url) => !ownHosts.includes(url.hostname);

/** Keeps a browser away from the internet, and starts its map in Utrecht. */
async function fakeWorld(context) {
  await context.route(isOutside, (route) => {
    const url = new URL(route.request().url());
    const json = answers[url.hostname]?.(url);
    return json ? route.fulfill({ json }) : route.abort();
  });
  await context.routeWebSocket(isOutside, (socket) => socket.close());
  await context.addInitScript(() => {
    if (localStorage.getItem('marco:map-view')) return;
    localStorage.setItem(
      'marco:map-view',
      JSON.stringify({ center: [5.12, 52.09], zoom: 14 })
    );
  });
}

async function search(page, text) {
  await page.getByRole('searchbox', { name: 'Search places' }).fill(text);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

/** Makes a place of the user's own at the centre of the map. */
async function createPlace(page, title, description = '') {
  await search(page, title);
  await page.getByRole('button', { name: 'Create new place' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Notes', { exact: true }).fill(description);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Opens the form for the saved place that is shown. */
async function openEditor(page) {
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await page.getByRole('button', { name: 'Edit saved place' }).click();
}

/** Gives the saved place that is shown another title. */
async function editPlace(page, title) {
  await openEditor(page);
  await page.getByLabel('Title').fill(title);
  await page
    .locator('form')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Closes the panel with a place or a list, which covers the menu button. */
async function closePanel(page) {
  await page.locator('.sidebar .close-btn').click();
}

/** Opens one of the lists from the menu. */
async function openList(page, name) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Saved Places' }).click();
  await page.locator('.lists-index-item', { hasText: name }).click();
}

async function openStorageWidget(page) {
  await page.getByRole('button', { name: 'User Menu' }).click();
  await page
    .getByRole('listitem')
    .filter({ hasText: 'RemoteStorage' })
    .getByRole('button', { name: 'Connect' })
    .click();
}

module.exports = {
  bakery,
  fakeWorld,
  search,
  createPlace,
  openEditor,
  editPlace,
  closePanel,
  openList,
  openStorageWidget,
};
