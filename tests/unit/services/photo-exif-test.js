import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import {
  EXIF_DESCRIPTION_JPEG_BASE64,
  EXIF_JPEG_BASE64,
  GPS_JPEG_BASE64,
  IPTC_JPEG_BASE64,
  PLAIN_JPEG_BASE64,
  XMP_JPEG_BASE64,
} from '../../fixtures/exif-jpeg';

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

    const result = await service.readMetadata(base64ToBlob(EXIF_JPEG_BASE64));

    assert.deepEqual(result, {
      capturedAt: '2024-06-14',
      description: null,
    });
  });

  test('reads an XMP description', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readMetadata(base64ToBlob(XMP_JPEG_BASE64));

    assert.deepEqual(result, {
      capturedAt: null,
      description: 'A quiet courtyard',
    });
  });

  test('reads an IPTC caption', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readMetadata(base64ToBlob(IPTC_JPEG_BASE64));

    assert.deepEqual(result, {
      capturedAt: null,
      description: 'IPTC caption from the archive',
    });
  });

  test('reads TIFF ImageDescription and Windows XP fields', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readMetadata(
      base64ToBlob(EXIF_DESCRIPTION_JPEG_BASE64)
    );

    assert.deepEqual(result, {
      capturedAt: null,
      description: 'EXIF image description',
    });
  });

  test('returns nulls when the photo has no metadata text or date', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readMetadata(base64ToBlob(PLAIN_JPEG_BASE64));

    assert.deepEqual(result, { capturedAt: null, description: null });
  });

  test('returns nulls for unreadable input', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readMetadata(new Blob(['not an image']));

    assert.deepEqual(result, { capturedAt: null, description: null });
  });

  test('returns nulls without a file', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    assert.deepEqual(await service.readMetadata(null), {
      capturedAt: null,
      description: null,
    });
  });

  test('reads GPS coordinates from the photo metadata', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    const result = await service.readLocation(base64ToBlob(GPS_JPEG_BASE64));

    assert.deepEqual(result, { lat: 52.52, lon: 13.405 });
  });

  test('returns null when the photo has no GPS metadata', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    assert.strictEqual(
      await service.readLocation(base64ToBlob(EXIF_JPEG_BASE64)),
      null
    );
    assert.strictEqual(
      await service.readLocation(base64ToBlob(PLAIN_JPEG_BASE64)),
      null
    );
  });

  test('returns null for unreadable input', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    assert.strictEqual(
      await service.readLocation(new Blob(['not an image'])),
      null
    );
  });

  test('returns null without a file', async function (assert) {
    const service = this.owner.lookup('service:photo-exif');

    assert.strictEqual(await service.readLocation(null), null);
  });
});
