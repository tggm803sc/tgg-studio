# TGG CUT STUDIO — integration interfaces

This document is the contract between workstreams. Everything below is plain data or a
pure function; no React state leaks across these boundaries. If you are building a new
panel, exporter, or a server-side renderer, these are the seams to code against.

## 1. Project model (`src/editor.js`)

```js
project = {
  id, name,
  aspect: '16:9' | '9:16' | '1:1' | '4:5',
  width, height, fps,
  createdAt, updatedAt,
  tracks: Track[],
}

track = {
  id: 'v1' | 'v2' | 't1' | 'a1',
  type: 'video' | 'text' | 'audio',
  name,          // display label: V1, T2, A1
  clips: Clip[],
}

clip = {
  id, assetId,
  start,         // timeline seconds
  duration,      // timeline seconds
  inPoint,       // source seconds at the clip head
  speed,         // 1 = normal, 0.25..4
  opacity, filter, fadeIn, fadeOut, visible, muted,
  volume,        // audio clips
  transition, transitionDuration,   // transition on the clip's head
  kenBurns,      // slow push on stills
  // text clips only:
  text, subtitle, layout: 'center'|'lower'|'caption'|'top',
  textSize, textColor, accent, align, uppercase,
}
```

Time mapping is the single most important rule:

```
sourceSeconds = inPoint + (time - start) * speed
sourceSpan    = duration * speed
```

`normalizeProject(project)` repairs anything older or hand-edited (adds a text track,
fills defaults, clamps speed). Call it on every externally supplied project.

Helpers you can rely on:

| function | guarantee |
|---|---|
| `projectDuration(project)` | end of the last clip on any track |
| `findClip(project, id)` | `{track, clip}` or `null` |
| `splitClip(p, id, at)` | source-continuous halves; no-op outside the clip |
| `trimClip(p, id, edge, delta, {maxSource})` | head trim advances `inPoint` by `delta*speed`; tail clamped to available source |
| `setSpeed(p, id, x)` | keeps the same source span, re-times `duration` |
| `joinClips(p, a, b)` | contiguous halves of one asset merge; otherwise `b` is placed right after `a` |
| `arrangeTrack(p, trackId, orderedIds)` | re-times the track in the given order, no gaps |
| `historyReducer` | undo/redo stack; `{type:'set', history:false}` for drag gestures |

All helpers return a new project and never mutate their input.

## 2. Asset registry (`src/assets.js`)

Assets are process-wide, keyed by id, and referenced from clips by `assetId`.

```js
asset = {
  id, name, kind: 'scene'|'title'|'music'|'image'|'video'|'audio',
  duration,              // usable length in source seconds
  el,                    // HTMLVideoElement / HTMLImageElement / HTMLAudioElement
  url,                   // blob URL (imports)
  blob,                  // original File/Blob, kept for persistence + audio decode
  width, height,
  // scene: {scene, palette}   title: {variant, layout}   music: {style, bpm}
}
```

Registration API: `addMediaAsset(meta)`, `removeMediaAsset(id)`, `getAsset(id)`,
`mediaAssets()`, `sceneAssets()`, `titleAssets()`, `musicAssets()`, `drawAsset(...)`.

`setAssetLookup(getAsset)` is called once at startup so `render.js` can resolve ids
without importing the registry (avoids a cycle). Register with the **same id** on restore
so clips reconnect.

Missing media is rendered as a placeholder, never silently deleted
(`dropMissingMedia` exists but the editor deliberately does not call it on load).

## 3. Renderer (`src/render.js`)

```js
drawProjectFrame(ctx, project, time, width, height)
```

- draws `type:'video'` tracks in array order, then `type:'text'` tracks on top;
- applies `filter`, `opacity`, `fadeIn/fadeOut`, the head transition, ken burns, and
  `speed` via `sourceTime()`;
- is the only thing that decides what a frame looks like: the preview, timeline
  thumbnails and export all call it.

Adding a grade = add an entry to `FILTERS` (a CSS filter string; canvas supports it).
Adding a transition = add it to `TRANSITIONS` in `transitions.js` and handle its
`{type, p}` case in `render.js` (`p` goes 0 → 1 across `transitionDuration`).

## 4. Media sync (`src/media.js`)

```js
syncMediaElements(project, time, playing, onReady?)
pauseAllVideos(project)
```

