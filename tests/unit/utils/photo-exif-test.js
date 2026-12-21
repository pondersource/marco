import { module, test } from 'qunit';
import { localDateString, shouldApplyExifDate } from 'marco/utils/photo-exif';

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
});
