/**
 * Ensures stream **upload** never sends the library / camera picker file.
 * Feed playback must use only Storage URLs from the API — this guards the publish path.
 */

function stripUrlQuery(uri: string): string {
  const q = uri.indexOf('?');
  return q >= 0 ? uri.slice(0, q) : uri;
}

/**
 * @throws If the file chosen for upload is still the same resource as the original pick (path equality after stripping `?…`).
 */
export function assertStreamUploadNotOriginalPickerAsset(
  originalPickedUri: string,
  uploadLocalUri: string,
  context: string,
): void {
  const a = stripUrlQuery(originalPickedUri.trim());
  const b = stripUrlQuery(uploadLocalUri.trim());
  if (a.length === 0 || b.length === 0) {
    throw new Error(`${context}: missing upload or picker URI.`);
  }
  if (a === b) {
    throw new Error(
      `${context}: upload path must not be the original picked asset — normalization or encode failed to produce a new file.`,
    );
  }
}
