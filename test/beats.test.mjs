import assert from 'node:assert/strict'
import test from 'node:test'

import {
  beatGrid,
  beatInterval,
  detectBeats,
  estimateTempo,
  nextBeatAtOrAfter,
  onsetEnvelope,
  relativeBeats,
  snapToBeat,
  suggestMusic,
  toMono,
} from '../src/beats.js'
import { beatShotPlan, montageTempo, planMontage, quickStyle, suggestMusicFor } from '../src/quickEdit.js'

const RATE = 44100

/**
 * A click track: a short decaying thump on every beat, which is what an onset
 * detector is supposed to find in real percussive music.
 */
function clickTrack(bpm, seconds = 8, options = {}) {
  const samples = new Float32Array(Math.floor(RATE * seconds))
  const interval = 60 / bpm
  const offset = options.offset || 0
  const clickLength = Math.floor(RATE * 0.05)
  for (let beat = offset; beat < seconds; beat += interval) {
    const start = Math.floor(beat * RATE)
    for (let i = 0; i < clickLength; i += 1) {
      const t = i / RATE
      const env = Math.exp(-t * 90)
      const body = Math.sin(2 * Math.PI * 70 * t) * 0.8 + Math.sin(2 * Math.PI * 180 * t) * 0.2
      const index = start + i
      if (index < samples.length) samples[index] += body * env
    }
  }
  return samples
}

/* ---------------- envelope / tempo ---------------- */

test('the onset envelope is normalised and peaks on the clicks', () => {
  const env = onsetEnvelope(clickTrack(120, 4), RATE)
  assert.ok(env.onset.length > 100)
  assert.equal(Math.max(...env.onset), 1, 'the envelope is peak normalised')
  assert.ok(env.frameRate > 60, `frame rate should be tens per second, got ${env.frameRate}`)
})

test('toMono averages channels and passes single channels through', () => {
  const mono = toMono([new Float32Array([1, 1]), new Float32Array([0, 0])])
  assert.deepEqual(Array.from(mono), [0.5, 0.5])
  assert.equal(toMono(new Float32Array([0.25])).length, 1)
  assert.equal(toMono(null).length, 0)
})

test('a 120 BPM click track is detected as 120 BPM', () => {
  const result = detectBeats(clickTrack(120, 8), RATE)
  assert.ok(Math.abs(result.bpm - 120) <= 4, `expected ~120 BPM, got ${result.bpm}`)
  assert.equal(result.beats.length >= 14, true, `expected a full grid, got ${result.beats.length} beats`)
  assert.ok(result.beats[0] < 0.15, `the first beat should be near zero, got ${result.beats[0]}`)
  assert.ok(result.confidence > 0, 'confidence is reported')
})

test('a 90 BPM track and an offset track keep their tempo and phase', () => {
  const slow = detectBeats(clickTrack(90, 8), RATE)
  assert.ok(Math.abs(slow.bpm - 90) <= 4, `expected ~90 BPM, got ${slow.bpm}`)

  const shifted = detectBeats(clickTrack(128, 8, { offset: 0.25 }), RATE)
  assert.ok(Math.abs(shifted.bpm - 128) <= 4, `expected ~128 BPM, got ${shifted.bpm}`)
  // the first detected beat should be somewhere near the first click, not half a
  // beat away
  const nearest = shifted.beats.reduce((best, b) => (Math.abs(b - 0.25) < Math.abs(best - 0.25) ? b : best), Infinity)
  assert.ok(Math.abs(nearest - 0.25) < 0.1, `expected a beat near 0.25s, closest was ${nearest}`)
})

test('silence reports no tempo instead of inventing one', () => {
  const result = detectBeats(new Float32Array(RATE * 2), RATE)
  assert.equal(result.beats.length, 0)
  assert.equal(estimateTempo(new Float64Array(0), 60).bpm, 0)
})

/* ---------------- grid maths ---------------- */

test('beat grids, relative grids and lookups behave', () => {
  const grid = beatGrid({ bpm: 120 }, 2.1)
  assert.deepEqual(grid, [0, 0.5, 1, 1.5, 2])
  assert.deepEqual(relativeBeats([0.25, 0.75, 1.25]), [0, 0.5, 1])
  assert.equal(beatInterval(120, []), 0.5)
  assert.equal(beatInterval(0, [0, 0.4]), 0.4)
})

