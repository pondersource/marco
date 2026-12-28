const { test: base, expect } = require('@playwright/test');
const { fixtures } = require('./rs-stub/playwright.cjs');
const {
  bakery,
  fakeWorld,
  search,
  createPlace,
  closePanel,
  openList,
  openStorageWidget,
} = require('./world.cjs');

const test = base.extend(fixtures).extend({
  context: async ({ context }, use) => {
    await fakeWorld(context);
    await use(context);
  },
  newDevice: async ({ newDevice }, use) => {
    await use(async (options) => {
      const page = await newDevice(options);
      await fakeWorld(page.context());
      return page;
    });
  },
});

const placePath = /^\/places\/[a-z0-9]{2}\/[a-z0-9]{2}\/\w+$/;
const placePaths = (storage) =>
  storage.paths('/places/').filter((path) => !path.includes('/_lists/'));
const placeItem = (page, title) =>
  page.locator('.place-item', { hasText: title });

const cabin = {
  id: '01JCABIN',
  title: 'Cabin',
  description: 'Bring firewood',
  lat: 52.0912,
  lon: 5.1221,
  geohash: 'u178kbx4j6',
  tags: [],
  osmTags: {},
  createdAt: '2025-01-01T12:00:00.000Z',
};
const cabinPath = '/places/u1/78/01JCABIN';

test('a new place is saved, and is there on another device', async ({
  page,
  storage,
  newDevice,
}) => {
  await page.goto('/');
  await createPlace(page, 'Picnic spot', 'In the shade');

  await expect.poll(() => placePaths(storage)).toHaveLength(1);
  const [path] = placePaths(storage);
  expect(path).toMatch(placePath);
  const saved = storage.json(path);
  expect(saved).toMatchObject({
    title: 'Picnic spot',
    description: 'In the shade',
  });
  expect(saved.lat).toBeCloseTo(52.09, 1);
  expect(saved.lon).toBeCloseTo(5.12, 1);
  const { geohash, id } = saved;
  expect(path).toBe(
    `/places/${geohash.slice(0, 2)}/${geohash.slice(2, 4)}/${id}`
  );

  const other = await newDevice();
  await other.goto('/');
  await openList(other, 'Saved');
  await placeItem(other, 'Picnic spot').click();
  await expect(
    other.getByRole('heading', { name: 'Picnic spot' })
  ).toBeVisible();
  await expect(other.getByText('In the shade')).toBeVisible();
});

test('a place that was found is saved, put on a list and removed again', async ({
  page,
  storage,
}) => {
  await page.goto('/');
  await search(page, 'bakery');
  await placeItem(page, bakery.name).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Saved places' }).check();
  await expect.poll(() => placePaths(storage)).toHaveLength(1);
  const saved = storage.json(placePaths(storage)[0]);
  expect(saved).toMatchObject({
    title: bakery.name,
    lat: bakery.lat,
    lon: bakery.lon,
    osmId: String(bakery.id),
    osmType: 'node',
  });

  await page.getByRole('checkbox', { name: 'Want to go' }).check();
  await expect
    .poll(() => storage.json('/places/_lists/to-go').placeRefs)
    .toEqual([{ id: saved.id, geohash: saved.geohash }]);

  await closePanel(page);
  await openList(page, 'Want to go');
  await placeItem(page, bakery.name).click();
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Saved places' }).click();
  await expect.poll(() => placePaths(storage)).toEqual([]);
  expect(storage.json('/places/_lists/to-go').placeRefs).toEqual([]);
  // The place is still shown, now as one that is not saved.
  await expect(
    page.getByRole('button', { name: 'Save', exact: true })
  ).toBeVisible();
  await closePanel(page);
  await openList(page, 'Saved');
  await expect(page.getByText('No results found.')).toBeVisible();
});

test('an edited place is saved in the same document', async ({
  page,
  storage,
}) => {
  await storage.write(cabinPath, cabin);
  await page.goto('/');
  await openList(page, 'Saved');
  await placeItem(page, 'Cabin').click();
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await page.getByRole('button', { name: 'Edit saved place' }).click();
  await page.getByLabel('Title').fill('Cabin by the lake');
  await page.getByLabel('Notes', { exact: true }).fill('Bring a towel');
  await page
    .locator('form')
    .getByRole('button', { name: 'Save', exact: true })
    .click();

  await expect(
    page.getByRole('heading', { name: 'Cabin by the lake' })
  ).toBeVisible();
  await expect
    .poll(() => storage.json(cabinPath))
    .toMatchObject({
      ...cabin,
      title: 'Cabin by the lake',
      description: 'Bring a towel',
    });
  expect(placePaths(storage)).toEqual([cabinPath]);
});

test('changes from elsewhere show up at once', async ({ page, storage }) => {
  await page.goto('/');
  await openList(page, 'Saved');
  await expect(page.getByText('No results found.')).toBeVisible();
  await storage.write(cabinPath, cabin);
  await expect(placeItem(page, 'Cabin')).toBeVisible();
  await storage.write(cabinPath, { ...cabin, title: 'Old cabin' });
  await expect(placeItem(page, 'Old cabin')).toBeVisible();
  await expect(page.locator('.place-item')).toHaveCount(1);
  await storage.remove(cabinPath);
  await expect(page.locator('.place-item')).toHaveCount(0);
});

test('a place saved without a network reaches the storage later', async ({
  page,
  storage,
}) => {
  await page.goto('/');
  // The app makes these two lists when it first connects.
  await expect.poll(() => storage.paths()).toHaveLength(2);
  storage.offline = true;
  await createPlace(page, 'Hidden beach');
  await page.reload();
  await closePanel(page);
  await openList(page, 'Saved');
  await expect(placeItem(page, 'Hidden beach')).toBeVisible();
  expect(placePaths(storage)).toEqual([]);

  storage.offline = false;
  await storage.notify();
  await expect.poll(() => placePaths(storage)).toHaveLength(1);
  expect(storage.json(placePaths(storage)[0]).title).toBe('Hidden beach');
});

test.describe('without a connection', () => {
  test.use({ connected: false });

  test('places made before connecting move to the storage', async ({
    page,
    storage,
  }) => {
    await storage.write(cabinPath, cabin);
    await page.goto('/');
    await createPlace(page, 'Picnic spot');
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Picnic spot' })
    ).toBeVisible();
    expect(placePaths(storage)).toEqual([cabinPath]);

    await openStorageWidget(page);
    await page.locator('button.rs-choose-rs').click();
    const address = page.locator('input[name=rs-user-address]');
    const connect = page.locator('button.rs-connect');
    await address.fill('someone@else.test');
    await connect.click();
    await expect(page.locator('.rs-box-sign-in')).toContainText('not found');
    await address.fill(storage.userAddress);
    await connect.click();

    await expect(page.getByText('Remote storage connected')).toBeVisible();
    await expect.poll(() => placePaths(storage)).toHaveLength(2);
    await page.goto('/');
    await openList(page, 'Saved');
    await expect(placeItem(page, 'Picnic spot')).toBeVisible();
    await expect(placeItem(page, 'Cabin')).toBeVisible();
  });
});

test('disconnecting clears this device and leaves the storage alone', async ({
  page,
  storage,
}) => {
  await storage.write(cabinPath, cabin);
  await page.goto('/');
  await openList(page, 'Saved');
  await expect(placeItem(page, 'Cabin')).toBeVisible();
  await page.getByRole('button', { name: 'User Menu' }).click();
  await expect(page.getByText(storage.userAddress)).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(placeItem(page, 'Cabin')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('No results found.')).toBeVisible();
  expect(storage.json(cabinPath)).toMatchObject(cabin);
});