Keeps every element at the right source time, applies `playbackRate = speed`, plays when
`playing`, seeks when paused (single in-flight seek per element), and primes a fresh
video once so frame zero is not blank.

## 5. Export (`src/export.js`)

```js
exportProject(project, { fps, bitrate, audio, onProgress, isCancelled })
  -> { blob, mimeType, container: 'mp4'|'webm', duration, size,
       audioIncluded, audioRequested, width, height }
```

- composites frames with `drawProjectFrame` on a canvas `captureStream(fps)`;
- mixes audio tracks into a `MediaStreamDestination`: procedural music via
  `scheduleSpan()` from `audio.js`, imported audio decoded from `asset.blob`;
- picks the recorder container by *constructing* `MediaRecorder` for each candidate
  (`pickMimeType()`), because `isTypeSupported('video/mp4')` returns true in Chrome and
  then throws;
- falls back to a silent re-record once if the audio muxer produces an empty blob.

`grabFrame(project, time, maxWidth)` returns a canvas of the composited frame — use it
for posters/thumbnails instead of duplicating draw logic.

## 6. Persistence

| key / store | owner | contents |
|---|---|---|
| `localStorage 'tgg-cut:projects:v1'` | `projects.js` | `[{id, name, aspect, fps, duration, clips, thumb, updatedAt, project}]` (max 40) |
| `localStorage 'tgg-cut:current:v1'` | `projects.js` | id of the open project |
| `localStorage 'tgg-cut:settings:v1'` | `storage.js` | editor prefs (snap) |
| `localStorage 'tgg-studio:published:v1'` | `storage.js` | feed cuts (legacy system, still supported) |
| `localStorage 'tgg-studio:project:v1'` | `storage.js` | legacy single-project slot, read once by `bootProject()` |
| IndexedDB `tgg-cut-media / files` | `mediaStore.js` | `{id, name, kind, type, width, height, duration, blob}` |

`projects.js` returns `'saved' | 'without-thumbnails' | 'failed'` so a full profile is
reported, not swallowed.

## 7. Quick edit (`src/quickEdit.js`)

```js
planMontage({ assetIds, styleId, aspect, titleText, music, name }) -> project | null
```

Pure and deterministic: shots butt together, every shot after the first carries the
style transition, stills may get ken burns, a title clip goes on T1 and the style's music
on A1. Adding a style = add a `QUICK_STYLES` entry; no UI changes needed.

## 8. Extension points for the parallel workstream

- **New panel** — read `project` + `findClip`, call the editor helpers, dispatch through
  `updateProject` in `App.jsx`. Never mutate `project` in place.
- **New asset source** (e.g. server-side media, TGG World scene export) — register via
  `addMediaAsset` with a stable id and a real `duration`; nothing else needs to change.
- **Server-side / offline rendering** — `drawProjectFrame` needs only a 2D context, and
  the project JSON is portable; the compositor could run in a worker with OffscreenCanvas.
- **Feed integration** — `Feed.jsx` and `PublishDialog.jsx` are untouched by this
  workstream and keep working; publishing still stores posters in localStorage.

## 9. Verification status

Verified in a real Chromium session (headless, cloud VM) against a clean profile:

| check | result |
|---|---|
| import of a generated WebM video, PNG still and WAV audio | 3 assets in the bin, all 3 blobs in IndexedDB |
| persistence across reload | bin restored, clips and caption text restored |
| add several clips in one tick | all clips land (fixed a stale-state bug that dropped them) |
| canvas preview | video frame decoded and drawn; two seeks produce different frames |
| playback | transport advances; canvas changes while playing |
| split | 1 clip → 2 at the playhead |
| trim | head advances in point + start together; tail clamps |
| speed | 1.47s → 0.73s at 2× and the source span is preserved |
| transitions | `zoom` applied and drawn (badge + composited frame) |
| text overlay | caption added, edited, drawn over the clip, persists |
| export | 7.47s **MP4** (ftyp/isom), 1920×1080, 1 audio track, plays and advances |
| quick edit | built a 2-shot cinematic montage with title + music |
| projects | dialog lists both projects with thumbnails; open/duplicate work |
| responsive shell | at 1440px: 250/902/286 columns, no bottom nav; at 390px: tabbed nav switches Media/Cut/Timeline/Edit correctly |

