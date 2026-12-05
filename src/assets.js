import { drawScene } from './visuals.js'

// Asset registry: procedural scenes, vector titles, synthesized music styles,
// and media imported from the device (image / video / audio).
//
// Imported assets keep their original Blob so they can be persisted in
// IndexedDB and decoded for export.

export const SCENE_ASSETS = [
  { id: 'salt', name: 'Salt Flats', scene: 'salt', palette: ['#ffd24a', '#2a1030', '#ff5a36'] },
  { id: 'city', name: 'Downtown', scene: 'city', palette: ['#7c5cff', '#050512', '#3ee0ff'] },
  { id: 'studio', name: 'Studio 808', scene: 'studio', palette: ['#c6ff2e', '#0a1512', '#2ee6a8'] },
  { id: 'stage', name: 'Neon Room', scene: 'stage', palette: ['#ff3ea5', '#0b0614', '#4be0ff'] },
  { id: 'tape', name: 'The Vault', scene: 'tape', palette: ['#ffb26b', '#140f0a', '#ffd8a8'] },
  { id: 'aurora', name: 'Aurora', scene: 'aurora', palette: ['#58ffd0', '#050b12', '#8b7cff'] },
  { id: 'grid', name: 'Synth Grid', scene: 'grid', palette: ['#ff6b3d', '#12040f', '#ffd24a'] },
  { id: 'rain', name: 'Rain Window', scene: 'rain', palette: ['#5aa9ff', '#050a12', '#2ee6a8'] },
  { id: 'freight', name: 'Cargo Hall', scene: 'freight', palette: ['#ffc44a', '#0b0d0c', '#7cff9e'] },
  { id: 'orbit', name: 'Orbit', scene: 'orbit', palette: ['#b48cff', '#06060f', '#c6ff2e'] },
]

export const MUSIC_STYLES = [
  { style: 'phonk', name: 'V8 Idle', bpm: 84, mood: 'phonk' },
  { style: 'trap', name: 'Midnight Freight', bpm: 140, mood: 'trap' },
  { style: 'rnb', name: 'Studio 808', bpm: 92, mood: 'rnb' },
  { style: 'lofi', name: 'Tape Hiss', bpm: 76, mood: 'lofi' },
  { style: 'house', name: 'Neon Room', bpm: 124, mood: 'house' },
  { style: 'cinematic', name: 'Skyline Score', bpm: 100, mood: 'cinematic' },
]

const registry = {}

SCENE_ASSETS.forEach((s) => {
  registry[s.id] = {
    id: s.id,
    kind: 'scene',
    name: s.name,
    duration: 12,
    scene: s.scene,
    palette: s.palette,
    swatch: s.palette,
  }
})

registry.title = {
  id: 'title',
  kind: 'title',
  name: 'Title card',
  duration: 4,
  variant: 'center',
  layout: 'center',
  swatch: ['#c6ff2e', '#0b100e', '#f2f5ef'],
}

registry.lower = {
  id: 'lower',
  kind: 'title',
  name: 'Lower third',
  duration: 4,
  variant: 'lower',
  layout: 'lower',
  swatch: ['#2ee6a8', '#0b100e', '#f2f5ef'],
}

registry.caption = {
  id: 'caption',
  kind: 'title',
  name: 'Caption',
  duration: 3,
  variant: 'caption',
  layout: 'caption',
  swatch: ['#3ee0ff', '#0b100e', '#f2f5ef'],
}

MUSIC_STYLES.forEach((m) => {
  registry[`music-${m.style}`] = {
    id: `music-${m.style}`,
    kind: 'music',
    name: m.name,
    duration: 16,
    style: m.style,
    bpm: m.bpm,
    swatch: ['#c6ff2e', '#0b100e', '#2ee6a8'],
  }
})

export function getAsset(id) {
  return registry[id]
}

export function hasAsset(id) {
  return !!registry[id]
}

export function sceneAssets() {
  return SCENE_ASSETS.map((s) => registry[s.id])
}

export function titleAssets() {
  return [registry.title, registry.lower, registry.caption]
}

