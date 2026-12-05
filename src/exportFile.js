// Pure helpers for the recorded file: container naming, download filename and
// the final "is this actually a video?" check. Kept free of DOM APIs so the
// release tests can run them in Node.

export function containerOf(mime) {
  return (mime || '').includes('mp4') ? 'mp4' : 'webm'
}

export function safeFilename(name, mimeType) {
  const base = (name || 'tgg-cut').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${base || 'tgg-cut'}.${containerOf(mimeType)}`
}

/**
 * Assemble the export result.
 *
 * A recorder that stopped early (a stalled decoder, a tab that went to the
 * background) hands back zero chunks. Returning that as a finished export gives
 * the editor a 0-byte "video" that no player opens, so it is an error instead.
 */
export function finalizeRecording({
  blob,
  mimeType,
  duration,
  fps,
  width,
  height,
  audioIncluded = false,
  audioRequested = false,
} = {}) {
  const type = mimeType || 'video/webm'
  const size = blob ? blob.size : 0
  if (!size) {
    throw new Error('The recorder produced an empty file. Keep this tab in the foreground and export again.')
  }
  return {
    blob,
    duration,
    mimeType: type,
    container: containerOf(type),
    size,
    audioIncluded,
    audioRequested,
    fps,
    width,
    height,
  }
}
