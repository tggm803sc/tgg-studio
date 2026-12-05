import { drawAsset } from './assets'
import { sourceTime } from './editor'
import { transitionState } from './transitions'

export const FILTERS = {
  none: { label: 'None', css: 'none' },
  warm: { label: 'Warm', css: 'sepia(0.26) saturate(1.25) contrast(1.04)' },
  cool: { label: 'Cool', css: 'hue-rotate(-16deg) saturate(1.12) brightness(1.02)' },
  noir: { label: 'Noir', css: 'grayscale(1) contrast(1.18)' },
  punch: { label: 'Punch', css: 'contrast(1.22) saturate(1.35)' },
  dream: { label: 'Dream', css: 'blur(1.1px) saturate(1.2) brightness(1.06)' },
  film: { label: 'Film', css: 'contrast(1.09) saturate(0.92) sepia(0.12) brightness(0.98)' },
  retro: { label: 'Retro', css: 'sepia(0.34) saturate(1.15) contrast(1.06) hue-rotate(-8deg)' },
  vivid: { label: 'Vivid', css: 'saturate(1.55) contrast(1.08)' },
  mono: { label: 'Mono', css: 'grayscale(1) contrast(1.05) brightness(1.04)' },
}

export const FADE = 0.45

let lookup = null

export function setAssetLookup(fn) {
  lookup = fn
}

function assetOf(id) {
  return lookup ? lookup(id) : null
}

const clamp01 = (v) => Math.max(0, Math.min(1, v))

/**
 * Composite one clip. Applies the incoming transition, clip fades, opacity,
 * the colour grade and an optional ken-burns push on stills.
 */
function drawClip(ctx, clip, time, w, h) {
  const asset = assetOf(clip.assetId)
  const local = sourceTime(clip, time)
  const { type, p } = transitionState(clip, time)

  let alpha = clip.opacity == null ? 1 : clip.opacity
  if (clip.fadeIn) alpha *= Math.min(1, (time - clip.start) / FADE)
  if (clip.fadeOut) alpha *= Math.min(1, (clip.start + clip.duration - time) / FADE)
  if (alpha <= 0.001) return

  ctx.save()
  ctx.globalAlpha = clamp01(alpha)
  ctx.filter = (FILTERS[clip.filter] || FILTERS.none).css

  if (type === 'fade') {
    ctx.globalAlpha = clamp01(ctx.globalAlpha * p)
  } else if (type === 'slide') {
    ctx.translate((1 - p) * w * 0.3, 0)
    ctx.globalAlpha = clamp01(ctx.globalAlpha * Math.min(1, p * 1.6))
  } else if (type === 'whip') {
    ctx.translate((1 - p) * w * 0.6, 0)
    ctx.globalAlpha = clamp01(ctx.globalAlpha * p)
    ctx.filter = `${(FILTERS[clip.filter] || FILTERS.none).css === 'none' ? '' : (FILTERS[clip.filter] || FILTERS.none).css + ' '}blur(${((1 - p) * 7).toFixed(2)}px)`
  } else if (type === 'zoom') {
    const scale = 0.84 + 0.16 * p
    ctx.translate(w / 2, h / 2)
    ctx.scale(scale, scale)
    ctx.translate(-w / 2, -h / 2)
    ctx.globalAlpha = clamp01(ctx.globalAlpha * Math.min(1, p * 1.8))
  } else if (type === 'wipe') {
    ctx.beginPath()
    ctx.rect(0, 0, w * p, h)
    ctx.clip()
  }

  if (clip.kenBurns && (asset?.kind === 'image' || asset?.kind === 'scene')) {
    const k = 1 + 0.07 * clamp01((time - clip.start) / Math.max(0.1, clip.duration))
    ctx.translate(w / 2, h / 2)
    ctx.scale(k, k)
    ctx.translate(-w / 2, -h / 2)
  }

  drawAsset(ctx, asset, local, w, h, clip)
  ctx.restore()
}

/**
 * Composite the whole timeline at `time` into a 2D context. Video layers are
 * drawn first, then overlays and text on top, so titling always reads.
 */
export function drawProjectFrame(ctx, project, time, w, h) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = '#04060a'
  ctx.fillRect(0, 0, w, h)

  const videoTracks = project.tracks.filter((t) => t.type === 'video')
  const overlayTracks = project.tracks.filter((t) => t.type === 'text')

  videoTracks.forEach((track) => {
    track.clips.forEach((clip) => {
      if (clip.visible === false) return
      if (time < clip.start || time >= clip.start + clip.duration) return
      drawClip(ctx, clip, time, w, h)
    })
  })

  overlayTracks.forEach((track) => {
    if (track.hidden) return
    track.clips.forEach((clip) => {
      if (clip.visible === false) return
      if (time < clip.start || time >= clip.start + clip.duration) return
      drawClip(ctx, clip, time, w, h)
    })
  })

  ctx.restore()
}

/** Draw one asset into a thumbnail-sized canvas (bin + timeline chips). */
export function drawThumb(asset, clip, w, h, at = 0.6) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0a0e13'
  ctx.fillRect(0, 0, w, h)
  drawAsset(ctx, asset, at, w, h, clip || {})
  return canvas
}
