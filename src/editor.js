// Timeline model: plain data + pure helpers. Every helper returns a new project
// so the history stack can snapshot cheaply.
//
// TGG CUT STUDIO model
// --------------------
// project  {id, name, aspect, width, height, fps, createdAt, updatedAt, tracks[]}
// track    {id, type: 'video'|'text'|'audio', name, clips[]}
// clip     {id, assetId, start, duration, inPoint, speed, opacity, filter,
//           fadeIn, fadeOut, volume, muted, visible, transition,
//           transitionDuration, text, subtitle, layout, textSize, textColor,
//           accent, kenBurns}
//
// `start`/`duration` are timeline seconds. `inPoint`/`speed` map timeline time
// onto the source: sourceSeconds = inPoint + (t - start) * speed.

export const ASPECTS = [
  { id: '16:9', label: '16:9', width: 1920, height: 1080 },
  { id: '9:16', label: '9:16', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1', width: 1080, height: 1080 },
  { id: '4:5', label: '4:5', width: 1080, height: 1350 },
]

export const MIN_CLIP = 0.15
export const MIN_SPEED = 0.25
export const MAX_SPEED = 4
export const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 3]

export const TRACK_ORDER = ['video', 'video', 'text', 'audio']
const TRACK_NAMES = { video: 'V', text: 'T', audio: 'A' }

