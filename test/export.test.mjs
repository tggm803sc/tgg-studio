import assert from 'node:assert/strict'
import test from 'node:test'

import { blobHasAudio, containerOf, fileHasAudio, finalizeRecording, safeFilename } from '../src/exportFile.js'

const ascii = (text) => new TextEncoder().encode(text)

test('the download filename follows the container that was actually recorded', () => {
  assert.equal(containerOf('video/mp4;codecs=avc1.42E01E'), 'mp4')
  assert.equal(containerOf('video/webm;codecs=vp9'), 'webm')
  assert.equal(containerOf(''), 'webm')

  assert.equal(safeFilename('TGG Cut — take 4', 'video/mp4;codecs=avc1'), 'tgg-cut-take-4.mp4')
  assert.equal(safeFilename('Neon Room', 'video/webm;codecs=vp9'), 'neon-room.webm')
  assert.equal(safeFilename('', 'video/mp4'), 'tgg-cut.mp4')
})

test('an empty recording is an error, not a zero-byte download', () => {
  assert.throws(() => finalizeRecording({ blob: new Blob([]), mimeType: 'video/mp4', duration: 3 }), /empty file/)
  assert.throws(() => finalizeRecording({}), /empty file/)
})

// --- synthetic ISO-BMFF files ------------------------------------------------

