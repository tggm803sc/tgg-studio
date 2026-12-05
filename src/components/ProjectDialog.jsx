import { useEffect, useState } from 'react'
import { listProjects, loadProjectById } from '../projects'
import { formatTime } from '../editor'
import { CloseIcon, FilmIcon, PlusIcon, TrashIcon, CopyIcon } from './Icons'

function relative(ts) {
  if (!ts) return '—'
  const seconds = Math.max(0, (Date.now() - ts) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

export default function ProjectDialog({ currentId, onClose, onOpen, onNew, onDelete, onDuplicate }) {
  const [projects, setProjects] = useState(() => listProjects())
  const [confirmId, setConfirmId] = useState(null)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const refresh = () => setProjects(listProjects())

  const meta = (entry) => {
    const project = loadProjectById(entry.id)
    const clips = project ? project.tracks.reduce((n, t) => n + t.clips.length, 0) : entry.clips || 0
    return { clips, duration: entry.duration || 0 }
  }

  return (
    <div className="modal-layer" role="dialog" aria-modal="true" aria-label="Projects">
      <button className="modal-backdrop" onClick={onClose} aria-label="Close projects" />
      <div className="modal wide-modal">
        <header className="modal-head">
          <h2>
            <FilmIcon size={16} /> Projects
          </h2>
          <div className="modal-head-actions">
            <button className="primary-btn" onClick={onNew}>
              <PlusIcon size={13} /> New project
            </button>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
        </header>

        <div className="modal-body">
          {projects.length === 0 && (
            <p className="modal-lead">No saved projects yet. Create one and start dropping clips on the timeline.</p>
          )}

          <div className="project-grid">
            {projects.map((entry) => {
              const info = meta(entry)
              const active = entry.id === currentId
              return (
                <article key={entry.id} className={`project-card ${active ? 'active' : ''}`}>
                  <button className="project-open" onClick={() => onOpen(entry.id)}>
                    {entry.thumb ? (
                      <img className="project-thumb" src={entry.thumb} alt="" />
                    ) : (
                      <span className="project-thumb empty">{entry.aspect}</span>
                    )}
                    <span className="project-card-body">
                      <strong>{entry.name}</strong>
                      <em>
                        {entry.aspect} · {info.clips} clips · {formatTime(info.duration)}
                      </em>
                      <small>Edited {relative(entry.updatedAt)}</small>
                    </span>
                  </button>
                  <div className="project-card-actions">
                    {active && <span className="project-badge">Open</span>}
                    <button
                      className="icon-btn"
                      onClick={() => {
                        onDuplicate(entry.id)
                        refresh()
                      }}
                      aria-label={`Duplicate ${entry.name}`}
                      title="Duplicate"
                    >
                      <CopyIcon size={14} />
                    </button>
                    {confirmId === entry.id ? (
                      <button
                        className="ghost-btn danger"
                        onClick={() => {
                          onDelete(entry.id)
                          setConfirmId(null)
                          refresh()
                        }}
                      >
                        Sure?
                      </button>
                    ) : (
                      <button
                        className="icon-btn"
                        onClick={() => setConfirmId(entry.id)}
                        aria-label={`Delete ${entry.name}`}
                        title="Delete"
                      >
                        <TrashIcon size={14} />
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>

          <p className="modal-note">
            Projects autosave as you edit. Imported media is stored in this browser, so reopening a project restores
            its clips and sound without re-importing.
          </p>
        </div>
      </div>
    </div>
  )
}
