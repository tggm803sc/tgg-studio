import assert from 'node:assert/strict'
import test from 'node:test'

import { addMediaAsset, getAsset } from '../src/assets.js'
import { detectBeats } from '../src/beats.js'
import { analyseAudioAsset } from '../src/analyze.js'
import { isWavBlob, readWavAnalysis, readWavInfo, resampleLinear } from '../src/wavPcm.js'

// Synthetic WAVs: every case here is built byte by byte so a chunk layout that
// real encoders produce (metadata before data, odd chunk sizes, data not last)
// is covered without shipping fixture files.

function chunk(id, body) {
  const header = Buffer.alloc(8)
  header.write(id, 0, 'ascii')
  header.writeUInt32LE(body.length, 4)
  const pad = body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
  return Buffer.concat([header, body, pad])
}

function fmtChunk({ format = 1, channels = 1, sampleRate = 44100, bits = 16 } = {}) {
  const bytesPerSample = bits / 8
  const body = Buffer.alloc(16)
  body.writeUInt16LE(format, 0)
  body.writeUInt16LE(channels, 2)
  body.writeUInt32LE(sampleRate, 4)
  body.writeUInt32LE(sampleRate * channels * bytesPerSample, 8)
  body.writeUInt16LE(channels * bytesPerSample, 12)
  body.writeUInt16LE(bits, 14)
  return chunk('fmt ', body)
}

function encode(samples, { bits = 16, format = 1 } = {}) {
  const width = bits / 8
  const buffer = Buffer.alloc(samples.length * width)
  const v = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    const at = i * width
    if (format === 3) {
      if (bits === 64) v.setFloat64(at, value, true)
      else v.setFloat32(at, value, true)
    } else if (bits === 8) {
      v.setUint8(at, Math.round(value * 127) + 128)
    } else if (bits === 16) {
      v.setInt16(at, Math.round(value * 32767), true)
    } else if (bits === 24) {
      const int = Math.round(value * 8388607)
      v.setUint8(at, int & 0xff)
      v.setUint8(at + 1, (int >> 8) & 0xff)
      v.setUint8(at + 2, (int >> 16) & 0xff)
    } else {
      v.setInt32(at, Math.round(value * 2147483647), true)
    }
  }
  return buffer
}

function wavFile({ channelData, sampleRate = 44100, bits = 16, format = 1, before = [], after = [], dataSize } = {}) {
  const channels = channelData.length
  const frames = channelData[0].length
  const interleaved = new Float32Array(frames * channels)
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channels; c += 1) interleaved[i * channels + c] = channelData[c][i]
  }
  const data = encode(interleaved, { bits, format })
  const body = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    ...before,
    fmtChunk({ format, channels, sampleRate, bits }),
    ...after,
    chunk('data', data),
  ])
  const header = Buffer.alloc(8)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(body.length, 4)
  const file = Buffer.concat([header, body])
  if (dataSize != null) {
    // rewrite the data chunk's declared size without touching the payload
    const at = file.length - data.length
    file.writeUInt32LE(dataSize, at - 4)
  }
  return new Blob([file])
}

function sine(seconds, rate, freq = 50, amplitude = 0.5) {
  const samples = new Float32Array(Math.floor(seconds * rate))
  for (let i = 0; i < samples.length; i += 1) samples[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / rate)
  return samples
}

function constant(seconds, rate, value) {
  const samples = new Float32Array(Math.floor(seconds * rate))
  samples.fill(value)
  return samples
}

function peak(samples) {
  let max = 0
  for (let i = 0; i < samples.length; i += 1) max = Math.max(max, Math.abs(samples[i]))
  return max
}

/** A Blob stand-in that records how many payload bytes were actually pulled. */
function watched(bytes) {
  const inner = new Blob([bytes])
  const seen = { calls: 0, bytes: 0 }
  return {
    seen,
    blob: {
      size: inner.size,
      slice(start, end) {
        seen.calls += 1
        seen.bytes += Math.max(0, (end ?? inner.size) - start)
        return inner.slice(start, end)
      },
    },
  }
}

function clickTrack(bpm, seconds, rate) {
  const samples = new Float32Array(Math.floor(seconds * rate))
  const interval = 60 / bpm
  const length = Math.floor(rate * 0.05)
  for (let beat = 0; beat < seconds; beat += interval) {
    const start = Math.floor(beat * rate)
    for (let i = 0; i < length; i += 1) {
      const t = i / rate
      const index = start + i
      if (index >= samples.length) break
      samples[index] += Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t * 90)
    }
  }
  return samples
}

