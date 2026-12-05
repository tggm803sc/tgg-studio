// Chunked WAV reader for beat analysis.
//
// `decodeAudioData` cannot answer a question about the first onset until it has
// decoded the whole file, so a long import holds the encoded copy and the full
// decode at the same time. PCM and IEEE-float WAV need neither: the samples are
// already readable, so this module slices the head of the blob, walks the RIFF
// chunks and returns at most the first 30 s mixed down to the analysis rate.
// Anything it does not understand (compressed, EXTENSIBLE, ADPCM, RIFX,
// truncated) throws, and the caller keeps using the browser decoder.

export const ANALYSIS_SAMPLE_RATE = 22050
export const MAX_ANALYSIS_SECONDS = 30

// Payload is what we avoid, headers are tiny. 1 MiB slices keep the transient
// allocation flat whether the file is 1 MB or 500 MB.
const SLICE_BYTES = 1024 * 1024

// A chunk walk needs `fmt ` and the `data` header. Metadata chunks (LIST, bext,
// iXML) can be a few hundred KB, but nothing sane puts megabytes of it in front
// of the samples, and this bound stops a malformed file from walking forever.
const MAX_HEADER_BYTES = 1024 * 1024

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

// Which sample widths each format tag may declare.
const DEPTHS = {
  [FORMAT_PCM]: [8, 16, 24, 32],
  [FORMAT_FLOAT]: [32, 64],
}

function tag(bytes, at) {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
}

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/**
 * Read one bounded range of the blob. Never asks for more than it needs: this
 * is the whole point of the module.
 */
async function readRange(blob, offset, length) {
  if (length <= 0) return new Uint8Array(0)
  const size = Number(blob.size)
  const end = Number.isFinite(size) ? Math.min(size, offset + length) : offset + length
  if (end <= offset) return new Uint8Array(0)
  const slice = blob.slice(offset, end)
  if (!slice || typeof slice.arrayBuffer !== 'function') throw new Error('blob is not readable')
  return new Uint8Array(await slice.arrayBuffer())
}

/**
 * Header reads are random-ish, so keep one window and re-read it only when the
 * walk moves past it.
 */
function headerReader(blob) {
  let window = null
  return async function at(offset, length) {
    if (window && offset >= window.offset && offset + length <= window.offset + window.bytes.length) {
      const start = offset - window.offset
      return window.bytes.subarray(start, start + length)
    }
    const want = Math.min(Math.max(length, 4096), MAX_HEADER_BYTES)
    const bytes = await readRange(blob, offset, want)
    window = { offset, bytes }
    return bytes.subarray(0, Math.min(length, bytes.length))
  }
}

function parseFmt(bytes) {
  // 16 bytes is the PCM/float header; cbSize and the sub-format that would make
  // it EXTENSIBLE live past it.
  if (!bytes || bytes.length < 16) return null
  const v = view(bytes)
  const format = v.getUint16(0, true)
  if (format === FORMAT_EXTENSIBLE) return null
  const depths = DEPTHS[format]
  if (!depths) return null
  const channels = v.getUint16(2, true)
  const sampleRate = v.getUint32(4, true)
  const blockAlign = v.getUint16(12, true)
  const bitsPerSample = v.getUint16(14, true)
  if (!depths.includes(bitsPerSample)) return null
  if (!channels || channels > 32 || !sampleRate) return null
  const bytesPerSample = bitsPerSample / 8
  const tight = channels * bytesPerSample
  // WAVs written with per-channel padding declare a larger block; the tighter
  // value is the correct fallback when the field is wrong or zero.
  const frameSize = blockAlign >= tight ? blockAlign : tight
  return { format, channels, sampleRate, bitsPerSample, bytesPerSample, blockAlign, frameSize }
}

/** True when the blob starts with a RIFF/WAVE header. */
export async function isWavBlob(blob) {
  if (!blob || typeof blob.slice !== 'function') return false
  try {
    const head = await readRange(blob, 0, 12)
    if (head.length < 12) return false
    return tag(head, 0) === 'RIFF' && tag(head, 8) === 'WAVE'
  } catch {
    return false
  }
}

/**
 * Parse the RIFF header and walk chunks until `fmt ` and `data` are known.
 * Chunk sizes are clamped to the file and to the declared RIFF payload, so a
 * bogus length cannot make the walk read past the end or run away.
 */
