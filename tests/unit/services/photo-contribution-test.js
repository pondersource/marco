import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import sinon from 'sinon';

function registerPhotoExif(owner, readLocation) {
  class MockPhotoExifService extends Service {
    readLocation(file) {
      return readLocation(file);
    }
  }
  owner.register('service:photo-exif', MockPhotoExifService);
}

function registerDeps(owner, { routeName = 'index', queryParams = {} } = {}) {
  const calls = { transitions: [], refreshes: 0, toasts: [] };

  class MockRouterService extends Service {
    currentRouteName = routeName;
    currentRoute = { queryParams };
    transitionTo(name, options) {
      calls.transitions.push({ name, options });
    }
    refresh() {
      calls.refreshes++;
    }
  }
  owner.register('service:router', MockRouterService);

  class MockMapUiService extends Service {
    clearCalls = 0;
    clearSearchResults() {
      this.clearCalls++;
    }
  }
  owner.register('service:map-ui', MockMapUiService);

  class MockToastService extends Service {
    show(message) {
      calls.toasts.push(message);
    }
  }
  owner.register('service:toast', MockToastService);

  return calls;
}

module('Unit | Service | photo-contribution', function (hooks) {
  setupTest(hooks);

  test('select stores the file, a preview URL and the extracted location', async function (assert) {
    registerPhotoExif(this.owner, () =>
      Promise.resolve({ lat: 52.52, lon: 13.405 })
    );
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');
    const file = new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' });

    const status = await service.select(file);

    assert.strictEqual(status, 'located');
    assert.true(service.hasPendingPhoto);
    assert.strictEqual(service.file, file);
    assert.true(service.previewUrl.startsWith('blob:'));
    assert.deepEqual(service.location, { lat: 52.52, lon: 13.405 });
    assert.false(service.isReadingLocation);
    assert.false(service.locationError);
  });

  test('select flags a missing location without losing the photo', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve(null));
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');

    const status = await service.select(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(status, 'no-location');
    assert.true(service.hasPendingPhoto, 'photo is kept for a manual search');
    assert.strictEqual(service.location, null);
    assert.true(service.locationError);
    assert.false(service.isReadingLocation);
  });

  test('select rejects non-image files distinctly and keeps the previous photo', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve(null));
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');

    await service.select(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );
    const previousFile = service.file;

    const status = await service.select(
      new File(['data'], 'notes.txt', { type: 'text/plain' })
    );

    assert.strictEqual(status, 'invalid');
    assert.strictEqual(service.file, previousFile, 'the photo is untouched');
    assert.true(service.error.includes('valid image file'));
  });

  test('select treats a failed read as a missing location', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.reject(new Error('boom')));
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');

    const status = await service.select(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(status, 'no-location');
    assert.true(service.hasPendingPhoto);
    assert.true(service.locationError);
  });

  test('cancel releases the preview URL and clears the state', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve({ lat: 1, lon: 2 }));
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');
    const revoke = sinon.stub(URL, 'revokeObjectURL');

    try {
      await service.select(
        new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
      );
      const previewUrl = service.previewUrl;
      assert.true(Boolean(previewUrl));

      service.cancel();

      assert.true(revoke.calledWith(previewUrl), 'preview URL is revoked');
      assert.false(service.hasPendingPhoto);
      assert.strictEqual(service.previewUrl, null);
      assert.strictEqual(service.location, null);
      assert.false(service.locationError);
    } finally {
      revoke.restore();
    }
  });

  test('replacing a photo releases the previous preview URL', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve(null));
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');
    const revoke = sinon.stub(URL, 'revokeObjectURL');

    try {
      await service.select(
        new File(['one'], 'one.jpg', { type: 'image/jpeg' })
      );
      const firstUrl = service.previewUrl;

      await service.select(
        new File(['two'], 'two.jpg', { type: 'image/jpeg' })
      );

      assert.true(revoke.calledWith(firstUrl), 'old URL is revoked');
      assert.notStrictEqual(service.previewUrl, firstUrl);
    } finally {
      revoke.restore();
    }
  });

  test('a slow location read never overwrites a newer selection', async function (assert) {
    let resolveFirst;
    const firstRead = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    registerPhotoExif(this.owner, (file) => {
      if (file.name === 'first.jpg') return firstRead;
      return Promise.resolve({ lat: 10, lon: 20 });
    });
    registerDeps(this.owner);
    const service = this.owner.lookup('service:photo-contribution');

    const first = service.select(
      new File(['one'], 'first.jpg', { type: 'image/jpeg' })
    );
    await service.select(
      new File(['two'], 'second.jpg', { type: 'image/jpeg' })
    );

    resolveFirst({ lat: 1, lon: 2 });
    const firstStatus = await first;

    assert.strictEqual(firstStatus, 'superseded');
    assert.deepEqual(
      service.location,
      { lat: 10, lon: 20 },
      'the newer location wins'
    );
  });

  test('cancelling during a slow read supersedes it without navigating or toasting', async function (assert) {
    let resolveRead;
    registerPhotoExif(
      this.owner,
      () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        })
    );
    const calls = registerDeps(this.owner, { routeName: 'index' });
    const service = this.owner.lookup('service:photo-contribution');

    const pending = service.choose(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );
    service.cancel();
    resolveRead({ lat: 1, lon: 2 });

    const status = await pending;

    assert.strictEqual(status, 'superseded');
    assert.strictEqual(calls.transitions.length, 0);
    assert.strictEqual(calls.refreshes, 0);
    assert.deepEqual(calls.toasts, []);
  });

  test('choose selects a located photo and starts a nearby search', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve({ lat: 1, lon: 2 }));
    const calls = registerDeps(this.owner, { routeName: 'index' });
    const service = this.owner.lookup('service:photo-contribution');

    const status = await service.choose(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(status, 'located');
    assert.strictEqual(calls.transitions.length, 1);
    assert.strictEqual(calls.transitions[0].name, 'search');
    assert.deepEqual(calls.transitions[0].options.queryParams, {
      category: 'nearby',
      q: null,
      lat: null,
      lon: null,
      selected: null,
    });
    assert.deepEqual(calls.toasts, []);
  });

  test('choose reports a missing location and switches to the manual search', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve(null));
    const calls = registerDeps(this.owner, { routeName: 'index' });
    const service = this.owner.lookup('service:photo-contribution');

    const status = await service.choose(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(status, 'no-location');
    assert.deepEqual(calls.transitions[0].options.queryParams, {
      q: null,
      category: null,
      lat: null,
      lon: null,
      selected: null,
    });
    assert.deepEqual(calls.toasts, [
      'No location found in this photo. Find the place manually.',
    ]);
  });

  test('choose rejects an invalid file without navigating', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve(null));
    const calls = registerDeps(this.owner, { routeName: 'index' });
    const service = this.owner.lookup('service:photo-contribution');

    const status = await service.choose(
      new File(['data'], 'notes.txt', { type: 'text/plain' })
    );

    assert.strictEqual(status, 'invalid');
    assert.strictEqual(calls.transitions.length, 0);
    assert.deepEqual(calls.toasts, ['Please select a valid image file.']);
  });

  test('replacing a photo on the same search route refreshes the search', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve({ lat: 1, lon: 2 }));
    const calls = registerDeps(this.owner, {
      routeName: 'search',
      queryParams: {
        category: 'nearby',
        q: null,
        lat: null,
        lon: null,
        selected: null,
      },
    });
    const service = this.owner.lookup('service:photo-contribution');

    await service.choose(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(calls.transitions.length, 0, 'no redundant transition');
    assert.strictEqual(calls.refreshes, 1, 'the search is re-run');
  });

  test('starting a search clears a stale selected query parameter', async function (assert) {
    registerPhotoExif(this.owner, () => Promise.resolve({ lat: 1, lon: 2 }));
    const calls = registerDeps(this.owner, {
      routeName: 'search',
      queryParams: {
        category: 'nearby',
        q: null,
        lat: null,
        lon: null,
        selected: 'Some Cafe',
      },
    });
    const service = this.owner.lookup('service:photo-contribution');

    await service.choose(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    assert.strictEqual(calls.transitions.length, 1);
    assert.strictEqual(calls.transitions[0].options.queryParams.selected, null);
  });
});
