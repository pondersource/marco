import { module, test } from 'qunit';
import {
  buildPlacePhotoTags,
  dateStringToCapturedAt,
  extractMediaHashes,
} from 'marco/utils/photo-tags';

const HASH = 'a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61';
const THUMB_HASH =
  'c5a528e20235e16cc1c18090b8f04179de76288ea4e410b0fcb8d1487e416a2d';

const PHOTO = {
  url: `https://blossom.example.com/${HASH}.jpg`,
  type: 'image/jpeg',
  hash: HASH,
  thumbHash: THUMB_HASH,
  dim: '1920x1920',
  fallbackUrls: [`https://mirror.example.com/${HASH}.jpg`],
  thumbUrl: 'https://example.com/thumb.jpg',
  blurhash: 'UHI=0o~q4T-o~q%MozM{x]t7RjRPt7oKkCWB',
};

const PLACE = {
  osmId: '123',
  osmType: 'node',
  lat: 52.52,
  lon: 13.405,
};

module('Unit | Utility | photo-tags', function () {
  test('buildPlacePhotoTags emits queryable x tags for media and thumbnail', function (assert) {
    const tags = buildPlacePhotoTags(PHOTO, PLACE, {
      tags: ['food'],
      alt: '  A bowl of ramen  ',
    });

    assert.deepEqual(tags[0], ['i', 'osm:node:123']);
    assert.deepEqual(tags[1], ['t', 'food']);

    const geohashes = tags.filter((t) => t[0] === 'g').map((t) => t[1]);
    assert.deepEqual(
      geohashes.map((g) => g.length),
      [4, 6, 7, 9],
      'geohashes at all four precisions'
    );

    const imeta = tags.find((t) => t[0] === 'imeta');
    assert.ok(imeta.includes(`x ${HASH}`), 'imeta carries the primary hash');
    assert.notOk(
      imeta.includes(`x ${THUMB_HASH}`),
      'imeta does not carry the thumbnail hash'
    );
    assert.ok(imeta.includes('alt A bowl of ramen'), 'alt is trimmed');
    assert.ok(
      imeta.includes(`fallback https://mirror.example.com/${HASH}.jpg`),
      'fallback included'
    );
    assert.ok(imeta.includes('thumb https://example.com/thumb.jpg'));
    assert.ok(imeta.includes(`blurhash ${PHOTO.blurhash}`));

    const topLevelX = tags.filter((t) => t[0] === 'x');
    assert.deepEqual(
      topLevelX,
      [
        ['x', HASH],
        ['x', THUMB_HASH],
      ],
      'primary hash first, then thumbnail hash'
    );
  });

  test('buildPlacePhotoTags emits a day-precision captured_at when provided', function (assert) {
    const tags = buildPlacePhotoTags(PHOTO, PLACE, { capturedAt: 1718323200 });

    assert.deepEqual(
      tags.find((t) => t[0] === 'captured_at'),
      ['captured_at', '1718323200', 'day'],
      'captured_at is Unix seconds as a string, marked day-precision'
    );
  });

  test('buildPlacePhotoTags omits captured_at when not provided', function (assert) {
    const tags = buildPlacePhotoTags(PHOTO, PLACE);

    assert.notOk(
      tags.some((t) => t[0] === 'captured_at'),
      'no captured_at tag'
    );
  });

  test('buildPlacePhotoTags emits geohashes for coordinates at zero', function (assert) {
    const tags = buildPlacePhotoTags(PHOTO, { osmId: '1', lat: 0, lon: 0 });

    const geohashes = tags.filter((t) => t[0] === 'g').map((t) => t[1]);
    assert.deepEqual(
      geohashes.map((g) => g.length),
      [4, 6, 7, 9],
      'zero coordinates are not treated as missing'
    );
  });

  test('dateStringToCapturedAt anchors a date at midnight UTC', function (assert) {
    assert.strictEqual(dateStringToCapturedAt('2024-06-14'), 1718323200);
    assert.strictEqual(dateStringToCapturedAt(''), null);
    assert.strictEqual(dateStringToCapturedAt('not-a-date'), null);
  });

  test('buildPlacePhotoTags deduplicates x hashes', function (assert) {
    const tags = buildPlacePhotoTags(
      { ...PHOTO, thumbHash: HASH },
      { osmId: '1' }
    );

    const topLevelX = tags.filter((t) => t[0] === 'x');
    assert.deepEqual(topLevelX, [['x', HASH]], 'one unique x value');
  });

  test('buildPlacePhotoTags omits x in both places when no hash is known', function (assert) {
    const tags = buildPlacePhotoTags(
      { ...PHOTO, hash: null, thumbHash: null },
      { osmId: '456', osmType: 'way' }
    );

    const imeta = tags.find((t) => t[0] === 'imeta');
    assert.notOk(
      imeta.some((field) => field.startsWith('x ')),
      'no imeta x'
    );
    assert.notOk(
      tags.some((t) => t[0] === 'x'),
      'no top-level x'
    );
    assert.deepEqual(tags[0], ['i', 'osm:way:456']);
    assert.notOk(
      tags.some((t) => t[0] === 'g'),
      'no geohashes without coordinates'
    );
  });

  test('extractMediaHashes uses the imeta x as primary and returns every top-level hash', function (assert) {
    const event = {
      tags: [
        [
          'imeta',
          'url https://example.com/photo.jpg',
          `x ${HASH}`,
          'thumb https://example.com/thumb.jpg',
        ],
        ['x', HASH],
        ['x', THUMB_HASH],
      ],
    };

    const result = extractMediaHashes(event);

    assert.strictEqual(result.primary, HASH);
    assert.deepEqual(result.hashes, [HASH, THUMB_HASH]);
  });

  test('extractMediaHashes falls back to a sole top-level hash', function (assert) {
    const event = { tags: [['x', THUMB_HASH]] };

    const result = extractMediaHashes(event);

    assert.strictEqual(result.primary, THUMB_HASH);
    assert.deepEqual(result.hashes, [THUMB_HASH]);
  });

  test('extractMediaHashes falls back to an imeta-only hash', function (assert) {
    const event = {
      tags: [['imeta', 'url https://example.com/photo.jpg', `x ${HASH}`]],
    };

    const result = extractMediaHashes(event);

    assert.strictEqual(result.primary, HASH);
    assert.deepEqual(result.hashes, [HASH]);
  });

  test('extractMediaHashes treats a non-matching imeta hash as untrusted', function (assert) {
    const event = {
      tags: [
        ['imeta', 'url https://example.com/photo.jpg', `x ${HASH}`],
        ['x', THUMB_HASH],
      ],
    };

    const result = extractMediaHashes(event);

    assert.strictEqual(result.primary, null);
    assert.deepEqual(result.hashes, []);
  });

  test('extractMediaHashes returns empty results when no hash is present', function (assert) {
    assert.deepEqual(
      extractMediaHashes({
        tags: [['imeta', 'url https://example.com/a.jpg']],
      }),
      { primary: null, hashes: [] }
    );
  });
});
