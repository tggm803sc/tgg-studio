import { getAsset, assetLabel } from '../assets'
import { ASPECTS, MAX_SPEED, MIN_SPEED, SPEED_PRESETS, formatTime } from '../editor'
import { FILTERS } from '../render'
import { TRANSITIONS } from '../transitions'
import { SplitIcon, TrashIcon, CopyIcon, EyeIcon, MuteIcon, VolumeIcon, PlusIcon } from './Icons'

function Row({ label, children }) {
  return (
    <div className="ins-row">
      <span className="ins-label">{label}</span>
      <div className="ins-control">{children}</div>
    </div>
  )
}

function AspectPicker({ project, onAspect }) {
  return (
    <div className="aspect-row">
      {ASPECTS.map((a) => (
        <button
          key={a.id}
          className={`aspect-chip ${project.aspect === a.id ? 'on' : ''}`}
          onClick={() => onAspect(a.id)}
        >
          <span className={`aspect-shape ${a.id.replace(':', '-')}`} />
          {a.label}
        </button>
      ))}
    </div>
  )
}

function FpsSelect({ project, onProjectChange }) {
  return (
    <select
      className="select"
      value={project.fps}
      onChange={(e) => onProjectChange({ fps: Number(e.target.value) })}
    >
      <option value={24}>24 fps</option>
      <option value={30}>30 fps</option>
      <option value={60}>60 fps</option>
    </select>
  )
}

