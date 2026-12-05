// Project library: many projects, each stored by id in localStorage, with a
// thumbnail, plus a pointer to the project the editor is currently working on.
// Media blobs live in IndexedDB (see mediaStore.js); everything here is JSON.

import { normalizeProject, emptyProject, projectDuration } from './editor.js'

const LIB_KEY = 'tgg-cut:projects:v1'
const CUR_KEY = 'tgg-cut:current:v1'
const LEGACY_KEY = 'tgg-studio:project:v1'

export const MAX_THUMB_BYTES = 60_000

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

/** Every stored project, newest first. */
export function listProjects() {
  const stored = read(LIB_KEY, [])
  if (!Array.isArray(stored)) return []
  return stored
    .filter((entry) => entry && entry.id)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function persistLibrary(entries) {
  if (write(LIB_KEY, JSON.stringify(entries))) return 'saved'
  // Thumbnails are the only disposable part: drop them and retry once.
  const stripped = entries.map((e) => ({ ...e, thumb: null }))
  if (write(LIB_KEY, JSON.stringify(stripped))) return 'without-thumbnails'
  return 'failed'
}

/** Insert or update a project in the library. */
export function saveProjectEntry(project, extra = {}) {
  if (!project || !project.id) return { status: 'failed' }
  const entries = listProjects().filter((e) => e.id !== project.id)
  const previous = listProjects().find((e) => e.id === project.id)
  const entry = {
    id: project.id,
    name: project.name || 'Untitled cut',
    aspect: project.aspect || '16:9',
    fps: project.fps || 30,
    duration: extra.duration || 0,
    clips: extra.clips || 0,
    thumb: extra.thumb || previous?.thumb || null,
    updatedAt: Date.now(),
    createdAt: previous?.createdAt || project.createdAt || Date.now(),
    project: { ...project, updatedAt: Date.now() },
  }
  const status = persistLibrary([entry, ...entries].slice(0, 40))
  write(CUR_KEY, project.id)
  return { status, entry }
}

/**
 * Immediate save used when the page is going away. The editor debounces its
 * library writes, so `pagehide` (reload or closed tab) must flush synchronously
 * or the last edit is lost.
 */
export function flushProject(project) {
  if (!project || !project.id) return { status: 'failed' }
  const result = saveProjectEntry(project, {
    duration: projectDuration(project),
    clips: project.tracks.reduce((n, t) => n + t.clips.length, 0),
  })
  setCurrentProjectId(project.id)
  return result
}

export function loadProjectById(id) {
  const entry = listProjects().find((e) => e.id === id)
  if (!entry) return null
  return normalizeProject(entry.project)
}

export function deleteProjectEntry(id) {
  const entries = listProjects().filter((e) => e.id !== id)
  persistLibrary(entries)
  if (currentProjectId() === id) {
    write(CUR_KEY, entries[0] ? entries[0].id : '')
  }
  return entries
}

export function duplicateProjectEntry(id) {
  const source = listProjects().find((e) => e.id === id)
  if (!source) return null
  const copy = normalizeProject({
    ...source.project,
    id: `proj-${Date.now().toString(36)}`,
    name: `${source.name} copy`,
    createdAt: Date.now(),
  })
  saveProjectEntry(copy, { duration: source.duration, clips: source.clips, thumb: source.thumb })
  return copy
}

export function renameProject(id, name) {
  const entries = listProjects().map((e) => (e.id === id ? { ...e, name } : e))
  persistLibrary(entries)
}

export function currentProjectId() {
  try {
    return localStorage.getItem(CUR_KEY) || ''
  } catch {
    return ''
  }
}

export function setCurrentProjectId(id) {
  try {
    localStorage.setItem(CUR_KEY, id || '')
  } catch {
    /* ignore */
  }
}

export function createProject(name = 'Untitled cut', aspect = '16:9') {
  const project = emptyProject(name)
  return aspect === '16:9' ? project : setAspectFrom(project, aspect)
}

function setAspectFrom(project, aspect) {
  const table = {
    '16:9': [1920, 1080],
    '9:16': [1080, 1920],
    '1:1': [1080, 1080],
    '4:5': [1080, 1350],
  }
  const [width, height] = table[aspect] || table['16:9']
  return { ...project, aspect: table[aspect] ? aspect : '16:9', width, height }
}

/**
 * First run (or a wiped library): seed from whatever the previous single-project
 * version stored, otherwise start from the demo cut.
 */
export function bootProject(fallbackProject) {
  const entries = listProjects()
  if (entries.length) {
    const current = loadProjectById(currentProjectId()) || normalizeProject(entries[0].project)
    if (current) return current
  }
  const legacy = read(LEGACY_KEY, null)
  const project = legacy && Array.isArray(legacy.tracks) ? normalizeProject(legacy) : normalizeProject(fallbackProject())
  saveProjectEntry(project)
  return project
}

/** Small JPEG poster for the project list. */
export function thumbFromCanvas(canvas) {
  if (!canvas || !canvas.width) return null
  try {
    const out = document.createElement('canvas')
    out.width = 240
    out.height = 135
    const ctx = out.getContext('2d')
    ctx.fillStyle = '#04060a'
    ctx.fillRect(0, 0, out.width, out.height)
    const scale = Math.min(out.width / canvas.width, out.height / canvas.height)
    const dw = canvas.width * scale
    const dh = canvas.height * scale
    ctx.drawImage(canvas, (out.width - dw) / 2, (out.height - dh) / 2, dw, dh)
    const data = out.toDataURL('image/jpeg', 0.6)
    return data.length > MAX_THUMB_BYTES ? null : data
  } catch {
    return null
  }
}
