import {
  MIN_CLIP,
  addClip,
  emptyProject,
  makeClip,
  projectDuration,
  setAspect,
} from './editor.js'
import { getAsset, musicAssets } from './assets.js'
import { beatInterval, nextBeatAtOrAfter, relativeBeats, suggestMusic } from './beats.js'

/**
 * Quick Edit: turn a pile of clips into a finished montage without touching the
 * timeline. The planner is a pure function so it can be tested without a DOM.
 */

export const QUICK_STYLES = [
  {
    id: 'punchy',
    label: 'Punchy',
    hint: 'Fast zoom cuts',
    seconds: 1.1,
    beatsPerShot: 2,
    transition: 'zoom',
    filter: 'punch',
    music: 'trap',
    kenBurns: false,
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    hint: 'Long holds, fades',
    seconds: 2.8,
    beatsPerShot: 8,
    transition: 'fade',
    filter: 'film',
    music: 'cinematic',
    kenBurns: true,
  },
  {
    id: 'retro',
    label: 'Retro',
    hint: 'Slide wipes, warm',
    seconds: 1.6,
    beatsPerShot: 4,
    transition: 'slide',
    filter: 'retro',
    music: 'lofi',
    kenBurns: true,
  },
  {
    id: 'clean',
    label: 'Clean',
    hint: 'Straight cuts',
    seconds: 2.2,
    beatsPerShot: 4,
    transition: 'none',
    filter: 'none',
    music: 'house',
    kenBurns: false,
  },
]

export function quickStyle(id) {
  return QUICK_STYLES.find((s) => s.id === id) || QUICK_STYLES[0]
}

const usableKinds = new Set(['video', 'image', 'scene'])

/** How long one asset should occupy the timeline in a given style. */
export function shotLength(asset, style) {
  const preferred = style.seconds
  if (!asset) return preferred
  if (asset.kind === 'image' || asset.kind === 'scene') return preferred
  const available = Number(asset.duration) || preferred
  return Math.max(0.6, Math.min(preferred, available))
}

/**
 * The tempo a montage should cut on, or null.
 * Accepts `{ beatSync: true, bpm, beats }` from the quick-edit dialog.
 */
export function montageTempo(options = {}) {
  if (!options.beatSync) return null
  const beats = Array.isArray(options.beats)
    ? options.beats.filter((t) => Number.isFinite(t) && t >= 0)
    : []
  const declared = Number(options.bpm) || 0
  const interval = beatInterval(declared, beats)
  if (!interval) return null
  return {
    bpm: declared || Number((60 / interval).toFixed(2)),
    beats,
    interval,
  }
}

/**
 * Shot layout snapped to the beat grid.
 *
 * Every shot starts on a beat and lasts a whole number of beats
 * (`style.beatsPerShot`). A video shorter than that span borrows what it has and
 * the next shot re-anchors on the following beat, so cuts stay on the pulse and
 * no gaps open up.
 */
export function beatShotPlan(assets, style, tempo) {
  const interval = tempo.interval || beatInterval(tempo.bpm, tempo.beats)
  const beatsPerShot = Math.max(1, Number(style.beatsPerShot) || 2)
  const grid = tempo.beats && tempo.beats.length > 1 ? relativeBeats(tempo.beats) : null

  // A measured grid is rarely exactly 60/bpm apart, so shots are laid out on
  // the beat times themselves. Mixing the nominal span with grid anchoring is
  // what opens a gap between shots; every start here is a real beat.
  const beatAt = (beatIndex) => {
    if (!grid) return beatIndex * interval
    if (beatIndex < grid.length) return grid[beatIndex]
    return grid[grid.length - 1] + (beatIndex - grid.length + 1) * interval
  }
  const firstBeatAtOrAfter = (time) => {
    let beatIndex = 0
    while (beatAt(beatIndex) < time - 1e-6) beatIndex += 1
    return beatIndex
  }

  let index = 0
  return assets.map((asset) => {
    const start = beatAt(index)
    const span = Math.max(0.2, beatAt(index + beatsPerShot) - start)
    const available =
      asset && asset.kind === 'video' ? Math.max(0.3, Number(asset.duration) || span) : span
    const duration = Math.max(0.25, Math.min(span, available))
    const end = start + duration

    // a full-length shot advances a whole span; a shortened one re-anchors on
    // the next real beat
    index = duration >= span - 1e-6 ? index + beatsPerShot : firstBeatAtOrAfter(end)

    return {
      assetId: asset ? asset.id : '',
      start: Number(start.toFixed(4)),
      duration: Number(duration.toFixed(4)),
    }
  })
}

