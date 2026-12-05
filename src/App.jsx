import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import MediaBin from './components/MediaBin'
import Preview from './components/Preview'
import Timeline from './components/Timeline'
import Inspector from './components/Inspector'
import ExportDialog from './components/ExportDialog'
import Feed from './components/Feed'
import ProjectDialog from './components/ProjectDialog'
import QuickEditDialog from './components/QuickEditDialog'
import PublishDialog from './components/PublishDialog'
import { engine } from './audio'
import { pauseAllVideos, syncMediaElements } from './media'
import { loadSettings, saveSettings, loadPublished, savePublished } from './storage'
import { getAsset, hasAsset } from './assets'
import { setAssetLookup } from './render'
import { restoreMedia } from './importer'
import { analysePendingAudio } from './analyze'
import {
  addClip,
  arrangeTrack,
  duplicateClip,
  emptyProject,
  findClip,
  formatTime,
  historyReducer,
  joinClips,
  makeClip,
  moveClip,
  projectDuration,
  removeClip,
  setAspect,
  setSpeed,
  shiftClipOrder,
  splitClip,
  trimClip,
  updateClip,
} from './editor'
import {
  bootProject,
  createProject,
  deleteProjectEntry,
  flushProject,
  duplicateProjectEntry,
  loadProjectById,
  saveProjectEntry,
  setCurrentProjectId,
  thumbFromCanvas,
  renameProject,
} from './projects'
import { planMontage } from './quickEdit'
import {
  MuteIcon,
  RedoIcon,
  UndoIcon,
  VolumeIcon,
  FilmIcon,
  SplitIcon,
  TrashIcon,
  ShareIcon,
  SparkIcon,
  UploadIcon,
  GridIcon,
  PlusIcon,
} from './components/Icons'

setAssetLookup(getAsset)

const ZOOM_STEPS = [16, 22, 30, 40, 54, 72, 96, 128, 170, 220, 300]

const NAV = [
  { id: 'media', label: 'Media', Icon: UploadIcon },
  { id: 'cut', label: 'Cut', Icon: FilmIcon },
  { id: 'timeline', label: 'Timeline', Icon: GridIcon },
  { id: 'edit', label: 'Edit', Icon: SparkIcon },
  { id: 'feed', label: 'Feed', Icon: ShareIcon },
]

const TRACK_FOR_KIND = { audio: 'audio', title: 'text', video: 'video', image: 'video', scene: 'video', music: 'audio' }

function trackEnd(track) {
  return track.clips.reduce((end, c) => Math.max(end, c.start + c.duration), 0)
}

