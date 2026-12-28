import { module, test } from 'qunit';
import {
  visit,
  currentURL,
  click,
  waitFor,
  rerender,
} from '@ember/test-helpers';
import { setupApplicationTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { npubEncode } from 'applesauce-core/helpers/pointers';
import { ProfileModel } from 'applesauce-core/models/profile';
import { BehaviorSubject, NEVER } from 'rxjs';
import sinon from 'sinon';

class MockActivityService extends Service {
  @tracked items = [
    {
      type: 'zap',
      photoEventId: 'photo-1',
      photo: {
        url: 'https://x.com/photo.jpg',
        thumbUrl: 'https://x.com/thumb.jpg',
      },
      placeIdentifier: 'osm:node:123',
      senderPubkey: 'b'.repeat(64),
      amountSats: 21,
      message: 'Great photo!',
      createdAt: Math.floor(Date.now() / 1000) - 3600,
      senderName: 'Alice',
      senderAvatar: 'https://x.com/avatar.jpg',
      senderProfileLoading: false,
    },
  ];
  @tracked sourceMode = 'home';
  @tracked isLoadingMore = false;
  @tracked isLoading = false;

  async load() {}

  async setSourceMode() {}

  async retryUnresolvedProfiles() {}

  loadMore() {}

  stop() {
    this.items = [];
  }
}

class MockNostrAuthService extends Service {
  @tracked pubkey = 'test-pubkey';

  get isConnected() {
    return Boolean(this.pubkey);
  }
}

class MockStorageService extends Service {
  initialSyncDone = true;
  savedPlaces = [];
  findPlaceById() {
    return null;
  }
  isPlaceSaved() {
    return false;
  }
  loadPlacesInBounds() {
    return [];
  }
  get placesInView() {
    return [];
  }
  rs = {
    on: () => {},
  };
}

class MockOsmService extends Service {
  async fetchOsmObject() {
    return {
      osmId: '123',
      osmType: 'node',
      lat: 1,
      lon: 1,
      osmTags: { name: 'Test Place', amenity: 'cafe' },
      title: 'Test Place',
    };
  }

  getCachedOsmObject() {
    return Promise.resolve({ title: 'Test Place' });
  }
}

module('Acceptance | activity', function (hooks) {
  setupApplicationTest(hooks);

  hooks.beforeEach(function () {
    this.owner.register('service:activity', MockActivityService);
    this.owner.register('service:nostrAuth', MockNostrAuthService);
    this.owner.register('service:storage', MockStorageService);
    this.owner.register('service:osm', MockOsmService);
  });

  test('visiting /activity renders the sidebar with activity items', async function (assert) {
    await visit('/activity');
    assert.strictEqual(currentURL(), '/activity');

    assert.dom('.sheet-top').exists('Sidebar is rendered');
    assert
      .dom('.sheet-top .sidebar-header-text-centered')
      .includesText('Activity');
  });

  test('activity items are rendered as zap rows', async function (assert) {
    await visit('/activity');

    await waitFor('.activity-item');
    assert.dom('.activity-item').exists({ count: 1 });
    assert.dom('.sender-name').hasText('Alice');
    assert.dom('.action').includesText('zapped your photo');
    assert.dom('.amount').includesText('21 ⚡');
    assert.dom('.message').includesText('Great photo!');
  });

  test('closing the sidebar returns to index', async function (assert) {
    await visit('/activity');
    assert.strictEqual(currentURL(), '/activity');

    await click('.sheet-top .sidebar-header .close-btn');
    assert.strictEqual(currentURL(), '/', 'Returns to index');
  });

  test('clicking back button returns to menu', async function (assert) {
    await visit('/activity');

    await click('.sheet-top .sidebar-header .back-btn');
    assert.strictEqual(currentURL(), '/menu', 'Returns to menu');
  });

  test('clicking a zap item navigates to the place', async function (assert) {
    const mapUi = this.owner.lookup('service:map-ui');

    await visit('/activity');
    await waitFor('.activity-item');

    await click('.activity-item');

    assert.ok(
      currentURL().includes('/place/osm:node:123'),
      'Transitions to place details'
    );
    assert.deepEqual(
      mapUi.returnToRoute,
      { name: 'activity' },
      'returnToRoute is set to activity'
    );
  });

  module('profiles', function (hooks) {
    const pubkey = 'b'.repeat(64);
    const npub = npubEncode(pubkey);

    hooks.beforeEach(function () {
      const data = this.owner.lookup('service:nostr-data');
      this.metadata = new BehaviorSubject({
        display_name: 'Alice Smith',
        name: 'alice',
        picture: 'https://x.com/avatar.jpg',
      });
      data.store.model = sinon.stub().returns(NEVER);
      data.store.model.withArgs(ProfileModel, pubkey).returns(this.metadata);
      this.events = new BehaviorSubject([]);
      data.store.timeline = () => this.events;
      data.trustChanges$ = NEVER;
      data.partitionByTrust = (trusted) => ({ trusted, untrusted: [] });
      this.load = sinon.stub().resolves();
      data.loadContributions = this.load;
    });

    for (const mode of ['home', 'explore']) {
      test(`${mode}: summary updates across pages and opens the full profile`, async function (assert) {
        const activity = this.owner.lookup('service:activity');
        activity.sourceMode = mode;
        const post = { ...activity.items[0], type: 'photo' };
        activity.items = Array.from({ length: 6 }, () => ({ ...post }));
        await visit('/activity');
        assert.dom('.activity-item').exists({ count: 5 });
        assert
          .dom('.activity-summary')
          .hasText('Alice shared 1 more photo at 1 place');

        activity.items = [
          ...activity.items,
          {
            ...post,
            placeIdentifier: 'osm:node:456',
            photos: [post.photo, post.photo],
          },
        ];
        await rerender();
        assert.dom('.activity-item').exists({ count: 5 });
        assert.dom('.activity-summary').exists({ count: 1 });
        assert
          .dom('.activity-summary')
          .hasText('Alice shared 3 more photos at 2 places');
        this.events.next(
          activity.items.map((item, i) => ({
            id: `photo-${i}`,
            pubkey,
            kind: 360,
            created_at: item.createdAt,
            tags: [
              ['i', `osm:node:${i + 1}`],
              ['imeta', `url https://x.com/photo-${i}.jpg`, 'dim 800x600'],
            ],
          }))
        );
        await click('.activity-summary');
        assert.strictEqual(currentURL(), `/u/${npub}`);
        assert.dom('.contribution-item').exists({ count: 7 });
        assert.dom('.contribution-stats').hasText('7 places 7 photos');
        await click('.back-btn');
        assert.strictEqual(currentURL(), '/activity');
        assert.dom('.activity-summary').exists({ count: 1 });
      });
    }

    test('zap avatar opens profile, place and back to Activity', async function (assert) {
      await visit('/activity');
      await click('.profile-link');
      assert.strictEqual(currentURL(), `/u/${npub}`);
      assert.true(this.load.calledWith(pubkey));
      assert.dom('.sidebar-header h2').hasText('Alice Smith');
      assert
        .dom('.sidebar-header .sender-avatar')
        .hasAttribute('src', 'https://x.com/avatar.jpg');
      this.events.next([
        {
          id: 'photo-1',
          pubkey,
          kind: 360,
          created_at: 2000,
          tags: [
            ['i', 'osm:node:123'],
            ['imeta', 'url https://x.com/photo.jpg', 'dim 800x600'],
          ],
        },
      ]);
      await waitFor('.contribution-item');
      await click('.contribution-item');
      assert.ok(currentURL().includes('/place/osm:node:123'));
      assert.false(this.metadata.observed);
      await click('.back-btn');
      assert.strictEqual(currentURL(), `/u/${npub}`);
      await click('.back-btn');
      assert.strictEqual(currentURL(), '/activity');
    });

    test('photo placeholder links to the sender in Explore', async function (assert) {
      this.owner.lookup('service:viewport').isMobile = true;
      const activity = this.owner.lookup('service:activity');
      activity.sourceMode = 'explore';
      activity.items = [
        { ...activity.items[0], type: 'photo', senderAvatar: null },
      ];
      await visit('/activity');
      await click('.profile-link .sender-avatar-placeholder');
      assert.strictEqual(currentURL(), `/u/${npub}`);
      await click('.sheet-top .close-btn');
      assert.strictEqual(currentURL(), '/activity');
      assert.strictEqual(activity.sourceMode, 'explore');
    });

    test('direct link works disconnected with missing metadata', async function (assert) {
      this.owner.lookup('service:nostr-auth').pubkey = null;
      this.metadata.next(null);
      await visit(`/u/${npub}`);
      assert.dom('.sidebar-header h2').hasText(`${npub.slice(0, 12)}…`);
      assert.dom('.sidebar-header .sender-avatar-placeholder').exists();
      assert.dom('.empty-state').hasText('No contributions yet.');
      assert.dom('.back-btn').doesNotExist();
      await click('.sidebar-header .close-btn');
      assert.strictEqual(currentURL(), '/');
    });

    test('invalid profile link returns to the map', async function (assert) {
      await visit('/u/npub1invalid');
      assert.strictEqual(currentURL(), '/');
      assert.false(this.load.called);
    });
  });
});
