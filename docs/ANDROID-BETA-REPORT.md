# TGG CUT STUDIO — Android-first beta report

Date: 2026-12-05
Branch: `freebuff/tgg-android-qa` (branched from `freebuff/tgg-cut-studio-release`, PR #3)
Base commit: `92f8e9e19a3fef49efa4d7bda147fd870bfa9db0` (release branch tip)

## How this was tested

The real application was driven in Chromium with mobile emulation — 412 x 915 CSS px,
device pixel ratio 2.625, `mobile: true`, touch emulation with 5 touch points and
`matchMedia('(pointer: coarse)')` verified true — against the Vite dev server.

This is **not** a physical Android device and no result here should be read as one.
Android Chrome specifics that remain unverified are listed under "Limits".

Test media was generated for this pass and is deliberately awkward: a 1280x720 chart,
a 720x1280 portrait image, a 3000x2000 still, a 4 s 128 BPM click track, a 6 s stereo
tone and a 15.8 MB 90 s stereo track.

## Results

| Area | Result |
|---|---|
| Unit tests before | 62 pass / 0 fail |
| Unit tests after | 66 pass / 0 fail (4 new) |
| Build | exit 0, 60 modules, `index-BqFGiGN2.js` 271.84 kB (87.25 kB gzip), CSS 45.82 kB |
| Android tab shell | pass, no horizontal overflow at 412 px |
| Import (images, audio) | pass, 5 files, real thumbnails and durations |
| Large media (15.8 MB / 90 s WAV) | pass, imported in 4.1 s |
| Beat detection | pass, imported audio tagged 128 BPM with 17 beat marks |
| Touch drag on timeline | pass, clip moved 341 px -> 401 px under touch pointer events |
| Touch trim | pass, clip width 480 px -> 416 px (4 s -> 3.5 s) |
| Split / duplicate / delete | pass, 3 -> 4 -> 3 V1 clips, correct toasts |
| Caption creation and editing | pass, caption text persisted into the model |
| Speed / look / transition | pass, 2x flag, grade flag and fade flag applied |
| Quick Edit montage | pass, built a 9:16 montage with title and soundtrack |
| Save, reload, recovery | pass, project and IndexedDB media restored, 128 BPM re-detected |
| Export MP4 | pass, 1920x1080, 2.19 s, 2-channel audio (RMS 0.136, peak 0.997) |
| Export WebM | pass, VP9 + Opus, 2-channel audio (RMS 0.135, peak 0.994) |
| Export cancel | pass, returns to idle without an error |
| Storage-failure resilience | pass, clips whose blobs are gone render as "missing media" and are not deleted |

## Defects found

1. **Touch targets were desktop-sized.** Measured on the 412 px viewport: media bin add
   19x19, bin delete 18x18, undo/redo 32x30, stage tools 29 px tall, zoom buttons 31x31,
   trim handles 22 px wide. All below the 44 px guidance, several unusably small for a
   thumb. Fixed for coarse pointers in `src/touch.css`; re-measured after the fix at
   44x44 (bin), 44x44 (icon buttons), 34x47 (trim), 44x44 (zoom), 44 px min height
   (text buttons, bin tabs), with no horizontal overflow at 412 px.

2. **"Audio included" was asserted, never verified.** `exportProject` reported
   `audioIncluded: true` because a track had been added to the MediaStream. Whether the
   muxer actually kept it was unknown. Now the finished file is checked at the container
   level (`soun`/`mp4a` in the MP4 metadata region before `mdat`, `A_OPUS`/`A_VORBIS`
   in WebM) and the editor is told the truth. When audio is genuinely missing the dialog
   now says so and offers a one-tap "Export with sound" (WebM/Opus) retry.
   On this Chromium build both containers did keep the audio, so this is a guard against
   a real failure mode rather than a reproduction of a silent export.

Note on the first fix's first attempt: the initial detector searched the whole MP4 for
`Opus`/`AAC` and matched bytes inside compressed frame data, reporting audio on a
video-only file. The regression test that caught it now covers that false positive
(`test/export.test.mjs`), and the MP4 scan is limited to the metadata region.

## Files changed

- `src/touch.css` — new; 44 px touch targets for coarse pointers
- `src/main.jsx` — imports the touch stylesheet after `cut.css`
- `src/exportFile.js` — `blobHasAudio`, container-level audio verification
- `src/export.js` — verify the recorded file before reporting `audioIncluded`
- `src/components/ExportDialog.jsx` — accurate warning, "Export with sound" retry
- `test/export.test.mjs` — audio verification and false-positive regression tests
- `test/mobile.test.mjs` — new: 44 px touch targets and Android viewport contract
- `.gitignore` — QA artefacts

## Dependency audit

`npm audit` reports 2 advisories, both in the **development** toolchain, neither present
in the built bundle:

| Package | Severity | Kind | Affected | Fixed in |
|---|---|---|---|---|
| `vite` | high | direct devDependency (installed 5.4.21) | `<= 6.4.3` | `8.4.1` |
| `esbuild` | moderate | transitive via vite | `<= 0.24.2` | via vite |

Advisories include `server.fs.deny` bypass, cross-origin script execution through Vite
custom middleware, and `launch-editor` Windows argument handling. The only version npm
offers as a fix is `vite@8.4.1`, a major upgrade that also requires a `@vitejs/plugin-react`
major (its peer range stops at Vite 7). That is not a forced upgrade to make inside a QA
pass: it belongs in its own PR with the full test/build matrix. Runtime exposure of the
shipped app is nil — `dist/` is static HTML, JS and CSS.

## TGG Mobile Companion — assessment

A mobile-first QA dashboard is worth building, but the data should not be invented: the
useful version reads the same sources this pass did.

- **Host:** static Worker + `env.ASSETS` on Freebuff Sites, no Chrome extension. The
  editor and the dashboard then share one Android-friendly surface.
- **Data:** GitHub API for branch/commit/PR/checks (release status, build status) and the
  `npm audit --json` summary; the test numbers come from a committed `qa-report.json`
  written by `npm test` rather than being scraped.
- **Screens:** build + test summary at the top, failed tests next with their assertion
  text, then open bugs with the fix commit that closed them, then deployment status.
- **Auth:** none needed for a read-only status page; if per-user views are wanted, Sign in
  with Freebuff rather than a second account system.
- **Cost:** roughly one page plus one JSON contract; the risky part is CI producing the
  JSON honestly, not the UI.

## Limits — not tested, do not claim

- No physical Android device, no Android Chrome, no Android system WebView. All touch
  behaviour was emulated pointer input in desktop Chromium.
- No real MP4/H.264 or HEVC media recorded on a phone camera; only generated stills and
  WAV audio plus procedural scenes.
- No long session soak (the longest continuous session in this pass was a few minutes of
  editing) and no device memory-pressure testing.
- WebM exports still carry no duration header; MP4 does. Unchanged, inherent to
  `MediaRecorder`.
- Imported video audio is muted by design; only the A1 soundtrack is mixed.
- Disk-backed download on a phone (Gallery/Downloads notification) was not exercised; the
  download was captured in desktop Chromium.
