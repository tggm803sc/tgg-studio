import assert from 'node:assert/strict'
import test from 'node:test'

class MemoryStorage {
  constructor(budget = 5_000_000) {
    this.budget = budget
    this.map = new Map()
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null
  }

  setItem(key, value) {
    const next = new Map(this.map)
    next.set(key, String(value))
    let used = 0
    for (const [k, v] of next) used += k.length + v.length
    if (used > this.budget) {
      const error = new Error('QuotaExceededError')
      error.name = 'QuotaExceededError'
      throw error
    }
    this.map = next
  }

  removeItem(key) {
    this.map.delete(key)
  }
}

globalThis.localStorage = new MemoryStorage()

const {
  bootProject,
  createProject,
  currentProjectId,
  deleteProjectEntry,
  duplicateProjectEntry,
  flushProject,
  listProjects,
  loadProjectById,
  saveProjectEntry,
} = await import('../src/projects.js')
const { addClip, emptyProject, findClip, makeClip } = await import('../src/editor.js')

const seeded = () => {
  const project = emptyProject('Library test')
  const track = project.tracks[0]
  return addClip(project, track.id, makeClip('salt', 0, 5))
}

test('a project can be created, listed, saved and reopened', () => {
  const project = seeded()
  const saved = saveProjectEntry(project, { duration: 5, clips: 1 })
  assert.equal(saved.status, 'saved')
  assert.equal(currentProjectId(), project.id)

  const listed = listProjects()
  assert.ok(listed.some((entry) => entry.id === project.id))
  assert.equal(listed[0].id, project.id, 'newest first')

  const reopened = loadProjectById(project.id)
  assert.equal(reopened.name, 'Library test')
  assert.equal(findClip(reopened, project.tracks[0].clips[0].id).clip.assetId, 'salt')
})

test('saving the same project twice updates instead of duplicating', () => {
  const project = seeded()
  saveProjectEntry(project)
  const edited = { ...project, name: 'Renamed cut' }
  saveProjectEntry(edited)
  const matches = listProjects().filter((entry) => entry.id === project.id)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].name, 'Renamed cut')
})

test('deleting removes the project and moves the pointer on', () => {
  const project = seeded()
  saveProjectEntry(project)
  deleteProjectEntry(project.id)
  assert.equal(loadProjectById(project.id), null)
  assert.ok(!listProjects().some((entry) => entry.id === project.id))
})

test('duplicating keeps the clips and gives the copy its own id', () => {
  const project = seeded()
  saveProjectEntry(project)
  const copy = duplicateProjectEntry(project.id)
  assert.ok(copy.id !== project.id)
  assert.equal(copy.name, 'Library test copy')
  assert.equal(copy.tracks[0].clips.length, 1)
  assert.ok(listProjects().some((entry) => entry.id === copy.id))
})

test('boot picks the current project back up after a reload', () => {
  const project = createProject('Boot me', '9:16')
  saveProjectEntry(project)
  const booted = bootProject(() => {
    throw new Error('should not need the fallback')
  })
  assert.equal(booted.id, project.id)
  assert.equal(booted.aspect, '9:16')
})

test('a wiped library falls back to the seed project', () => {
  globalThis.localStorage = new MemoryStorage()
  const booted = bootProject(() => {
    const fresh = emptyProject('Fallback')
    return fresh
  })
  assert.equal(booted.name, 'Fallback')
  assert.ok(listProjects().some((entry) => entry.id === booted.id), 'the fallback is persisted')
})

test('a pagehide flush saves the newest edit without waiting for the debounce', () => {
  const project = seeded()
  saveProjectEntry(project, { duration: 5, clips: 1 })
  const edited = {
    ...project,
    name: 'Flushed cut',
    tracks: project.tracks.map((track) =>
      track.type === 'video'
        ? { ...track, clips: [...track.clips, makeClip('city', 5, 2.5)] }
        : track,
    ),
  }
  const result = flushProject(edited)
  assert.equal(result.status, 'saved')

  const reopened = loadProjectById(project.id)
  assert.equal(reopened.name, 'Flushed cut')
  assert.equal(reopened.tracks.find((t) => t.type === 'video').clips.length, 2)
  assert.equal(listProjects().filter((entry) => entry.id === project.id).length, 1)
  assert.equal(currentProjectId(), project.id)
})