export function musicAssets() {
  return MUSIC_STYLES.map((m) => registry[`music-${m.style}`])
}

export function mediaAssets() {
  return Object.values(registry).filter((a) => a.kind === 'image' || a.kind === 'video' || a.kind === 'audio')
}

export function importedAssets() {
  return mediaAssets()
}

let mediaSeq = 0

export function addMediaAsset({ id, kind, name, el, url, width, height, duration, blob }) {
  const assetId = id || `media-${Date.now().toString(36)}-${mediaSeq++}`
  registry[assetId] = {
    id: assetId,
    kind,
    name,
    el,
    url,
    blob,
    width,
    height,
    duration: kind === 'video' || kind === 'audio' ? Math.max(0.4, duration || el?.duration || 8) : 6,
    swatch: ['#3ee0ff', '#0b100e', '#c6ff2e'],
  }
  return registry[assetId]
}

/**
 * Attach a tempo/beat analysis to an asset. Kept on the registry entry (not in
 * the project) so every clip of that audio shares one grid.
 */
export function setAssetBeats(id, analysis) {
  const asset = registry[id]
  if (!asset || !analysis) return null
  asset.bpm = Number(analysis.bpm) || 0
  asset.beats = Array.isArray(analysis.beats) ? analysis.beats : []
  asset.beatConfidence = Number(analysis.confidence) || 0
  asset.beatSource = analysis.synthetic ? 'tempo' : analysis.cached ? 'cached' : 'analysis'
  return asset
}

export function removeMediaAsset(id) {
  const asset = registry[id]
  if (asset && asset.url) URL.revokeObjectURL(asset.url)
  delete registry[id]
}

export function clearMediaAssets() {
  mediaAssets().forEach((asset) => removeMediaAsset(asset.id))
}

/**
 * Clips whose media disappeared are kept (and drawn as a placeholder) rather
 * than silently deleted — losing a cut because a file failed to reload is worse
 * than seeing one flagged clip.
 */
export function missingMediaClips(project) {
  const out = []
  project.tracks.forEach((track) =>
    track.clips.forEach((clip) => {
      if (!registry[clip.assetId]) out.push(clip)
    }),
  )
  return out
}

export function dropMissingMedia(project) {
  const valid = (clip) => !!registry[clip.assetId]
  return {
    ...project,
    tracks: project.tracks.map((track) => ({ ...track, clips: track.clips.filter(valid) })),
  }
}

