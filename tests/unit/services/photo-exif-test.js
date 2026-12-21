import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import { EXIF_JPEG_BASE64, PLAIN_JPEG_BASE64 } from '../../fixtures/exif-jpeg';

function base64ToBlob(base64, type = 'image/jpeg') {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type });
}

module('Unit | Service | photo-exif', function (hooks) {
  setupTest(hooks);

  test('reads the EXIF DateTimeOriginal as a local date string', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readCapturedAt(base64ToBlob(EXIF_JPEG_BASE64));

    assert.strictEqual(result, '2024-06-14');
  });

  test('returns null when the photo has no EXIF date', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readCapturedAt(
      base64ToBlob(PLAIN_JPEG_BASE64)
    );

    assert.strictEqual(result, null);
  });

  test('returns null for unreadable input', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readCapturedAt(new Blob(['not an image']));

    assert.strictEqual(result, null);
  });

  test('returns null without a file', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    assert.strictEqual(await service.readCapturedAt(null), null);
  });
});