Not verified here: real iOS Safari, Firefox, physical Android hardware, long-form
(>60s) exports, and a real user's own camera footage.

## 10. Beat detection (`src/beats.js`, `src/analyze.js`)

Sections 1–9 above are unchanged. This section is additive.

`src/beats.js` is pure (numbers in, numbers out — no DOM, no AudioContext) and is
covered by `test/beats.test.mjs`:

```js
detectBeats(samples, sampleRate, options)
  -> { bpm, beats: number[], interval, offset, confidence, duration, frameRate }
onsetEnvelope(samples, sampleRate, options)   // { onset, frameRate, hopSize, frameSize }
estimateTempo(onset, frameRate, options)      // { bpm, confidence }
beatGrid({ bpm, offset }, duration)           // number[]
relativeBeats(beats)                          // rebased so the first beat is 0
beatInterval(bpm, beats)                      // seconds per beat
nextBeatAtOrAfter(beats, time, interval)      // extrapolates past the analysed tail
snapToBeat(beats, time, tolerance)
suggestMusic(tempo, tracks, limit)            // ranked: { ..., match, delta, error, reason }
```

Tempo comes from the autocorrelation of a peak-normalised energy-onset envelope,
refined parabolically; each beat is then pulled onto the nearest onset peak. A
steady 90/120/128/140 BPM click track comes back within 0.5 BPM with the grid
starting at 0.

`src/analyze.js` is the browser wrapper: it decodes `asset.blob` through an
`OfflineAudioContext`, analyses the first 30 s, and stores the result on the asset
via `setAssetBeats(id, analysis)` — `asset.bpm`, `asset.beats`,
`asset.beatConfidence`, `asset.beatSource`.

```js
beatTimesForAsset(asset)    // analysed beats, or a grid from asset.bpm for music
analyseAudioAsset(asset)    // decode + detect (idempotent, cached on the asset)
analysePendingAudio()       // analyse every imported audio asset without a tempo
```

Analysis is process-wide asset state, exactly like `el` or `blob`: it is not part of
the project JSON, so a project opened on another device re-analyses on import.

### Quick edit + beats

`planMontage` accepts three extra options and stays pure:

```js
planMontage({ ..., beatSync: true, bpm: 128, beats: [0, 0.469, 0.938], musicId })
```

- `beatShotPlan(assets, style, tempo)` lays shots out on the grid: every shot lasts
  `style.beatsPerShot` beats (punchy 2, retro 4, clean 4, cinematic 8). A video
  shorter than that span lends what it has and the next shot re-anchors on the
  following beat, so no gaps open and cuts stay on the pulse.
- the soundtrack is the explicit `musicId`, else the closest match to the detected
  tempo (`suggestMusicFor`), else the style's own track. The result records
  `project.quick = { bpm, beatSync, beatsPerShot }`.
- `montageTempo(options)` returns `{ bpm, beats, interval }` or `null`; beat sync is
  ignored when no tempo is supplied.

### Detector limits (release audit)

- Lags are correlated in quarter frames and the metre is resolved by walking down
  octaves while the faster pulse correlates at least 92% as well, so 174/180/200
  BPM keep their real tempo instead of folding to half time.
- A tempo whose autocorrelation is below 0.3 is rejected: white noise returns
  `{ bpm: 0, beats: [] }` instead of an invented grid. Silence, clips shorter than
  one period, and clicks buried under loud noise also return no tempo.
- Trailing grid slots without onset support are dropped, so the last beat is the
  last transient rather than a phantom beat one interval past the audio.
- Range is 60–210 BPM, so 220 BPM reads as 110. Detected beats land within about
  20 ms (one or two analysis frames) of the transient.

### Export and import contracts (additive)

`src/exportFile.js` is pure and covered by `test/export.test.mjs`:

```js
containerOf(mimeType)                 // 'mp4' | 'webm'
safeFilename(name, mimeType)          // extension follows the recorded container
finalizeRecording({ blob, ... })      // throws instead of returning 0 bytes
```

`importFiles(files, { probe })` resolves `{ added, failed, unsaved }`: one
unreadable file no longer discards the rest of the batch, and a file that could
not be stored is counted separately. `projects.flushProject(project)` is the
synchronous save the editor runs on `pagehide`.
