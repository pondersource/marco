/**
 * Classification of failures in the photo upload/publish pipeline.
 *
 * The upload dialog presents different recovery options depending on *why*
 * something failed, so every thrown error is mapped to a small, stable
 * category:
 *
 * - `processing`  the local image worker could not decode/resize the photo
 * - `upload`      the main image could not be uploaded to any media server
 * - `thumbnail`   only the derived thumbnail could not be uploaded
 * - `auth`        the signer/relay/media server rejected the authorization
 * - `sign-cancel` the user declined or cancelled a signing request
 * - `rejection`   a relay explicitly rejected the published event
 * - `unconfirmed` the publish request failed after signing, so the relay's
 *                 verdict is unknown (the event may or may not have landed)
 * - `validation`  a local precondition was not met (no identity, no relays, …)
 */
export const ERROR_CATEGORY = {
  PROCESSING: 'processing',
  UPLOAD: 'upload',
  THUMBNAIL: 'thumbnail',
  AUTH: 'auth',
  SIGN_CANCEL: 'sign-cancel',
  REJECTION: 'rejection',
  UNCONFIRMED: 'unconfirmed',
  VALIDATION: 'validation',
};

// Signing can be declined in many ways depending on the signer (extension,
// NIP-46 remote, hardware). These cover the common wordings and the EIP-1193
// `4001` "user rejected" code.
const SIGN_CANCEL_PATTERN =
  /(user (rejected|denied|declined|cancell?ed)|rejected by user|denied by user|request (was )?(rejected|denied|declined|cancell?ed)|signature request (rejected|denied|declined|cancell?ed)|\b4001\b)/i;

// Authorization problems: the identity is not connected, the signer refused,
// a media server returned 401/403, or a relay asked for (and did not get) auth.
const AUTH_PATTERN =
  /(not connected|unauthori[sz]ed|forbidden|auth-required|auth required|authentication|\b401\b|\b403\b|different account|no write relays|not authorized)/i;

/**
 * Returns a printable message for an arbitrary thrown value.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessage(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message || String(error);
  if (typeof error.message === 'string') return error.message;
  if (typeof error.code !== 'undefined') return String(error.code);
  return String(error);
}

/**
 * Long-form detail for an error, surfaced behind a per-photo "technical
 * details" disclosure. Prefers a stack trace when one exists, then per-relay
 * messages, then the plain message.
 *
 * @param {unknown} error
 * @param {Array<{ok: boolean, message?: string, from: string}>} [responses]
 * @returns {string}
 */
