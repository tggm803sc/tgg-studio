import { getAsset } from './assets'
import { sourceTime } from './editor'

// Per-element seek bookkeeping. Blob videos without an index (for example a
// MediaRecorder capture) can never satisfy a seek, so we (a) never queue more
// than one seek per element and (b) give up instead of piling up listeners.
const pendingSeek = new WeakMap()
// A freshly created <video> can sit at currentTime 0 with readyState 4 and still
// hand drawImage a blank frame until it has been seeked once. Remember which
// elements have produced a real frame so we can prime each of them exactly once.
const primed = new WeakSet()

const isMedia = (asset) => asset && asset.el && (asset.kind === 'video' || asset.kind === 'audio')

/**
 * Keep media elements aligned with the timeline. `speed` is applied both to
 * playbackRate and to the seek target, so slow motion and speed-ups preview
 * exactly as they export.
 */
export function syncMediaElements(project, time, playing, onReady) {
  const used = new Set()
  project.tracks.forEach((track) => {
    if (track.type === 'text') return
    track.clips.forEach((clip) => {
      const asset = getAsset(clip.assetId)
      if (!isMedia(asset)) return
      const el = asset.el
      used.add(el)
      const active =
        time >= clip.start && time < clip.start + clip.duration && clip.visible !== false && !clip.muted
      const local = Math.max(0, sourceTime(clip, time))
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1))

      if (asset.kind === 'video') {
        if (el.muted !== true) el.muted = true
        if (el.playsInline !== true) el.playsInline = true
      } else {
        el.muted = false
        el.volume = Math.max(0, Math.min(1, clip.volume == null ? 0.8 : clip.volume))
      }

      if (el.playbackRate !== speed) el.playbackRate = speed

      if (!active) {
        if (!el.paused) el.pause()
        return
      }

      if (playing) {
        if (el.paused) {
          try {
            el.currentTime = local
          } catch {
            /* not seekable yet */
          }
          const attempt = el.play()
          if (attempt && attempt.catch) attempt.catch(() => {})
        } else if (Math.abs(el.currentTime - local) > 0.32 && !el.seeking) {
          try {
            el.currentTime = local
          } catch {
            /* ignore */
          }
        }
        return
      }

      if (!el.paused) el.pause()
      if (pendingSeek.get(el) || el.seeking) return
      // A fresh video sits at currentTime 0 with no decoded frame, and seeking
      // to where it already is fires nothing — so nudge it to an epsilon to
      // force the decoder to produce frame zero (otherwise the preview stays
      // black at 00:00 until you scrub).
      const needsFrame = asset.kind === 'video' && (!primed.has(el) || el.readyState < 2)
      if (Math.abs(el.currentTime - local) <= 0.05 && !needsFrame) return
      // A MediaRecorder-style blob reports no seekable ranges until it has
      // decoded a frame, and a video with no decoded frame draws nothing (black
      // preview at 00:00). Only skip the seek when a frame is already available.
      if (el.seekable && el.seekable.length === 0 && asset.kind === 'video' && el.readyState >= 2) return

      pendingSeek.set(el, true)
      const settle = () => {
        pendingSeek.delete(el)
        primed.add(el)
        el.removeEventListener('seeked', settle)
        el.removeEventListener('error', settle)
        if (onReady) onReady()
      }
      el.addEventListener('seeked', settle)
      el.addEventListener('error', settle)
      setTimeout(() => {
        if (!pendingSeek.get(el)) return
        pendingSeek.delete(el)
        primed.add(el)
        el.removeEventListener('seeked', settle)
        el.removeEventListener('error', settle)
      }, 1500)
      try {
        el.currentTime = needsFrame ? Math.max(local, 0.04) : local
      } catch {
        settle()
      }
    })
  })

  // anything not on the timeline right now must not keep playing
  project.tracks.forEach((track) =>
    track.clips.forEach((clip) => {
      const asset = getAsset(clip.assetId)
      if (!isMedia(asset)) return
      if (!used.has(asset.el) && !asset.el.paused) asset.el.pause()
    }),
  )
}

// Back-compat alias: older call sites only dealt with video.
export const syncVideoElements = syncMediaElements

export function pauseAllVideos(project) {
  project.tracks.forEach((track) => {
    track.clips.forEach((clip) => {
      const asset = getAsset(clip.assetId)
      if (isMedia(asset) && !asset.el.paused) asset.el.pause()
    })
  })
}

export function resetVideo(asset) {
  if (!isMedia(asset)) return
  try {
    asset.el.pause()
    asset.el.currentTime = 0
  } catch {
    /* ignore */
  }
}
