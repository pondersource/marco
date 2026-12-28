// The only tests here with the real rs.js and a real storage server.
const { test: base, expect } = require('@playwright/test');
const { connect, signUp } = require('./rs-stub/real.cjs');
const {
  fakeWorld,
  createPlace,
  editPlace,
  openList,
  openStorageWidget,
} = require('./world.cjs');

const test = base.extend({
  /** Opens a fresh browser and connects it to the same account. */
  newDevice: async ({ browser, baseURL, request }, use) => {
    const account = await signUp(request, 'http://localhost:8292');
    const contexts = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL });
      contexts.push(context);
      await fakeWorld(context);
      const page = await context.newPage();
      await page.goto('/');
      await openStorageWidget(page);
      await connect(page, account);
      await expect(page.getByText('Remote storage connected')).toBeVisible();
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

/** Does something and waits until the storage has accepted a document. */
async function untilSaved(page, isDocument, action) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        isDocument(new URL(response.url()).pathname)
    ),
    action(),
  ]);
  expect(response.ok()).toBe(true);
}

const isPlace = (path) =>
  path.includes('/places/') && !path.includes('/_lists/');
const isWantToGo = (path) => path.endsWith('/places/_lists/to-go');
// A fresh browser gets the places at the second or third time it syncs.
const synced = { timeout: 40_000 };

test('a place reaches the storage and is there on a fresh browser', async ({
  newDevice,
}) => {
  const page = await newDevice();
  await untilSaved(page, isPlace, () =>
    createPlace(page, 'Picnic spot', 'In the shade')
  );

  const fresh = await newDevice();
  await openList(fresh, 'Saved');
  const place = fresh.locator('.place-item', { hasText: 'Picnic spot' });
  await expect(place).toBeVisible(synced);
  await place.click();
  await expect(fresh.getByText('In the shade')).toBeVisible();
});

test('a list is there on a fresh browser', async ({ newDevice }) => {
  const page = await newDevice();
  await untilSaved(page, isPlace, () => createPlace(page, 'Picnic spot'));
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await untilSaved(page, isWantToGo, () =>
    page.getByRole('checkbox', { name: 'Want to go' }).check()
  );

  const fresh = await newDevice();
  await openList(fresh, 'Want to go');
  await expect(
    fresh.locator('.place-item', { hasText: 'Picnic spot' })
  ).toBeVisible(synced);
});

// The second browser and the retry of the first one each take a sync interval.
test('an offline edit gives way to one from another device', async ({
  newDevice,
}) => {
  const page = await newDevice();
  await untilSaved(page, isPlace, () => createPlace(page, 'Picnic spot'));
  const other = await newDevice();
  await openList(other, 'Saved');
  const place = (page, title) =>
    page.locator('.place-item', { hasText: title });
  await expect(place(other, 'Picnic spot')).toBeVisible(synced);
  await place(other, 'Picnic spot').click();

  await page.context().setOffline(true);
  await editPlace(page, 'Mine');
  await untilSaved(other, isPlace, () => editPlace(other, 'Theirs'));
  await page.context().setOffline(false);

  await expect(page.getByRole('heading', { name: 'Theirs' })).toBeVisible({
    timeout: 60_000,
  });
  const notice = page.locator('.conflict-notice');
  await expect(notice).toContainText(
    '“Mine” was also changed on another device.'
  );
  await untilSaved(page, isPlace, () =>
    notice.getByRole('button', { name: 'Use my version' }).click()
  );
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Mine' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Mine' })).toBeVisible(
    synced
  );
});