export function technicalDetails(error, responses = []) {
  const lines = [];

  const message = errorMessage(error);
  if (message) lines.push(message);

  if (error instanceof Error && error.stack) {
    lines.push(error.stack);
  }

  for (const response of responses || []) {
    if (response && !response.ok) {
      const from = response.from || 'relay';
      const detail = response.message || errorMessage(response.error);
      lines.push(`${from}: ${detail || 'rejected'}`);
    }
  }

  return lines.join('\n\n');
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isSignCancellation(error) {
  return SIGN_CANCEL_PATTERN.test(errorMessage(error));
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isAuthError(error) {
  return AUTH_PATTERN.test(errorMessage(error));
}

function result(category, error, responses = []) {
  return {
    category,
    message: errorMessage(error),
    details: technicalDetails(error, responses),
  };
}

/**
 * Failure while decoding/resizing a photo in the local worker.
 *
 * @param {unknown} error
 * @returns {{category: string, message: string, details: string}}
 */
export function categorizeProcessingError(error) {
  return result(ERROR_CATEGORY.PROCESSING, error);
}

/**
 * Failure while uploading a photo (or its thumbnail) to the media servers.
 *
 * @param {unknown} error
 * @param {object} [options]
 * @param {'main'|'thumb'} [options.part]
 * @returns {{category: string, message: string, details: string}}
 */
export function categorizeUploadError(error, options = {}) {
  if (isSignCancellation(error)) {
    return result(ERROR_CATEGORY.SIGN_CANCEL, error);
  }
  if (isAuthError(error)) {
    return result(ERROR_CATEGORY.AUTH, error);
  }
  if (options.part === 'thumb') {
    return result(ERROR_CATEGORY.THUMBNAIL, error);
  }
  return result(ERROR_CATEGORY.UPLOAD, error);
}

/**
 * Failure while publishing a signed event.
 *
 * When `responses` are present but none succeeded, a relay reached a verdict:
 * that is a rejection (or an auth problem). When the publish call itself threw,
 * the outcome is unknown — the event may already have been accepted by a relay
 * — so it is categorised as `unconfirmed` unless it is clearly a signer or auth
 * failure.
 *
 * @param {unknown} error
 * @param {object} [options]
 * @param {Array<{ok: boolean, message?: string, from: string}>} [options.responses]
 * @returns {{category: string, message: string, details: string}}
 */
export function categorizePublishError(error, options = {}) {
  const responses = options.responses || [];

  if (responses.length > 0 && !responses.some((res) => res?.ok)) {
    // A relay that answered with a message reached a verdict (a rejection, or
    // an auth problem). A response that only carries a transport `error` never
    // delivered one, so the outcome is unknown.
    const hasVerdict = responses.some(
      (res) => res && typeof res.message === 'string' && res.message.trim()
    );
    const hasTransportError = responses.some((res) => res?.error);

    if (hasTransportError && !hasVerdict) {
      return result(ERROR_CATEGORY.UNCONFIRMED, error, responses);
    }

    const category = isAuthError(error)
      ? ERROR_CATEGORY.AUTH
      : ERROR_CATEGORY.REJECTION;
    return result(category, error, responses);
  }

  if (isSignCancellation(error)) {
    return result(ERROR_CATEGORY.SIGN_CANCEL, error);
  }
  if (isAuthError(error)) {
    return result(ERROR_CATEGORY.AUTH, error);
  }
  return result(ERROR_CATEGORY.UNCONFIRMED, error, responses);
}

/**
 * Short, human-readable label for a category, used in the per-photo error.
 *
 * @param {string} category
 * @returns {string}
 */
export function categoryLabel(category) {
  switch (category) {
    case ERROR_CATEGORY.PROCESSING:
      return 'Could not process this photo';
    case ERROR_CATEGORY.UPLOAD:
      return 'Upload failed';
    case ERROR_CATEGORY.THUMBNAIL:
      return 'Thumbnail upload failed';
    case ERROR_CATEGORY.AUTH:
      return 'Not authorized';
    case ERROR_CATEGORY.SIGN_CANCEL:
      return 'Signing was cancelled';
    case ERROR_CATEGORY.REJECTION:
      return 'The relay rejected this photo';
    case ERROR_CATEGORY.UNCONFIRMED:
      return "Publishing couldn't be confirmed";
    case ERROR_CATEGORY.VALIDATION:
      return 'Cannot publish';
    default:
      return 'Something went wrong';
  }
}

/**
 * Whether the category is a failure of the upload pipeline (as opposed to
 * publishing), i.e. whether "Retry Upload" is the right recovery action.
 *
 * @param {string} category
 * @returns {boolean}
 */
export function isUploadFailure(category) {
  return [
    ERROR_CATEGORY.PROCESSING,
    ERROR_CATEGORY.UPLOAD,
    ERROR_CATEGORY.THUMBNAIL,
    ERROR_CATEGORY.AUTH,
    ERROR_CATEGORY.SIGN_CANCEL,
    ERROR_CATEGORY.VALIDATION,
  ].includes(category);
}

/**
 * Whether the category is a failure of publishing, i.e. whether "Retry
 * Publishing" is the right recovery action.
 *
 * @param {string} category
 * @returns {boolean}
 */
export function isPublishFailure(category) {
  return [
    ERROR_CATEGORY.AUTH,
    ERROR_CATEGORY.SIGN_CANCEL,
    ERROR_CATEGORY.REJECTION,
    ERROR_CATEGORY.UNCONFIRMED,
    ERROR_CATEGORY.VALIDATION,
  ].includes(category);
}
