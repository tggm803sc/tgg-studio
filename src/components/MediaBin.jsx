import { useEffect, useRef, useState } from 'react'
import { formatTime } from '../editor'
import { sceneAssets, titleAssets, musicAssets, mediaAssets, removeMediaAsset } from '../assets'
import { importFiles } from '../importer'
import { deleteMedia } from '../mediaStore'
import { PlusIcon, TrashIcon, UploadIcon, SparkIcon } from './Icons'

const TABS = [
  { id: 'media', label: 'Media' },
  { id: 'scenes', label: 'Scenes' },
  { id: 'titles', label: 'Text' },
  { id: 'audio', label: 'Audio' },
]

// Imported stills and videos get a real thumbnail: you should see the frame you
// brought in, not a colour chip.
function BinThumb({ asset }) {
  const ref = useRef(null)
  const imported = asset.kind === 'image' || asset.kind === 'video'

  useEffect(() => {
    if (!imported) return
    const canvas = ref.current
    const el = asset.el
    if (!canvas || !el) return
    const ctx = canvas.getContext('2d')
    canvas.width = 84
    canvas.height = 56

    const paint = () => {
      const iw = el.videoWidth || el.naturalWidth || 16
      const ih = el.videoHeight || el.naturalHeight || 9
      const scale = Math.max(canvas.width / iw, canvas.height / ih)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      try {
        ctx.drawImage(el, (canvas.width - iw * scale) / 2, (canvas.height - ih * scale) / 2, iw * scale, ih * scale)
      } catch {
        /* not decodable yet */
      }
    }

    paint()
    if (asset.kind === 'video' && el.readyState < 2) {
      el.addEventListener('loadeddata', paint)
      el.addEventListener('seeked', paint)
      return () => {
        el.removeEventListener('loadeddata', paint)
        el.removeEventListener('seeked', paint)
      }
    }
    return undefined
  }, [asset, imported])

  if (imported) {
    return (
      <span className={`bin-thumb-wrap ${asset.kind}`}>
        <canvas ref={ref} className="bin-thumb" aria-hidden="true" />
        <span className="bin-kind">{asset.kind === 'video' ? '▶' : '▣'}</span>
      </span>
    )
  }

  return (
    <span
      className={`bin-swatch ${asset.kind}`}
      style={{ background: `linear-gradient(135deg, ${(asset.swatch || ['#3ee0ff', '#0b100e', '#c6ff2e']).join(', ')})` }}
    >
      {asset.kind === 'title' ? 'T' : asset.kind === 'music' || asset.kind === 'audio' ? '♪' : ''}
    </span>
  )
}

export default function MediaBin({ onAdd, onImported, mediaVersion, onToast, activeTrackType, onQuick }) {
  const [tab, setTab] = useState('media')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)
  const cameraRef = useRef(null)
  const [dragOver, setDragOver] = useState(false)

  void mediaVersion

  const lists = {
    media: mediaAssets(),
    scenes: sceneAssets(),
    titles: titleAssets(),
    audio: [...musicAssets(), ...mediaAssets().filter((a) => a.kind === 'audio')],
  }

  const ingest = async (files) => {
    const usable = Array.from(files || [])
    if (!usable.length) return
    setBusy(true)
    try {
      const { added, failed, unsaved } = await importFiles(usable)
      if (added.length) {
        setTab('media')
        onImported()
        const imported = `${added.length} clip${added.length > 1 ? 's' : ''} imported`
        if (failed.length) onToast(`${imported} · ${failed.length} could not be read`)
        else if (unsaved) onToast(`${imported} — this browser could not store ${unsaved} of them`)
        else onToast(imported)
      } else if (failed.length) {
        onToast(failed[0].message)
      } else {
        onToast('Nothing usable — pick video, photos or audio')
      }
    } catch (err) {
      onToast(err.message || 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (assetId) => {
    removeMediaAsset(assetId)
    await deleteMedia(assetId)
    onImported()
    onToast('Removed from bin')
  }

  const items = lists[tab]

  return (
    <aside
      className={`panel bin ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDragOver(false)
        ingest(e.dataTransfer.files)
      }}
    >
      <div className="panel-head">
        <h2>Media</h2>
        <div className="bin-head-actions">
          <button className="mini-btn" onClick={() => inputRef.current?.click()} disabled={busy}>
            <UploadIcon size={13} /> {busy ? 'Reading…' : 'Import'}
          </button>
        </div>
      </div>

      <div className="bin-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'on' : ''}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.id === 'media' && lists.media.length > 0 && <span>{lists.media.length}</span>}
          </button>
        ))}
      </div>

      <div className="bin-list">
        {tab === 'media' && (
          <>
            <button className="quick-banner" onClick={onQuick}>
              <SparkIcon size={15} />
              <span>
                <strong>Quick edit</strong>
                <em>Auto-montage from your clips</em>
              </span>
            </button>
            <div className="import-row">
              <button className="import-tile" onClick={() => inputRef.current?.click()}>
                <UploadIcon size={17} />
                <span>Files</span>
              </button>
              <button className="import-tile" onClick={() => cameraRef.current?.click()}>
                <span className="cam-glyph">◉</span>
                <span>Camera</span>
              </button>
            </div>
          </>
        )}

        {items.map((asset) => {
          const trackKind = asset.kind === 'music' || asset.kind === 'audio' ? 'audio' : asset.kind === 'title' ? 'text' : 'video'
          const dragOk = activeTrackType === trackKind || activeTrackType === undefined
          return (
            <div
              key={asset.id}
              className={`bin-item ${dragOk ? '' : 'dim'}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-tgg-asset', asset.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDoubleClick={() => onAdd(asset.id)}
              title="Drag to the timeline, or double-click to append"
            >
              <BinThumb asset={asset} />
              <span className="bin-copy">
                <strong>{asset.name}</strong>
                <em>
                  {asset.kind === 'music'
                    ? `${asset.bpm} BPM`
                    : asset.kind === 'audio'
                      ? `${formatTime(asset.duration)} · audio`
                      : `${formatTime(asset.duration)}${asset.kind === 'title' ? '' : ` · ${asset.kind}`}`}
                </em>
              </span>
              <button className="bin-add" onClick={() => onAdd(asset.id)} aria-label={`Add ${asset.name}`}>
                <PlusIcon size={13} />
              </button>
              {asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio' ? (
                <button className="bin-del" onClick={() => remove(asset.id)} aria-label={`Remove ${asset.name}`}>
                  <TrashIcon size={12} />
                </button>
              ) : null}
            </div>
          )
        })}

        {tab === 'media' && lists.media.length === 0 && (
          <div className="bin-empty">
            <p>Bring in your footage</p>
            <span>Videos, photos and audio stay on this device. Imports survive a reload.</span>
            <button className="mini-btn" onClick={() => inputRef.current?.click()}>
              Choose files
            </button>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="video/*,image/*,audio/*"
        multiple
        hidden
        onChange={(e) => {
          ingest(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="video/*"
        capture="environment"
        hidden
        onChange={(e) => {
          ingest(e.target.files)
          e.target.value = ''
        }}
      />
    </aside>
  )
}