/** Soundtrack suggestions for a detected tempo, best match first. */
export function suggestMusicFor(tempo, limit = 3) {
  const bpm = typeof tempo === 'number' ? tempo : Number(tempo && tempo.bpm)
  const tracks = musicAssets().map((asset) => ({
    id: asset.id,
    name: asset.name,
    style: asset.style,
    bpm: asset.bpm,
  }))
  return suggestMusic(bpm, tracks, limit)
}

/**
 * Build a complete project from media ids.
 *
 * options: { assetIds, styleId, aspect, title, music (bool), titleText,
 *            beatSync, bpm, beats, musicId }
 */
export function planMontage(options = {}) {
  const style = quickStyle(options.styleId)
  const ids = (options.assetIds || []).filter((id) => {
    const asset = getAsset(id)
    return asset && usableKinds.has(asset.kind)
  })
  if (!ids.length) return null

  const assets = ids.map((id) => getAsset(id))
  const tempo = montageTempo(options)
  const shots = tempo
    ? beatShotPlan(assets, style, tempo)
    : assets.map((asset) => ({ assetId: asset.id, start: null, duration: shotLength(asset, style) }))

  const project = emptyProject(options.name || 'Quick cut')
  const videoTrack = project.tracks.find((t) => t.type === 'video')
  const textTrack = project.tracks.find((t) => t.type === 'text')
  const audioTrack = project.tracks.find((t) => t.type === 'audio')

  let cursor = 0
  const clips = shots.map((shot, index) => {
    const asset = getAsset(shot.assetId)
    const start = shot.start == null ? cursor : shot.start
    const duration = shot.duration
    const clip = makeClip(shot.assetId, start, duration, {
      filter: style.filter,
      kenBurns: style.kenBurns && asset && asset.kind !== 'video',
      transition: index === 0 ? 'none' : style.transition,
      transitionDuration: Math.min(0.5, duration / 3),
    })
    cursor = start + duration
    return clip
  })

  project.tracks = project.tracks.map((t) =>
    t.id === videoTrack.id ? { ...t, clips } : t,
  )

  if (textTrack && options.title !== false && (options.titleText || ids.length)) {
    const titleClip = makeClip('title', 0.3, Math.min(3.4, Math.max(2, cursor * 0.4)), {
      text: options.titleText || 'TGG CUT',
      subtitle: options.subtitle || '',
      layout: 'center',
      fadeIn: true,
      fadeOut: true,
      textSize: 0.075,
    })
    project.tracks = project.tracks.map((t) => (t.id === textTrack.id ? { ...t, clips: [titleClip] } : t))
  }

  if (audioTrack && options.music !== false) {
    // an explicit pick wins, then the tempo match, then the style's own track
    const chosen =
      options.musicId && getAsset(options.musicId)
        ? options.musicId
        : tempo
          ? ((suggestMusicFor(tempo.bpm, 1)[0] || {}).id || `music-${style.music}`)
          : `music-${style.music}`
    if (getAsset(chosen)) {
      project.tracks = project.tracks.map((t) =>
        t.id === audioTrack.id
          ? { ...t, clips: [makeClip(chosen, 0, Math.max(1, cursor), { volume: 0.7, fadeOut: true })] }
          : t,
      )
    }
  }

  const withAspect = setAspect(project, options.aspect || '9:16')
  return {
    ...withAspect,
    name: options.name || `${style.label} quick cut`,
    quick: {
      styleId: style.id,
      createdAt: Date.now(),
      sourceCount: ids.length,
      bpm: tempo ? tempo.bpm : null,
      beatSync: !!tempo,
      beatsPerShot: tempo ? style.beatsPerShot || 2 : null,
    },
  }
}

export function montageSummary(project) {
  if (!project) return { clips: 0, duration: 0 }
  const clips = project.tracks.reduce((n, t) => n + t.clips.length, 0)
  return { clips, duration: projectDuration(project) }
}
