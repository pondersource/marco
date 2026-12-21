import { module, test } from 'qunit';
import {
  parseWikipediaTag,
  stripHtml,
  wikipediaPageUrl,
  normalizeFileTitle,
  wikipediaPhotoId,
  isLocationMap,
  parseWikipediaDate,
} from 'marco/utils/wikipedia';

module('Unit | Utils | wikipedia', function () {
  module('parseWikipediaTag', function () {
    test('parses the standard lang:Title form', function (assert) {
      assert.deepEqual(parseWikipediaTag({ wikipedia: 'en:Berlin' }), {
        lang: 'en',
        title: 'Berlin',
      });
    });

    test('handles underscores, spaces and extra semicolon values', function (assert) {
      assert.deepEqual(
        parseWikipediaTag({
          wikipedia: 'en:Ilopango_International_Airport;de:Berlin',
        }),
        { lang: 'en', title: 'Ilopango International Airport' }
      );
    });

    test('defaults to English when no language prefix is given', function (assert) {
      assert.deepEqual(parseWikipediaTag({ wikipedia: 'Berlin' }), {
        lang: 'en',
        title: 'Berlin',
      });
    });

    test('keeps colons that are part of the title', function (assert) {
      assert.deepEqual(
        parseWikipediaTag({ wikipedia: 'en:Star Trek: The Next Generation' }),
        { lang: 'en', title: 'Star Trek: The Next Generation' }
      );
    });

    test('reads the wikipedia:<lang> key form', function (assert) {
      assert.deepEqual(parseWikipediaTag({ 'wikipedia:de': 'Berlin' }), {
        lang: 'de',
        title: 'Berlin',
      });
    });

    test('ignores operator:wikipedia and brand:wikipedia', function (assert) {
      assert.strictEqual(
        parseWikipediaTag({
          'operator:wikipedia': 'en:Operator',
          'brand:wikipedia': 'en:Brand',
        }),
        null
      );
    });

    test('returns null without a usable tag', function (assert) {
      assert.strictEqual(parseWikipediaTag(null), null);
      assert.strictEqual(parseWikipediaTag({}), null);
      assert.strictEqual(parseWikipediaTag({ wikipedia: '  ' }), null);
    });
  });

  module('stripHtml', function () {
    test('removes tags and decodes entities', function (assert) {
      assert.strictEqual(stripHtml('<a href="#">JMRAFFi</a>'), 'JMRAFFi');
      assert.strictEqual(stripHtml('Own &amp; work'), 'Own & work');
      assert.strictEqual(stripHtml('A&nbsp;photo'), 'A photo');
      assert.strictEqual(stripHtml('&#8230;'), '\u2026');
    });

    test('returns an empty string for non-strings', function (assert) {
      assert.strictEqual(stripHtml(undefined), '');
      assert.strictEqual(stripHtml(null), '');
    });
  });

  test('wikipediaPageUrl encodes the title', function (assert) {
    assert.strictEqual(
      wikipediaPageUrl('en', 'Ilopango International Airport'),
      'https://en.wikipedia.org/wiki/Ilopango_International_Airport'
    );
    assert.strictEqual(
      wikipediaPageUrl('de', 'München'),
      'https://de.wikipedia.org/wiki/M%C3%BCnchen'
    );
  });

  test('normalizeFileTitle normalizes prefix, underscores and case', function (assert) {
    assert.strictEqual(
      normalizeFileTitle('File:Ilopango_Air.JPG'),
      'ilopango air.jpg'
    );
    assert.strictEqual(
      normalizeFileTitle('ilopango air.jpg'),
      'ilopango air.jpg'
    );
  });

  test('wikipediaPhotoId is selector-safe, stable and unique', function (assert) {
    const a = wikipediaPhotoId('en', 'File:Ilopango Air.jpg');
    assert.ok(/^[a-z0-9-]+$/.test(a), 'only safe characters');
    assert.strictEqual(a, wikipediaPhotoId('en', 'File:Ilopango_Air.jpg'));
    assert.notStrictEqual(
      a,
      wikipediaPhotoId('en', 'File:Ilopango satellite.jpg')
    );
  });

  module('isLocationMap', function () {
    test('detects location-map backgrounds in the file name', function (assert) {
      assert.true(isLocationMap('File:El_Salvador_relief_location_map.jpg'));
      assert.true(isLocationMap('File:Germany location map.svg'));
      assert.true(isLocationMap('File:Locator map of Foo.png'));
    });

    test('detects location-map backgrounds via Commons categories', function (assert) {
      assert.true(
        isLocationMap(
          'File:Somewhere.jpg',
          'Relief location maps of El Salvador'
        )
      );
    });

    test('keeps genuine photos, including maps that are real content', function (assert) {
      assert.false(isLocationMap('File:Sansivar.jpg'));
      assert.false(
        isLocationMap(
          'File:San Salvador From Space.jpg',
          'Maps of volcanoes in El Salvador|Satellite pictures of El Salvador'
        )
      );
    });
  });

  module('parseWikipediaDate', function () {
    test('parses a bare year', function (assert) {
      assert.deepEqual(parseWikipediaDate('2002'), {
        precision: 'year',
        timestamp: Date.UTC(2002, 0, 1) / 1000,
        year: 2002,
      });
    });

    test('parses an ISO day and ignores the time', function (assert) {
      assert.deepEqual(parseWikipediaDate('2014-01-20 22:06'), {
        precision: 'day',
        timestamp: Date.UTC(2014, 0, 20) / 1000,
        year: 2014,
      });
      assert.deepEqual(parseWikipediaDate('2007-12-02'), {
        precision: 'day',
        timestamp: Date.UTC(2007, 11, 2) / 1000,
        year: 2007,
      });
    });

    test('returns null for blank, "No" or free-form values', function (assert) {
      assert.strictEqual(parseWikipediaDate('No'), null);
      assert.strictEqual(parseWikipediaDate(''), null);
      assert.strictEqual(parseWikipediaDate(undefined), null);
      assert.strictEqual(parseWikipediaDate('c. 1891'), null);
    });
  });
});
