// Node-side memory comparison: whole-file decode vs the chunked WAV reader.
//
// This is NOT a browser measurement. Node has no `decodeAudioData`, so the
// "whole file" path below stands in for it: read the entire encoded file,
// expand every frame into per-channel Float32Arrays, then mix down — the same
// copies the browser decoder makes before `analyseAudioAsset` can look at the
// first onset. Run with:
//
//   node --expose-gc tools/measure-wav.mjs
//
// Reported bytes are heapUsed + arrayBuffers from process.memoryUsage(),
// sampled after each allocation, so the peak counts the encoded copy and the
// decoded one living at the same time.

import { detectBeats, toMono } from '../src/beats.js'
import { readWavAnalysis } from '../src/wavPcm.js'

const RATE = 44100
const CHANNELS = 2
const MB = 1024 * 1024

function clickTrack(bpm, seconds, rate = RATE) {
  const samples = new Float32Array(Math.floor(seconds * rate))
  const interval = 60 / bpm
  const length = Math.floor(rate * 0.05)
  for (let beat = 0; beat < seconds; beat += interval) {
    const start = Math.floor(beat * rate)
    for (let i = 0; i < length; i += 1) {
      const index = start + i
      if (index >= samples.length) break
      const t = i / rate
      samples[index] += Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t * 90)
    }
  }
  return samples
}

function wavBlob(samples, { rate = RATE, channels = CHANNELS } = {}) {
  const frames = samples.length
  const blockAlign = channels * 2
  const dataBytes = frames * blockAlign
  const buffer = Buffer.alloc(44 + dataBytes)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * blockAlign, 28)
  buffer.writeUInt16LE(blockAlign, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataBytes, 40)
  let at = 44
  for (let i = 0; i < frames; i += 1) {
    const pcm = Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767)
    for (let c = 0; c < channels; c += 1) {
      buffer.writeInt16LE(pcm, at)
      at += 2
    }
  }
  return new Blob([buffer])
}

function tracked() {
  const usage = process.memoryUsage()
  return usage.heapUsed + usage.arrayBuffers
}

function reset() {
  // Two passes: one collection leaves young-generation garbage behind, and that
  // garbage would otherwise be charged to the measurement that follows.
  if (globalThis.gc) {
    globalThis.gc()
    globalThis.gc()
  }
  return tracked()
}

/** Stand-in for decodeAudioData + toMono: the whole file, then every frame. */
async function wholeFilePath(blob) {
  const baseline = reset()
  const started = performance.now()
  let peak = baseline
  const bytes = await blob.arrayBuffer()
  peak = Math.max(peak, tracked())
  const view = new DataView(bytes)
  const frames = Math.floor((bytes.byteLength - 44) / (CHANNELS * 2))
  const channels = []
  for (let c = 0; c < CHANNELS; c += 1) {
    const data = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) data[i] = view.getInt16(44 + i * CHANNELS * 2 + c * 2, true) / 32768
    channels.push(data)
    peak = Math.max(peak, tracked())
  }
  const mono = toMono(channels)
  peak = Math.max(peak, tracked())
  const limit = Math.min(mono.length, Math.floor(RATE * 30))
  const result = detectBeats(mono.subarray(0, limit), RATE)
  return {
    peak: peak - baseline,
    elapsed: performance.now() - started,
    bpm: result.bpm,
    confidence: result.confidence,
    read: bytes.byteLength,
  }
}

async function chunkedPath(blob) {
  const baseline = reset()
  const started = performance.now()
  const wav = await readWavAnalysis(blob)
  const peak = tracked() - baseline
  const result = detectBeats(wav.samples, wav.sampleRate)
  return { peak, elapsed: performance.now() - started, bpm: result.bpm, confidence: result.confidence, read: wav.bytesRead }
}

// One measurement per process: a peak taken after the previous run's garbage on
// the same heap reads as a negative "saving".
async function measure(seconds, mode) {
  const samples = clickTrack(128, seconds)
  const blob = wavBlob(samples)
  const result = mode === 'whole' ? await wholeFilePath(blob) : await chunkedPath(blob)
  return { seconds, mode, size: blob.size, ...result }
}

const [mode, secondsArg] = process.argv.slice(2)
if (mode) {
  const row = await measure(Number(secondsArg), mode)
  process.stdout.write(`ROW ${JSON.stringify(row)}\n`)
} else {
  const { execFileSync } = await import('node:child_process')
  const durations = [90, 300]
  const rows = []
  for (const seconds of durations) {
    for (const m of ['whole', 'chunked']) {
      const out = execFileSync(process.execPath, ['--expose-gc', process.argv[1], m, String(seconds)], { encoding: 'utf8' })
      rows.push(JSON.parse(out.split('\n').find((line) => line.startsWith('ROW ')).slice(4)))
    }
  }
  console.log(`node ${process.version} — Node-side stand-in, not a browser measurement\n`)
  console.log('file        whole-file peak   chunked peak   saving   read (chunked)   import time        bpm (whole / chunked)')
  for (const seconds of durations) {
    const whole = rows.find((r) => r.seconds === seconds && r.mode === 'whole')
    const chunked = rows.find((r) => r.seconds === seconds && r.mode === 'chunked')
    const saving = (1 - chunked.peak / whole.peak) * 100
    console.log(
      `${String(seconds).padStart(3)} s ${(whole.size / MB).toFixed(1).padStart(5)} MB  ` +
        `${(whole.peak / MB).toFixed(1).padStart(6)} MB  ` +
        `${(chunked.peak / MB).toFixed(1).padStart(6)} MB  ` +
        `${saving.toFixed(0).padStart(4)} %  ` +
        `${(chunked.read / MB).toFixed(1).padStart(5)} / ${(whole.size / MB).toFixed(1)} MB  ` +
        `${whole.elapsed.toFixed(0).padStart(4)} / ${chunked.elapsed.toFixed(0)} ms  ` +
        `${whole.bpm} (${whole.confidence}) / ${chunked.bpm} (${chunked.confidence})`,
    )
  }
}