test('the next beat is found, and the grid is extrapolated past its tail', () => {
  const beats = [0.1, 0.6, 1.1]
  assert.equal(nextBeatAtOrAfter(beats, 0.2, 0.5), 0.6)
  assert.equal(nextBeatAtOrAfter(beats, 0.6, 0.5), 0.6)
  assert.equal(nextBeatAtOrAfter(beats, 2.0, 0.5), 2.1, 'extrapolated with the same interval')
  assert.equal(nextBeatAtOrAfter([], 2.0, 0.5), 2.0)
})

test('snapping only moves a time that is already close to a beat', () => {
  const beats = [0, 0.5, 1]
  assert.equal(snapToBeat(beats, 0.52), 0.5)
  assert.equal(snapToBeat(beats, 0.8), 0.8, 'outside the tolerance the time is untouched')
  assert.equal(snapToBeat([], 0.8), 0.8)
})

/* ---------------- music suggestions ---------------- */

test('music suggestions rank by tempo and understand half/double time', () => {
  const tracks = [
    { id: 'a', name: 'Slow', bpm: 70 },
    { id: 'b', name: 'Mid', bpm: 138 },
    { id: 'c', name: 'Fast', bpm: 124 },
  ]
  const best = suggestMusic(140, tracks, 3)
  assert.equal(best[0].id, 'b', '138 is the closest match to 140')
  assert.ok(best[0].error <= 2)
  assert.equal(best.length, 3)

  // `match` is the factor from the cut tempo to the track: 2 = the track runs
  // at double time, which is a legitimate match for a 70 BPM cut
  const doubled = suggestMusic(70, [{ id: 'x', name: 'X', bpm: 140 }], 1)
  assert.equal(doubled[0].match, 2)
  assert.match(doubled[0].reason, /double time/)

  assert.deepEqual(suggestMusic(0, tracks), [])
  assert.deepEqual(suggestMusic(120, []), [])
})

test('the studio music library can be suggested from a detected tempo', () => {
  const picks = suggestMusicFor(141, 2)
  assert.equal(picks.length, 2)
  assert.equal(picks[0].id, 'music-trap', '140 BPM trap is the closest studio track')
  assert.match(picks[0].reason, /BPM/)
})

/* ---------------- beat-synced montage ---------------- */

test('beat-synced shots start on the grid and last whole beats', () => {
  const style = quickStyle('punchy')
  assert.equal(style.beatsPerShot, 2)
  const tempo = montageTempo({ beatSync: true, bpm: 120 })
  const plan = beatShotPlan([{ id: 'a', kind: 'scene' }, { id: 'b', kind: 'scene' }], style, tempo)
  assert.deepEqual(plan.map((s) => s.start), [0, 1], 'two beats at 120 BPM is one second')
  assert.deepEqual(plan.map((s) => s.duration), [1, 1])
})

test('a beat-synced montage uses the analysed grid, not just the tempo', () => {
  const beats = [0.12, 0.62, 1.12, 1.62, 2.12, 2.62]
  const options = { assetIds: ['salt', 'city', 'studio'], styleId: 'punchy', beatSync: true, bpm: 120, beats }
  const plan = planMontage(options)
  const clips = plan.tracks.find((t) => t.type === 'video').clips
  assert.equal(clips.length, 3)
  assert.equal(clips[0].start, 0, 'the montage starts at zero, not at the first beat offset')
  assert.deepEqual(clips.map((c) => Number(c.start.toFixed(2))), [0, 1, 2])
  assert.deepEqual(clips.map((c) => Number(c.duration.toFixed(2))), [1, 1, 1])
  assert.equal(plan.quick.beatSync, true)
  assert.equal(plan.quick.bpm, 120)
})

