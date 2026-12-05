import assert from 'node:assert/strict'
import test from 'node:test'

import { containerOf, finalizeRecording, safeFilename } from '../src/exportFile.js'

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