export async function readWavInfo(blob) {
  if (!blob || typeof blob.slice !== 'function') throw new Error('not a blob')
  const read = headerReader(blob)
  const head = await read(0, 12)
  if (head.length < 12) throw new Error('truncated wav header')
  if (tag(head, 0) !== 'RIFF') throw new Error('not a RIFF file')
  if (tag(head, 8) !== 'WAVE') throw new Error('not a WAVE file')
  const declared = view(head).getUint32(4, true)
  const size = Number(blob.size)
  const fileSize = Number.isFinite(size) ? size : Infinity
  // Streamed encoders write 0 or 0xFFFFFFFF here; then the blob is the truth.
  const riffEnd = declared >= 4 && declared < 0xffffffff ? 8 + declared : fileSize
  const limit = Math.min(fileSize, riffEnd)

  let fmt = null
  let data = null
  let offset = 12
  for (let guard = 0; guard < 512; guard += 1) {
    if (offset + 8 > limit) break
    const header = await read(offset, 8)
    if (header.length < 8) break
    const id = tag(header, 0)
    const chunkSize = view(header).getUint32(4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      const bytes = await read(body, Math.min(chunkSize, 40))
      fmt = parseFmt(bytes)
      if (!fmt) throw new Error('unsupported wav sample format')
    } else if (id === 'data') {
      data = { offset: body, size: Math.max(0, Math.min(chunkSize, limit - body)) }
      if (fmt) break
    }
    // Odd-sized chunks are padded to an even boundary; a zero-length chunk
    // would otherwise stand still forever.
    const step = 8 + chunkSize + (chunkSize % 2)
    if (step <= 8) break
    offset += step
  }

  if (!fmt) throw new Error('no fmt chunk')
  if (!data) throw new Error('no data chunk')
  return { fmt, data, limit }
}

/** One sample as a float in [-1, 1]. 8-bit PCM is unsigned, the rest signed. */
function sampleAt(v, at, format, bits) {
  if (format === FORMAT_FLOAT) {
    const value = bits === 64 ? v.getFloat64(at, true) : v.getFloat32(at, true)
    return Number.isFinite(value) ? value : 0
  }
  if (bits === 8) return (v.getUint8(at) - 128) / 128
  if (bits === 16) return v.getInt16(at, true) / 32768
  if (bits === 24) {
    const value = v.getUint8(at) | (v.getUint8(at + 1) << 8) | (v.getUint8(at + 2) << 16)
    return (value & 0x800000 ? value - 0x1000000 : value) / 8388608
  }
  return v.getInt32(at, true) / 2147483648
}

function decodeFrames(bytes, fmt, out, frameOffset, frames) {
  const v = view(bytes)
  const { channels, bytesPerSample, frameSize, format, bitsPerSample } = fmt
  for (let f = 0; f < frames; f += 1) {
    const base = f * frameSize
    let sum = 0
    for (let c = 0; c < channels; c += 1) sum += sampleAt(v, base + c * bytesPerSample, format, bitsPerSample)
    out[frameOffset + f] = sum / channels
  }
}

/**
 * Linear interpolation. Linear is enough for an onset detector (the envelope is
 * built from RMS per hop, not from phase), and it keeps a 90 s import to one
 * pass over the head instead of a filter kernel per sample. A file already at
 * the analysis rate is returned untouched.
 */
export function resampleLinear(samples, sourceRate, targetRate = ANALYSIS_SAMPLE_RATE) {
  if (!samples || !samples.length) return new Float32Array(0)
  if (!sourceRate || sourceRate === targetRate) return samples
  const length = Math.max(1, Math.round((samples.length * targetRate) / sourceRate))
  const out = new Float32Array(length)
  const step = sourceRate / targetRate
  for (let i = 0; i < length; i += 1) {
    const position = i * step
    const index = Math.floor(position)
    const frac = position - index
    const a = samples[index] || 0
    const b = index + 1 < samples.length ? samples[index + 1] : a
    out[i] = a + (b - a) * frac
  }
  return out
}

/**
 * Mono samples for the head of a WAV, ready for `detectBeats`.
 *
 * `bytesRead` counts payload bytes actually pulled through `slice()`, so a test
 * can prove a long file is never read whole.
 */
export async function readWavAnalysis(blob, options = {}) {
  const targetRate = options.sampleRate || ANALYSIS_SAMPLE_RATE
  const maxSeconds = options.maxSeconds || MAX_ANALYSIS_SECONDS
  const { fmt, data } = await readWavInfo(blob)
  const frames = Math.min(Math.floor(data.size / fmt.frameSize), Math.floor(fmt.sampleRate * maxSeconds))
  if (frames <= 0) throw new Error('empty data chunk')

  const mono = new Float32Array(frames)
  const framesPerSlice = Math.max(1, Math.floor(SLICE_BYTES / fmt.frameSize))
  let bytesRead = 0
  let decoded = 0
  for (let start = 0; start < frames; start += framesPerSlice) {
    const count = Math.min(framesPerSlice, frames - start)
    const want = count * fmt.frameSize
    // Whole frames only: a short slice must not shift every later sample.
    const bytes = await readRange(blob, data.offset + start * fmt.frameSize, want)
    bytesRead += bytes.length
    const whole = Math.min(count, Math.floor(bytes.length / fmt.frameSize))
    if (whole > 0) decodeFrames(bytes, fmt, mono, start, whole)
    decoded += whole
    if (whole < count) break
  }
  if (decoded <= 0) throw new Error('no readable frames')

  const head = decoded === frames ? mono : mono.subarray(0, decoded)
  const samples = resampleLinear(head, fmt.sampleRate, targetRate)
  return {
    samples,
    sampleRate: targetRate,
    sourceSampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    format: fmt.format === FORMAT_FLOAT ? 'float' : 'pcm',
    seconds: decoded / fmt.sampleRate,
    frames: decoded,
    bytesRead,
  }
}
