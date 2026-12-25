import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';

const MEDIA_LIST_URL =
  'https://en.wikipedia.org/api/rest_v1/page/media-list/Test_Article';

function ok(data) {
  return { ok: true, status: 200, json: async () => data };
}

function failure(status = 500) {
  return { ok: false, status, json: async () => ({}) };
}

const MEDIA_ITEMS = [
  {
    title: 'File:Ilopango_Air.jpg',
    type: 'image',
    showInGallery: true,
    caption: { text: 'The airport from above' },
  },
  {
    title: 'File:El_Salvador_location_map.svg',
    type: 'image',
    showInGallery: true,
  },
  { title: 'File:Ilopango_satellite.jpg', type: 'image', showInGallery: true },
  { title: 'File:Too_small.png', type: 'image', showInGallery: true },
];

const IMAGE_INFO_PAGES = {
  // Deliberately out of media-list order to prove ordering follows the article.
  query: {
    pages: {
      2: {
        title: 'File:Ilopango satellite.jpg',
        imageinfo: [
          {
            url: 'https://upload.wikimedia.org/satellite.jpg',
            thumburl: 'https://upload.wikimedia.org/satellite-640.jpg',
            width: 903,
            height: 553,
            mime: 'image/jpeg',
            descriptionurl:
              'https://commons.wikimedia.org/wiki/File:Ilopango_satellite.jpg',
            extmetadata: {},
          },
        ],
      },
      4: {
        title: 'File:Too small.png',
        imageinfo: [
          {
            url: 'https://upload.wikimedia.org/small.png',
            thumburl: 'https://upload.wikimedia.org/small.png',
            width: 100,
            height: 80,
            mime: 'image/png',
            extmetadata: {},
          },
        ],
      },
      1: {
        title: 'File:Ilopango Air.jpg',
        imageinfo: [
          {
            url: 'https://upload.wikimedia.org/air.jpg',
            thumburl: 'https://upload.wikimedia.org/air-640.jpg',
            responsiveUrls: { 2: 'https://upload.wikimedia.org/air-1280.jpg' },
            width: 4608,
            height: 3456,
            mime: 'image/jpeg',
            descriptionurl:
              'https://commons.wikimedia.org/wiki/File:Ilopango_Air.jpg',
            extmetadata: {
              Artist: {
                value:
                  '<a href="//commons.wikimedia.org/wiki/User:JMRAFFi">JMRAFFi</a>',
              },
              LicenseShortName: { value: 'CC BY-SA 4.0' },
              LicenseUrl: {
                value: 'https://creativecommons.org/licenses/by-sa/4.0',
              },
            },
          },
        ],
      },
    },
  },
};