function box(type, ...parts) {
  // keep payloads as typed arrays: a 10 MB filler must not become a 10 M element JS array
  const chunks = parts.map((part) => (part instanceof Uint8Array ? part : Uint8Array.from(part)))
  const size = 8 + chunks.reduce((n, part) => n + part.length, 0)
  const out = new Uint8Array(size)
  new DataView(out.buffer).setUint32(0, size)
  out.set(ascii(type), 4)
  let at = 8
  for (const part of chunks) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function join(parts) {
  const total = parts.reduce((n, part) => n + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const ftyp = () => box('ftyp', ascii('isom'), new Uint8Array(4))
const hdlr = (handler) => box('hdlr', new Uint8Array(8), ascii(handler), new Uint8Array(12))
const stsd = (format) =>
  box('stsd', new Uint8Array(4), new Uint8Array([0, 0, 0, 1]), box(format, new Uint8Array(8)))
const trak = (handler, format) =>
  box('trak', box('tkhd', new Uint8Array(4)), box('mdia', hdlr(handler), box('minf', box('stbl', stsd(format)))))

// Frame data deliberately packed with every marker the old string scan looked
// for: compressed video bytes are arbitrary and can contain any of them.
const frameData = () => ascii('xxxxmp4asounsounOpusHeadA_OPUSA_VORBISxxmp4axxxx')

function mp4({ moovLast = false, audio = false, mdatBytes = 0 } = {}) {
  const tracks = [trak('vide', 'avc1')]
  if (audio) tracks.push(trak('soun', 'mp4a'))
  const moov = box('moov', ...tracks)
  const mdat = box('mdat', frameData(), new Uint8Array(mdatBytes))
  return moovLast ? join([ftyp(), mdat, moov]) : join([ftyp(), moov, mdat])
}

test('moov-first recordings are decided by the box tree, not by marker bytes', () => {
  assert.equal(blobHasAudio(mp4({ audio: true }), 'video/mp4'), true)
  assert.equal(blobHasAudio(mp4({ audio: true }), 'video/mp4;codecs=avc1.42E01E'), true)
  // the video track alone, with marker-looking bytes in mdat, is silent
  assert.equal(blobHasAudio(mp4({ audio: false }), 'video/mp4;codecs=avc1.42E01E'), false)
})

test('moov-last recordings are found through a bounded tail window', async () => {
  const MB = 1024 * 1024
  const withAudio = mp4({ moovLast: true, audio: true, mdatBytes: 6 * MB })
  assert.equal(blobHasAudio(withAudio, 'video/mp4'), true, 'a whole buffer with moov last parses')
  // simulate what fileHasAudio actually sees: only the tail window
  const tailStart = withAudio.length - 4 * MB
  assert.equal(blobHasAudio(withAudio.subarray(tailStart), 'video/mp4'), true, 'a mid-file window still finds moov')

  const silent = mp4({ moovLast: true, audio: false, mdatBytes: 6 * MB })
  assert.equal(blobHasAudio(silent, 'video/mp4'), false)
})

test('a truncated or non-MP4 buffer yields false instead of throwing', () => {
  const full = mp4({ audio: true })
  assert.equal(blobHasAudio(full.subarray(0, 12), 'video/mp4'), false)
  assert.equal(blobHasAudio(ascii('not an mp4 at all, just text'), 'video/mp4'), false)
  assert.equal(blobHasAudio(new Uint8Array(0), 'video/mp4'), false)
  assert.equal(blobHasAudio(null, 'video/mp4'), false)
})

test('webm keeps its codec-id check', () => {
  const webmWithAudio = ascii('\x1aE\xdf\xa3....V_VP9....A_OPUS....OpusHead')
  assert.equal(blobHasAudio(webmWithAudio, 'video/webm;codecs=vp9,opus'), true)
  const webmSilent = ascii('\x1aE\xdf\xa3....V_VP9....')
  assert.equal(blobHasAudio(webmSilent, 'video/webm'), false)
})

test('a finished recording keeps its duration, dimensions and audio flags', () => {
  const blob = new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/mp4' })
  const result = finalizeRecording({
    blob,
    mimeType: 'video/mp4;codecs=avc1',
    duration: 12.5,
    fps: 30,
    width: 1920,
    height: 1080,
    audioIncluded: false,
    audioRequested: true,
  })
  assert.equal(result.container, 'mp4')
  assert.equal(result.size, 4)
  assert.equal(result.duration, 12.5)
  assert.equal(result.width, 1920)
  assert.equal(result.height, 1080)
  assert.equal(result.audioRequested, true)
  assert.equal(result.audioIncluded, false)
  assert.equal(safeFilename('cut', result.mimeType), 'cut.mp4')
})

function countingBlob(parts) {
  const blob = new Blob(parts)
  const orig = blob.slice.bind(blob)
  let read = 0
  blob.slice = (start, end) => {
    // The probe may call slice(start) for "to the end of the blob".
    read += Math.max(0, (end === undefined ? blob.size : end) - start)
    return orig(start, end)
  }
  return { blob, bytesRead: () => read }
}

const MB = 1024 * 1024

test('the audio probe reads bounded windows instead of the whole export', async () => {
  const { blob, bytesRead } = countingBlob([ascii('A_OPUS'), new Uint8Array(12 * MB)])
  assert.equal(await fileHasAudio(blob, 'video/webm'), true, 'audio in the header is found')
  assert.ok(bytesRead() <= 4 * MB, `read ${bytesRead()} bytes of a 12 MB file`)
})

test('a media file whose track table is written last is still detected', async () => {
  const { blob, bytesRead } = countingBlob([mp4({ moovLast: true, audio: true, mdatBytes: 6 * MB })])
  assert.equal(await fileHasAudio(blob, 'video/mp4'), true, 'moov after mdat is found')
  assert.ok(bytesRead() <= 8 * MB, `read ${bytesRead()} bytes of a 6 MB file`)
})

test('a large video-only file is not reported as having sound', async () => {
  const { blob, bytesRead } = countingBlob([mp4({ moovLast: false, audio: false, mdatBytes: 10 * MB })])
  // mp4 is parsed from the box tree, so marker-looking bytes in mdat are ignored.
  // (The WebM check is a codec-id scan by design and is covered separately.)
  assert.equal(await fileHasAudio(blob, 'video/mp4'), false)
  assert.ok(bytesRead() <= 24 * MB, `read ${bytesRead()} bytes`)
  assert.equal(await fileHasAudio(null, 'video/mp4'), false)
  assert.equal(await fileHasAudio(new Blob([]), 'video/mp4'), false)
})
