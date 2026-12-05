import { useEffect, useMemo, useState } from 'react'
import { QUICK_STYLES, planMontage, shotLength, suggestMusicFor } from '../quickEdit'
import { ASPECTS, formatTime, projectDuration } from '../editor'
import { importedAssets, mediaAssets, sceneAssets } from '../assets'
import { analyseAudioAsset, beatTimesForAsset } from '../analyze'
import { CloseIcon, SparkIcon } from './Icons'

const ASPECT_LABEL = { '16:9': 'Wide', '9:16': 'Reels', '1:1': 'Square', '4:5': 'Portrait' }

function tempoOfAsset(asset) {
  const bpm = Number(asset && asset.bpm)
  if (!bpm) return null
  return { bpm, beats: beatTimesForAsset(asset), name: asset.name }
}

export default function QuickEditDialog({ onClose, onApply, mediaVersion, beatVersion, project }) {
  // audio can't be a shot: quick edit only assembles visuals, and the
  // soundtrack comes from the style or the detected tempo
  const imported = useMemo(() => importedAssets().filter((a) => a.kind !== 'audio'), [mediaVersion])
  const demo = useMemo(() => sceneAssets().slice(0, 6), [])
  const audioSources = useMemo(
    () => mediaAssets().filter((a) => a.kind === 'audio'),
    [mediaVersion, beatVersion],
  )

  const [tempo, setTempo] = useState(() => {
    for (const asset of audioSources) {
      const found = tempoOfAsset(asset)
      if (found) return found
    }
    return null
  })
  const [useDemo, setUseDemo] = useState(imported.length === 0)
  const [selected, setSelected] = useState(() => imported.map((a) => a.id))
  const [styleId, setStyleId] = useState('punchy')
  const [aspect, setAspect] = useState('9:16')
  const [titleText, setTitleText] = useState('TGG CUT')
  const [music, setMusic] = useState(true)
  const [beatSync, setBeatSync] = useState(true)

  useEffect(() => {
    let alive = true
    const known = audioSources.map(tempoOfAsset).find(Boolean)
    if (known) {
      setTempo(known)
      return () => {
        alive = false
      }
    }
    const pending = audioSources.find((asset) => asset.blob)
    if (!pending) {
      setTempo(null)
      return () => {
        alive = false
      }
    }
    analyseAudioAsset(pending)
      .then((result) => {
        if (!alive || !result || !result.bpm) return
        setTempo({ bpm: result.bpm, beats: result.beats, name: pending.name })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [audioSources])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const pool = useDemo ? demo : imported
  const chosen = useDemo ? pool.map((a) => a.id) : selected
  const synced = beatSync && !!tempo
  const style = QUICK_STYLES.find((s) => s.id === styleId) || QUICK_STYLES[0]
  const musicPick = tempo ? suggestMusicFor(tempo.bpm, 1)[0] : null

  const toggle = (id) => {
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]))
  }

  const options = useMemo(
    () => ({
      assetIds: chosen,
      styleId,
      aspect,
      titleText,
      music,
      beatSync: synced,
      bpm: tempo ? tempo.bpm : undefined,
      beats: tempo ? tempo.beats : undefined,
      name: `${style.label} quick cut`,
    }),
    [chosen, styleId, aspect, titleText, music, synced, tempo, style.label],
  )

  const plan = useMemo(() => planMontage(options), [options])

  const duration = plan ? projectDuration(plan) : 0
  const shots = plan ? plan.tracks.find((t) => t.type === 'video')?.clips.length || 0 : 0

  return (
    <div className="modal-layer" role="dialog" aria-modal="true" aria-label="Quick edit">
      <button className="modal-backdrop" onClick={onClose} aria-label="Close quick edit" />
      <div className="modal">
        <header className="modal-head">
          <h2>
            <SparkIcon size={16} /> Quick edit
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>

        <div className="modal-body">
          <p className="modal-lead">
            Pick footage and a style. Quick edit trims each shot, adds transitions, a title and a soundtrack, then
            hands you the finished timeline to keep editing.
          </p>

          <div className="quick-section">
            <span className="ins-label">Footage</span>
            <div className="quick-toggle">
              <button className={`toggle ${!useDemo ? 'on' : ''}`} onClick={() => setUseDemo(false)}>
                My media ({imported.length})
              </button>
              <button className={`toggle ${useDemo ? 'on' : ''}`} onClick={() => setUseDemo(true)}>
                Studio scenes ({demo.length})
              </button>
            </div>
          </div>

          {!useDemo && imported.length === 0 && (
            <p className="modal-warn">No imported media yet. Use the Media tab to bring in video, photos or audio.</p>
          )}

          {!useDemo && imported.length > 0 && (
            <div className="quick-media">
              {imported.map((asset) => (
                <button
                  key={asset.id}
                  className={`quick-chip ${selected.includes(asset.id) ? 'on' : ''}`}
                  onClick={() => toggle(asset.id)}
                  title={`${asset.name} · ${formatTime(shotLength(asset, QUICK_STYLES[0]))}`}
                >
                  <span className={`quick-chip-kind ${asset.kind}`}>
                    {asset.kind === 'video' ? '▶' : asset.kind === 'audio' ? '♪' : '▣'}
                  </span>
                  <span>{asset.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="quick-section">
            <span className="ins-label">Style</span>
            <div className="quick-styles">
              {QUICK_STYLES.map((entry) => (
                <button
                  key={entry.id}
                  className={`style-card ${styleId === entry.id ? 'on' : ''}`}
                  onClick={() => setStyleId(entry.id)}
                >
                  <strong>{entry.label}</strong>
                  <em>{entry.hint}</em>
                  <small>{synced ? `${entry.beatsPerShot || 2} beats / shot` : `~${entry.seconds.toFixed(1)}s / shot`}</small>
                </button>
              ))}
            </div>
          </div>

          {tempo && (
            <p className="beat-note" data-bpm={Math.round(tempo.bpm)}>
              <b>♩ {Math.round(tempo.bpm)} BPM</b> detected on “{tempo.name}” ·{' '}
              {synced
                ? `every cut lands on ${style.beatsPerShot || 2} beat${(style.beatsPerShot || 2) > 1 ? 's' : ''}`
                : 'free timing, the style sets the shot length'}
              {music && musicPick ? ` · suggested soundtrack: ${musicPick.name} (${musicPick.bpm} BPM)` : ''}
            </p>
          )}

          <div className="modal-grid">
            <label className="modal-field">
              <span>Aspect</span>
              <div className="quick-toggle">
                {ASPECTS.map((a) => (
                  <button
                    key={a.id}
                    className={`toggle ${aspect === a.id ? 'on' : ''}`}
                    onClick={() => setAspect(a.id)}
                  >
                    {ASPECT_LABEL[a.id] || a.id}
                  </button>
                ))}
              </div>
            </label>
            <label className="modal-field">
              <span>Title</span>
              <input
                className="text-input"
                value={titleText}
                maxLength={28}
                onChange={(e) => setTitleText(e.target.value)}
                placeholder="TGG CUT"
              />
            </label>
            <label className="modal-field">
              <span>Beats</span>
              {tempo ? (
                <button
                  className={`toggle wide ${synced ? 'on' : ''}`}
                  onClick={() => setBeatSync((value) => !value)}
                  aria-pressed={synced}
                >
                  {synced ? 'Snap cuts to beats' : 'Free timing'}
                </button>
              ) : (
                <small className="beat-hint">Import music to detect a tempo</small>
              )}
            </label>
            <label className="modal-field">
              <span>Soundtrack</span>
              <button className={`toggle wide ${music ? 'on' : ''}`} onClick={() => setMusic((m) => !m)}>
                {music ? (synced && musicPick ? `${musicPick.name}` : 'Music on') : 'No music'}
              </button>
            </label>
            <label className="modal-field">
              <span>Result</span>
              <strong>
                {shots} shots · {formatTime(duration)}
              </strong>
            </label>
          </div>

          <button
            className="primary-btn wide"
            disabled={!plan}
            onClick={() => plan && onApply(options)}
          >
            Build the cut
          </button>
          <p className="modal-note">
            Building a quick cut replaces the current timeline. The edit before it stays saved in Projects.
          </p>
        </div>
      </div>
    </div>
  )
}
