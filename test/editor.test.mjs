import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addClip,
  arrangeTrack,
  emptyProject,
  findClip,
  joinClips,
  makeClip,
  normalizeProject,
  projectDuration,
  setSpeed,
  shiftClipOrder,
  sourceSpan,
  sourceTime,
  splitClip,
  trimClip,
} from '../src/editor.js'
import { transitionState, transitionDuration } from '../src/transitions.js'
import { planMontage, shotLength, quickStyle } from '../src/quickEdit.js'

const trackOf = (project, type) => project.tracks.find((t) => t.type === type)

function projectWith(clips, type = 'video') {
  const project = emptyProject()
  const target = trackOf(project, type)
  clips.forEach((clip) => {
    project.tracks = project.tracks.map((t) =>
      t.id === target.id ? { ...t, clips: [...t.clips, clip] } : t,
    )
  })
  return project
}

/* ---------------- speed ---------------- */

test('playback speed and source mapping stay consistent', () => {
  const clip = makeClip('salt', 5, 4, { inPoint: 1, speed: 2 })
  assert.equal(sourceSpan(clip), 8, '2x over 4 timeline seconds consumes 8s of source')
  assert.equal(sourceTime(clip, 5), 1, 'the head of the clip maps to the in point')
  assert.equal(sourceTime(clip, 7), 5, 'two timeline seconds later is four source seconds later')
})

test('changing speed keeps the same slice of source', () => {
  const project = projectWith([makeClip('salt', 0, 4, { speed: 1 })])
  const id = trackOf(project, 'video').clips[0].id
  const faster = setSpeed(project, id, 2)
  const clip = findClip(faster, id).clip
  assert.equal(clip.speed, 2)
  assert.equal(clip.duration, 2, 'twice as fast, half as long')
  assert.equal(sourceSpan(clip), 4, 'the same source span is used')

  const slower = setSpeed(project, id, 0.5)
  assert.equal(findClip(slower, id).clip.duration, 8)

  const clamped = setSpeed(project, id, 99)
  assert.equal(findClip(clamped, id).clip.speed, 4, 'speed is clamped to 4x')
})

/* ---------------- split ---------------- */

test('splitting a sped-up clip keeps the source continuous', () => {
  const project = projectWith([makeClip('salt', 0, 4, { inPoint: 1, speed: 2 })])
  const id = trackOf(project, 'video').clips[0].id
  const split = splitClip(project, id, 2)
  const clips = trackOf(split, 'video').clips
  assert.equal(clips.length, 2)
  assert.equal(clips[0].duration, 2)
  assert.equal(clips[1].start, 2)
  assert.equal(clips[1].duration, 2)
  assert.equal(clips[1].inPoint, 5, 'the right half resumes 4 source seconds in (1 + 2*2)')
  assert.equal(sourceSpan(clips[0]) + sourceSpan(clips[1]), sourceSpan(findClip(project, id).clip))
})

test('splitting outside the clip is a no-op', () => {
  const project = projectWith([makeClip('salt', 2, 3)])
  const id = trackOf(project, 'video').clips[0].id
  assert.equal(splitClip(project, id, 5.5), project)
  assert.equal(splitClip(project, id, 1.9), project)
})

/* ---------------- trim ---------------- */

test('trimming the head advances the in point and the start together', () => {
  const project = projectWith([makeClip('salt', 2, 6, { inPoint: 0.5, speed: 2 })])
  const id = trackOf(project, 'video').clips[0].id
  const trimmed = trimClip(project, id, 'left', 1)
  const clip = findClip(trimmed, id).clip
  assert.equal(clip.start, 3)
  assert.equal(clip.duration, 5)
  assert.equal(clip.inPoint, 2.5, 'one timeline second at 2x is two source seconds')
})

test('trimming the tail never eats the source or the clip', () => {
  const project = projectWith([makeClip('salt', 0, 6, { inPoint: 0 })])
  const id = trackOf(project, 'video').clips[0].id
  const longer = trimClip(project, id, 'right', 100, { maxSource: 7 })
  assert.equal(findClip(longer, id).clip.duration, 7, 'clamped to the available source')
  const shorter = trimClip(project, id, 'right', -100)
  assert.ok(findClip(shorter, id).clip.duration >= 0.15)
})

/* ---------------- combine / rearrange ---------------- */

test('joining contiguous halves of one clip merges them back into one', () => {
  const project = projectWith([makeClip('salt', 0, 6, { inPoint: 0, speed: 1 })])
  const id = trackOf(project, 'video').clips[0].id
  const split = splitClip(project, id, 2)
  const [left, right] = trackOf(split, 'video').clips
  const joined = joinClips(split, left.id, right.id)
  const clips = trackOf(joined, 'video').clips
  assert.equal(clips.length, 1)
  assert.equal(clips[0].duration, 6)
})

test('joining different clips places the second straight after the first', () => {
  const project = projectWith([makeClip('salt', 0, 3), makeClip('city', 8, 2)])
  const [first, second] = trackOf(project, 'video').clips
  const joined = joinClips(project, first.id, second.id)
  const result = findClip(joined, second.id).clip
  assert.equal(result.start, 3, 'the gap is closed by combining')
  assert.equal(trackOf(joined, 'video').clips.length, 2)
})

