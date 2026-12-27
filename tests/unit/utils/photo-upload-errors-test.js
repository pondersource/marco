import { module, test } from 'qunit';
import {
  ERROR_CATEGORY,
  categorizeProcessingError,
  categorizeUploadError,
  categorizePublishError,
  categoryLabel,
  isUploadFailure,
  isPublishFailure,
  isSignCancellation,
  isAuthError,
  technicalDetails,
} from 'marco/utils/photo-upload-errors';

module('Unit | Utility | photo-upload-errors', function () {
  test('processing failures are categorised as processing', function (assert) {
    const error = categorizeProcessingError(new Error('Worker crashed'));
    assert.strictEqual(error.category, ERROR_CATEGORY.PROCESSING);
    assert.strictEqual(error.message, 'Worker crashed');
    assert.true(error.details.includes('Worker crashed'));
  });

  test('upload failures are distinguished by part', function (assert) {
    assert.strictEqual(
      categorizeUploadError(new Error('boom')).category,
      ERROR_CATEGORY.UPLOAD
    );
    assert.strictEqual(
      categorizeUploadError(new Error('boom'), { part: 'thumb' }).category,
      ERROR_CATEGORY.THUMBNAIL
    );
  });

  test('upload failures detect signer cancellation and auth problems', function (assert) {
    assert.strictEqual(
      categorizeUploadError(new Error('User rejected the request')).category,
      ERROR_CATEGORY.SIGN_CANCEL
    );
    assert.strictEqual(
      categorizeUploadError(new Error('Upload failed (401): nope')).category,
      ERROR_CATEGORY.AUTH
    );
  });

  test('publish failures with relay responses become rejections', function (assert) {
    const responses = [
      { ok: false, message: 'blocked: spam', from: 'wss://relay.test' },
    ];
    const error = categorizePublishError(new Error('blocked: spam'), {
      responses,
    });
    assert.strictEqual(error.category, ERROR_CATEGORY.REJECTION);
    assert.true(
      error.details.includes('wss://relay.test: blocked: spam'),
      'per-relay detail is kept'
    );
  });

  test('publish failures that never reached a relay are unconfirmed', function (assert) {
    const error = categorizePublishError(new Error('network down'));
    assert.strictEqual(error.category, ERROR_CATEGORY.UNCONFIRMED);
  });

  test('publish responses carrying a transport error are unconfirmed', function (assert) {
    const responses = [
      {
        ok: false,
        error: new Error('connection reset'),
        from: 'wss://relay.test',
      },
    ];
    const error = categorizePublishError(
      new Error('no relay accepted the event'),
      { responses }
    );
    assert.strictEqual(error.category, ERROR_CATEGORY.UNCONFIRMED);
  });

  test('publish failures detect auth-required responses', function (assert) {
    const responses = [
      { ok: false, message: 'auth-required: please authenticate', from: 'r' },
    ];
    const error = categorizePublishError(
      new Error('auth-required: please authenticate'),
      { responses }
    );
    assert.strictEqual(error.category, ERROR_CATEGORY.AUTH);
  });

  test('sign cancellation is detected from common wordings', function (assert) {
    assert.true(isSignCancellation(new Error('User denied')));
    assert.true(isSignCancellation({ code: 4001 }));
    assert.true(isSignCancellation(new Error('Signature request cancelled')));
    assert.false(isSignCancellation(new Error('network down')));
  });

  test('auth detection covers HTTP statuses and relay wording', function (assert) {
    assert.true(isAuthError(new Error('Upload failed (403): no')));
    assert.true(isAuthError(new Error('Not connected')));
    assert.false(isAuthError(new Error('Upload failed (500): no')));
  });

  test('labels and retry kinds map to the failure category', function (assert) {
    assert.strictEqual(
      categoryLabel(ERROR_CATEGORY.THUMBNAIL),
      'Thumbnail upload failed'
    );
    assert.true(isUploadFailure(ERROR_CATEGORY.UPLOAD));
    assert.true(isUploadFailure(ERROR_CATEGORY.SIGN_CANCEL));
    assert.false(isUploadFailure(ERROR_CATEGORY.REJECTION));
    assert.true(isPublishFailure(ERROR_CATEGORY.REJECTION));
    assert.true(isPublishFailure(ERROR_CATEGORY.UNCONFIRMED));
    assert.false(isPublishFailure(ERROR_CATEGORY.PROCESSING));
  });

  test('technicalDetails collects the message and relays', function (assert) {
    const details = technicalDetails(new Error('boom'), [
      { ok: false, message: 'rejected', from: 'wss://relay.test' },
    ]);
    assert.true(details.includes('boom'));
    assert.true(details.includes('wss://relay.test: rejected'));
  });
});
