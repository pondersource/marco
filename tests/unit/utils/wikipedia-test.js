import { module, test } from 'qunit';
import {
  parseWikipediaTag,
  stripHtml,
  authorNames,
  wikipediaPageUrl,
  normalizeFileTitle,
  wikipediaPhotoId,
  isMapOrSymbol,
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

  module('authorNames', function () {
    test('keeps a plain-text name', function (assert) {
      assert.strictEqual(authorNames('Ballew, W. L'), 'Ballew, W. L');
    });

    test('uses the text of a link', function (assert) {
      assert.strictEqual(
        authorNames('<a href="/wiki/User:JMRAFFi">JMRAFFi</a>'),
        'JMRAFFi'
      );
    });

    test('lists several authors and drops the list labels', function (assert) {
      // The real `Artist` value of a "derivative work" file: the source file
      // name and the "derivative work" label are links/text to drop.
      assert.strictEqual(
        authorNames(
          '<ul><li><a href="//commons.wikimedia.org/wiki/File:Source.jpg" title="File:Source.jpg">File:Source.jpg</a>: ' +
            '<a href="//commons.wikimedia.org/wiki/User:Kasa_Fue" title="User:Kasa Fue">Kasa Fue</a></li>\n' +
            '<li>derivative work: <a href="//commons.wikimedia.org/wiki/User:Georgfotoart" title="User:Georgfotoart">Georgfotoart</a></li></ul>'
        ),
        'Kasa Fue, Georgfotoart'
      );
      assert.strictEqual(
        authorNames(
          '<ul><li><a href="//commons.wikimedia.org/wiki/User:Wikiolo" title="User:Wikiolo">Wikiolo</a></li>\n' +
            '<li>derivative work: <a href="//commons.wikimedia.org/wiki/User:MagentaGreen" title="User:MagentaGreen">MagentaGreen</a></li></ul>'
        ),
        'Wikiolo, MagentaGreen'
      );
    });

    test('drops a hidden duplicate name', function (assert) {
      assert.strictEqual(
        authorNames(
          'Unknown author<span style="display: none;">Unknown author</span>'
        ),
        'Unknown author'
      );
    });

    test('splits a list of names and drops a trailing location', function (assert) {
      assert.strictEqual(
        authorNames(
          '<dl><dd>United Foreign Missionary Society</dd><dd>United Foreign Missionary Society. Report</dd></dl>'
        ),
        'United Foreign Missionary Society, United Foreign Missionary Society. Report'
      );
      assert.strictEqual(
        authorNames(
          '<a rel="nofollow" href="https://www.flickr.com/people/1">Julio Fugimoto</a> from São Paulo, Brasil'
        ),
        'Julio Fugimoto'
      );
    });

    test('takes the name after a plain-text label', function (assert) {
      assert.strictEqual(
        authorNames('derivative work: Georgfotoart'),
        'Georgfotoart'
      );
    });

    test('keeps a plain name next to a file label', function (assert) {
      assert.strictEqual(
        authorNames(
          '<a href="//commons.wikimedia.org/wiki/File:Source.jpg">File:Source.jpg</a>: Jane Doe'
        ),
        'Jane Doe'
      );
    });

    test('drops a custom upload template, keeping only the name', function (assert) {
      // The real `Artist` value of File:Magnolias Waterfront Residences
      // Iconsiam.jpg: the name is bold, a "feel free to use" note links to the
      // same user twice more, and a warning box follows with two paragraphs of
      // prose and two `Template:` links.
      const artist =
        '<table><tr class="plainlinks">' +
        '<td>This Photo was taken by <i><b><a href="//commons.wikimedia.org/wiki/User:Supanut_Arunoprayote" title="User:Supanut Arunoprayote">Supanut Arunoprayote</a></b></i>.</td>' +
        '<td align="right">Feel free to use any of my images, but please mention me as the author and may send me a <a href="https://commons.wikimedia.org/wiki/User:Supanut_Arunoprayote">message.</a><br> (สามารถใช้ภาพได้อิสระ แต่กรุณาใส่เครดิตผู้ถ่ายและอาจส่ง<a href="https://commons.wikimedia.org/wiki/User:Supanut_Arunoprayote">ข้อความบอกกล่าวด้วย</a>)</td>' +
        '</tr></table>' +
        '<div style="clear:both; border:2px solid #00cc00;">' +
        '<table><tr><td><div>Please do not upload an updated image here without consultation with the Author. The author would like to make corrections only at his own source. This ensures that the changes are preserved.<br>Please if you think that any changes should be required, please inform the author.<br>Otherwise you can upload a new image with a new name. Please use one of the templates <a href="//commons.wikimedia.org/wiki/Template:Derived_from">derivative</a> or <a href="//commons.wikimedia.org/wiki/Template:Extracted_from">extract</a>.</div></td></tr></table></div>';
      assert.strictEqual(authorNames(artist), 'Supanut Arunoprayote');
    });

    test('drops links to boilerplate namespaces', function (assert) {
      assert.strictEqual(
        authorNames(
          'Please use the templates ' +
            '<a href="//commons.wikimedia.org/wiki/Template:Derived_from">derivative</a> or ' +
            '<a href="//commons.wikimedia.org/wiki/Template:Extracted_from">extract</a>.'
        ),
        ''
      );
    });

    test('drops plain prose from a name field', function (assert) {
      assert.strictEqual(
        authorNames(
          'The author would like to make corrections only at his own source. ' +
            'This ensures that the changes are preserved.'
        ),
        ''
      );
    });

    test('lists a person linked several times only once', function (assert) {
      assert.strictEqual(
        authorNames(
          '<li><a href="//commons.wikimedia.org/wiki/User:Supanut_Arunoprayote">Supanut Arunoprayote</a></li>' +
            '<li>send me a <a href="https://commons.wikimedia.org/wiki/User:Supanut_Arunoprayote">message.</a></li>'
        ),
        'Supanut Arunoprayote'
      );
    });

    test('drops an email address link', function (assert) {
      assert.strictEqual(
        authorNames(
          '<a href="//commons.wikimedia.org/wiki/User:JJ_Harrison">JJ Harrison</a> ' +
            '(<a href="mailto:jjharrison89@facebook.com">jjharrison89@facebook.com</a>)'
        ),
        'JJ Harrison'
      );
    });

    test('renders a red-linked single-character placeholder as unknown', function (assert) {
      // The real `Artist` of File:Rosenheim, X, aufgehellt.jpeg: `{{U|X}}`
      // renders a red link to a renamed account, so "X" is a placeholder.
      assert.strictEqual(
        authorNames(
          '<a href="//commons.wikimedia.org/w/index.php?title=User:X&amp;action=edit&amp;redlink=1" class="new" title="User:X (page does not exist)">X</a>'
        ),
        'Unknown'
      );
    });

    test('keeps a red-linked multi-character name', function (assert) {
      assert.strictEqual(
        authorNames(
          '<a href="//commons.wikimedia.org/w/index.php?title=User:MF1953&amp;action=edit&amp;redlink=1" class="new" title="User:MF1953 (page does not exist)">MF1953</a>'
        ),
        'MF1953'
      );
    });

    test('keeps a single-character name that is not a red link', function (assert) {
      assert.strictEqual(
        authorNames('<a href="/wiki/User:Q" title="User:Q">Q</a>'),
        'Q'
      );
    });

    test('prefers a real name next to a red-linked placeholder', function (assert) {
      assert.strictEqual(
        authorNames(
          '<a href="//commons.wikimedia.org/w/index.php?title=User:X&amp;action=edit&amp;redlink=1" class="new" title="User:X (page does not exist)">X</a> ' +
            '<a href="/wiki/User:Jane_Doe" title="User:Jane Doe">Jane Doe</a>'
        ),
        'Jane Doe'
      );
    });

    test('returns an empty string for non-strings and empty values', function (assert) {
      assert.strictEqual(authorNames(undefined), '');
      assert.strictEqual(authorNames(null), '');
      assert.strictEqual(authorNames(''), '');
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

  module('isMapOrSymbol', function () {
    test('detects maps in the file name', function (assert) {
      assert.true(isMapOrSymbol('File:El_Salvador_relief_location_map.jpg'));
      assert.true(isMapOrSymbol('File:Germany location map.svg'));
      assert.true(isMapOrSymbol('File:Locator map of Foo.png'));
      // Non-English names, as Commons files are named in any language.
      assert.true(isMapOrSymbol('File:Infoboxkarte_Berlin.png'));
      assert.true(isMapOrSymbol('File:Reliefkarte_Berlin.png'));
      assert.true(isMapOrSymbol('File:Karte_der_Berliner_Wasserstraßen.png'));
      assert.true(isMapOrSymbol('File:Berlin,_administrative_divisions.png'));
    });

    test('detects flags and coats of arms', function (assert) {
      assert.true(isMapOrSymbol('File:Flag_of_Berlin.svg'));
      assert.true(isMapOrSymbol('File:DEU_Berlin_COA.svg'));
      assert.true(isMapOrSymbol('File:Wappen_Berlin.png'));
    });

    test('detects maps and symbols via Commons categories', function (assert) {
      assert.true(
        isMapOrSymbol(
          'File:Somewhere.jpg',
          'Relief location maps of El Salvador'
        )
      );
      assert.true(
        isMapOrSymbol('File:Somewhere.jpg', 'Topographic maps of Berlin')
      );
      assert.true(
        isMapOrSymbol(
          'File:Somewhere.jpg',
          'SVG coats of arms of states of Germany'
        )
      );
    });

    test('keeps genuine photos, including maps that are real content', function (assert) {
      assert.false(isMapOrSymbol('File:Sansivar.jpg'));
      assert.false(isMapOrSymbol('File:Maple_leaf_in_autumn.jpg'));
      assert.false(isMapOrSymbol('File:Temple_bas-relief.jpg'));
      assert.false(
        isMapOrSymbol(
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

    test('parses an EXIF day (colon separator) and ignores the time', function (assert) {
      assert.deepEqual(parseWikipediaDate('2022:01:04 02:07:49'), {
        precision: 'day',
        timestamp: Date.UTC(2022, 0, 4) / 1000,
        year: 2022,
      });
    });

    test('parses a day-month-year date with an annotation after it', function (assert) {
      // The real Commons value, including the anchor Wikimedia wraps the Exif
      // note in; only the date is kept.
      assert.deepEqual(
        parseWikipediaDate(
          '4 January 2022, 02:07\u00a0(according to <span lang="en" dir="ltr">' +
            '<a href="https://en.wikipedia.org/wiki/Exif">Exif</a></span> data)'
        ),
        {
          precision: 'day',
          timestamp: Date.UTC(2022, 0, 4) / 1000,
          year: 2022,
        }
      );
      assert.deepEqual(
        parseWikipediaDate(
          '23 November 1935date QS:P571,+1935-11-23T00:00:00Z/11'
        ),
        {
          precision: 'day',
          timestamp: Date.UTC(1935, 10, 23) / 1000,
          year: 1935,
        }
      );
      assert.deepEqual(parseWikipediaDate('Taken on 5 March 2009'), {
        precision: 'day',
        timestamp: Date.UTC(2009, 2, 5) / 1000,
        year: 2009,
      });
      assert.deepEqual(parseWikipediaDate('4 Jan 2022'), {
        precision: 'day',
        timestamp: Date.UTC(2022, 0, 4) / 1000,
        year: 2022,
      });
      assert.deepEqual(parseWikipediaDate('January 4, 2022'), {
        precision: 'day',
        timestamp: Date.UTC(2022, 0, 4) / 1000,
        year: 2022,
      });
    });

    test('parses a bare year with structured-data qualifiers after it', function (assert) {
      assert.deepEqual(
        parseWikipediaDate('1652date QS:P571,+1652-00-00T00:00:00Z/9'),
        {
          precision: 'year',
          timestamp: Date.UTC(1652, 0, 1) / 1000,
          year: 1652,
        }
      );
    });

    test('returns null for blank, "No" or free-form values', function (assert) {
      assert.strictEqual(parseWikipediaDate('No'), null);
      assert.strictEqual(parseWikipediaDate(''), null);
      assert.strictEqual(parseWikipediaDate(undefined), null);
      assert.strictEqual(parseWikipediaDate('c. 1891'), null);
      assert.strictEqual(parseWikipediaDate('Unknown date'), null);
    });

    test('returns null for date ranges', function (assert) {
      assert.strictEqual(
        parseWikipediaDate(
          'from 2010 until 2026date QS:P,+2050-00-00T00:00:00Z/7'
        ),
        null
      );
      assert.strictEqual(
        parseWikipediaDate('between 1771 and 1789date QS:P571,+1750-00-00'),
        null
      );
    });
  });
});
