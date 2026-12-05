import { drawProjectFrame } from './render'
import { pauseAllVideos, syncMediaElements } from './media'
import { projectDuration, sourceTime } from './editor'
import { getAsset } from './assets'
import { scheduleSpan } from './audio'
import { blobHasAudio, containerOf, finalizeRecording, safeFilename } from './exportFile.js'

// Container preference: MP4 (H.264/AAC) plays everywhere including Android
// galleries; WebM is the reliable fallback everywhere else.
const CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
]

let cachedMime

/**
 * Choose a container that this browser will actually record.
 *
 * `MediaRecorder.isTypeSupported()` lies in Chrome: it reports H.264 MP4 as
 * supported and then the constructor throws "not supported". The only honest
 * test is to construct a throwaway recorder on a real canvas stream, so that is
 * what we do — once, then cache it.
 */
export function pickMimeType() {
  if (cachedMime !== undefined) return cachedMime
  if (typeof MediaRecorder === 'undefined' || typeof document === 'undefined') return ''
  let probe = null
  let stream = null
  try {
    probe = document.createElement('canvas')
    probe.width = 16
    probe.height = 16
    stream = probe.captureStream(1)
    for (const mime of CANDIDATES) {
      try {
        const recorder = new MediaRecorder(stream, { mimeType: mime })
        // constructing is the whole test; never start it
        recorder.ondataavailable = null
        cachedMime = mime
        return cachedMime
      } catch {
        /* try the next container */
      }
    }
  } catch {
    /* captureStream unavailable: fall through */
  } finally {
    if (stream) stream.getTracks().forEach((t) => t.stop())
  }
  cachedMime = ''
  return cachedMime
}

/** Build a recorder with the first container that really works. */
function createRecorder(stream, options) {
  const preferred = options.mimeType || ''
  const order = preferred ? [preferred, ...CANDIDATES.filter((m) => m !== preferred)] : CANDIDATES
  let lastError = null
  for (const mime of order) {
    try {
      const recorder = new MediaRecorder(stream, { ...options, mimeType: mime })
      return { recorder, mimeType: mime }
    } catch (err) {
      lastError = err
    }
  }
  try {
    const recorder = new MediaRecorder(stream, options)
    return { recorder, mimeType: recorder.mimeType || 'video/webm' }
  } catch (err) {
    throw lastError || err
  }
}

export function canExport() {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    !!HTMLCanvasElement.prototype.captureStream
  )
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const bufferCache = new Map()

async function decodeAudio(ac, asset) {
  if (bufferCache.has(asset.id)) return bufferCache.get(asset.id)
  const blob = asset.blob
  if (!blob) throw new Error('no source audio')
  const data = await blob.arrayBuffer()
  const buffer = await ac.decodeAudioData(data.slice(0))
  bufferCache.set(asset.id, buffer)
  return buffer
}

/**
 * Mix the audio tracks into `destination`.
 * - procedural music styles are scheduled from the synth
 * - imported audio files are decoded once and scheduled with clip speed/volume
 */
async function buildSoundtrack(project, ac, destination) {
  let sources = 0
  const audioTracks = project.tracks.filter((t) => t.type === 'audio')
  for (const track of audioTracks) {
    for (const clip of track.clips) {
      if (clip.muted) continue
      const asset = getAsset(clip.assetId)
      if (!asset) continue
      const when = ac.currentTime + 0.1 + clip.start
      const gainValue = clip.volume == null ? 0.8 : clip.volume
      if (asset.kind === 'music') {
        scheduleSpan(ac, destination, { style: asset.style, bpm: asset.bpm }, when, clip.duration, gainValue)
        sources += 1
        continue
      }
      if (asset.kind === 'audio' && asset.blob) {
        try {
          const buffer = await decodeAudio(ac, asset)
          const src = ac.createBufferSource()
          src.buffer = buffer
          src.playbackRate.value = Math.max(0.25, Math.min(4, clip.speed || 1))
          const gain = ac.createGain()
          gain.gain.value = gainValue
          if (clip.fadeOut) {
            const end = when + clip.duration
            gain.gain.setValueAtTime(gainValue, Math.max(when, end - 0.5))
            gain.gain.linearRampToValueAtTime(0.0001, end)
          }
          src.connect(gain)
          gain.connect(destination)
          const offset = Math.max(0, Math.min(clip.inPoint || 0, Math.max(0, buffer.duration - 0.05)))
          const span = Math.min(
            Math.max(0.05, clip.duration * (clip.speed || 1)),
            Math.max(0.05, buffer.duration - offset),
          )
          src.start(when, offset, span)
          sources += 1
        } catch (err) {
          console.warn('[export] could not decode', asset.name, err && err.message)
        }
      }
    }
  }
  return sources
}

/**
 * Record the timeline to a real video file.
 *
 * The compositor draws every frame at the export frame rate onto a canvas; the
 * canvas stream (plus the mixed audio graph) is captured with MediaRecorder.
 * Capture is wall-clock, so a 30s cut takes about 30s to record.
 */