function installFetchStub({
  mediaItems = MEDIA_ITEMS,
  imagePages = IMAGE_INFO_PAGES,
  langlinks = null,
} = {}) {
  const calls = {
    mediaList: 0,
    mediaListUrls: [],
    imageInfo: 0,
    imageInfoTitles: [],
    langlinks: [],
  };
  window.fetch = async (url) => {
    if (url.includes('/api/rest_v1/page/media-list/')) {
      calls.mediaList++;
      calls.mediaListUrls.push(url);
      return ok({ items: mediaItems });
    }
    // Both the language-link lookup and the imageinfo lookup use `/w/api.php`,
    // so the more specific query is matched first.
    if (url.includes('prop=langlinks')) {
      calls.langlinks.push(url);
      return ok(langlinks || { query: { pages: {} } });
    }
    if (url.includes('/w/api.php')) {
      calls.imageInfo++;
      const match = url.match(/titles=([^&]*)/);
      calls.imageInfoTitles.push(decodeURIComponent(match ? match[1] : ''));
      return ok(imagePages);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  return calls;
}

// Records the requested URL without using a `return` inside a test callback
// (which `qunit/no-early-return` forbids), so keep it at module scope.
function recordingFetch(store) {
  return async (url) => {
    store.requestedUrl = url;
    return ok({ items: [] });
  };
}

module('Unit | Service | wikipedia-photos', function (hooks) {
  setupTest(hooks);

  hooks.beforeEach(function () {
    this.originalFetch = window.fetch;
  });

  hooks.afterEach(function () {
    window.fetch = this.originalFetch;
  });

  test('it builds the media-list URL from the parsed tag', async function (assert) {
    const store = {};
    window.fetch = recordingFetch(store);

    const service = this.owner.lookup('service:wikipedia-photos');
    await service.fetchPhotos({ lang: 'en', title: 'Test Article' });

    assert.strictEqual(store.requestedUrl, MEDIA_LIST_URL);
  });

  test('it merges article images with their credit and license, in order', async function (assert) {
    const calls = installFetchStub();
    const service = this.owner.lookup('service:wikipedia-photos');

    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.strictEqual(photos.length, 2, 'svg and tiny images are dropped');
    assert.true(photos[0].eventId.startsWith('wiki-en-'));
    assert.deepEqual(
      photos.map((p) => p.sourceUrl),
      [
        'https://commons.wikimedia.org/wiki/File:Ilopango_Air.jpg',
        'https://commons.wikimedia.org/wiki/File:Ilopango_satellite.jpg',
      ],
      'order follows the article, not the imageinfo response'
    );

    const first = photos[0];
    assert.strictEqual(
      first.alt,
      'The airport from above',
      'caption is the alt text'
    );
    assert.strictEqual(first.credit, 'JMRAFFi', 'the artist name is extracted');
    assert.strictEqual(first.license, 'CC BY-SA 4.0');
    assert.strictEqual(
      first.licenseUrl,
      'https://creativecommons.org/licenses/by-sa/4.0'
    );
    assert.strictEqual(
      first.thumbUrl,
      'https://upload.wikimedia.org/air-640.jpg',
      'thumb uses the requested width'
    );
    assert.strictEqual(
      first.url,
      'https://upload.wikimedia.org/air-1280.jpg',
      'full uses the 2x variant'
    );
    assert.true(first.isLandscape);
    assert.strictEqual(first.source, 'wikipedia');

    assert.false(
      calls.imageInfoTitles[0].includes('.svg'),
      'no vector graphics are requested'
    );
  });

  test('it lists several authors without the Wikimedia labels', async function (assert) {
    installFetchStub({
      mediaItems: [
        { title: 'File:Derived.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Derived.jpg',
              imageinfo: [
                {
                  url: 'u',
                  thumburl: 't',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {
                    Artist: {
                      value:
                        '<ul><li><a href="//commons.wikimedia.org/wiki/File:Source.jpg" title="File:Source.jpg">File:Source.jpg</a>: ' +
                        '<a href="//commons.wikimedia.org/wiki/User:Kasa_Fue" title="User:Kasa Fue">Kasa Fue</a></li>\n' +
                        '<li>derivative work: <a href="//commons.wikimedia.org/wiki/User:Georgfotoart" title="User:Georgfotoart">Georgfotoart</a></li></ul>',
                    },
                  },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.strictEqual(
      photos[0].credit,
      'Kasa Fue, Georgfotoart',
      'the names are joined and the labels dropped'
    );
  });

  test('it drops a custom upload template from the credit', async function (assert) {
    // The real `Artist` of File:Magnolias Waterfront Residences Iconsiam.jpg
    // wraps the name in a user template that also renders a warning.
    installFetchStub({
      mediaItems: [
        { title: 'File:Iconsiam.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Iconsiam.jpg',
              imageinfo: [
                {
                  url: 'u',
                  thumburl: 't',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {
                    Artist: {
                      value:
                        'This Photo was taken by <a href="//commons.wikimedia.org/wiki/User:Supanut_Arunoprayote">Supanut Arunoprayote</a>.<br>' +
                        'Please do not upload an updated image here without consultation with the Author.<br>' +
                        'Please use one of the templates <a href="//commons.wikimedia.org/wiki/Template:Derived_from">derivative</a>.',
                    },
                  },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.strictEqual(
      photos[0].credit,
      'Supanut Arunoprayote',
      'the prose warning and template links are dropped'
    );
  });

  test('it renders a red-linked single-character author as unknown', async function (assert) {
    // The real `Artist` of File:Rosenheim, X, aufgehellt.jpeg: `{{U|X}}`
    // renders a red link to a renamed account, so "X" is a placeholder and the
    // `Credit` (the source file) must not be shown in its place.
    installFetchStub({
      mediaItems: [
        { title: 'File:Rosenheim.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Rosenheim.jpg',
              imageinfo: [
                {
                  url: 'u',
                  thumburl: 't',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {
                    Artist: {
                      value:
                        '<a href="//commons.wikimedia.org/w/index.php?title=User:X&amp;action=edit&amp;redlink=1" class="new" title="User:X (page does not exist)">X</a>',
                    },
                    Credit: {
                      value:
                        '<a href="//commons.wikimedia.org/wiki/File:Rosenheim.JPG" title="File:Rosenheim.JPG">File:Rosenheim.JPG</a>',
                    },
                  },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.strictEqual(
      photos[0].credit,
      'Unknown',
      'the placeholder is not shown as the author'
    );
  });

  test('it falls back to the original URL when no 2x variant exists', async function (assert) {
    installFetchStub();
    const service = this.owner.lookup('service:wikipedia-photos');

    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });
    const satellite = photos.find((p) => p.alt === 'Ilopango satellite');

    assert.strictEqual(
      satellite.thumbUrl,
      'https://upload.wikimedia.org/satellite-640.jpg',
      'thumb uses the requested width'
    );
    assert.strictEqual(
      satellite.url,
      'https://upload.wikimedia.org/satellite.jpg',
      'full url falls back to the original'
    );
  });

  test('it drops location-map backgrounds but keeps maps that are real content', async function (assert) {
    const calls = installFetchStub({
      mediaItems: [
        {
          title: 'File:El_Salvador_relief_location_map.jpg',
          type: 'image',
          showInGallery: true,
        },
        {
          title: 'File:Background_map.jpg',
          type: 'image',
          showInGallery: true,
        },
        {
          title: 'File:San_Salvador_From_Space.jpg',
          type: 'image',
          showInGallery: true,
        },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Background map.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/bg.jpg',
                  thumburl: 'https://upload.wikimedia.org/bg-640.jpg',
                  width: 1000,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {
                    Categories: {
                      value: 'Relief location maps of El Salvador',
                    },
                  },
                },
              ],
            },
            2: {
              title: 'File:San Salvador From Space.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/space.jpg',
                  thumburl: 'https://upload.wikimedia.org/space-640.jpg',
                  width: 640,
                  height: 639,
                  mime: 'image/jpeg',
                  extmetadata: {
                    Categories: {
                      value:
                        'Maps of volcanoes in El Salvador|Satellite pictures of El Salvador',
                    },
                  },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.strictEqual(photos.length, 1, 'only the real photo survives');
    assert.strictEqual(photos[0].alt, 'San Salvador From Space');
    assert.false(
      calls.imageInfoTitles[0].includes('relief location map'),
      'the named location map is not even requested'
    );
  });

  test('it maps the Commons date to a year, a day, or nothing', async function (assert) {
    installFetchStub({
      mediaItems: [
        { title: 'File:Year.jpg', type: 'image', showInGallery: true },
        { title: 'File:Day.jpg', type: 'image', showInGallery: true },
        { title: 'File:NoDate.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Year.jpg',
              imageinfo: [
                {
                  url: 'u1',
                  thumburl: 't1',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: { DateTimeOriginal: { value: '2002' } },
                },
              ],
            },
            2: {
              title: 'File:Day.jpg',
              imageinfo: [
                {
                  url: 'u2',
                  thumburl: 't2',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {
                    DateTimeOriginal: { value: '2014-01-20 22:06' },
                  },
                },
              ],
            },
            3: {
              title: 'File:NoDate.jpg',
              imageinfo: [
                {
                  url: 'u3',
                  thumburl: 't3',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: { DateTimeOriginal: { value: 'No' } },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });
    const byAlt = Object.fromEntries(photos.map((p) => [p.alt, p]));

    assert.strictEqual(byAlt.Year.dateYear, 2002, 'a bare year is kept');
    assert.strictEqual(byAlt.Year.capturedAt, null);

    assert.strictEqual(byAlt.Day.dateYear, null);
    assert.strictEqual(byAlt.Day.capturedAtPrecision, 'day');
    assert.strictEqual(
      byAlt.Day.capturedAt,
      Date.UTC(2014, 0, 20) / 1000,
      'only the day is kept, not the time'
    );

    assert.strictEqual(byAlt.NoDate.capturedAt, null, '"No" yields no date');
    assert.strictEqual(byAlt.NoDate.dateYear, null);
  });

  test('it prefers the EXIF capture date over the localized "Date" row', async function (assert) {
    installFetchStub({
      mediaItems: [
        { title: 'File:Exif.jpg', type: 'image', showInGallery: true },
        { title: 'File:Fallback.jpg', type: 'image', showInGallery: true },
        { title: 'File:NoDate.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Exif.jpg',
              imageinfo: [
                {
                  url: 'u1',
                  thumburl: 't1',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  // Locale-independent EXIF date, plus a "Date" row that an
                  // English-only parser would not understand.
                  metadata: [
                    { name: 'DateTimeOriginal', value: '2022:01:04 02:07:49' },
                  ],
                  extmetadata: {
                    DateTimeOriginal: {
                      value: '4 de enero de 2022, 02:07 (según los datos Exif)',
                    },
                  },
                },
              ],
            },
            2: {
              title: 'File:Fallback.jpg',
              imageinfo: [
                {
                  url: 'u2',
                  thumburl: 't2',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  // No EXIF metadata: fall back to the free-form "Date" row.
                  extmetadata: {
                    DateTimeOriginal: {
                      value: '4 January 2022, 02:07 (according to Exif data)',
                    },
                  },
                },
              ],
            },
            3: {
              title: 'File:NoDate.jpg',
              imageinfo: [
                {
                  url: 'u3',
                  thumburl: 't3',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  metadata: [
                    { name: 'DateTimeOriginal', value: '0000:00:00 00:00:00' },
                  ],
                  extmetadata: { DateTimeOriginal: { value: 'No' } },
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });
    const byAlt = Object.fromEntries(photos.map((p) => [p.alt, p]));

    assert.strictEqual(
      byAlt.Exif.capturedAt,
      Date.UTC(2022, 0, 4) / 1000,
      'the EXIF day is used'
    );
    assert.strictEqual(byAlt.Exif.capturedAtPrecision, 'day');
    assert.strictEqual(
      byAlt.Fallback.capturedAt,
      Date.UTC(2022, 0, 4) / 1000,
      'the "Date" row is parsed when EXIF is absent'
    );
    assert.strictEqual(
      byAlt.NoDate.capturedAt,
      null,
      'an invalid EXIF date with a "No" Date row yields no date'
    );
    assert.strictEqual(byAlt.NoDate.dateYear, null);
  });

  test('it keeps only lead-section images, dropping inline body images', async function (assert) {
    const info = (n) => ({
      url: `u${n}`,
      thumburl: `t${n}`,
      width: 800,
      height: 600,
      mime: 'image/jpeg',
      extmetadata: {},
    });
    const calls = installFetchStub({
      mediaItems: [
        {
          title: 'File:Lead.jpg',
          type: 'image',
          showInGallery: true,
          section_id: 0,
        },
        {
          title: 'File:Body.jpg',
          type: 'image',
          showInGallery: true,
          section_id: 5,
        },
        {
          title: 'File:Lead2.jpg',
          type: 'image',
          showInGallery: true,
          section_id: 0,
        },
      ],
      imagePages: {
        query: {
          pages: {
            1: { title: 'File:Lead.jpg', imageinfo: [info(1)] },
            2: { title: 'File:Body.jpg', imageinfo: [info(2)] },
            3: { title: 'File:Lead2.jpg', imageinfo: [info(3)] },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.deepEqual(
      photos.map((p) => p.alt),
      ['Lead', 'Lead2'],
      'images outside the lead section are dropped'
    );
    assert.notOk(
      calls.imageInfoTitles[0].includes('Body'),
      'inline body images are never even looked up'
    );
  });

  test('it falls back to every image when the article reports no lead images', async function (assert) {
    installFetchStub({
      mediaItems: [
        {
          title: 'File:One.jpg',
          type: 'image',
          showInGallery: true,
          section_id: 3,
        },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:One.jpg',
              imageinfo: [
                {
                  url: 'u',
                  thumburl: 't',
                  width: 800,
                  height: 600,
                  mime: 'image/jpeg',
                  extmetadata: {},
                },
              ],
            },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });

    assert.deepEqual(
      photos.map((p) => p.alt),
      ['One'],
      'body images are used when there is nothing in the lead'
    );
  });

  test('it prefers the preferred-language article and reports the resolved article', async function (assert) {
    const calls = installFetchStub({
      langlinks: {
        query: {
          pages: {
            1: { title: 'Berlin', langlinks: [{ lang: 'en', '*': 'Berlin' }] },
          },
        },
      },
      mediaItems: [],
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    await service.fetchPhotos({ lang: 'de', title: 'Berlin' }, 'en');

    assert.strictEqual(calls.langlinks.length, 1, 'language links are queried');
    assert.true(
      calls.mediaListUrls[0].startsWith('https://en.wikipedia.org/'),
      'the English article is loaded'
    );
    assert.deepEqual(
      service.resolvedArticle({ lang: 'de', title: 'Berlin' }, 'en'),
      { lang: 'en', title: 'Berlin' },
      'the resolved article is exposed for the "Wikipedia" link'
    );
  });

  test('it falls back to the tagged article without a preferred-language version', async function (assert) {
    const calls = installFetchStub({
      langlinks: {
        query: { pages: { 1: { title: 'Wanne-Eickel', langlinks: [] } } },
      },
      mediaItems: [],
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    await service.fetchPhotos({ lang: 'de', title: 'Wanne-Eickel' }, 'en');

    assert.true(
      calls.mediaListUrls[0].startsWith('https://de.wikipedia.org/'),
      'the tagged article is loaded'
    );
    assert.deepEqual(
      service.resolvedArticle({ lang: 'de', title: 'Wanne-Eickel' }, 'en'),
      { lang: 'de', title: 'Wanne-Eickel' },
      'the tagged article is reported back'
    );
  });

  test('it exposes the caption as the photo description, never the file name', async function (assert) {
    const info = (n, extmetadata) => ({
      url: `u${n}`,
      thumburl: `t${n}`,
      width: 800,
      height: 600,
      mime: 'image/jpeg',
      extmetadata,
    });
    installFetchStub({
      mediaItems: [
        {
          title: 'File:Captioned.jpg',
          type: 'image',
          showInGallery: true,
          caption: { text: 'The article caption' },
        },
        { title: 'File:Described.jpg', type: 'image', showInGallery: true },
        { title: 'File:Bare.jpg', type: 'image', showInGallery: true },
      ],
      imagePages: {
        query: {
          pages: {
            1: {
              title: 'File:Captioned.jpg',
              imageinfo: [
                info(1, {
                  ImageDescription: { value: 'A Commons description' },
                }),
              ],
            },
            2: {
              title: 'File:Described.jpg',
              imageinfo: [
                info(2, {
                  ImageDescription: { value: 'A Commons description' },
                }),
              ],
            },
            3: { title: 'File:Bare.jpg', imageinfo: [info(3, {})] },
          },
        },
      },
    });

    const service = this.owner.lookup('service:wikipedia-photos');
    const photos = await service.fetchPhotos({
      lang: 'en',
      title: 'Test Article',
    });
    const byAlt = Object.fromEntries(photos.map((p) => [p.alt, p]));

    assert.strictEqual(
      byAlt['The article caption'].description,
      'The article caption',
      'the article caption wins'
    );
    assert.strictEqual(
      byAlt['A Commons description'].description,
      'A Commons description',
      'the Commons description is used when there is no caption'
    );
    assert.strictEqual(
      byAlt.Bare.description,
      '',
      'the file-name fallback is not offered as a description'
    );
    assert.strictEqual(
      byAlt.Bare.alt,
      'Bare',
      'but `alt` still carries it for screen readers'
    );
  });

  test('it caches successful results', async function (assert) {
    const calls = installFetchStub();
    const service = this.owner.lookup('service:wikipedia-photos');

    await service.fetchPhotos({ lang: 'en', title: 'Test Article' });
    await service.fetchPhotos({ lang: 'en', title: 'Test Article' });

    assert.strictEqual(calls.mediaList, 1, 'media-list is only requested once');
    assert.strictEqual(calls.imageInfo, 1, 'imageinfo is only requested once');
  });

  test('it does not cache failures', async function (assert) {
    let attempts = 0;
    window.fetch = async () => {
      attempts++;
      return failure();
    };

    const service = this.owner.lookup('service:wikipedia-photos');

    assert.deepEqual(
      await service.fetchPhotos({ lang: 'en', title: 'Test Article' }),
      [],
      'a failed load resolves to an empty list'
    );
    await service.fetchPhotos({ lang: 'en', title: 'Test Article' });

    assert.strictEqual(attempts, 2, 'a failed load is retried');
  });

  test('it returns an empty list for an article without images', async function (assert) {
    installFetchStub({ mediaItems: [] });
    const service = this.owner.lookup('service:wikipedia-photos');

    assert.deepEqual(
      await service.fetchPhotos({ lang: 'en', title: 'Test Article' }),
      []
    );
  });

  test('it returns an empty list when no tag is given', async function (assert) {
    installFetchStub();
    const service = this.owner.lookup('service:wikipedia-photos');

    assert.deepEqual(await service.fetchPhotos(null), []);
  });
});
