// Beat detection and beat-grid maths.
//
// Everything here is pure: plain numbers in, plain numbers out, no DOM and no
// AudioContext. The browser decodes an audio file into a Float32Array (see
// analyze.js) and the tests run this exact analysis in Node against synthesised
// click tracks.

const DEFAULTS = {
  frameSize: 1024,
  hopSize: 512,
  minBpm: 60,
  maxBpm: 210,
  preferredMin: 80,
  preferredMax: 170,
}

// Below this autocorrelation a "tempo" is noise, not a pulse. Returning a grid
// for white noise would put beat markers and beat-synced cuts on nothing.
const MIN_CONFIDENCE = 0.3

// The faster pulse is preferred when it correlates at least this well as the
// slower one, because a 180 BPM groove also lines up at 90 BPM (two beats per
// lag) and the slower reading would halve every cut.
const FASTER_METRE_RATIO = 0.92

// Correlate at fractional lags. Integer lags smear a fast pulse (180 BPM needs
// 28.7 frames, so whole-frame lags drift ~3ms per beat and the true period loses
// to a slower multiple that happens to land on an integer).
const LAG_STEP = 0.25

/** Average any channel layout down to one Float32Array. */
export function toMono(input) {
  if (!input) return new Float32Array(0)
  if (input instanceof Float32Array) return input
  if (Array.isArray(input) && typeof input[0] === 'number') return Float32Array.from(input)
  const channels = (Array.isArray(input) ? input : [input]).filter(Boolean)
  if (!channels.length) return new Float32Array(0)
  if (channels.length === 1) return Float32Array.from(channels[0])
  const length = Math.min(...channels.map((c) => c.length))
  const mono = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    let sum = 0
    for (let c = 0; c < channels.length; c += 1) sum += channels[c][i]
    mono[i] = sum / channels.length
  }
  return mono
}

function sampleAt(values, position) {
  if (position < 0 || position >= values.length) return 0
  const index = Math.floor(position)
  const frac = position - index
  const a = values[index] || 0
  const b = index + 1 < values.length ? values[index + 1] : a
  return a + (b - a) * frac
}

/**
 * Energy onset envelope: RMS per hop, forward difference, a slow moving
 * average removed so quiet passages still contribute, then peak normalised.
 */
export function onsetEnvelope(samples, sampleRate, options = {}) {
  const { frameSize, hopSize } = { ...DEFAULTS, ...options }
  const mono = toMono(samples)
  const frameRate = sampleRate / hopSize
  if (!mono.length) return { onset: new Float64Array(0), frameRate, hopSize, frameSize }

  const frames = Math.max(1, Math.floor(mono.length / hopSize))
  const energy = new Float64Array(frames)
  for (let f = 0; f < frames; f += 1) {
    const base = f * hopSize
    const end = Math.min(mono.length, base + frameSize)
    let sum = 0
    for (let i = base; i < end; i += 1) sum += mono[i] * mono[i]
    energy[f] = Math.sqrt(sum / Math.max(1, end - base))
  }

  const flux = new Float64Array(frames)
  for (let f = 1; f < frames; f += 1) flux[f] = Math.max(0, energy[f] - energy[f - 1])

  const onset = new Float64Array(frames)
  let peak = 0
  const window = 8
  for (let f = 0; f < frames; f += 1) {
    let sum = 0
    let count = 0
    const from = Math.max(0, f - window)
    const to = Math.min(frames - 1, f + window)
    for (let k = from; k <= to; k += 1) {
      sum += flux[k]
      count += 1
    }
    const value = Math.max(0, flux[f] - (sum / Math.max(1, count)) * 0.6)
    onset[f] = value
    if (value > peak) peak = value
  }
  if (peak > 0) for (let f = 0; f < frames; f += 1) onset[f] /= peak

  return { onset, frameRate, hopSize, frameSize }
}

/** Normalised autocorrelation of the centred envelope at a fractional lag. */
function correlationAt(centred, lag) {
  const limit = centred.length - lag
  let sum = 0
  let energyA = 0
  let energyB = 0
  for (let i = 0; i < limit; i += 1) {
    const a = centred[i]
    const b = sampleAt(centred, i + lag)
    sum += a * b
    energyA += a * a
    energyB += b * b
  }
  const norm = Math.sqrt(energyA * energyB)
  return norm > 0 ? sum / norm : 0
}

/**
 * Tempo from the autocorrelation of the onset envelope.
 *
 * Autocorrelation (rather than re-sampling the envelope at every candidate
 * tempo) is what keeps a 128 BPM track from being read as 153: only a real
 * period lines the whole envelope up with itself.
 *
 * Lags are scanned in quarter frames because a tempo rarely lands on a whole
 * frame. At 44.1 kHz with a 512 sample hop a frame is 11.6 ms, so 180 BPM is
 * 28.71 frames: whole-frame lags smear the click by 3 ms every beat and the
 * three-beat lag (which is nearly integral) wins, reporting 60 BPM.
 */