test('rearranging a track re-times every clip with no gaps', () => {
  const project = projectWith([makeClip('salt', 0, 2), makeClip('city', 10, 3), makeClip('studio', 20, 1)])
  const [a, b, c] = trackOf(project, 'video').clips
  const reordered = arrangeTrack(project, trackOf(project, 'video').id, [c.id, a.id, b.id])
  const clips = trackOf(reordered, 'video').clips
  assert.deepEqual(clips.map((clip) => clip.assetId), ['studio', 'salt', 'city'])
  assert.deepEqual(clips.map((clip) => clip.start), [0, 1, 3])
  assert.equal(projectDuration(reordered), 6)
})

test('shifting a clip moves it in the running order', () => {
  const project = projectWith([makeClip('salt', 0, 2), makeClip('city', 4, 3)])
  const [first, second] = trackOf(project, 'video').clips
  const moved = shiftClipOrder(project, second.id, -1)
  assert.deepEqual(trackOf(moved, 'video').clips.map((clip) => clip.assetId), ['city', 'salt'])
  assert.equal(trackOf(moved, 'video').clips[0].start, 0)
  assert.equal(shiftClipOrder(project, first.id, -1), project, 'moving past the edge does nothing')
})

/* ---------------- project model ---------------- */

test('a new project ships with video, overlay, text and audio tracks', () => {
  const project = emptyProject()
  assert.deepEqual(
    project.tracks.map((t) => t.type),
    ['video', 'video', 'text', 'audio'],
  )
})

test('old projects are repaired with a text track and clip defaults', () => {
  const legacy = {
    id: 'p',
    name: 'old',
    aspect: '9:16',
    tracks: [
      { id: 'v1', type: 'video', name: 'V1', clips: [{ id: 'c1', assetId: 'salt', start: 0, duration: 3 }] },
      { id: 'a1', type: 'audio', name: 'A1', clips: [] },
    ],
  }
  const repair = normalizeProject(legacy)
  assert.deepEqual(repair.tracks.map((t) => t.type), ['video', 'text', 'audio'])
  assert.equal(repair.width, 1080)
  assert.equal(repair.height, 1920)
  const clip = findClip(repair, 'c1').clip
  assert.equal(clip.speed, 1)
  assert.equal(clip.inPoint, 0)
  assert.equal(clip.transition, 'none')
})

test('adding a clip keeps the track sorted by start', () => {
  const project = emptyProject()
  const track = trackOf(project, 'video')
  let next = addClip(project, track.id, makeClip('salt', 5, 2))
  next = addClip(next, track.id, makeClip('city', 1, 2))
  assert.deepEqual(trackOf(next, 'video').clips.map((c) => c.start), [1, 5])
})

/* ---------------- transitions ---------------- */

test('a transition eases in over its head and then settles', () => {
  const clip = makeClip('salt', 4, 3, { transition: 'fade', transitionDuration: 0.5 })
  assert.equal(transitionState(clip, 4).p, 0)
  assert.equal(transitionState(clip, 4.25).p, 0.5)
  assert.equal(transitionState(clip, 6).p, 1)
  assert.equal(transitionState(makeClip('salt', 0, 2), 0.1).type, 'none')
})

test('transition duration can never exceed the clip', () => {
  const clip = makeClip('salt', 0, 0.3, { transition: 'slide', transitionDuration: 5 })
  assert.equal(transitionDuration(clip), 0.3)
})

/* ---------------- quick edit ---------------- */

test('quick edit builds a sequential montage with titles and music', () => {
  const plan = planMontage({ assetIds: ['salt', 'city', 'studio'], styleId: 'punchy', titleText: 'TEST CUT' })
  assert.ok(plan, 'a plan is produced')
  const video = trackOf(plan, 'video').clips
  assert.equal(video.length, 3)
  assert.equal(video[0].start, 0)
  for (let i = 1; i < video.length; i += 1) {
    assert.equal(video[i].start, video[i - 1].start + video[i - 1].duration, 'shots butt together')
    assert.equal(video[i].transition, 'zoom', 'each later shot gets the style transition')
  }
  assert.equal(video[0].transition, 'none', 'the first shot has nothing to blend from')
  const text = trackOf(plan, 'text').clips
  assert.equal(text.length, 1)
  assert.equal(text[0].text, 'TEST CUT')
  const audio = trackOf(plan, 'audio').clips
  assert.equal(audio.length, 1)
  assert.equal(audio[0].assetId, 'music-trap')
  assert.equal(plan.aspect, '9:16')
  assert.equal(projectDuration(plan), 3 * quickStyle('punchy').seconds)
})

test('quick edit respects short source clips and skips audio when asked', () => {
  const style = quickStyle('cinematic')
  assert.equal(shotLength({ kind: 'video', duration: 1.2 }, style), 1.2)
  const plan = planMontage({ assetIds: ['salt', 'city'], styleId: 'cinematic', music: false, aspect: '16:9' })
  assert.equal(trackOf(plan, 'audio').clips.length, 0)
  assert.equal(plan.aspect, '16:9')
})

test('quick edit refuses to build from nothing', () => {
  assert.equal(planMontage({ assetIds: [] }), null)
  assert.equal(planMontage({ assetIds: ['does-not-exist'] }), null)
})
