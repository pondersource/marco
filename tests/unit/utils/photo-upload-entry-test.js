import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import PhotoUploadEntry, {
  ENTRY_STATUS,
  entryHashes,
  missingUploadParts,
  collectProtectedHashes,
  publishPayloadKey,
} from 'marco/utils/photo-upload-entry';

module('Unit | Utility | photo-upload-entry', function (hooks) {
  setupTest(hooks);

  test('a new entry starts queued and pending', function (assert) {
    const entry = new PhotoUploadEntry(null);
    assert.strictEqual(entry.status, ENTRY_STATUS.QUEUED);
    assert.true(entry.isPending);
    assert.false(entry.isReadyToPublish);
    assert.false(entry.needsAttention);
  });

  test('missingUploadParts reports only what has not landed', function (assert) {
    const entry = new PhotoUploadEntry(null);
    assert.deepEqual(missingUploadParts(entry), ['main', 'thumb']);

    entry.mainReady = true;
    assert.deepEqual(missingUploadParts(entry), ['thumb']);

    entry.thumbReady = true;
    assert.deepEqual(missingUploadParts(entry), []);
    assert.true(entry.isReadyToPublish);
  });

  test('entryHashes returns distinct main and thumbnail hashes', function (assert) {
    const entry = new PhotoUploadEntry(null);
    assert.deepEqual(entryHashes(entry), []);

    entry.uploaded = { hash: 'main' };
    entry.thumbnailUploaded = { hash: 'thumb' };
    assert.deepEqual(entryHashes(entry), ['main', 'thumb']);

    entry.thumbnailUploaded = { hash: 'main' };
    assert.deepEqual(entryHashes(entry), ['main'], 'duplicates collapse');
  });

  test('collectProtectedHashes protects other entries and in-flight publications', function (assert) {
    const published = new PhotoUploadEntry(null);
    published.published = true;
    published.uploaded = { hash: 'shared' };
    published.thumbnailUploaded = { hash: 'thumb-a' };

    const pending = new PhotoUploadEntry(null);
    pending.uploaded = { hash: 'shared' };
    pending.thumbnailUploaded = { hash: 'thumb-b' };

    const removing = new PhotoUploadEntry(null);
    removing.uploaded = { hash: 'removal-main' };
    removing.thumbnailUploaded = { hash: 'removal-thumb' };

    // Removing `removing`: its own hashes become deletable, the others stay.
    const forRemoval = collectProtectedHashes(
      [published, pending, removing],
      new Set([removing])
    );
    assert.true(forRemoval.has('shared'));
    assert.true(forRemoval.has('thumb-a'));
    assert.true(forRemoval.has('thumb-b'));
    assert.false(forRemoval.has('removal-main'));
    assert.false(forRemoval.has('removal-thumb'));

    removing.status = 'publishing';
    const forSignedRemoval = collectProtectedHashes(
      [removing],
      new Set([removing])
    );
    assert.true(forSignedRemoval.has('removal-main'));
    assert.true(forSignedRemoval.has('removal-thumb'));
  });

  test('needsAttention captures errored pending photos', function (assert) {
    const entry = new PhotoUploadEntry(null);
    entry.error = { category: 'upload', message: 'boom', details: '' };
    assert.true(entry.needsAttention);

    entry.published = true;
    assert.false(entry.needsAttention);
  });

  test('publishPayloadKey is stable for equal tags', function (assert) {
    const tags = [
      ['i', 'osm:node:1'],
      ['imeta', 'url https://example.com/a.jpg'],
    ];
    assert.strictEqual(publishPayloadKey(tags), publishPayloadKey([...tags]));
    assert.notStrictEqual(
      publishPayloadKey(tags),
      publishPayloadKey([['i', 'osm:node:2']])
    );
  });
});