export default function Inspector({
  project,
  clip,
  track,
  onProjectChange,
  onAspect,
  onChange,
  onSplit,
  onDuplicate,
  onDelete,
  onJoin,
  onMoveOrder,
  onSeek,
  onAddText,
  onSpeed,
}) {
  const asset = clip ? getAsset(clip.assetId) : null
  const isText = track && track.type === 'text'
  const isAudio = track && track.type === 'audio'
  const speed = clip ? clip.speed || 1 : 1

  return (
    <aside className="panel inspector">
      <div className="panel-head">
        <h2>{clip ? (isText ? 'Text' : 'Clip') : 'Project'}</h2>
        {clip && <span className="ins-kind">{isText ? 'overlay' : asset ? asset.kind : 'missing'}</span>}
      </div>

      {!clip && (
        <div className="ins-body">
          <Row label="Name">
            <input
              className="text-input"
              value={project.name}
              onChange={(e) => onProjectChange({ name: e.target.value })}
              maxLength={48}
            />
          </Row>
          <Row label="Aspect">
            <AspectPicker project={project} onAspect={onAspect} />
          </Row>
          <Row label="Output">
            <span className="ins-value">
              {project.width} × {project.height}
            </span>
          </Row>
          <Row label="FPS">
            <FpsSelect project={project} onProjectChange={onProjectChange} />
          </Row>
          <div className="ins-note">
            <p>
              Select a clip to edit it. Drag clips on the timeline to move or trim, or use Text to drop a caption at
              the playhead.
            </p>
          </div>
          <button className="ghost-btn wide" onClick={onAddText}>
            <PlusIcon size={13} /> Add caption at playhead
          </button>
          <div className="ins-actions">
            <button className="ghost-btn wide" onClick={() => onSeek(0)}>
              Back to start
            </button>
          </div>
        </div>
      )}

      {clip && (
        <div className="ins-body">
          <div className="ins-clip-head">
            <span className="ins-clip-name">{assetLabel(clip)}</span>
            <em>{track ? track.name : ''}</em>
          </div>

          <Row label="Start">
            <input
              className="num-input"
              type="number"
              step="0.1"
              min="0"
              value={Number(clip.start.toFixed(2))}
              onChange={(e) => onChange({ start: Math.max(0, Number(e.target.value)) })}
            />
            <span className="unit">s</span>
          </Row>
          <Row label="Duration">
            <input
              className="num-input"
              type="number"
              step="0.1"
              min="0.15"
              value={Number(clip.duration.toFixed(2))}
              onChange={(e) => onChange({ duration: Math.max(0.15, Number(e.target.value)) })}
            />
            <span className="unit">s</span>
          </Row>
          <Row label="Ends">
            <span className="ins-value">{formatTime(clip.start + clip.duration)}</span>
          </Row>

          {isText && (
            <>
              <Row label="Text">
                <textarea
                  className="text-input ins-textarea"
                  value={clip.text || ''}
                  rows={2}
                  maxLength={140}
                  onChange={(e) => onChange({ text: e.target.value })}
                  placeholder="Caption"
                />
              </Row>
              <Row label="Sub line">
                <input
                  className="text-input"
                  value={clip.subtitle || ''}
                  maxLength={48}
                  onChange={(e) => onChange({ subtitle: e.target.value })}
                  placeholder="optional"
                />
              </Row>
              <Row label="Layout">
                <select
                  className="select"
                  value={clip.layout || 'center'}
                  onChange={(e) => onChange({ layout: e.target.value, variant: e.target.value })}
                >
                  <option value="center">Title</option>
                  <option value="lower">Lower third</option>
                  <option value="caption">Caption</option>
                  <option value="top">Top</option>
                </select>
              </Row>
              <Row label="Size">
                <input
                  className="range"
                  type="range"
                  min="0.03"
                  max="0.16"
                  step="0.005"
                  value={clip.textSize || 0.085}
                  onChange={(e) => onChange({ textSize: Number(e.target.value) })}
                />
                <span className="unit">{Math.round((clip.textSize || 0.085) * 1000) / 10}</span>
              </Row>
              <Row label="Align">
                {['left', 'center', 'right'].map((align) => (
                  <button
                    key={align}
                    className={`toggle ${(clip.align || 'center') === align ? 'on' : ''}`}
                    onClick={() => onChange({ align })}
                  >
                    {align[0].toUpperCase()}
                  </button>
                ))}
              </Row>
              <Row label="Ink">
                <input
                  type="color"
                  className="color-input"
                  value={clip.textColor || '#f6f8f2'}
                  onChange={(e) => onChange({ textColor: e.target.value })}
                  aria-label="Text colour"
                />
                <input
                  type="color"
                  className="color-input"
                  value={clip.accent || '#c6ff2e'}
                  onChange={(e) => onChange({ accent: e.target.value })}
                  aria-label="Accent colour"
                />
              </Row>
            </>
          )}

          {!isText && (
            <>
              <Row label="Speed">
                <div className="speed-row">
                  {SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      className={`toggle ${Math.abs(speed - preset) < 0.01 ? 'on' : ''}`}
                      onClick={() => onSpeed(preset)}
                    >
                      {preset}x
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Custom">
                <input
                  className="range"
                  type="range"
                  min={MIN_SPEED}
                  max={MAX_SPEED}
                  step="0.05"
                  value={speed}
                  onChange={(e) => onSpeed(Number(e.target.value))}
                />
                <span className="unit">{speed.toFixed(2)}x</span>
              </Row>
            </>
          )}

          {!isText && !isAudio && (
            <>
              <Row label="Look">
                <select
                  className="select"
                  value={clip.filter || 'none'}
                  onChange={(e) => onChange({ filter: e.target.value })}
                >
                  {Object.entries(FILTERS).map(([id, f]) => (
                    <option key={id} value={id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Transition">
                <select
                  className="select"
                  value={clip.transition || 'none'}
                  onChange={(e) => onChange({ transition: e.target.value })}
                >
                  {TRANSITIONS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Row>
              {clip.transition && clip.transition !== 'none' && (
                <Row label="Blend">
                  <input
                    className="range"
                    type="range"
                    min="0.1"
                    max="1.5"
                    step="0.05"
                    value={clip.transitionDuration || 0.5}
                    onChange={(e) => onChange({ transitionDuration: Number(e.target.value) })}
                  />
                  <span className="unit">{(clip.transitionDuration || 0.5).toFixed(2)}s</span>
                </Row>
              )}
              <Row label="Opacity">
                <input
                  className="range"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={clip.opacity == null ? 1 : clip.opacity}
                  onChange={(e) => onChange({ opacity: Number(e.target.value) })}
                />
                <span className="unit">{Math.round((clip.opacity == null ? 1 : clip.opacity) * 100)}%</span>
              </Row>
              <Row label="Fades">
                <button className={`toggle ${clip.fadeIn ? 'on' : ''}`} onClick={() => onChange({ fadeIn: !clip.fadeIn })}>
                  In
                </button>
                <button
                  className={`toggle ${clip.fadeOut ? 'on' : ''}`}
                  onClick={() => onChange({ fadeOut: !clip.fadeOut })}
                >
                  Out
                </button>
                <button
                  className={`toggle ${clip.kenBurns ? 'on' : ''}`}
                  onClick={() => onChange({ kenBurns: !clip.kenBurns })}
                  title="Slow push-in on stills"
                >
                  Push
                </button>
              </Row>
              <Row label="Visible">
                <button
                  className={`toggle ${clip.visible === false ? '' : 'on'}`}
                  onClick={() => onChange({ visible: clip.visible === false })}
                >
                  <EyeIcon size={13} /> {clip.visible === false ? 'Hidden' : 'Shown'}
                </button>
              </Row>
            </>
          )}

          {isAudio && (
            <>
              <Row label="Volume">
                <input
                  className="range"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={clip.volume == null ? 0.8 : clip.volume}
                  onChange={(e) => onChange({ volume: Number(e.target.value) })}
                />
                <span className="unit">{Math.round((clip.volume == null ? 0.8 : clip.volume) * 100)}%</span>
              </Row>
              <Row label="Muted">
                <button
                  className={`toggle ${clip.muted ? 'on' : ''}`}
                  onClick={() => onChange({ muted: !clip.muted })}
                >
                  {clip.muted ? <MuteIcon size={13} /> : <VolumeIcon size={13} />}
                  {clip.muted ? 'Muted' : 'Audible'}
                </button>
              </Row>
              <Row label="Fade out">
                <button
                  className={`toggle ${clip.fadeOut ? 'on' : ''}`}
                  onClick={() => onChange({ fadeOut: !clip.fadeOut })}
                >
                  {clip.fadeOut ? 'On' : 'Off'}
                </button>
              </Row>
            </>
          )}

          <div className="ins-divider" />
          <p className="ins-subhead">Arrange</p>
          <Row label="Order">
            <button className="mini-btn" onClick={() => onMoveOrder(-1)} title="Move earlier in the track">
              ← Earlier
            </button>
            <button className="mini-btn" onClick={() => onMoveOrder(1)} title="Move later in the track">
              Later →
            </button>
          </Row>
          <Row label="Combine">
            <button className="mini-btn" onClick={onJoin} title="Join with the clip after this one">
              Join next
            </button>
          </Row>

          <div className="ins-divider" />
          <p className="ins-subhead">Output</p>
          <Row label="Aspect">
            <AspectPicker project={project} onAspect={onAspect} />
          </Row>
          <Row label="FPS">
            <FpsSelect project={project} onProjectChange={onProjectChange} />
          </Row>

          <div className="ins-actions">
            <button className="ghost-btn" onClick={onSplit} title="Split at playhead (S)">
              <SplitIcon size={13} /> Split
            </button>
            <button className="ghost-btn" onClick={onDuplicate} title="Duplicate (D)">
              <CopyIcon size={13} /> Dup
            </button>
            <button className="ghost-btn danger" onClick={onDelete} title="Delete (Del)">
              <TrashIcon size={13} /> Delete
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