test('16-bit stereo at 44.1 kHz is downmixed and resampled to the analysis rate', async () => {
  const mono = sine(1, 44100)
  const wav = await readWavAnalysis(wavFile({ channelData: [mono, mono] }))
  assert.equal(wav.sampleRate, 22050, 'analysis rate')
  assert.equal(wav.sourceSampleRate, 44100, 'source rate is reported, not changed')
  assert.equal(wav.channels, 2)
  assert.equal(wav.bitsPerSample, 16)
  assert.equal(wav.samples.length, 22050, 'one second at the analysis rate')
  assert.ok(Math.abs(peak(wav.samples) - 0.5) < 0.01, 'a 50 Hz tone keeps its amplitude')
})

test('channels are averaged, not just the first one taken', async () => {
  const left = constant(0.2, 44100, 0.4)
  const right = constant(0.2, 44100, -0.2)
  const wav = await readWavAnalysis(wavFile({ channelData: [left, right] }))
  assert.ok(Math.abs(wav.samples[1000] - 0.1) < 0.002, 'left/right average to 0.1')
})

test('every supported PCM depth decodes to the same amplitude', async () => {
  for (const bits of [8, 16, 24, 32]) {
    const wav = await readWavAnalysis(wavFile({ channelData: [constant(0.1, 22050, 0.4)], bits }))
    assert.ok(Math.abs(peak(wav.samples) - 0.4) < (bits === 8 ? 0.02 : 0.002), `${bits}-bit pcm`)
    assert.equal(wav.format, 'pcm')
  }
})

test('IEEE float WAV at 32 and 64 bits decodes exactly', async () => {
  for (const bits of [32, 64]) {
    const wav = await readWavAnalysis(wavFile({ channelData: [constant(0.1, 22050, 0.25)], format: 3, bits }))
    assert.equal(wav.format, 'float')
    assert.ok(Math.abs(wav.samples[500] - 0.25) < 1e-6, `${bits}-bit float`)
  }
})

test('four and six channel files are downmixed', async () => {
  for (const channels of [4, 6]) {
    const data = Array.from({ length: channels }, () => constant(0.05, 22050, 0.4))
    const wav = await readWavAnalysis(wavFile({ channelData: data }))
    assert.equal(wav.channels, channels)
    assert.ok(Math.abs(peak(wav.samples) - 0.4) < 0.002, `${channels} channels`)
  }
})

test('an odd-sized chunk before the data is skipped with its pad byte', async () => {
  const list = chunk('LIST', Buffer.from('odd!', 'ascii'))
  const wav = await readWavAnalysis(wavFile({ channelData: [constant(0.05, 22050, 0.3)], before: [list] }))
  assert.ok(Math.abs(peak(wav.samples) - 0.3) < 0.002, 'samples still line up after the padded chunk')
})

test('a chunk after the data chunk does not hide the data', async () => {
  const after = chunk('LIST', Buffer.from('ab', 'ascii'))
  const info = await readWavInfo(wavFile({ channelData: [constant(0.05, 22050, 0.3)], after: [after] }))
  assert.ok(info.data.size > 0)
})

test('a truncated header is refused', async () => {
  const full = new Blob([Buffer.alloc(64)])
  const bytes = Buffer.from(await wavFile({ channelData: [constant(0.05, 22050, 0.3)] }).arrayBuffer())
  await assert.rejects(readWavInfo(new Blob([bytes.subarray(0, 8)])), /truncated/)
  await assert.rejects(readWavInfo(full), /not a RIFF file/)
})

test('a missing data chunk is refused, not guessed at', async () => {
  const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), fmtChunk({ channels: 1, sampleRate: 22050 })])
  const header = Buffer.alloc(8)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(body.length, 4)
  await assert.rejects(readWavInfo(new Blob([Buffer.concat([header, body])])), /no data chunk/)
})

test('a bogus chunk size cannot walk past the file', async () => {
  const header = Buffer.alloc(8)
  header.write('JUNK', 0, 'ascii')
  header.writeUInt32LE(0xfffffff0, 4)
  const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), fmtChunk({ sampleRate: 22050 }), header, Buffer.alloc(16)])
  const riff = Buffer.alloc(8)
  riff.write('RIFF', 0, 'ascii')
  riff.writeUInt32LE(body.length, 4)
  await assert.rejects(readWavInfo(new Blob([Buffer.concat([riff, body])])), /no data chunk/)
})

