# TGG CUT STUDIO

A CapCut/Quik-style video editor that runs entirely in the browser: import your own
footage, cut it on a multi-track timeline, add captions and music, and export a real
playable video file. Built on the original TGG Studio codebase (media bin, preview
monitor, timeline, inspector, exporter, feed) rather than replacing it.

No backend, no API keys, no uploads: media never leaves the device.

```bash
npm install
npm run dev        # Vite development server (prints its local URL)
npm run build      # production bundle in dist/
npm test           # node --test on the pure model modules
```

Requires Node 18+. React 18 + Vite 6.4.6. Chrome/Edge/Android Chrome recommended —
they record MP4 or WebM; Safari can edit but cannot record a canvas.

## What's in it

**Editing surface** — dark, dense, professional: media bin, preview monitor with
transport and guides, inspector, multi-track timeline. Android-first: below 900px the
app becomes a tabbed shell (Media · Cut · Timeline · Edit) with 44px touch targets and
safe-area padding; on a PC it is a three-column workspace with the timeline below.

**Importing** — video, images and audio from the device (file picker, drag-and-drop, or
the rear camera via `capture`). Files are probed for real dimensions and duration, given
real thumbnails, and persisted as Blobs in IndexedDB so a reload (or reopening a
project) restores them.

**Timeline** — V1/V2 video, T1 text, A1 audio. Drag to move, drag edges to trim, split
at the playhead, delete, duplicate, reorder (with ripple re-timing), and combine
(joining contiguous halves of one clip merges them back into a single clip). Snapping,
zoom (ctrl+scroll, ±, Fit), frame stepping, undo/redo.

**Text and captions** — title cards, lower thirds and wrapped multi-line captions with
layout, size, alignment, colour, accent bar and fades. Edited live in the inspector and
drawn by the same compositor that exports.

**Audio** — procedural music styles (phonk, trap, rnb, lofi, house, cinematic) rendered
by a WebAudio synth, plus your own audio files with per-clip volume, mute and fade-out.
Imported audio is decoded and mixed into the export.

**Looks and motion** — ten grades, six transitions (fade, slide, zoom, wipe, whip),
opacity, in/out fades, ken-burns push on stills, and 0.25×–4× speed that also drives
audio playback rate.

**Quick edit** — pick footage, choose a style (Punchy / Cinematic / Retro / Clean), an
aspect, a title and music, and it assembles a transitioned montage with a caption and
soundtrack that you can keep editing.

**Projects** — autosaving library with thumbnails: create, open, rename, duplicate and
delete. The project pointer survives a reload.

**Export** — records the composited timeline in real time through `MediaRecorder` into a
real MP4 (H.264/AAC) where the browser genuinely supports it, falling back through WebM
VP9/VP8. The container is chosen by *constructing* recorders rather than trusting
`isTypeSupported()`, which lies about MP4 in Chrome.

## Architecture

```
src/
  App.jsx            editor shell: state, transport, actions, mobile tabs
  editor.js          pure timeline model (clip math, split/trim/speed/join/arrange)
  render.js          canvas compositor: layers, grades, transitions, ken burns
  transitions.js     transition definitions + progress as a pure function
  media.js           keeps <video>/<audio> elements aligned with the timeline
  assets.js          asset registry: procedural scenes, titles, music, imports
  importer.js        device import, probing, IndexedDB persistence, restore
  mediaStore.js      IndexedDB blob store
  projects.js        project library (JSON) + thumbnails
  quickEdit.js       pure montage planner
  export.js          MediaRecorder pipeline + soundtrack mixing
  audio.js           procedural soundtrack synth (preview + export scheduling)
  visuals.js         procedural scene renderers
  storage.js         settings/feed storage + legacy single-project migration
  components/        MediaBin, Preview, Timeline, Inspector, dialogs, Feed, Icons
  cut.css            design layer + Android-first shell
docs/INTERFACES.md   module contracts for parallel workstreams
```

Everything that decides *what a frame looks like* is a pure function of
`(project, time)`, which is why the preview, the timeline thumbnails and the exported
file agree.

## Testing

`npm test` covers the model: speed/source mapping, speed-preserving trims, split at
speed, join/merge, ripple arrange, order shifting, project normalisation, transition
progress, quick-edit planning and the project library.

The integration paths (import → play → split/trim → text → export → reload) were
exercised in a real Chromium session during development; see `docs/INTERFACES.md` for
the exact observations and for what is still unverified.

## Limits

- Export is wall-clock: a 30s cut takes about 30s to record. Keep the tab in the
  foreground.
- Imported video audio is muted by design; the soundtrack comes from the A1 track.
- Browser-recorded WebM carries no duration header in some players; MP4 does.
- Media lives in this browser profile only (IndexedDB). Clearing site data removes it;
  a project still opens, and its clips are flagged as missing media rather than deleted.