function drawCover(ctx, el, w, h) {
  const iw = el.videoWidth || el.naturalWidth || el.width || 16
  const ih = el.videoHeight || el.naturalHeight || el.height || 9
  const scale = Math.max(w / iw, h / ih)
  const dw = iw * scale
  const dh = ih * scale
  ctx.drawImage(el, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

function wrapLines(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/)
  const lines = []
  let line = ''
  words.forEach((word) => {
    const attempt = line ? `${line} ${word}` : word
    if (ctx.measureText(attempt).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else {
      line = attempt
    }
  })
  if (line) lines.push(line)
  return lines.slice(0, 3)
}

export function drawTitle(ctx, clip, w, h) {
  const layout = clip.layout || (clip.variant === 'lower' ? 'lower' : clip.variant === 'caption' ? 'caption' : 'center')
  const raw = clip.text || (layout === 'caption' ? 'Caption text' : 'TITLE')
  const text = clip.uppercase === false || layout === 'caption' ? raw : raw.toUpperCase()
  const size = Math.max(12, w * (clip.textSize || (layout === 'caption' ? 0.045 : 0.085)))
  const accent = clip.accent || '#c6ff2e'
  const color = clip.textColor || '#f6f8f2'
  const x = clip.align === 'left' ? w * 0.08 : clip.align === 'right' ? w * 0.92 : w / 2
  const y = layout === 'lower' ? h * 0.76 : layout === 'top' ? h * 0.2 : layout === 'caption' ? h * 0.84 : h * 0.5

  ctx.save()
  ctx.textAlign = clip.align === 'left' ? 'left' : clip.align === 'right' ? 'right' : 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 ${size}px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif`
  try {
    ctx.letterSpacing = layout === 'caption' ? '0px' : `${Math.round(size * 0.09)}px`
  } catch {
    /* older canvas: no tracking */
  }

  if (layout === 'caption') {
    const maxWidth = w * 0.86
    const lines = wrapLines(ctx, text, maxWidth)
    const lineH = size * 1.28
    const boxH = lineH * lines.length + size * 0.5
    const boxW = Math.min(maxWidth, Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 0.7)
    const boxX = clip.align === 'left' ? w * 0.06 : x - boxW / 2
    ctx.save()
    ctx.globalAlpha = 0.62
    ctx.fillStyle = '#04060a'
    const top = y - boxH / 2
    const r = size * 0.35
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(boxX, top, boxW, boxH, r)
    else ctx.rect(boxX, top, boxW, boxH)
    ctx.fill()
    ctx.restore()
    ctx.fillStyle = color
    lines.forEach((line, i) => {
      const ly = top + size * 0.25 + lineH * (i + 0.5)
      const lx = clip.align === 'left' ? boxX + size * 0.35 : clip.align === 'right' ? boxX + boxW - size * 0.35 : x
      ctx.fillText(line, lx, ly)
    })
    ctx.restore()
    return
  }

  if (clip.shadow !== false) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)'
    ctx.shadowBlur = size * 0.4
    ctx.shadowOffsetY = size * 0.06
  }
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
  ctx.shadowColor = 'transparent'

  const barW = Math.min(w * 0.14, size * 2.2)
  ctx.fillStyle = accent
  const barX = clip.align === 'left' ? x : x - barW / 2
  ctx.fillRect(barX, y + size * 0.66, barW, Math.max(2, size * 0.055))

  if (clip.subtitle) {
    ctx.font = `500 ${Math.round(size * 0.26)}px ui-monospace, Menlo, monospace`
    ctx.fillStyle = 'rgba(242,245,239,0.8)'
    try {
      ctx.letterSpacing = `${Math.round(size * 0.06)}px`
    } catch {
      /* noop */
    }
    ctx.fillText(clip.subtitle.toUpperCase(), x, y + size * 1.1)
  }
  ctx.restore()
}

function drawMissing(ctx, w, h) {
  ctx.save()
  ctx.fillStyle = '#141a20'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#3a4753'
  ctx.setLineDash([8, 8])
  ctx.lineWidth = Math.max(2, w * 0.006)
  ctx.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88)
  ctx.fillStyle = '#7d8b9a'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `600 ${Math.max(11, w * 0.035)}px ui-monospace, monospace`
  ctx.fillText('MISSING MEDIA', w / 2, h / 2)
  ctx.restore()
}

export function drawAsset(ctx, asset, localTime, w, h, clip) {
  if (!asset) {
    drawMissing(ctx, w, h)
    return
  }
  switch (asset.kind) {
    case 'scene':
      drawScene(ctx, asset.scene, localTime, asset.palette, w, h)
      break
    case 'image':
      if (asset.el) drawCover(ctx, asset.el, w, h)
      else drawMissing(ctx, w, h)
      break
    case 'video':
      // a video can report readyState 0 while it is still decoding
      if (asset.el && asset.el.readyState >= 2) drawCover(ctx, asset.el, w, h)
      else if (asset.el && asset.el.videoWidth) drawCover(ctx, asset.el, w, h)
      break
    case 'title':
      drawTitle(ctx, clip || {}, w, h)
      break
    case 'audio':
      drawMissing(ctx, w, h)
      break
    default:
      drawMissing(ctx, w, h)
  }
}

export function assetLabel(clip) {
  const asset = registry[clip.assetId]
  if (!asset) return 'Missing media'
  if (asset.kind === 'title') return clip.text ? `“${clip.text}”` : asset.name
  return asset.name
}

export function assetDuration(id) {
  const asset = registry[id]
  return asset ? asset.duration : 0
}

export function importKindOf(id) {
  const asset = registry[id]
  return asset ? asset.kind : ''
}
