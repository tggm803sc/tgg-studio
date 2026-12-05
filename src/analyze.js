import { beatGrid, detectBeats, toMono } from './beats.js'
import { mediaAssets, setAssetBeats } from './assets.js'
import { isWavBlob, readWavAnalysis } from './wavPcm.js'

// Browser side of beat detection: decode an imported audio Blob into samples,
// run the pure analysis in beats.js and hang the result on the asset so the
// timeline markers, quick edit and inspector can read it without re-decoding.

const MAX_ANALYSIS_SECONDS = 30

// Beat detection reads onsets, not fidelity, and `decodeAudioData` resamples to
// the context rate: decoding a 90 s stereo import at 22.05 kHz keeps the Float32
// buffer at ~16 MB instead of ~32 MB at 44.1 kHz. Playback still uses the
// original blob, so nothing the user hears changes.
const ANALYSIS_SAMPLE_RATE = 22050

function decodeContext() {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext
  if (!Ctx) return null
  try {
    return new Ctx(1, 1, ANALYSIS_SAMPLE_RATE)
  } catch {
    return null
  }
}

/**
 * PCM and float WAV are already samples: the chunked reader in wavPcm.js takes
 * the head of the file, so a long import no longer has to be decoded whole
 * before the first onset can be measured. `handled: false` means "not a WAV I
 * can read", and the asset goes to the browser decoder as before.
 */
async function analyseChunkedWav(asset) {
  if (!(await isWavBlob(asset.blob))) return { handled: false }
  try {
    const wav = await readWavAnalysis(asset.blob)
    return { handled: true, result: detectBeats(wav.samples, wav.sampleRate) }
  } catch (err) {
    console.warn('[beats] chunked wav read fell back', asset.name, err && err.message)
    return { handled: false }
  }
}

/** Beat times for any asset that knows its tempo. */
export function beatTimesForAsset(asset) {
  if (!asset) return []
  if (Array.isArray(asset.beats) && asset.beats.length) return asset.beats
  if (asset.kind === 'music' && asset.bpm) return beatGrid({ bpm: asset.bpm }, asset.duration || 16)
  return []
}

export function tempoOfAsset(asset) {
  const bpm = Number(asset && asset.bpm)
  if (!bpm) return 0
  return bpm
}

/** Decode + analyse one imported audio asset (idempotent). */
export async function analyseAudioAsset(asset) {
  if (!asset) return null
  if (asset.bpm && Array.isArray(asset.beats) && asset.beats.length) {
    return { bpm: asset.bpm, beats: asset.beats, confidence: asset.beatConfidence || 0, cached: true }
  }
  if (asset.kind === 'music') {
    const result = {
      bpm: asset.bpm,
      beats: beatGrid({ bpm: asset.bpm }, asset.duration || 16),
      confidence: 1,
      synthetic: true,
    }
    setAssetBeats(asset.id, result)
    return result
  }
  if (asset.kind !== 'audio' || !asset.blob) return null

  const chunked = await analyseChunkedWav(asset)
  if (chunked.handled) {
    if (!chunked.result || !chunked.result.bpm) return null
    setAssetBeats(asset.id, chunked.result)
    return chunked.result
  }

  const ctx = decodeContext()
  if (!ctx) return null

  try {
    let bytes = await asset.blob.arrayBuffer()
    const decoded = await ctx.decodeAudioData(bytes)
    // The encoded copy is dead weight once the browser has decoded it; drop it
    // before the mixdown allocates anything else, so a long import peaks lower.
    bytes = null
    const frames = Math.min(
      Math.floor(decoded.duration * decoded.sampleRate),
      Math.floor(decoded.sampleRate * MAX_ANALYSIS_SECONDS),
    )
    const channels = []
    // `subarray` is a view, not a copy, and only the analysed span is mixed down.
    for (let c = 0; c < decoded.numberOfChannels; c += 1) channels.push(decoded.getChannelData(c).subarray(0, frames))
    const mono = toMono(channels)
    const result = detectBeats(mono, decoded.sampleRate)
    if (result.bpm) {
      setAssetBeats(asset.id, result)
      return result
    }
    return null
  } catch (err) {
    console.warn('[beats] could not analyse', asset.name, err && err.message)
    return null
  }
}

/** Analyse every imported audio asset that has no tempo yet. */
export async function analysePendingAudio() {
  const pending = mediaAssets().filter((a) => a.kind === 'audio' && !a.bpm)
  const found = []
  for (const asset of pending) {
    const result = await analyseAudioAsset(asset)
    if (result && result.bpm) found.push({ id: asset.id, name: asset.name, ...result })
  }
  return found
}

/** The first audio asset that already knows its tempo — the montage reference. */
export function firstTempoSource() {
  return mediaAssets().find((a) => a.bpm && beatTimesForAsset(a).length) || null
}