export function estimateTempo(onset, frameRate, options = {}) {
  const { minBpm, maxBpm, preferredMin, preferredMax } = { ...DEFAULTS, ...options }
  if (!onset || onset.length < 8) return { bpm: 0, confidence: 0 }

  // remove the mean so a constantly busy track does not read as periodic
  let mean = 0
  for (let i = 0; i < onset.length; i += 1) mean += onset[i]
  mean /= onset.length
  const centred = new Float64Array(onset.length)
  for (let i = 0; i < onset.length; i += 1) centred[i] = onset[i] - mean

  const lagMin = Math.max(2, (60 / maxBpm) * frameRate)
  const lagMax = Math.min(centred.length - 2, (60 / minBpm) * frameRate)
  if (lagMax <= lagMin) return { bpm: 0, confidence: 0 }

  let bestLag = 0
  let bestScore = -Infinity
  let bestValue = 0
  for (let lag = lagMin; lag <= lagMax + 1e-9; lag += LAG_STEP) {
    const value = correlationAt(centred, lag)
    // Half and double time correlate almost equally; lean on the band people
    // actually cut in so 120 does not come back as 60.
    const bpm = (60 * frameRate) / lag
    const inBand = bpm >= preferredMin && bpm <= preferredMax
    const score = value * (inBand ? 1 : 0.86)
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
      bestValue = value
    }
  }
  if (!bestLag) return { bpm: 0, confidence: 0 }

  // Metrical resolution: walk down whole octaves while the faster pulse lines
  // up nearly as well. A click every 1/3 s also correlates at 2/3 s and 1 s, so
  // the longest lag that fits the scan range would report 60 BPM for a 180 BPM
  // track. Halving stops as soon as the faster grid no longer explains the onsets
  // (a real 70 BPM loop does not correlate at 140).
  let anchor = bestValue
  while (bestLag / 2 >= lagMin - 1e-9) {
    const half = bestLag / 2
    const value = correlationAt(centred, half)
    if (value < anchor * FASTER_METRE_RATIO) break
    bestLag = half
    anchor = value
  }

  // Fine scan for the exact period: quarter-frame lags still round a 140 BPM
  // track to 138.8, which is visible on a long timeline.
  let fineLag = bestLag
  let fineValue = anchor
  const from = Math.max(lagMin, bestLag - 0.5)
  const to = Math.min(lagMax, bestLag + 0.5)
  for (let lag = from; lag <= to; lag += 0.02) {
    const value = correlationAt(centred, lag)
    if (value > fineValue) {
      fineValue = value
      fineLag = lag
    }
  }

  const confidence = Math.max(0, Math.min(1, fineValue))
  if (confidence < MIN_CONFIDENCE) return { bpm: 0, confidence }
  const bpm = (60 * frameRate) / fineLag
  return { bpm: Number(bpm.toFixed(2)), confidence }
}

/**
 * Pull each beat onto the nearest onset peak. The onset envelope is quantised to
 * the hop size, so a raw grid can sit a frame or two off the transient.
 */
function refineBeats(beats, onset, frameRate, interval) {
  const halfWindow = Math.max(1, Math.round(interval * frameRate * 0.3))
  return beats.map((t) => {
    const centre = Math.round(t * frameRate)
    let bestFrame = centre
    let bestValue = -1
    for (let f = centre - halfWindow; f <= centre + halfWindow; f += 1) {
      if (f < 0 || f >= onset.length) continue
      if (onset[f] > bestValue) {
        bestValue = onset[f]
        bestFrame = f
      }
    }
    return { time: Number((bestFrame / frameRate).toFixed(3)), support: Math.max(0, bestValue) }
  })
}

// A beat with less onset than this is not a transient: the uniform grid simply
// ran past the last hit of the track.
const MIN_BEAT_SUPPORT = 0.08

/** Where the pulse sits inside a beat: the offset that catches the most onset. */
export function bestPhase(onset, frameRate, bpm) {
  const period = (60 / bpm) * frameRate
  if (!period || !onset || !onset.length) return { phase: 0, score: 0 }
  let best = { phase: 0, score: -1 }
  const steps = 32
  for (let s = 0; s < steps; s += 1) {
    const phase = (period * s) / steps
    let sum = 0
    let count = 0
    for (let position = phase; position < onset.length; position += period) {
      sum += sampleAt(onset, position)
      count += 1
    }
    const score = count ? sum / count : 0
    if (score > best.score) best = { phase, score }
  }
  return best
}

/**
 * Full analysis: tempo, confidence and the beat times themselves.
 * `beats` are source seconds; feed them to the quick-edit grid or draw markers.
 */
