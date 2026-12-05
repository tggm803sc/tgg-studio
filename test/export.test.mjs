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

test('a recording whose audio track was dropped is not reported as having sound', () => {
  // Chrome constructs the MP4 recorder with audio and muxes a video-only file.
  const silentMp4 = ascii('....ftypisom....moov....avc1....vide....stsd....mdat')
  assert.equal(blobHasAudio(silentMp4, 'video/mp4;codecs=avc1.42E01E'), false)

  // compressed frame data can contain marker-looking bytes; only metadata counts
  const falsePositive = ascii('....ftypisom....moov....avc1....vide....mdat....OpusAAC xyz')
  assert.equal(blobHasAudio(falsePositive, 'video/mp4'), false)

  const mp4WithAudio = ascii('....ftypisom....moov....avc1....soun....mp4a....esds....mdat')
  assert.equal(blobHasAudio(mp4WithAudio, 'video/mp4'), true)

  const webmWithAudio = ascii('\x1aE\xdf\xa3....V_VP9....A_OPUS....OpusHead')
  assert.equal(blobHasAudio(webmWithAudio, 'video/webm;codecs=vp9,opus'), true)

  const webmSilent = ascii('\x1aE\xdf\xa3....V_VP9....')
  assert.equal(blobHasAudio(webmSilent, 'video/webm'), false)

  assert.equal(blobHasAudio(new Uint8Array(0), 'video/mp4'), false)
  assert.equal(blobHasAudio(null, 'video/mp4'), false)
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
  const marker = new TextEncoder().encode('A_OPUS')
  const { blob, bytesRead } = countingBlob([marker, new Uint8Array(12 * MB)])
  assert.equal(await fileHasAudio(blob, 'video/webm'), true, 'audio in the header is found')
  assert.ok(bytesRead() <= 4 * MB, `read ${bytesRead()} bytes of a 12 MB file`)
})

test('a media file whose track table is written last is still detected', async () => {
  const marker = new TextEncoder().encode('....soun....')
  const { blob, bytesRead } = countingBlob([new Uint8Array(6 * MB), marker])
  assert.equal(await fileHasAudio(blob, 'video/mp4'), true, 'moov after mdat is found')
  assert.ok(bytesRead() <= 8 * MB, `read ${bytesRead()} bytes of a 6 MB file`)
})

test('a large video-only file is not reported as having sound', async () => {
  const { blob, bytesRead } = countingBlob([new Uint8Array(10 * MB)])
  assert.equal(await fileHasAudio(blob, 'video/mp4'), false)
  assert.equal(await fileHasAudio(blob, 'video/webm'), false)
  assert.ok(bytesRead() <= 24 * MB)
  assert.equal(await fileHasAudio(null, 'video/mp4'), false)
  assert.equal(await fileHasAudio(new Blob([]), 'video/mp4'), false)
})