test('a clip shorter than the beat span still re-anchors on the next beat', () => {
  const style = quickStyle('cinematic') // 8 beats a shot
  const tempo = montageTempo({ beatSync: true, bpm: 120 })
  const plan = beatShotPlan(
    [
      { id: 'short', kind: 'video', duration: 0.8 },
      { id: 'scene', kind: 'scene' },
    ],
    style,
    tempo,
  )
  assert.equal(plan[0].duration, 0.8, 'a 0.8s source cannot fill four seconds')
  assert.equal(plan[0].start, 0)
  assert.equal(plan[1].start, 1, 'the next shot starts on the next whole beat after 0.8s (not 0.8)')
})

test('a measured grid with drift still butts every shot together', () => {
  // detected beats are never exactly 60/bpm apart; shots must follow the beat
  // times they are anchored to, not the nominal tempo
  const tempo = montageTempo({ beatSync: true, bpm: 128, beats: [0, 0.453, 0.907, 1.361, 1.815, 2.269] })
  const plan = beatShotPlan(
    [
      { id: 'a', kind: 'scene' },
      { id: 'b', kind: 'scene' },
      { id: 'c', kind: 'scene' },
    ],
    quickStyle('punchy'),
    tempo,
  )
  assert.equal(plan[0].start, 0)
  for (let i = 1; i < plan.length; i += 1) {
    const prev = plan[i - 1]
    assert.ok(
      Math.abs(plan[i].start - (prev.start + prev.duration)) < 1e-6,
      `shot ${i} starts at ${plan[i].start} but the previous ends at ${prev.start + prev.duration}`,
    )
  }
  assert.deepEqual(
    plan.map((s) => s.start),
    [0, 0.907, 1.815],
    'each shot starts on a real beat two beats after the last',
  )
})

test('without beat sync the montage still cuts on the style timing', () => {
  const plan = planMontage({ assetIds: ['salt', 'city'], styleId: 'punchy' })
  const clips = plan.tracks.find((t) => t.type === 'video').clips
  assert.equal(clips[0].duration, quickStyle('punchy').seconds)
  assert.equal(plan.quick.beatSync, false)
  assert.equal(plan.quick.bpm, null)
})

test('beat sync picks the soundtrack that matches the detected tempo', () => {
  const plan = planMontage({
    assetIds: ['salt', 'city'],
    styleId: 'cinematic', // style default would be music-cinematic (100 BPM)
    beatSync: true,
    bpm: 140,
    beats: [0, 0.4286, 0.8571, 1.2857],
  })
  const audio = plan.tracks.find((t) => t.type === 'audio').clips
  assert.equal(audio.length, 1)
  assert.equal(audio[0].assetId, 'music-trap', 'the 140 BPM track wins over the style default')
})

test('an explicit soundtrack choice beats the tempo suggestion', () => {
  const plan = planMontage({
    assetIds: ['salt'],
    styleId: 'punchy',
    beatSync: true,
    bpm: 140,
    musicId: 'music-lofi',
  })
  assert.equal(plan.tracks.find((t) => t.type === 'audio').clips[0].assetId, 'music-lofi')
})

test('beat sync is ignored when no tempo is supplied', () => {
  assert.equal(montageTempo({ beatSync: true }), null)
  assert.equal(montageTempo({ beatSync: false, bpm: 120 }), null)
  assert.ok(montageTempo({ beatSync: true, beats: [0, 0.5, 1] }).interval === 0.5)
})

/* ---------------- release audit: detector robustness ---------------- */

/** Deterministic noise so a failure is reproducible. */
function withNoise(samples, amplitude, seed) {
  let state = seed >>> 0
  const out = Float32Array.from(samples)
  for (let i = 0; i < out.length; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    out[i] += ((state / 0x100000000) * 2 - 1) * amplitude
  }
  return out
}

/** Kick on every beat, snare on every second beat: a 140 BPM groove. */
function grooveTrack(bpm, seconds = 10) {
  const samples = new Float32Array(Math.floor(RATE * seconds))
  const half = 30 / bpm
  for (let beat = 0; beat < seconds; beat += half) {
    const snare = Math.round(beat / half) % 2 === 1
    const start = Math.floor(beat * RATE)
    for (let i = 0; i < Math.floor(RATE * 0.05); i += 1) {
      const t = i / RATE
      const index = start + i
      if (index >= samples.length) break
      samples[index] += Math.sin(2 * Math.PI * 70 * t) * 0.8 * Math.exp(-t * 90) * (snare ? 0.7 : 1)
    }
  }
  return samples
}