export function detectBeats(samples, sampleRate, options = {}) {
  const mono = toMono(samples)
  const duration = mono.length / sampleRate
  const env = onsetEnvelope(mono, sampleRate, options)
  const tempo = estimateTempo(env.onset, env.frameRate, options)
  if (!tempo.bpm) {
    return { bpm: 0, beats: [], interval: 0, offset: 0, confidence: 0, duration, frameRate: env.frameRate }
  }
  const phase = bestPhase(env.onset, env.frameRate, tempo.bpm)
  const interval = 60 / tempo.bpm
  const offset = (phase.phase / env.frameRate) % interval

  const rough = []
  for (let t = offset; t < duration - 1e-6 && rough.length < 4000; t += interval) rough.push(t)
  const refined = refineBeats(rough, env.onset, env.frameRate, interval)

  // The grid is uniform, so it keeps producing beat slots after the music has
  // stopped. Those slots have no onset, and keeping them adds a phantom shot
  // (and a beat marker) at the end of every cut.
  while (refined.length && refined[refined.length - 1].support < MIN_BEAT_SUPPORT) refined.pop()
  const beats = refined.map((entry) => entry.time)

  // A click on the very first frame leaves the grid one interval in; if that is
  // all that is missing, the pulse does start at zero and the grid should say so.
  if (beats.length && beats[0] > 0 && Math.abs(beats[0] - interval) < Math.max(0.04, interval * 0.12)) {
    beats.unshift(0)
  }


  return {
    bpm: Number(tempo.bpm.toFixed(2)),
    beats,
    interval,
    offset: Number(offset.toFixed(3)),
    confidence: Number(tempo.confidence.toFixed(3)),
    duration,
    frameRate: env.frameRate,
  }
}

/** A steady grid from a known tempo (used for the synthesized music styles). */
export function beatGrid(tempo, duration) {
  const bpm = typeof tempo === 'number' ? tempo : Number(tempo && tempo.bpm)
  if (!bpm) return []
  const offset = typeof tempo === 'object' && tempo.offset ? tempo.offset : 0
  const interval = 60 / bpm
  const out = []
  for (let t = offset; t < duration - 1e-6 && out.length < 4000; t += interval) {
    out.push(Number(t.toFixed(3)))
  }
  return out
}

/** Beat times rebased so the first one is 0 — a montage must start at 0. */
export function relativeBeats(beats) {
  if (!beats || !beats.length) return []
  const first = beats[0]
  return beats.map((b) => Number((b - first).toFixed(4)))
}

export function beatInterval(bpm, beats) {
  const numeric = Number(bpm)
  if (numeric > 0) return 60 / numeric
  if (beats && beats.length > 1) return beats[1] - beats[0]
  return 0
}

/**
 * First beat at or after `time`. Past the analysed tail the grid is
 * extrapolated, so a long cut keeps snapping to the same pulse.
 */
export function nextBeatAtOrAfter(beats, time, interval) {
  if (!beats || !beats.length) return time
  for (let i = 0; i < beats.length; i += 1) {
    if (beats[i] >= time - 1e-6) return beats[i]
  }
  const last = beats[beats.length - 1]
  const step = interval || (beats.length > 1 ? beats[1] - beats[0] : 0)
  if (!step) return time
  return last + Math.max(0, Math.ceil((time - last) / step)) * step
}

export function snapToBeat(beats, time, tolerance = 0.12) {
  if (!beats || !beats.length) return time
  let best = null
  let bestDelta = Infinity
  beats.forEach((b) => {
    const delta = Math.abs(b - time)
    if (delta <= tolerance && delta < bestDelta) {
      best = b
      bestDelta = delta
    }
  })
  return best == null ? time : best
}

/**
 * Rank soundtrack styles against a tempo. Half and double time count, because a
 * 70 BPM loop cuts perfectly on a 140 BPM grid.
 */
export function suggestMusic(tempo, tracks = [], limit = 3) {
  const bpm = typeof tempo === 'number' ? tempo : Number(tempo && tempo.bpm)
  if (!bpm || !tracks.length) return []
  return tracks
    .map((track) => {
      const candidates = [1, 0.5, 2].map((mult) => ({
        mult,
        value: bpm * mult,
        error: Math.abs(bpm * mult - track.bpm),
      }))
      const best = candidates.reduce((a, b) => (b.error < a.error ? b : a))
      // Rank on the track's own tempo first: half/double time is a real match,
      // but a 138 BPM track should beat a 70 BPM one for a 140 BPM cut.
      const direct = Math.abs(bpm - track.bpm)
      return { track, best, direct, rank: direct + (best.mult === 1 ? 0 : 3) }
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ track, best, direct }) => ({
      ...track,
      match: best.mult,
      delta: Number((track.bpm - best.value).toFixed(2)),
      error: Number(direct.toFixed(2)),
      reason:
        best.mult === 1
          ? `${track.bpm} BPM matches ${Math.round(bpm)} BPM`
          : best.mult === 2
            ? `${track.bpm} BPM sits at double time`
            : `${track.bpm} BPM sits at half time`,
    }))
}