export default function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({
    past: [],
    present: bootProject(emptyProject),
    future: [],
    pending: null,
  }))
  const project = history.present

  const [selectedId, setSelectedId] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [pxPerSec, setPxPerSec] = useState(80)
  const [settings, setSettings] = useState(loadSettings)
  const [mediaVersion, setMediaVersion] = useState(0)
  const [exportOpen, setExportOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [view, setView] = useState('studio')
  const [tab, setTab] = useState('cut')
  const [feed, setFeed] = useState(loadPublished)
  const [poster, setPoster] = useState('')
  const [toast, setToast] = useState(null)
  const [muted, setMuted] = useState(false)
  const [saveState, setSaveState] = useState('idle')
  const [beatVersion, setBeatVersion] = useState(0)

  const timeRef = useRef(0)
  const projectRef = useRef(project)
  projectRef.current = project
  const playingRef = useRef(playing)
  playingRef.current = playing
  const zoomRef = useRef(pxPerSec)
  zoomRef.current = pxPerSec
  const drawRef = useRef(null)
  const stageCanvasRef = useRef(null)
  const playheadRef = useRef(null)
  const toastTimer = useRef(null)
  const saveTimer = useRef(null)
  const thumbAt = useRef(0)

  const duration = projectDuration(project)
  const selection = useMemo(() => (selectedId ? findClip(project, selectedId) : null), [project, selectedId])

  const showToast = useCallback((message) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2400)
  }, [])

  const paint = useCallback((t) => {
    syncMediaElements(projectRef.current, t, playingRef.current, () => {
      if (drawRef.current) drawRef.current(timeRef.current)
    })
    if (drawRef.current) drawRef.current(t)
    if (playheadRef.current) {
      playheadRef.current.style.transform = `translateX(${t * zoomRef.current}px)`
    }
  }, [])

  const seek = useCallback(
    (t) => {
      const clamped = Math.max(0, Math.min(t, Math.max(projectDuration(projectRef.current), 0.1)))
      timeRef.current = clamped
      paint(clamped)
      setTime(clamped)
      if (engine.running) engine.pause()
    },
    [paint],
  )

  // Restore imported media from IndexedDB so reopened projects play.
  useEffect(() => {
    let alive = true
    restoreMedia()
      .then((ids) => {
        if (!alive || !ids.length) return
        setMediaVersion((v) => v + 1)
        paint(timeRef.current)
        showToast(`${ids.length} media file${ids.length > 1 ? 's' : ''} restored`)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [paint, showToast])

  // Beat detection: decode every imported audio file once and hang the tempo and
  // beat times on the asset, so markers and quick edit share one grid.
  useEffect(() => {
    let alive = true
    analysePendingAudio()
      .then((found) => {
        if (!alive || !found.length) return
        setBeatVersion((v) => v + 1)
        showToast(`Beat grid ready: ${Math.round(found[0].bpm)} BPM`)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mediaVersion, showToast])

  useEffect(() => {
    paint(timeRef.current)
  }, [project, paint])

  // Debounced project save into the library (JSON only — media lives in IndexedDB).
  useEffect(() => {
    clearTimeout(saveTimer.current)
    setSaveState('saving')
    saveTimer.current = setTimeout(() => {
      const thumb = performance.now() - thumbAt.current > 5000 ? thumbFromCanvas(stageCanvasRef.current) : null
      if (thumb) thumbAt.current = performance.now()
      const result = saveProjectEntry(project, {
        duration: projectDuration(project),
        clips: project.tracks.reduce((n, t) => n + t.clips.length, 0),
        thumb,
      })
      setCurrentProjectId(project.id)
      setSaveState(result.status === 'failed' ? 'failed' : 'saved')
    }, 450)
    return () => clearTimeout(saveTimer.current)
  }, [project])

  // The library save is debounced by 450ms, so a reload or a closed tab inside
  // that window dropped the last edit. pagehide fires for both, and the write is
  // synchronous localStorage.
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimer.current)
      flushProject(projectRef.current)
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  useEffect(() => {
    saveSettings(settings)
  }, [settings])

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const togglePlay = useCallback(async () => {
    if (playing) {
      setPlaying(false)
      engine.pause()
      pauseAllVideos(projectRef.current)
      return
    }
    const dur = projectDuration(projectRef.current)
    if (!dur) {
      showToast('Add a clip first')
      return
    }
    if (timeRef.current >= dur - 0.02) seek(0)
    await engine.unlock()
    engine.setMuted(muted)
    setPlaying(true)
  }, [playing, muted, seek, showToast])

  // transport clock: drives canvas + playhead imperatively, state at ~10 Hz
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    let acc = 0
    const tick = (now) => {
      const dt = Math.min(0.25, (now - last) / 1000)
      last = now
      const total = Math.max(0.1, projectDuration(projectRef.current))
      const next = timeRef.current + dt
      if (next >= total) {
        timeRef.current = total
        paint(total)
        setTime(total)
        setPlaying(false)
        pauseAllVideos(projectRef.current)
        return
      }
      timeRef.current = next
      paint(next)
      acc += dt
      if (acc >= 0.09) {
        acc = 0
        setTime(next)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, paint])

  // soundtrack preview: synthesized music styles only; imported audio plays via
  // its own <audio> element inside syncMediaElements.
  useEffect(() => {
    if (!playing) {
      engine.pause()
      return
    }
    const clips = projectRef.current.tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)
    const active = clips.find(
      (c) => !c.muted && timeRef.current >= c.start && timeRef.current < c.start + c.duration,
    )
    const asset = active ? getAsset(active.assetId) : null
    if (asset && asset.kind === 'music') {
      engine.setMuted(muted)
      engine.play({ style: asset.style, bpm: asset.bpm })
    } else {
      engine.pause()
    }
    return () => engine.pause()
  }, [playing, muted])

  useEffect(() => {
    engine.setMuted(muted)
  }, [muted])

  // Mutations must chain: two adds fired in the same tick (a double tap, an
  // import that drops several clips at once) have to build on each other, not
  // on the project captured by the last render.
  const updateProject = useCallback((next, opts) => {
    if (!next || next === projectRef.current) return
    projectRef.current = next
    dispatch({ type: 'set', project: next, ...opts })
  }, [])

  const patchClip = useCallback(
    (clipId, changes) => updateProject(updateClip(projectRef.current, clipId, changes)),
    [updateProject],
  )

  const addAssetAt = useCallback(
    (assetId, trackId, start) => {
      const asset = getAsset(assetId)
      if (!asset) return
      const target =
        projectRef.current.tracks.find((t) => t.id === trackId) ||
        projectRef.current.tracks.find((t) => t.type === (TRACK_FOR_KIND[asset.kind] || 'video'))
      if (!target) {
        showToast('No compatible track')
        return
      }
      const kindType = TRACK_FOR_KIND[asset.kind] || 'video'
      const finalTrack =
        projectRef.current.tracks.find((t) => t.id === target.id && t.type === kindType) ||
        projectRef.current.tracks.find((t) => t.type === kindType)
      if (!finalTrack) {
        showToast('No compatible track')
        return
      }
      const extras = {}
      if (asset.kind === 'title') {
        extras.text = asset.variant === 'caption' ? 'Your caption' : asset.variant === 'lower' ? 'STUDIO 808' : 'TGG CUT'
        extras.subtitle = asset.variant === 'lower' ? 'a TGG cut' : ''
        extras.layout = asset.layout || 'center'
        extras.fadeIn = true
        extras.fadeOut = true
        extras.uppercase = asset.variant !== 'caption'
      }
      if (asset.kind === 'audio') extras.volume = 0.8
      const clip = makeClip(assetId, Math.max(0, start), asset.duration, extras)
      updateProject(addClip(projectRef.current, finalTrack.id, clip))
      setSelectedId(clip.id)
      showToast(`Added ${asset.name}`)
    },
    [updateProject, showToast],
  )

  const onDropAsset = useCallback(
    (assetId, trackId, start) => addAssetAt(assetId, trackId, start),
    [addAssetAt],
  )

  const onAddAsset = useCallback(
    (assetId) => {
      const asset = getAsset(assetId)
      if (!asset) return
      const type = TRACK_FOR_KIND[asset.kind] || 'video'
      const track = projectRef.current.tracks.find((t) => t.type === type)
      if (!track) {
        showToast('No compatible track')
        return
      }
      addAssetAt(assetId, track.id, trackEnd(track))
    },
    [addAssetAt, showToast],
  )

  const addTextAtPlayhead = useCallback(
    (variant = 'caption') => {
      const track = projectRef.current.tracks.find((t) => t.type === 'text')
      if (!track) return
      const start = Math.min(timeRef.current, Math.max(0, projectDuration(projectRef.current) - 0.4))
      const extras = {
        text: variant === 'caption' ? 'Your caption' : variant === 'lower' ? 'STUDIO 808' : 'TGG CUT',
        subtitle: variant === 'lower' ? 'a TGG cut' : '',
        layout: variant === 'caption' ? 'caption' : variant === 'lower' ? 'lower' : 'center',
        fadeIn: true,
        fadeOut: true,
        uppercase: variant !== 'caption',
      }
      const clip = makeClip(variant === 'lower' ? 'lower' : variant === 'caption' ? 'caption' : 'title', start, 3.5, extras)
      updateProject(addClip(projectRef.current, track.id, clip))
      setSelectedId(clip.id)
      setTab('edit')
      showToast('Text overlay added — edit the copy in the inspector')
    },
    [updateProject, showToast],
  )

  const splitSelected = useCallback(() => {
    if (!selectedId) {
      showToast('Select a clip to split')
      return
    }
    const p = projectRef.current
    const next = splitClip(p, selectedId, timeRef.current)
    if (next === p) {
      showToast('Move the playhead inside the clip first')
      return
    }
    updateProject(next)
    showToast('Split at playhead')
  }, [selectedId, updateProject, showToast])

  const duplicateSelected = useCallback(() => {
    if (!selectedId) return
    updateProject(duplicateClip(projectRef.current, selectedId))
    showToast('Clip duplicated')
  }, [selectedId, updateProject, showToast])

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    updateProject(removeClip(projectRef.current, selectedId))
    setSelectedId(null)
    showToast('Clip deleted')
  }, [selectedId, updateProject, showToast])

  const joinSelected = useCallback(() => {
    if (!selectedId) {
      showToast('Select the first clip to combine')
      return
    }
    const p = projectRef.current
    const found = findClip(p, selectedId)
    if (!found) return
    const next = found.track.clips
      .filter((c) => c.id !== selectedId)
      .sort((a, b) => a.start - b.start)
      .find((c) => c.start >= found.clip.start)
    if (!next) {
      showToast('No clip after this one on the track')
      return
    }
    updateProject(joinClips(p, found.clip.id, next.id))
    showToast('Clips combined')
  }, [selectedId, updateProject, showToast])

  const moveOrder = useCallback(
    (direction) => {
      if (!selectedId) return
      const next = shiftClipOrder(projectRef.current, selectedId, direction)
      if (next !== projectRef.current) updateProject(next)
    },
    [selectedId, updateProject],
  )

  const closeGaps = useCallback(() => {
    const p = projectRef.current
    const track = p.tracks.find((t) => t.clips.some((c) => c.id === selectedId))
    if (!track) {
      showToast('Select a clip on the track to ripple')
      return
    }
    updateProject(arrangeTrack(p, track.id, track.clips.map((c) => c.id)))
    showToast(`${track.name} closed up`)
  }, [selectedId, updateProject, showToast])

  const loadProject = useCallback(
    (next) => {
      setPlaying(false)
      engine.pause()
      pauseAllVideos(projectRef.current)
      dispatch({ type: 'load', project: next })
      setCurrentProjectId(next.id)
      setSelectedId(null)
      timeRef.current = 0
      setTime(0)
      setView('studio')
      setTab('cut')
      paint(0)
    },
    [paint],
  )

  const newProject = useCallback(() => {
    const fresh = createProject('Untitled cut', '9:16')
    saveProjectEntry(fresh)
    loadProject(fresh)
    showToast('New project created')
  }, [loadProject, showToast])

  const openProject = useCallback(
    (id) => {
      const next = loadProjectById(id)
      if (!next) {
        showToast('Project not found')
        return
      }
      loadProject(next)
      setProjectsOpen(false)
      showToast(`Opened “${next.name}”`)
    },
    [loadProject, showToast],
  )

  const removeProject = useCallback(
    (id) => {
      const remaining = deleteProjectEntry(id)
      if (projectRef.current.id === id) {
        const fallback = remaining.length ? loadProjectById(remaining[0].id) : createProject('Untitled cut', '9:16')
        loadProject(fallback)
      }
      showToast('Project deleted')
    },
    [loadProject, showToast],
  )

  const copyProject = useCallback(
    (id) => {
      const copy = duplicateProjectEntry(id)
      if (copy) {
        loadProject(copy)
        setProjectsOpen(false)
        showToast('Project duplicated')
      }
    },
    [loadProject, showToast],
  )

  const renameCurrent = useCallback(
    (name) => {
      updateProject({ ...projectRef.current, name }, { history: false })
      renameProject(projectRef.current.id, name)
    },
    [updateProject],
  )

  const applyQuickEdit = useCallback(
    (options) => {
      const plan = planMontage(options)
      if (!plan) {
        showToast('Import a clip or image first')
        return
      }
      saveProjectEntry(plan, {
        duration: projectDuration(plan),
        clips: plan.tracks.reduce((n, t) => n + t.clips.length, 0),
      })
      loadProject(plan)
      setQuickOpen(false)
      setSelectedId(plan.tracks[0].clips[0]?.id || null)
      showToast('Quick cut assembled')
    },
    [loadProject, showToast],
  )

  const changeAspect = useCallback(
    (id) => updateProject(setAspect(projectRef.current, id)),
    [updateProject],
  )

  const changeProject = useCallback(
    (patch) => updateProject({ ...projectRef.current, ...patch }),
    [updateProject],
  )

  const switchView = useCallback(
    (next) => {
      if (next === view) return
      setPlaying(false)
      engine.pause()
      pauseAllVideos(projectRef.current)
      setView(next)
    },
    [view],
  )

  const onZoom = useCallback((dir) => {
    setPxPerSec((current) => {
      const above = ZOOM_STEPS.findIndex((step) => step >= current)
      const base = above === -1 ? ZOOM_STEPS.length - 1 : above
      return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, base + dir))]
    })
  }, [])

  const onZoomSet = useCallback((px) => {
    setPxPerSec(Math.max(6, Math.min(400, px)))
  }, [])

  const audioAtPlayhead = useCallback(() => {
    const clips = projectRef.current.tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)
    const active = clips.find(
      (c) => !c.muted && timeRef.current >= c.start && timeRef.current < c.start + c.duration,
    )
    return active ? getAsset(active.assetId)?.name || '' : ''
  }, [])

  const capturePoster = useCallback(() => {
    paint(timeRef.current)
    const src = stageCanvasRef.current
    if (!src || !src.width) return ''
    const out = document.createElement('canvas')
    out.width = 540
    out.height = 960
    const ctx = out.getContext('2d')
    ctx.fillStyle = '#04060a'
    ctx.fillRect(0, 0, out.width, out.height)
    const target = out.width / out.height
    const ratio = src.width / src.height
    let sw = src.width
    let sh = src.height
    let sx = 0
    let sy = 0
    if (ratio > target) {
      sw = Math.round(src.height * target)
      sx = Math.round((src.width - sw) / 2)
    } else {
      sh = Math.round(src.width / target)
      sy = Math.round((src.height - sh) / 2)
    }
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height)
    return out.toDataURL('image/jpeg', 0.72)
  }, [paint])

  const openPublish = useCallback(() => {
    if (!projectDuration(projectRef.current)) {
      showToast('Add a clip before publishing')
      return
    }
    const data = capturePoster()
    if (!data) {
      showToast('Could not grab a frame')
      return
    }
    setPoster(data)
    setPublishOpen(true)
  }, [capturePoster, showToast])

  const publishCut = useCallback(
    (meta) => {
      const cut = {
        id: `cut-${Date.now().toString(36)}`,
        title: meta.title,
        handle: meta.handle,
        caption: meta.caption,
        audio: audioAtPlayhead(),
        poster,
        duration: projectDuration(projectRef.current),
        createdAt: Date.now(),
      }
      const next = [cut, ...feed]
      setFeed(next)
      savePublished(next)
      setPublishOpen(false)
      setPoster('')
      setPlaying(false)
      engine.pause()
      pauseAllVideos(projectRef.current)
      switchView('feed')
      showToast('Published to the feed')
    },
    [feed, poster, audioAtPlayhead, showToast, switchView],
  )

  const registerDraw = useCallback((fn) => {
    drawRef.current = fn
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (view !== 'studio') return
      const meta = e.metaKey || e.ctrlKey
      if (meta && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' })
        return
      }
      if (meta && e.key.toLowerCase() === 's') {
        e.preventDefault()
        showToast(saveState === 'failed' ? 'Storage is full' : 'Project saved')
        return
      }
      if (e.key === ' ') {
        e.preventDefault()
        togglePlay()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        seek(timeRef.current + (e.shiftKey ? 1 : 1 / (projectRef.current.fps || 30)))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        seek(timeRef.current - (e.shiftKey ? 1 : 1 / (projectRef.current.fps || 30)))
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        onZoom(1)
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        onZoom(-1)
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault()
        splitSelected()
      } else if (e.key.toLowerCase() === 'd') {
        e.preventDefault()
        duplicateSelected()
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault()
        addTextAtPlayhead('caption')
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault()
          deleteSelected()
        }
      } else if (e.key === 'Escape') {
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    togglePlay,
    seek,
    splitSelected,
    duplicateSelected,
    deleteSelected,
    addTextAtPlayhead,
    selectedId,
    view,
    onZoom,
    saveState,
    showToast,
  ])

  const totalClips = project.tracks.reduce((n, t) => n + t.clips.length, 0)
  const missing = project.tracks.reduce(
    (n, t) => n + t.clips.filter((c) => !hasAsset(c.assetId)).length,
    0,
  )
  const activeNav = view === 'feed' ? 'feed' : tab

  const onNav = useCallback(
    (id) => {
      if (id === 'feed') {
        switchView('feed')
        setTab('feed')
        return
      }
      if (view === 'feed') switchView('studio')
      setTab(id)
    },
    [switchView, view],
  )

  return (
    <div className={`studio${view === 'feed' ? ' feed-mode' : ''}`} data-tab={activeNav}>
      <header className="topbar">
        <div className="brandmark">
          <span className="mark">
            <FilmIcon size={15} />
          </span>
          <span className="brand-text">
            <strong>TGG</strong>
            <em>CUT STUDIO</em>
          </span>
        </div>

        <div className="view-switch" role="tablist" aria-label="Workspace view">
          <button
            role="tab"
            aria-selected={view === 'studio'}
            className={view === 'studio' ? 'is-active' : ''}
            onClick={() => switchView('studio')}
          >
            Studio
          </button>
          <button
            role="tab"
            aria-selected={view === 'feed'}
            className={view === 'feed' ? 'is-active' : ''}
            onClick={() => switchView('feed')}
          >
            Feed
            {feed.length > 0 && <span className="tab-count">{feed.length}</span>}
          </button>
        </div>

        <div className="project-pill">
          <span className={`dot ${saveState === 'failed' ? 'warn' : ''}`} />
          <input
            className="project-name"
            value={project.name}
            onChange={(e) => renameCurrent(e.target.value)}
            aria-label="Project name"
            maxLength={48}
          />
          <span className="project-meta">
            {missing > 0 ? `${missing} missing` : `${project.aspect} · ${formatTime(duration)}`}
          </span>
        </div>

        <div className="topbar-actions">
          <button
            className="icon-btn"
            onClick={() => dispatch({ type: 'undo' })}
            disabled={!history.past.length}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
          >
            <UndoIcon size={17} />
          </button>
          <button
            className="icon-btn"
            onClick={() => dispatch({ type: 'redo' })}
            disabled={!history.future.length}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
          >
            <RedoIcon size={17} />
          </button>
          <button
            className="icon-btn muted-toggle"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute preview' : 'Mute preview'}
            aria-pressed={muted}
          >
            {muted ? <MuteIcon size={17} /> : <VolumeIcon size={17} />}
          </button>
          <button className="ghost-btn quick-btn" onClick={() => setQuickOpen(true)} title="Automatic montage">
            <SparkIcon size={13} /> Quick
          </button>
          <button className="ghost-btn" onClick={() => setProjectsOpen(true)} title="Project library">
            Projects
          </button>
          <button className="ghost-btn publish-btn" onClick={openPublish} title="Send the frame to the feed">
            <ShareIcon size={13} /> Publish
          </button>
          <button className="primary-btn" onClick={() => setExportOpen(true)}>
            Export
          </button>
        </div>
      </header>

      {view === 'studio' ? (
        <>
          <div className="workspace">
            <MediaBin
              onAdd={onAddAsset}
              onImported={() => {
                setMediaVersion((v) => v + 1)
                paint(timeRef.current)
              }}
              mediaVersion={mediaVersion}
              onToast={showToast}
              activeTrackType={selection ? selection.track.type : 'video'}
              onQuick={() => setQuickOpen(true)}
            />

            <section className="stage">
              <Preview
                project={project}
                time={time}
                playing={playing}
                duration={duration}
                onTogglePlay={togglePlay}
                onSeek={seek}
                onStep={(dir) => seek(timeRef.current + dir / (project.fps || 30))}
                registerDraw={registerDraw}
                hasClips={totalClips > 0}
                stageRef={stageCanvasRef}
                missing={missing}
              />

              <div className="stage-tools">
                <button className="ghost-btn" onClick={() => addTextAtPlayhead('caption')} title="Add a caption (T)">
                  <PlusIcon size={12} /> Text
                </button>
                <button className="ghost-btn" onClick={splitSelected} title="Split at playhead (S)">
                  <SplitIcon size={12} /> Split
                </button>
                <button className="ghost-btn" onClick={joinSelected} title="Combine with the next clip">
                  Join
                </button>
                <button className="ghost-btn" onClick={closeGaps} title="Ripple this track closed">
                  Ripple
                </button>
                <button className="ghost-btn" onClick={deleteSelected} disabled={!selectedId}>
                  <TrashIcon size={12} /> Delete
                </button>
                <span className="stage-hint">
                  {selection
                    ? `Selected: ${getAsset(selection.clip.assetId)?.name || 'missing media'}`
                    : `${totalClips} clips on ${project.tracks.length} tracks`}
                </span>
              </div>
            </section>

            <Inspector
              project={project}
              clip={selection ? selection.clip : null}
              track={selection ? selection.track : null}
              onProjectChange={changeProject}
              onAspect={changeAspect}
              onChange={(changes) => selection && patchClip(selection.clip.id, changes)}
              onSplit={splitSelected}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              onJoin={joinSelected}
              onMoveOrder={moveOrder}
              onSeek={seek}
              onAddText={() => addTextAtPlayhead('caption')}
              onSpeed={(value) =>
                selection &&
                updateProject(setSpeed(projectRef.current, selection.clip.id, value), { history: false })
              }
            />
          </div>

          <Timeline
            project={project}
            time={time}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onSeek={seek}
            onMoveClip={(clipId, trackId, start) =>
              updateProject(moveClip(projectRef.current, clipId, trackId, start), { history: false })
            }
            onTrim={(clipId, edge, delta) => {
              const asset = findClip(projectRef.current, clipId)
              const source = asset ? getAsset(asset.clip.assetId) : null
              updateProject(
                trimClip(projectRef.current, clipId, edge, delta, { maxSource: source?.duration || 0 }),
                { history: false },
              )
            }}
            onDropAsset={onDropAsset}
            onGestureStart={() => dispatch({ type: 'checkpoint' })}
            onGestureEnd={() => dispatch({ type: 'commitCheckpoint' })}
            onRemove={deleteSelected}
            pxPerSec={pxPerSec}
            onZoom={onZoom}
            onZoomSet={onZoomSet}
            playheadRef={playheadRef}
            snap={settings.snap}
            beatVersion={beatVersion}
          />
        </>
      ) : (
        <Feed onRemix={(assetId) => {
          onAddAsset(assetId)
          switchView('studio')
          setTab('cut')
        }} onNote={showToast} published={feed} />
      )}

      <nav className="app-nav" aria-label="Editor sections">
        {NAV.filter((item) => item.id !== 'feed' || feed.length > 0).map(({ id, label, Icon }) => (
          <button
            key={id}
            className={activeNav === id ? 'on' : ''}
            onClick={() => onNav(id)}
            aria-current={activeNav === id ? 'page' : undefined}
          >
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {projectsOpen && (
        <ProjectDialog
          currentId={project.id}
          onClose={() => setProjectsOpen(false)}
          onOpen={openProject}
          onNew={() => {
            newProject()
            setProjectsOpen(false)
          }}
          onDelete={removeProject}
          onDuplicate={copyProject}
        />
      )}

      {quickOpen && (
        <QuickEditDialog
          onClose={() => setQuickOpen(false)}
          onApply={applyQuickEdit}
          mediaVersion={mediaVersion}
          beatVersion={beatVersion}
          project={project}
        />
      )}

      {publishOpen && (
        <PublishDialog
          project={project}
          poster={poster}
          audio={audioAtPlayhead()}
          onClose={() => setPublishOpen(false)}
          onPublish={publishCut}
        />
      )}

      {exportOpen && (
        <ExportDialog project={project} onClose={() => setExportOpen(false)} onToast={showToast} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