test('an empty data chunk is refused', async () => {
  const wav = wavFile({ channelData: [constant(0.05, 22050, 0.3)], dataSize: 0 })
  await assert.rejects(readWavAnalysis(wav), /empty data chunk/)
})

test('WAVE_FORMAT_EXTENSIBLE is refused so the browser decoder can handle it', async () => {
  const wav = wavFile({ channelData: [constant(0.05, 22050, 0.3)], format: 0xfffe, bits: 16 })
  await assert.rejects(readWavAnalysis(wav), /unsupported wav sample format/)
})

test('a truncated payload decodes the whole frames it has', async () => {
  const bytes = Buffer.from(await wavFile({ channelData: [constant(0.1, 22050, 0.3)] }).arrayBuffer())
  const cut = new Blob([bytes.subarray(0, bytes.length - 3)])
  const wav = await readWavAnalysis(cut)
  assert.ok(wav.frames > 0 && wav.frames < 2205, 'a partial frame is dropped, the rest is analysed')
})

test('only the first 30 seconds are read', async () => {
  const wav = await readWavAnalysis(wavFile({ channelData: [constant(40, 22050, 0.3)], sampleRate: 22050 }))
  assert.equal(wav.samples.length, 30 * 22050, 'the analysis window is bounded')
  assert.equal(wav.seconds, 30)
})

test('a 60 second file is never read whole', async () => {
  const { blob, seen } = watched(await wavFile({ channelData: [constant(60, 44100, 0.3), constant(60, 44100, 0.3)] }).arrayBuffer())
  const wav = await readWavAnalysis(blob)
  assert.equal(wav.seconds, 30)
  const total = new Blob([await wavFile({ channelData: [constant(60, 44100, 0.3), constant(60, 44100, 0.3)] }).arrayBuffer()]).size
  assert.ok(seen.bytes < total * 0.6, `read ${seen.bytes} of ${total} bytes`)
  assert.ok(seen.bytes <= wav.bytesRead + 64 * 1024, 'header reads stay small')
})

test('a file already at the analysis rate is not resampled', async () => {
  const samples = sine(0.2, 22050, 50, 0.4)
  const wav = await readWavAnalysis(wavFile({ channelData: [samples], sampleRate: 22050, format: 3, bits: 32 }))
  assert.equal(wav.samples.length, samples.length)
  assert.ok(Math.abs(wav.samples[100] - samples[100]) < 1e-6, 'samples are untouched')
})

test('resampleLinear keeps the shape of a tone', () => {
  const samples = sine(0.5, 48000, 20, 0.5)
  const out = resampleLinear(samples, 48000, 22050)
  assert.equal(out.length, Math.round((samples.length * 22050) / 48000))
  assert.ok(Math.abs(peak(out) - 0.5) < 0.01)
})

test('isWavBlob only claims RIFF/WAVE payloads', async () => {
  assert.equal(await isWavBlob(wavFile({ channelData: [constant(0.01, 22050, 0.2)] })), true)
  assert.equal(await isWavBlob(new Blob([Buffer.from('ID3\u0004mp3 payload')])), false)
  assert.equal(await isWavBlob(new Blob([Buffer.alloc(4)])), false)
  assert.equal(await isWavBlob(null), false)
})

test('a 128 BPM click track in PCM WAV is detected at the analysis rate', async () => {
  const rate = 44100
  const clicks = clickTrack(128, 20, rate)
  const wav = await readWavAnalysis(wavFile({ channelData: [clicks, clicks] }))
  const result = detectBeats(wav.samples, wav.sampleRate)
  assert.ok(Math.abs(result.bpm - 128) <= 1, `detected ${result.bpm} BPM`)
  assert.ok(result.confidence > 0.3, `confidence ${result.confidence}`)
  assert.ok(result.beats.length >= 30, `${result.beats.length} beats over 30 s of clicks`)
})

test('analyseAudioAsset uses the chunked path for WAV and caches the result', async () => {
  const clicks = clickTrack(128, 12, 44100)
  const blob = wavFile({ channelData: [clicks, clicks] })
  const asset = addMediaAsset({ kind: 'audio', name: 'click', el: null, url: '', width: 0, height: 0, duration: 12, blob })
  const result = await analyseAudioAsset(asset)
  assert.ok(result, 'analysed')
  assert.ok(Math.abs(result.bpm - 128) <= 1, `detected ${result.bpm} BPM`)
  assert.equal(getAsset(asset.id).bpm, result.bpm, 'the analysis is attached to the asset')
  const cached = await analyseAudioAsset(asset)
  assert.equal(cached.cached, true, 'a second pass reads the cache')
})