export async function exportProject(project, options = {}) {
  const fps = options.fps || project.fps || 30
  const bitrate = options.bitrate || 8_000_000
  const withAudio = options.audio !== false
  const onProgress = options.onProgress || (() => {})
  const isCancelled = options.isCancelled || (() => false)

  if (!canExport()) throw new Error('This browser cannot record a canvas')

  const duration = Math.max(0.5, projectDuration(project))
  const canvas = document.createElement('canvas')
  canvas.width = project.width
  canvas.height = project.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is unavailable')

  const stream = canvas.captureStream(fps)

  let audioCtx = null
  let audioIncluded = false
  if (withAudio) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (Ctx) {
      audioCtx = new Ctx()
      if (audioCtx.state !== 'running') {
        try {
          await audioCtx.resume()
        } catch {
          /* checked below */
        }
      }
      // A suspended context emits no audio frames, which stalls the muxer and
      // yields an empty recording. Only attach audio when it is really running.
      if (audioCtx.state === 'running') {
        const destination = audioCtx.createMediaStreamDestination()
        const sources = await buildSoundtrack(project, audioCtx, destination)
        const audioTrack = destination.stream.getAudioTracks()[0]
        if (audioTrack && sources > 0) {
          stream.addTrack(audioTrack)
          audioIncluded = true
        }
      }
    }
  }

  const created = createRecorder(stream, {
    videoBitsPerSecond: bitrate,
    audioBitsPerSecond: 128_000,
    ...(options.mimeType ? { mimeType: options.mimeType } : {}),
  })
  const recorder = created.recorder
  const mimeType = created.mimeType
  const chunks = []
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data)
  }
  const stopped = new Promise((resolve) => {
    recorder.onstop = resolve
  })
  recorder.onerror = (event) => {
    console.warn('[export] recorder error', event && event.error && event.error.name)
  }

  drawProjectFrame(ctx, project, 0, canvas.width, canvas.height)
  recorder.start(250)

  const frames = Math.max(1, Math.round(duration * fps))
  const frameMs = 1000 / fps
  const startedAt = performance.now()

  // never let a stuck decoder keep the recorder alive forever
  const watchdog = setTimeout(() => {
    try {
      if (recorder.state !== 'inactive') recorder.stop()
    } catch {
      /* already stopped */
    }
  }, duration * 1000 + 25000)

  for (let i = 0; i < frames; i += 1) {
    if (isCancelled()) break
    const t = i / fps
    try {
      syncMediaElements(project, t, true)
    } catch {
      /* drawing continues with the last decoded frame */
    }
    drawProjectFrame(ctx, project, t, canvas.width, canvas.height)
    onProgress(Math.min(0.99, (i + 1) / frames))
    const target = startedAt + (i + 1) * frameMs
    const wait = target - performance.now()
    if (wait > 0) await sleep(wait)
    else await sleep(0)
  }

  onProgress(1)
  await sleep(260)
  clearTimeout(watchdog)
  if (recorder.state !== 'inactive') recorder.stop()
  pauseAllVideos(project)
  await stopped
  stream.getTracks().forEach((t) => t.stop())
  if (audioCtx) {
    try {
      await audioCtx.close()
    } catch {
      /* already closed */
    }
  }

  const blob = new Blob(chunks, { type: mimeType || 'video/webm' })

  // A track added to the stream is not proof of sound: Chrome's MP4 recorder
  // accepts the audio track and then muxes a video-only file. Ask the container
  // whether audio really made it, so the editor can warn instead of handing back
  // a silent export labelled as having a soundtrack.
  let audioPresent = audioIncluded
  if (audioIncluded) {
    try {
      audioPresent = blobHasAudio(new Uint8Array(await blob.arrayBuffer()), mimeType || 'video/webm')
    } catch {
      audioPresent = false
    }
  }

  // Some browsers stall the muxer when a silent audio track is attached. Rather
  // than hand back an empty file, re-record without audio and say so.
  if (blob.size === 0 && audioIncluded && !options._audioRetry) {
    return exportProject(project, {
      ...options,
      audio: false,
      audioRequested: true,
      _audioRetry: true,
    })
  }

  console.info('[export] done', {
    chunks: chunks.length,
    size: blob.size,
    frames,
    duration,
    mimeType: mimeType || 'video/webm',
    audio: audioPresent,
    audioDroppedByMuxer: audioIncluded && !audioPresent,
    recorded: Math.round((performance.now() - startedAt) / 1000),
  })

  return finalizeRecording({
    blob,
    mimeType: mimeType || 'video/webm',
    duration,
    fps,
    width: canvas.width,
    height: canvas.height,
    audioIncluded: audioPresent,
    audioRequested: options.audioRequested || withAudio,
  })
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** Frame under the playhead, used for project thumbnails and poster stills. */
export function grabFrame(project, time, maxWidth = 640) {
  const ratio = project.width / project.height
  const width = Math.min(maxWidth, project.width)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round(width / ratio)
  const ctx = canvas.getContext('2d')
  drawProjectFrame(ctx, project, time, canvas.width, canvas.height)
  return canvas
}

export { containerOf, safeFilename, sourceTime }