let seq = 0
export function newId(prefix = 'c') {
  seq += 1
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`
}

function track(type, n) {
  return { id: `${type[0]}${n}`, type, name: `${TRACK_NAMES[type]}${n}`, clips: [] }
}

export function emptyProject(name = 'Untitled cut') {
  const now = Date.now()
  return {
    id: `proj-${now.toString(36)}-${Math.floor(Math.random() * 1e4)}`,
    name,
    aspect: '16:9',
    width: 1920,
    height: 1080,
    fps: 30,
    createdAt: now,
    updatedAt: now,
    tracks: [track('video', 1), track('video', 2), track('text', 1), track('audio', 1)],
  }
}

export function makeClip(assetId, start, duration, extra = {}) {
  return {
    id: newId('clip'),
    assetId,
    start: Math.max(0, Number(start) || 0),
    duration: Math.max(MIN_CLIP, Number(duration) || MIN_CLIP),
    inPoint: 0,
    speed: 1,
    opacity: 1,
    filter: 'none',
    fadeIn: false,
    fadeOut: false,
    volume: 0.8,
    transition: 'none',
    transitionDuration: 0.5,
    ...extra,
  }
}

export function seedProject() {
  const project = emptyProject('Salt Flats — first cut')
  project.tracks[0].clips = [
    makeClip('salt', 0, 7, { transition: 'fade' }),
    makeClip('city', 7, 5.5, { transition: 'slide' }),
    makeClip('studio', 12.5, 6, { transition: 'zoom', filter: 'punch' }),
    makeClip('stage', 18.5, 5.5, { transition: 'fade' }),
  ]
  project.tracks[2].clips = [
    makeClip('title', 0.6, 4.4, {
      text: 'SALT FLATS',
      subtitle: 'a TGG cut studio edit',
      fadeIn: true,
      fadeOut: true,
      layout: 'center',
    }),
    makeClip('lower', 13, 4, {
      text: 'STUDIO 808',
      subtitle: 'take four',
      fadeIn: true,
      fadeOut: true,
      layout: 'lower',
    }),
  ]
  project.tracks[3].clips = [makeClip('music-phonk', 0, 24)]
  return project
}

/** Repair projects written by older versions (or hand-edited JSON). */
export function normalizeProject(input) {
  if (!input || !Array.isArray(input.tracks)) return emptyProject()
  const project = { ...input }
  project.tracks = input.tracks.map((t, i) => ({
    id: t.id || `${(t.type || 'video')[0]}${i + 1}`,
    type: t.type === 'audio' || t.type === 'text' ? t.type : 'video',
    name: t.name || `${TRACK_NAMES[t.type] || 'V'}${i + 1}`,
    clips: (Array.isArray(t.clips) ? t.clips : []).map((c) => ({
      speed: 1,
      inPoint: 0,
      opacity: 1,
      transition: 'none',
      transitionDuration: 0.5,
      ...c,
      duration: Math.max(MIN_CLIP, Number(c.duration) || 1),
      start: Math.max(0, Number(c.start) || 0),
      speed: Math.max(MIN_SPEED, Math.min(MAX_SPEED, Number(c.speed) || 1)),
    })),
  }))
  if (!project.tracks.some((t) => t.type === 'text')) {
    const audioIndex = project.tracks.findIndex((t) => t.type === 'audio')
    const textTrack = track('text', 1)
    if (audioIndex === -1) project.tracks.push(textTrack)
    else project.tracks.splice(audioIndex, 0, textTrack)
  }
  if (!project.tracks.some((t) => t.type === 'audio')) project.tracks.push(track('audio', 1))
  const aspect = ASPECTS.find((a) => a.id === project.aspect) || ASPECTS[0]
  return {
    ...project,
    aspect: aspect.id,
    width: project.width || aspect.width,
    height: project.height || aspect.height,
    fps: project.fps || 30,
    name: project.name || 'Untitled cut',
  }
}

export function projectDuration(project) {
  let end = 0
  project.tracks.forEach((t) => {
    t.clips.forEach((c) => {
      end = Math.max(end, c.start + c.duration)
    })
  })
  return end
}

export function clipEnd(clip) {
  return clip.start + clip.duration
}

/** Seconds of source media a clip consumes. */
export function sourceSpan(clip) {
  return clip.duration * (clip.speed || 1)
}

/** Map a timeline instant onto the clip's source time. */
export function sourceTime(clip, time) {
  return (clip.inPoint || 0) + Math.max(0, time - clip.start) * (clip.speed || 1)
}

export function findClip(project, clipId) {
  for (const t of project.tracks) {
    const clip = t.clips.find((c) => c.id === clipId)
    if (clip) return { track: t, clip }
  }
  return null
}

export function trackOf(project, clipId) {
  return project.tracks.find((t) => t.clips.some((c) => c.id === clipId))
}

export function trackTypeOf(project, trackId) {
  return (project.tracks.find((t) => t.id === trackId) || {}).type
}

function withTracks(project, tracks) {
  return { ...project, tracks }
}

const byStart = (a, b) => a.start - b.start

export function addClip(project, trackId, clip) {
  return withTracks(
    project,
    project.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip].sort(byStart) } : t)),
  )
}

export function updateClip(project, clipId, patch) {
  return withTracks(
    project,
    project.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)).sort(byStart),
    })),
  )
}

export function removeClip(project, clipId) {
  return withTracks(
    project,
    project.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) })),
  )
}

export function removeClips(project, ids) {
  const set = new Set(ids)
  return withTracks(
    project,
    project.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !set.has(c.id)) })),
  )
}

export function moveClip(project, clipId, toTrackId, start) {
  const found = findClip(project, clipId)
  if (!found) return project
  const { track, clip } = found
  const target = project.tracks.find((t) => t.id === toTrackId)
  if (!target || target.type !== track.type) return updateClip(project, clipId, { start: Math.max(0, start) })
  const moved = { ...clip, start: Math.max(0, start) }
  if (track.id === toTrackId) return updateClip(project, clipId, { start: moved.start })
  return withTracks(
    project,
    project.tracks.map((t) => {
      if (t.id === track.id) return { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
      if (t.id === toTrackId) return { ...t, clips: [...t.clips, moved].sort(byStart) }
      return t
    }),
  )
}

export function splitClip(project, clipId, at) {
  const found = findClip(project, clipId)
  if (!found) return project
  const { clip } = found
  const offset = at - clip.start
  if (offset < MIN_CLIP || clip.duration - offset < MIN_CLIP) return project
  const speed = clip.speed || 1
  const left = { ...clip, duration: offset }
  const right = {
    ...clip,
    id: newId('clip'),
    start: at,
    duration: clip.duration - offset,
    inPoint: (clip.inPoint || 0) + offset * speed,
    // the incoming transition belongs to the head of the material
    transition: 'none',
  }
  return withTracks(
    project,
    project.tracks.map((t) =>
      t.clips.some((c) => c.id === clipId)
        ? { ...t, clips: [...t.clips.filter((c) => c.id !== clipId), left, right].sort(byStart) }
        : t,
    ),
  )
}

export function duplicateClip(project, clipId) {
  const found = findClip(project, clipId)
  if (!found) return project
  const copy = { ...found.clip, id: newId('clip'), start: found.clip.start + found.clip.duration }
  return addClip(project, found.track.id, copy)
}

export function trimClip(project, clipId, edge, delta, options = {}) {
  const found = findClip(project, clipId)
  if (!found) return project
  const { clip } = found
  const speed = clip.speed || 1
  const maxSource = Number(options.maxSource) || 0
  if (edge === 'left') {
    const d = Math.min(delta, clip.duration - MIN_CLIP)
    let start = Math.max(0, clip.start + d)
    let applied = start - clip.start
    // never trim past the head of the source
    if (clip.inPoint + applied * speed < 0) {
      applied = -(clip.inPoint || 0) / speed
      start = clip.start + applied
    }
    return updateClip(project, clipId, {
      start,
      duration: Math.max(MIN_CLIP, clip.duration - applied),
      inPoint: Math.max(0, (clip.inPoint || 0) + applied * speed),
    })
  }
  let duration = Math.max(MIN_CLIP, clip.duration + delta)
  if (maxSource > 0) duration = Math.min(duration, Math.max(MIN_CLIP, (maxSource - (clip.inPoint || 0)) / speed))
  return updateClip(project, clipId, { duration })
}

/** Change playback speed without changing how much source the clip uses. */
export function setSpeed(project, clipId, speed) {
  const found = findClip(project, clipId)
  if (!found) return project
  const next = Math.max(MIN_SPEED, Math.min(MAX_SPEED, Number(speed) || 1))
  const span = sourceSpan(found.clip)
  return updateClip(project, clipId, { speed: next, duration: Math.max(MIN_CLIP, span / next) })
}

/** Re-time a track in the given clip order, closing every gap. */
export function arrangeTrack(project, trackId, orderedIds) {
  const target = project.tracks.find((t) => t.id === trackId)
  if (!target) return project
  const map = new Map(target.clips.map((c) => [c.id, c]))
  const ordered = orderedIds.map((id) => map.get(id)).filter(Boolean)
  const rest = target.clips.filter((c) => !orderedIds.includes(c.id)).sort(byStart)
  let cursor = 0
  const placed = [...ordered, ...rest].map((c) => {
    const next = { ...c, start: Number(cursor.toFixed(3)) }
    cursor += c.duration
    return next
  })
  return withTracks(
    project,
    project.tracks.map((t) => (t.id === trackId ? { ...t, clips: placed } : t)),
  )
}

export function rippleTrack(project, trackId) {
  const target = project.tracks.find((t) => t.id === trackId)
  if (!target) return project
  return arrangeTrack(project, trackId, target.clips.map((c) => c.id))
}

/** Nudge a clip left/right in its track's running order. */
export function shiftClipOrder(project, clipId, direction) {
  const found = findClip(project, clipId)
  if (!found) return project
  const ids = found.track.clips.map((c) => c.id)
  const index = ids.indexOf(clipId)
  const target = index + direction
  if (target < 0 || target >= ids.length) return project
  const next = [...ids]
  next.splice(index, 1)
  next.splice(target, 0, clipId)
  return arrangeTrack(project, found.track.id, next)
}

/**
 * Combine two clips on one track: B is placed directly after A. When both are
 * the same source, contiguous in the source file and share a speed, they become
 * a single clip instead of two.
 */
export function joinClips(project, idA, idB) {
  const a = findClip(project, idA)
  const b = findClip(project, idB)
  if (!a || !b || a.track.id !== b.track.id) return project
  const first = a.clip.start <= b.clip.start ? a.clip : b.clip
  const second = first === a.clip ? b.clip : a.clip
  const speed = first.speed || 1
  const contiguous =
    first.assetId === second.assetId &&
    Math.abs(sourceSpan(first) + (first.inPoint || 0) - (second.inPoint || 0)) < 0.08 &&
    Math.abs(speed - (second.speed || 1)) < 0.001
  if (contiguous) {
    const merged = {
      ...first,
      duration: first.duration + second.duration,
    }
    return withTracks(
      project,
      project.tracks.map((t) =>
        t.id === a.track.id
          ? {
              ...t,
              clips: [
                ...t.clips.filter((c) => c.id !== first.id && c.id !== second.id),
                merged,
              ].sort(byStart),
            }
          : t,
      ),
    )
  }
  return updateClip(project, second.id, { start: first.start + first.duration })
}

export function setAspect(project, aspectId) {
  const aspect = ASPECTS.find((a) => a.id === aspectId) || ASPECTS[0]
  return { ...project, aspect: aspect.id, width: aspect.width, height: aspect.height }
}

export function snapTime(time, project, excludeClipId, playhead) {
  const threshold = 0.14
  const candidates = [0, playhead]
  project.tracks.forEach((t) =>
    t.clips.forEach((c) => {
      if (c.id === excludeClipId) return
      candidates.push(c.start, c.start + c.duration)
    }),
  )
  let best = time
  let bestDelta = threshold
  candidates.forEach((c) => {
    const d = Math.abs(c - time)
    if (d < bestDelta) {
      bestDelta = d
      best = c
    }
  })
  return Math.max(0, Number(best.toFixed(3)))
}

export function formatTime(seconds, withFrames = false, fps = 30) {
  const s = Math.max(0, seconds || 0)
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  if (!withFrames) return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  const frames = Math.floor((s % 1) * fps)
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(frames).padStart(2, '0')}`
}

export function historyReducer(state, action) {
  switch (action.type) {
    case 'set':
      if (action.history === false) return { ...state, present: action.project }
      if (action.project === state.present) return state
      return { past: [...state.past, state.present].slice(-60), present: action.project, future: [], pending: null }
    case 'checkpoint':
      return { ...state, pending: state.present }
    case 'commitCheckpoint':
      if (!state.pending || state.pending === state.present) return { ...state, pending: null }
      return { past: [...state.past, state.pending].slice(-60), present: state.present, future: [], pending: null }
    case 'undo': {
      if (!state.past.length) return state
      const previous = state.past[state.past.length - 1]
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future].slice(0, 60),
        pending: null,
      }
    }
    case 'redo': {
      if (!state.future.length) return state
      const next = state.future[0]
      return {
        past: [...state.past, state.present].slice(-60),
        present: next,
        future: state.future.slice(1),
        pending: null,
      }
    }
    case 'load':
      return { past: [], present: action.project, future: [], pending: null }
    default:
      return state
  }
}