test('fast tempos keep their real pulse instead of folding in half', () => {
  for (const bpm of [174, 180, 200]) {
    const result = detectBeats(clickTrack(bpm, 8), RATE)
    assert.ok(
      Math.abs(result.bpm - bpm) <= 3,
      `expected ~${bpm} BPM, got ${result.bpm} (a half-time reading would be ${bpm / 2})`,
    )
    const expected = 60 / bpm
    const gaps = result.beats.slice(1).map((b, i) => b - result.beats[i])
    assert.ok(
      gaps.every((gap) => Math.abs(gap - expected) < expected * 0.25),
      `beat gaps should stay near ${expected.toFixed(3)}s, got ${gaps.map((g) => g.toFixed(3)).join(', ')}`,
    )
  }
})

test('a kick/snare groove keeps the bar tempo, not the backbeat', () => {
  const result = detectBeats(grooveTrack(140), RATE)
  assert.ok(Math.abs(result.bpm - 140) <= 4, `expected ~140 BPM, got ${result.bpm}`)
  assert.ok(result.beats.length > 20, 'a ten second groove has more than twenty beats')
})

test('white noise never invents a beat grid', () => {
  for (let seed = 1; seed <= 8; seed += 1) {
    const noise = new Float32Array(RATE * 4)
    for (let i = 0; i < noise.length; i += 1) noise[i] = 0
    const result = detectBeats(withNoise(noise, 0.4, seed), RATE)
    assert.equal(result.bpm, 0, `seed ${seed} reported ${result.bpm} BPM for noise`)
    assert.deepEqual(result.beats, [])
  }
})

test('clicks buried in noise report no tempo rather than a wrong one', () => {
  const buried = withNoise(clickTrack(120, 8).map((v) => v * 0.15), 0.6, 7)
  const result = detectBeats(buried, RATE)
  assert.equal(result.bpm, 0, `expected no tempo, got ${result.bpm} BPM`)
  assert.ok(result.confidence < 0.3)
})

test('short clips still produce a usable grid', () => {
  const brief = detectBeats(clickTrack(120, 0.6), RATE)
  assert.ok(brief.beats.length >= 1, 'one click is still a beat')
  assert.ok(brief.bpm > 90 && brief.bpm < 150, `a 0.6s clip should stay near 120, got ${brief.bpm}`)

  const twoBeats = detectBeats(clickTrack(120, 1.2), RATE)
  assert.ok(Math.abs(twoBeats.bpm - 120) <= 5, `expected ~120 BPM, got ${twoBeats.bpm}`)
  assert.equal(twoBeats.beats.length, 3)
})

test('detected beats land within a frame or two of the real click', () => {
  const bpm = 128
  const offset = 0.213
  const result = detectBeats(clickTrack(bpm, 8, { offset }), RATE)
  assert.ok(Math.abs(result.bpm - bpm) <= 2, `expected ~${bpm} BPM, got ${result.bpm}`)
  let worst = 0
  for (const beat of result.beats) {
    const index = Math.round(((beat - offset) * bpm) / 60)
    const truth = offset + (index * 60) / bpm
    worst = Math.max(worst, Math.abs(truth - beat))
  }
  assert.ok(worst < 0.035, `beats drift ${(worst * 1000).toFixed(0)}ms from the click`)
})

test('the grid stops at the last transient instead of adding a phantom beat', () => {
  const result = detectBeats(clickTrack(90, 8), RATE)
  const last = result.beats[result.beats.length - 1]
  assert.ok(last < 7.5, `the last click is at 7.333s, but the grid ends at ${last}`)
  const expected = 60 / result.bpm
  const gaps = result.beats.slice(1).map((b, i) => b - result.beats[i])
  assert.ok(
    gaps.every((gap) => gap > expected * 0.6 && gap < expected * 1.4),
    `no beat should be squeezed out, gaps: ${gaps.map((g) => g.toFixed(3)).join(', ')}`,
  )
})
