# Kilo engine integration review

Status: **waiting on the archive**. This document is the review and the coordinated plan it
will run through. Nothing from Kilo has been merged, copied or deployed.

## 1. What was claimed, and what the repository actually shows

| claim | check | result |
|---|---|---|
| commit `16b05afab5566767215950ae44a72413d5622dc2` | `GET /repos/tggm803sc/tgg-studio/git/commits/16b05af…` | **404 Not Found** |
| a Kilo branch is not visible | `GET /repos/tggm803sc/tgg-studio/branches` | only `main` (`c60758d`), `ci/test-and-build` (`4135697`), `fix/quota-safe-storage` (`aa64476`) |
| 13-file engine source archive | search of this workspace | **not present** (`release/` holds only this release's own patch and zip) |
| the commit object exists locally | `git cat-file -t 16b05af…` | `could not get object info` |

So there is nothing to diff yet. What follows is the contract the engine has to meet, the
comparison procedure, and the gates that decide whether it lands. The review is
deliberately written against **this** editor's public surface, so it can be applied to any
13 files without re-reading the codebase.

## 2. Baseline the review protects

Recorded on this branch before any integration work:

| item | value |
|---|---|
| branch / HEAD | `freebuff/f44aec0d7d4e4007f4fb2ce9` / `cf716516feddb82b2b40788433dad94f1e74f246` |
| GitHub `main` | `c60758d51dac5983d91a960bf32781c1218a952e` (protected, requires the "Test and build" check) |
| tests | `npm test` → **61 pass, 0 fail** in 678 ms (beats 25, editor 18, projects 7, storage 5, export 3, import 3) |
| build | `npm run build` → 59 modules, `dist/assets/index-BVkCHKG9.js` 270.77 kB (86.88 kB gzip), CSS 45.34 kB |
| live preview | https://tgg-cut-studio-e26aye-preview.freebuff.site — `published: true`, deployed `2026-12-05T11:50:55Z` |
| deployed bundle | `/assets/index-BVkCHKG9.js` — **the same content hash as the local build above**, so the preview is exactly this tree |
| CI | `.github/workflows/ci.yml` runs `npm ci`, `npm test`, `npm run build` on every PR to `main` |

The preview is not to be rebuilt or redeployed as part of the review. Any deployment is a
separate, authorized step after the gates in §7 are green.

## 3. Owner boundaries (the part that must not move)

The editor has exactly one implementation of each behaviour below. A "13-file engine"
overlaps at least three of them, so the review treats these as owned files rather than
merge targets:

| module | owns | who depends on it |
|---|---|---|
| `src/beats.js` | tempo detection, onset envelope, beat grid | `src/analyze.js`, `src/quickEdit.js` (and through them the timeline markers and Quick Edit) |
| `src/render.js` | the frame compositor | preview canvas, timeline thumbnails, `src/export.js` — all three call `drawProjectFrame` |
| `src/export.js` | the recording pipeline | `ExportDialog.jsx`; re-exports `containerOf`/`safeFilename` at the bottom because the dialog imports `safeFilename` from `../export` |
| `src/exportFile.js` | container naming, download filename, zero-byte guard | `src/export.js`, `test/export.test.mjs` |
| `src/quickEdit.js` | beat-synced shot planning | `QuickEditDialog.jsx`, `App.jsx` (`applyQuickEdit`) |
| `src/editor.js` | project model, time mapping, undo/redo | everything |
| `src/projects.js`, `src/mediaStore.js` | persistence and media blobs | `App.jsx`, `importer.js` |

Two tempo implementations are the specific failure this review exists to prevent: markers
are drawn from `asset.beats` while shots are planned from the same array, so a second
detector would give the editor two grids that disagree by one analysis frame and cuts
would stop landing on the drawn beats.

## 4. Compatibility checklist

Each row is a review item with an observable failure. "Port" means the behaviour moves
behind the existing module; "adapter" means the archive's module is kept and called from
the owner.

### 4.1 Module graph and build

| check | contract here | what breaks otherwise |
|---|---|---|
| `src/beats.js` is the only tempo module | imported by `analyze.js` and `quickEdit.js` | a second `beats.js` forks marker and cut grids |
| internal imports | extensionless in `src` (`./editor`, `./beats.js`); tests use explicit `.js` | a `.js`-only import style is acceptable if applied to the whole file, but a bare Node-only path (`node:`/`fs`) in a browser module fails the Vite build |
| no new runtime dependency | `package.json` carries only `react`/`react-dom` at runtime plus `vite`/`@vitejs/plugin-react` for the build; the lockfile is authoritative | a new dep without a lockfile update fails `npm ci` in CI |
| pure modules stay DOM-free | `beats.js`, `quickEdit.js`, `exportFile.js` are importable in Node | a DOM/`AudioContext` reference at module scope kills the unit tests, not just the browser |

Baseline: the build transforms 59 modules in 1.55 s; a large regression in module count or
bundle size after integration should be explained, not accepted silently.

### 4.2 Beat detection and timing

Exports that must survive: `toMono`, `onsetEnvelope`, `estimateTempo`, `bestPhase`,
`detectBeats`, `beatGrid`, `relativeBeats`, `beatInterval`, `nextBeatAtOrAfter`,
`snapToBeat`, `suggestMusic`. `detectBeats` returns
`{ bpm, beats, interval, offset, confidence, duration, frameRate }`.

Current behaviour the 25 tests pin down:

- 60–210 BPM range, quarter-frame lags (`LAG_STEP 0.25`), metre resolved by walking down
  octaves at `FASTER_METRE_RATIO 0.92`, so 174/180/200 keep their real pulse;
- `MIN_CONFIDENCE 0.3` — white noise, silence and clicks-under-noise return `{ bpm: 0, beats: [] }`
  instead of a grid;
- trailing slots without onset support are dropped (`MIN_BEAT_SUPPORT 0.08`);
- detected beats land within about one to two analysis frames (~20 ms) of the transient.

Integration rule: if Kilo's detector is better, its internals go **inside** `onsetEnvelope` /
`estimateTempo`. The seven `test/beats.test.mjs` blocks named below must pass **unmodified**;
loosening a tolerance to make a new detector fit is a rejection, not a fix:

`a 120 BPM click track…`, `a 90 BPM track and an offset track…`, `silence reports no tempo…`,
`fast tempos keep their real pulse…`, `a kick/snare groove keeps the bar tempo…`,
`white noise never invents a beat grid`, `detected beats land within a frame or two…`,
`the grid stops at the last transient…`.

### 4.3 Quick Edit timing

`planMontage({ assetIds, styleId, aspect, titleText, title, music, musicId, beatSync, bpm, beats, name })`
returns a project (or `null`) with `project.quick = { styleId, createdAt, sourceCount, bpm, beatSync, beatsPerShot }`.
`beatShotPlan` invariants, all under test:

1. every shot starts on a **real** beat from the measured grid, not on `index * 60/bpm`;
2. a full shot lasts `style.beatsPerShot` beats (punchy 2, retro/clean 4, cinematic 8);
3. a clip shorter than the span lends what it has and the next shot re-anchors on the
   following beat — no gaps, no overlaps;
4. a drifting measured grid still butts every shot together.

Live measurement on the deployed preview (128 BPM, Punchy): shots at 0 / 0.917 / 1.858 s,
**max gap 0**. After integration the same measurement must hold; a shot list that starts
on nominal intervals is a regression even if the total duration looks right.

An engine that changes cut timing must state which of the four invariants it changes, and
add a test for the new behaviour rather than editing the existing four.

### 4.4 Export behaviour

`exportProject(project, { fps, bitrate, audio, onProgress, isCancelled })` →
`{ blob, mimeType, container, duration, size, audioIncluded, audioRequested, width, height }`.

Pinned details:

- container choice is made by **constructing** a `MediaRecorder` per candidate
  (`pickMimeType`), because `isTypeSupported('video/mp4')` returns true in Chrome and then
  throws;
- MP4 (`avc1` + `mp4a`) is preferred, WebM is the fallback; the download filename extension
  follows `result.mimeType` via `safeFilename(name, mimeType)`;
- audio comes from a `MediaStreamDestination`: procedural music through `scheduleSpan()`,
  imported audio decoded from `asset.blob`; a silent re-record happens once if the muxer
  yields an empty blob;
- `finalizeRecording` throws on a zero-byte blob instead of returning a "video" no player opens.

A replacement exporter is out of scope. An engine that renders faster (worker/OffscreenCanvas)
must be introduced as a second path behind `exportProject` with the same return shape, and
its output has to be probed the same way (§7, G6).

### 4.5 Persistence

| key / store | owner | must not change shape without a migration |
|---|---|---|
| `localStorage 'tgg-cut:projects:v1'` | `projects.js` | entry `{id, name, aspect, fps, duration, clips, thumb, updatedAt, createdAt, project}` |
| `localStorage 'tgg-cut:current:v1'` | `projects.js` | open project id |
| `localStorage 'tgg-cut:settings:v1'` | `storage.js` | prefs |
| IndexedDB `tgg-cut-media / files` | `mediaStore.js` | `{id, name, kind, type, width, height, duration, blob}` |

Autosave is debounced at 450 ms and flushed synchronously on `pagehide` through
`flushProject(project)`; the media store opens with `withTimeout(…, MEDIA_OPEN_TIMEOUT = 6000)`
because a second tab holding the DB makes `indexedDB.open` never settle. Both are
regression-tested ("a pagehide flush saves the newest edit…", "a blocked media store fails
with a message instead of hanging"). An engine that touches saving must keep those two
tests passing and must not change `project` fields without extending `normalizeProject`.

### 4.6 Mobile layout

Breakpoints in `src/cut.css`: 900 px (shell switch), 700, 400, `pointer: coarse`,
`prefers-reduced-motion`; `styles-extra.css`: 1120, 920, 560, 540. Measured on the deployed
preview:

- 1440 px: columns `250px 902px 286px`, bottom nav hidden, no horizontal overflow;
- 390 px: four tabs at 94×44, Edit panel shows the inspector at 390×737, no overflow.

Any engine change that touches the DOM around the stage, timeline or inspector must be
re-measured at both widths. A layout that only works at 1440 is a rejection.

## 5. Comparison procedure when the archive arrives

1. **Intake.** Extract to `integration/kilo-16b05af/` (git-ignored, never `src/`). Record
   the archive's own manifest/commit; if Kilo ships a bundle, `git bundle verify` and confirm
   the tip is `16b05af…`. A different SHA is a different review — stop and re-check.
2. **Mechanical gate.**
   ```
   node tools/integration-check.mjs integration/kilo-16b05af
   ```
   It reports, per file, `same` / `changed` / `new`, marks editor-owned files, and fails with
   exit 1 on: a second tempo/exporter/compositor/planner module, a modified editor-owned
   module, or a required export missing. Self-tested: the current tree passes, and a planted
   second `src/engine/beats.js` plus a `render.js` with `drawThumb` removed produces exactly
   three violations and exit 1.
3. **Content diff.** `git diff --no-index` each `changed` file against the working copy.
   Classify every file into one of:

   | role | decision |
   |---|---|
   | better detector / onset internals | **port behind `src/beats.js`** (adapter, owner stays) |
   | faster export path | **port behind `exportProject`**, same return shape, feature-flagged |
   | new panel/UI | port into `components/`, wired through `updateProject` |
   | new renderer or project model | **drop or adapt** — it duplicates `render.js` / `editor.js` |
   | tests | accept only as **additions**; no edits to tolerance/assertion lines |
   | docs | accept into `docs/`, no rewrites of §1–10 of `INTERFACES.md` |

4. **Dependency check.** `git diff --stat package.json package-lock.json`; a new dep needs a
   lockfile change in the same archive, or it fails `npm ci`.
5. **Plan output.** One table: file → decision → owning module → test that proves it. That
   table is the coordinated plan; nothing is copied into `src/` before it exists.

## 6. Coordinated plan (ordered, with rollback)

| phase | work | exit condition |
|---|---|---|
| P0 intake | extract, verify SHA, run the gate | gate exit 0, or a written list of violations |
| P1 triage | diff every file, fill the decision table, answer §8 | table complete, no unresolved `drop/adapt` item |
| P2 port | apply only the accepted behaviour behind owner modules, one commit per concern | `npm test` ≥ 61 pass, 0 fail |
| P3 build | `npm run build` | exit 0, bundle size explained |
| P4 browser | full workflow on a **new** preview build (§7 G6) | every row passes, numbers recorded |
| P5 publish | only after G1–G9 and explicit authorization | branch/PR or patch, never a claim without a receipt |

Rollback: the current tree is `cf71651` and the live preview stays on
`index-BVkCHKG9.js` untouched until P5. If a phase fails, `git checkout -- src/` and re-deploy
the recorded bundle hash; the preview is never overwritten mid-review.

## 7. Gates

| gate | command / action | pass condition |
|---|---|---|
| G1 identity | `git status --porcelain`, archive manifest vs `16b05af…` | clean tree; SHAs agree |
| G2 ownership | `node tools/integration-check.mjs integration/kilo-16b05af` | exit 0, no protected replacement |
| G3 unit | `npm test` | ≥ 61 pass, 0 fail; beat tolerances untouched |
| G4 build | `npm run build` | exit 0; module count and size explained |
| G5 static | `npx vite build` output has no >500 kB chunk warning | no unexplained chunk jump |
| G6 browser workflow | import WebM/PNG/WAV → "Beat grid ready: 128 BPM" → markers drawn → split/delete/duplicate/reorder → caption + effect + transition → Quick Edit "every cut lands on 2 beats", max gap 0 → reload restores project → export MP4 `ftypisom`, 1080×1920, audio decodes, filename matches container → 390 px and 1440 px layout measurements | every row observed on the deployed build |
| G7 persistence | reload after Quick Edit, second tab open while importing | project intact; import fails fast instead of hanging |
| G8 export probe | `ffprobe`-equivalent on the downloaded file (container, duration, dimensions, audio stream) | matches the editor's reported `duration/width/height/audioIncluded` |
| G9 honesty | deployment/PR receipts | published state and commit SHA read back, not assumed |

Only G9 needs anything outside this workspace; G1–G8 are local and reproducible.

## 8. Open questions for Kilo (blocking the comparison)

1. The exact 13 paths, and whether any of them is a `beats.js`, `render.js` or `export.js`
   equivalent (the gate will flag it, but the intent matters).
2. Which parent commit `16b05af…` was built on — `main` (`c60758d`) or a fork of the editor at
   `8275bf1`/`9ed24df`?
3. Does the archive include tests? If it changes timing or tempo, which tests prove it?
4. Does it add dependencies, a Worker/OffscreenCanvas path, or a new persistence key?
5. The detector's range, confidence floor and phase tolerance — so they can be compared with
   the values pinned in §4.2 instead of guessed.

Until these are answered and the archive exists, the honest status is: **review prepared,
integration not started, nothing merged, preview unchanged.**
