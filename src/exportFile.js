// Pure helpers for the recorded file: container naming, download filename and
// the final "is this actually a video?" check. Kept free of DOM APIs so the
// release tests can run them in Node.

export function containerOf(mime) {
  return (mime || '').includes('mp4') ? 'mp4' : 'webm'
}

// WebM declares audio with an `A_*` codec id (or the OpusHead pre-skip block).
const WEBM_AUDIO_MARKERS = ['A_OPUS', 'A_VORBIS', 'A_AAC', 'OpusHead']

// Sample entries a muxer writes for an audio track in `stsd`.
const AUDIO_SAMPLE_ENTRIES = ['mp4a', 'Opus', 'ac-3', 'ec-3', 'alac', 'fLaC', 'sowt', 'twos', 'lpcm']

const PRINTABLE_TYPE = /^[ -~]{4}$/

function findAscii(bytes, needle, from = 0) {
  const n = needle.length
  const last = bytes.length - n
  for (let i = Math.max(0, from); i <= last; i += 1) {
    let j = 0
    while (j < n && bytes[i + j] === needle.charCodeAt(j)) j += 1
    if (j === n) return i
  }
  return -1
}

function uint32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
}

function typeAt(bytes, at) {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
}

/**
 * Walk ISO-BMFF boxes in `[start, end)`.
 *
 * Each box is `size(4) type(4) payload`, with `size === 1` meaning a 64-bit
 * `largesize` follows the type and `size === 0` meaning "runs to the end".
 * Iteration stops at the first box that does not look like one, so a truncated
 * or non-MP4 buffer yields nothing instead of throwing.
 */
function* boxList(bytes, start = 0, end = bytes.length) {
  let at = start
  while (at + 8 <= end) {
    const type = typeAt(bytes, at + 4)
    if (!PRINTABLE_TYPE.test(type)) return
    const size32 = uint32(bytes, at)
    let size = size32
    let header = 8
    if (size32 === 1) {
      if (at + 16 > end) return
      size = uint32(bytes, at + 8) * 4294967296 + uint32(bytes, at + 12)
      header = 16
    } else if (size32 === 0) {
      size = end - at
    }
    if (size < header) return
    yield { type, contentStart: at + header, end: Math.min(at + size, end) }
    at += size
  }
}

function findBox(bytes, type, start = 0, end = bytes.length) {
  for (const box of boxList(bytes, start, end)) {
    if (box.type === type) return box
  }
  return null
}

/** Depth-first search for boxes of `type` below `[start, end)`. */
function* boxesNamed(bytes, type, start, end, depth = 0) {
  if (depth > 6) return
  for (const box of boxList(bytes, start, end)) {
    if (box.type === type) {
      yield box
      continue
    }
    // frame data is opaque bytes, never walk into it
    if (box.type === 'mdat' || box.type === 'free' || box.type === 'skip') continue
    yield* boxesNamed(bytes, type, box.contentStart, box.end, depth + 1)
  }
}

/**
 * Find a `moov` box, including in a window that starts mid-file.
 *
 * A window sliced from the end of a large export does not begin on a box
 * boundary, so the top-level walk finds nothing; the box is then located by its
 * type field and its size read backwards.
 */
function locateMoov(bytes) {
  const top = findBox(bytes, 'moov')
  if (top) return top
  let at = findAscii(bytes, 'moov')
  while (at >= 4) {
    const boxStart = at - 4
    const size = uint32(bytes, boxStart)
    if (size >= 8) return { type: 'moov', contentStart: at + 4, end: Math.min(boxStart + size, bytes.length) }
    at = findAscii(bytes, 'moov', at + 1)
  }
  return null
}

/** Does this `moov` describe an audio track? */
function moovHasAudio(bytes, moov) {
  for (const hdlr of boxesNamed(bytes, 'hdlr', moov.contentStart, moov.end)) {
    // hdlr payload: version/flags(4) pre_defined(4) handler_type(4) …
    if (hdlr.contentStart + 12 > hdlr.end) continue
    if (typeAt(bytes, hdlr.contentStart + 8) === 'soun') return true
  }
  for (const stsd of boxesNamed(bytes, 'stsd', moov.contentStart, moov.end)) {
    // stsd payload: version/flags(4) entry_count(4) then one box per sample entry
    if (stsd.contentStart + 8 > stsd.end) continue
    for (const entry of boxList(bytes, stsd.contentStart + 8, stsd.end)) {
      if (AUDIO_SAMPLE_ENTRIES.includes(entry.type)) return true
    }
  }
  return false
}

/**
 * Does this recorded file actually carry an audio track?
 *
 * Chrome constructs an MP4 recorder happily and then drops the audio track while
 * muxing, so "we attached a track to the stream" is not evidence that the file
 * has sound. The container is the only honest source of truth: MP4 describes its
 * tracks in the `moov` box (`hdlr` handler type, `stsd` sample entries), WebM
 * with an `A_OPUS`/`A_VORBIS` codec id. Frame data is never searched for
 * marker-looking bytes, so a video-only file cannot be misreported.
 */
export function blobHasAudio(bytes, mimeType = '') {
  if (!bytes || !bytes.length) return false
  if (containerOf(mimeType) === 'mp4') {
    const moov = locateMoov(bytes)
    return moov ? moovHasAudio(bytes, moov) : false
  }
  return WEBM_AUDIO_MARKERS.some((marker) => findAscii(bytes, marker) >= 0)
}

/** How much of an export the audio probe is allowed to look at. */
export const AUDIO_SCAN_LIMIT = 4 * 1024 * 1024

/**
 * Does this finished file carry audio, without reading all of it?
 *
 * Track tables live in the header (and, for a muxer that writes `moov` last, in
 * the trailer), so two bounded windows answer the question. Reading the whole
 * blob instead would copy a multi-hundred-megabyte export into memory on a
 * phone for no extra information. `Blob.slice`/`arrayBuffer` exist in browsers
 * and in Node 18+, so this stays testable outside a browser.
 */
export async function fileHasAudio(blob, mimeType = '') {
  if (!blob || !blob.size) return false
  const limit = Math.min(blob.size, AUDIO_SCAN_LIMIT)
  const head = new Uint8Array(await blob.slice(0, limit).arrayBuffer())
  if (blobHasAudio(head, mimeType)) return true
  if (containerOf(mimeType) !== 'mp4' || blob.size <= limit) return false
  // A muxer that writes moov after mdat puts the track table at the end.
  const tail = new Uint8Array(await blob.slice(blob.size - limit).arrayBuffer())
  return blobHasAudio(tail, mimeType)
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
