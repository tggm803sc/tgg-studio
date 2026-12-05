import { addMediaAsset, getAsset, importKindOf } from './assets.js'
import { listMedia, putMedia, deleteMedia } from './mediaStore.js'

// Device import: probe a File into a live element, register it as an asset and
// persist its bytes so the clip still plays after a reload.

export function importKindOfFile(file) {
  const type = (file && file.type) || ''
  if (type.startsWith('video')) return 'video'
  if (type.startsWith('image')) return 'image'
  if (type.startsWith('audio')) return 'audio'
  const name = (file && file.name) || ''
  if (/\.(mp4|mov|webm|m4v|mkv)$/i.test(name)) return 'video'
  if (/\.(png|jpe?g|webp|gif|avif|heic)$/i.test(name)) return 'image'
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(name)) return 'audio'
  return ''
}

export function probeFile(file) {
  return new Promise((resolve, reject) => {
    const kind = importKindOfFile(file)
    const url = URL.createObjectURL(file)
    const name = file.name.replace(/\.[^.]+$/, '')

    if (kind === 'video') {
      const video = document.createElement('video')
      video.src = url
      video.muted = true
      video.playsInline = true
      video.preload = 'metadata'
      video.crossOrigin = 'anonymous'
      let settled = false
      let seekFallback = 0
      const timer = setTimeout(() => fail(), 15000)
      const payload = () => ({
        kind,
        name,
        el: video,
        url,
        blob: file,
        width: video.videoWidth,
        height: video.videoHeight,
        duration: Number.isFinite(video.duration) ? video.duration : 8,
      })
      function done() {
        if (settled) return
        settled = true
        clearTimeout(timer)
        clearTimeout(seekFallback)
        resolve(payload())
      }
      function fail() {
        if (settled) return
        settled = true
        clearTimeout(timer)
        clearTimeout(seekFallback)
        URL.revokeObjectURL(url)
        reject(new Error(`Could not read ${file.name}`))
      }
      video.onloadedmetadata = () => {
        try {
          video.currentTime = Math.min(0.1, (video.duration || 1) / 2)
        } catch {
          done()
          return
        }
        // Fragmented or streamed files can load metadata and never fire
        // `seeked`. Import what we have instead of hanging the whole batch.
        seekFallback = setTimeout(() => (video.videoWidth ? done() : fail()), 6000)
      }
      video.onseeked = () => done()
      video.onerror = fail
      return
    }

    if (kind === 'image') {
      const img = new Image()
      let settled = false
      const cleanup = () => {
        clearTimeout(timer)
        img.onload = null
        img.onerror = null
      }
      const fail = () => {
        if (settled) return
        settled = true
        cleanup()
        URL.revokeObjectURL(url)
        reject(new Error(`Could not read ${file.name}`))
      }
      const timer = setTimeout(fail, 15000)
      img.onload = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve({
          kind,
          name,
          el: img,
          url,
          blob: file,
          width: img.naturalWidth,
          height: img.naturalHeight,
          duration: 6,
        })
      }
      img.onerror = fail
      img.src = url
      return
    }

    if (kind === 'audio') {
      const audio = document.createElement('audio')
      let settled = false
      const cleanup = () => {
        clearTimeout(timer)
        audio.onloadedmetadata = null
        audio.onerror = null
      }
      const fail = () => {
        if (settled) return
        settled = true
        cleanup()
        URL.revokeObjectURL(url)
        reject(new Error(`Could not read ${file.name}`))
      }
      const timer = setTimeout(fail, 15000)
      audio.src = url
      audio.preload = 'metadata'
      audio.onloadedmetadata = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve({
          kind,
          name,
          el: audio,
          url,
          blob: file,
          width: 0,
          height: 0,
          duration: Number.isFinite(audio.duration) ? audio.duration : 8,
        })
      }
      audio.onerror = fail
      return
    }

    URL.revokeObjectURL(url)
    reject(new Error(`${file.name} is not an image, video or audio file`))
  })
}

/**
 * Import files, register assets and persist them.
 *
 * One unreadable file must not throw away the rest of the batch: each file is
 * probed on its own and failures are reported alongside the successes.
 */
export async function importFiles(files, options = {}) {
  const probe = options.probe || probeFile
  const usable = Array.from(files || [])
    .map((file) => ({ file, kind: importKindOfFile(file) }))
    .filter((entry) => entry.kind)

  const added = []
  const failed = []
  let unsaved = 0
  for (const { file } of usable) {
    try {
      const meta = await probe(file)
      const asset = addMediaAsset(meta)
      try {
        await putMedia({
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          type: file.type,
          width: asset.width || 0,
          height: asset.height || 0,
          duration: asset.duration,
          blob: file,
        })
      } catch (err) {
        unsaved += 1
        console.warn('[import] media could not be persisted', err && err.message)
      }
      added.push(asset)
    } catch (err) {
      failed.push({ name: file.name, message: (err && err.message) || `Could not read ${file.name}` })
    }
  }
  return { added, failed, unsaved }
}

/**
 * Reload every persisted media file into the asset registry. Asset ids are
 * stable, so clips and bin entries reconnect automatically.
 */
export async function restoreMedia() {
  const records = await listMedia()
  const restored = []
  for (const record of records) {
    if (!record || !record.id || getAsset(record.id)) continue
    const blob = record.blob
    if (!blob) continue
    const url = URL.createObjectURL(blob)
    try {
      if (record.kind === 'video') {
        const video = document.createElement('video')
        video.src = url
        video.muted = true
        video.playsInline = true
        video.preload = 'metadata'
        await new Promise((resolve) => {
          const done = () => {
            video.removeEventListener('loadeddata', done)
            video.removeEventListener('error', done)
            resolve()
          }
          if (video.readyState >= 2) return done()
          video.addEventListener('loadeddata', done)
          video.addEventListener('error', done)
          // a frame must exist before the asset is registered, otherwise the
          // first paint of a reopened project is a black frame
          if (video.readyState < 1) video.load()
          setTimeout(done, 6000)
        })
        addMediaAsset({
          id: record.id,
          kind: 'video',
          name: record.name,
          el: video,
          url,
          blob,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number.isFinite(video.duration) ? video.duration : record.duration,
        })
      } else if (record.kind === 'image') {
        const img = new Image()
        img.src = url
        await new Promise((resolve) => {
          img.onload = resolve
          img.onerror = resolve
          setTimeout(resolve, 6000)
        })
        addMediaAsset({
          id: record.id,
          kind: 'image',
          name: record.name,
          el: img,
          url,
          blob,
          width: img.naturalWidth,
          height: img.naturalHeight,
          duration: 6,
        })
      } else if (record.kind === 'audio') {
        const audio = document.createElement('audio')
        audio.src = url
        audio.preload = 'metadata'
        await new Promise((resolve) => {
          audio.onloadedmetadata = resolve
          audio.onerror = resolve
          setTimeout(resolve, 6000)
        })
        addMediaAsset({
          id: record.id,
          kind: 'audio',
          name: record.name,
          el: audio,
          url,
          blob,
          duration: Number.isFinite(audio.duration) ? audio.duration : record.duration,
        })
      } else {
        URL.revokeObjectURL(url)
        continue
      }
      restored.push(record.id)
    } catch {
      URL.revokeObjectURL(url)
    }
  }
  return restored
}

export async function forgetMedia(id) {
  await deleteMedia(id)
}

export { importKindOf }
