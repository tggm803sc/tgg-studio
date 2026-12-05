// Imported media persistence. Blobs are far too big for localStorage, so the
// bytes live in IndexedDB and the bin index (name, kind, duration, size) lives
// alongside them. Project clips reference the same asset id, so reopening a
// project restores its media too.

const DB_NAME = 'tgg-cut-media'
const DB_VERSION = 1
const STORE = 'files'

let dbPromise = null

/**
 * Reject instead of waiting forever. `indexedDB.open` fires `blocked` and then
 * simply never settles while another tab holds an older connection, which used
 * to leave an import spinning on "Reading…" with no way out.
 */
export function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export const MEDIA_OPEN_TIMEOUT = 6000

export function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'))
  if (dbPromise) return dbPromise
  let settled = false
  const opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => {
      settled = true
      resolve(request.result)
    }
    request.onerror = () => {
      settled = true
      reject(request.error || new Error('Could not open media store'))
    }
  })
  dbPromise = withTimeout(
    opening,
    MEDIA_OPEN_TIMEOUT,
    'Media storage is blocked by another tab — close the other editor tab and import again',
  )
  // A timed-out or failed open must not be cached, or every later import fails.
  dbPromise.catch(() => {
    dbPromise = null
    if (settled) return
    try {
      opening.then((db) => db && db.close())
    } catch {
      /* the request never opened */
    }
  })
  return dbPromise
}

function tx(mode) {
  return openDb().then((db) => db.transaction(STORE, mode).objectStore(STORE))
}

function asPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Store the original file bytes plus the metadata the bin needs. */
export async function putMedia(record) {
  const store = await tx('readwrite')
  const blob = record.blob instanceof Blob ? record.blob : record.file instanceof Blob ? record.file : null
  await asPromise(store.put({ ...record, blob }))
  return record.id
}

export async function getMedia(id) {
  try {
    const store = await tx('readonly')
    return await asPromise(store.get(id))
  } catch {
    return null
  }
}

export async function listMedia() {
  try {
    const store = await tx('readonly')
    const all = await asPromise(store.getAll())
    return Array.isArray(all) ? all : []
  } catch {
    return []
  }
}

export async function deleteMedia(id) {
  try {
    const store = await tx('readwrite')
    await asPromise(store.delete(id))
    return true
  } catch {
    return false
  }
}

export async function clearMedia() {
  try {
    const store = await tx('readwrite')
    await asPromise(store.clear())
    return true
  } catch {
    return false
  }
}

export function mediaStoreAvailable() {
  return typeof indexedDB !== 'undefined'
}
