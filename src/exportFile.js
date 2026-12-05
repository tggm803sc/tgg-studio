// Pure helpers for the recorded file: container naming, download filename and
// the final "is this actually a video?" check. Kept free of DOM APIs so the
// release tests can run them in Node.

export function containerOf(mime) {
  return (mime || '').includes('mp4') ? 'mp4' : 'webm'
}

// MP4 declares an audio track with an `soun` handler (and an `mp4a` sample
// entry); WebM with an `A_*` codec id in its Tracks element.
const AUDIO_MARKERS = {
  mp4: ['soun', 'mp4a'],
  webm: ['A_OPUS', 'A_VORBIS', 'A_AAC', 'OpusHead'],
}

function findAscii(bytes, needle) {
  const n = needle.length
  const last = bytes.length - n
  for (let i = 0; i <= last; i += 1) {
    let j = 0
    while (j < n && bytes[i + j] === needle.charCodeAt(j)) j += 1
    if (j === n) return i
  }
  return -1
}

/**
 * Does this recorded file actually carry an audio track?
 *
 * Chrome constructs an MP4 recorder happily and then drops the audio track while
 * muxing, so "we attached a track to the stream" is not evidence that the file
 * has sound. The container is the only honest source of truth: MP4 describes its
 * tracks with `mp4a`/`Opus` sample entries, WebM with an `A_OPUS`/`A_VORBIS`
 * codec id. Used by `exportProject` so a silent file is never reported as having
 * a soundtrack.
 */
export function blobHasAudio(bytes, mimeType = '') {
  if (!bytes || !bytes.length) return false
  const container = containerOf(mimeType)
  const markers = AUDIO_MARKERS[container] || AUDIO_MARKERS.webm
  let scope = bytes
  if (container === 'mp4') {
    // Scan metadata only. Compressed frame data is arbitrary bytes, so a
    // video-only file can contain "Opus"/"mp4a" by chance; the moov box (which
    // precedes mdat in everything MediaRecorder writes) is unambiguous.
    const mdat = findAscii(bytes, 'mdat')
    if (mdat > 8) scope = bytes.subarray(0, mdat)
  }
  return markers.some((marker) => findAscii(scope, marker) >= 0)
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
