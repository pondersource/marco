import { module, test } from 'qunit';
import {
  MAX_METADATA_DESCRIPTION_LENGTH,
  descriptionFromMetadata,
  localDateString,
  shouldApplyExifDate,
  shouldApplyExifDescription,
} from 'marco/utils/photo-exif';

module('Unit | Utility | photo-exif', function () {
  test('localDateString formats local calendar components', function (assert) {
    const date = new Date(2024, 5, 14, 19, 43, 0);
    assert.strictEqual(localDateString(date), '2024-06-14');
  });

  test('localDateString pads single-digit months and days', function (assert) {
    assert.strictEqual(localDateString(new Date(2024, 0, 5)), '2024-01-05');
  });

  test('shouldApplyExifDate applies only to dates before today', function (assert) {
    assert.true(shouldApplyExifDate('2024-06-14', '2026-12-20', ''));
    assert.false(
      shouldApplyExifDate('2026-12-20', '2026-12-20', ''),
      'today is ignored'
    );
    assert.false(
      shouldApplyExifDate('2027-01-01', '2026-12-20', ''),
      'future dates are ignored'
    );
  });

  test('shouldApplyExifDate ignores missing dates and existing values', function (assert) {
    assert.false(shouldApplyExifDate(null, '2026-12-20', ''));
    assert.false(
      shouldApplyExifDate('2024-06-14', '2026-12-20', '2020-01-01'),
      'an existing value is never overwritten'
    );
    assert.false(shouldApplyExifDate('2024-06-14', '', ''));
  });

  test('descriptionFromMetadata prefers explicit descriptions over titles', function (assert) {
    const metadata = {
      dc: { description: 'XMP caption', title: 'XMP title' },
      iptc: { Caption: 'IPTC caption', ObjectName: 'IPTC title' },
      ifd0: { ImageDescription: 'EXIF caption', XPTitle: 'EXIF title' },
    };

    assert.strictEqual(
      descriptionFromMetadata(metadata),
      'XMP caption',
      'XMP description wins'
    );
    assert.strictEqual(
      descriptionFromMetadata({ ...metadata, dc: { title: 'XMP title' } }),
      'IPTC caption',
      'IPTC caption is next'
    );
    assert.strictEqual(
      descriptionFromMetadata({
        iptc: { ObjectName: 'IPTC title' },
        ifd0: { ImageDescription: 'EXIF caption' },
      }),
      'EXIF caption',
      'description sources beat title sources'
    );
  });

  test('descriptionFromMetadata falls back to titles and XP fields', function (assert) {
    assert.strictEqual(
      descriptionFromMetadata({ dc: { title: 'XMP title' } }),
      'XMP title'
    );
    assert.strictEqual(
      descriptionFromMetadata({ iptc: { Headline: 'IPTC headline' } }),
      'IPTC headline'
    );
    assert.strictEqual(
      descriptionFromMetadata({
        photoshop: { Headline: 'Photoshop headline' },
      }),
      'Photoshop headline'
    );
    assert.strictEqual(
      descriptionFromMetadata({ ifd0: { XPComment: 'Windows comment' } }),
      'Windows comment'
    );
    assert.strictEqual(
      descriptionFromMetadata({ ifd0: { XPTitle: 'Windows title' } }),
      'Windows title'
    );
    assert.strictEqual(descriptionFromMetadata({}), null);
  });

  test('descriptionFromMetadata selects a preferred XMP language', function (assert) {
    const value = [
      { lang: 'en-US', value: 'English caption' },
      { lang: 'de', value: 'Deutsche Beschreibung' },
      { lang: 'fr-CA', value: 'Légende française' },
      { lang: 'x-default', value: 'Default caption' },
    ];
    const metadata = { dc: { description: value } };

    assert.strictEqual(
      descriptionFromMetadata(metadata, { language: 'de-AT' }),
      'Deutsche Beschreibung',
      'matches the base language'
    );
    assert.strictEqual(
      descriptionFromMetadata(metadata, { language: 'fr-FR' }),
      'Légende française',
      'prefers another regional variant of the viewer language'
    );
    assert.strictEqual(
      descriptionFromMetadata(metadata, { language: 'ja' }),
      'English caption',
      'falls back to English'
    );
    assert.strictEqual(
      descriptionFromMetadata(
        { dc: { description: value.slice(2) } },
        { language: 'ja' }
      ),
      'Default caption',
      'uses x-default after English and before arbitrary languages'
    );
    assert.strictEqual(
      descriptionFromMetadata({ dc: { description: value[0] } }),
      'English caption',
      'accepts a single unwrapped language entry'
    );
  });

  test('descriptionFromMetadata normalizes text and skips unusable values', function (assert) {
    const tooLong = 'a'.repeat(MAX_METADATA_DESCRIPTION_LENGTH + 1);
    const metadata = {
      dc: {
        description: tooLong,
        title: '  A\n\tcaption\u0000 with   whitespace  ',
      },
    };

    assert.strictEqual(
      descriptionFromMetadata(metadata),
      'A caption with whitespace'
    );
    assert.strictEqual(
      descriptionFromMetadata({ dc: { description: '   ' } }),
      null
    );
    assert.strictEqual(
      descriptionFromMetadata({ dc: { description: { value: 42 } } }),
      null
    );
  });

  test('descriptionFromMetadata skips camera placeholders and filenames', function (assert) {
    const metadata = {
      ifd0: {
        Make: 'Canon',
        Model: 'Canon EOS R5',
        ImageDescription: 'Canon EOS R5',
        XPTitle: 'Holiday in Lisbon',
      },
    };

    assert.strictEqual(
      descriptionFromMetadata(metadata),
      'Holiday in Lisbon',
      'falls through to the next useful candidate'
    );
    assert.strictEqual(
      descriptionFromMetadata(
        {
          ifd0: { XPComment: 'OLYMPUS DIGITAL CAMERA' },
          dc: { title: 'Bridge' },
        },
        {}
      ),
      'Bridge'
    );
    assert.strictEqual(
      descriptionFromMetadata(
        { dc: { title: 'IMG_1234' } },
        { filename: 'IMG_1234.JPG' }
      ),
      null,
      'filename stem is ignored'
    );
  });

  test('shouldApplyExifDescription never overwrites existing text', function (assert) {
    assert.true(shouldApplyExifDescription('A caption', ''));
    assert.false(shouldApplyExifDescription(null, ''));
    assert.false(shouldApplyExifDescription('', ''));
    assert.false(
      shouldApplyExifDescription('A caption', 'Typed by the user'),
      'an existing value is kept'
    );
  });
});
