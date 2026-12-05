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
| Unit tests after | 69 pass / 0 fail (7 new) |
| Build | exit 0, 60 modules, `index-BDCJoSGV.js` 272.09 kB (87.34 kB gzip), CSS 45.82 kB |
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

## Second review pass

Independent review of the published commit (`dfdcaad`) plus an upgrade probe:

- **The audio probe read the whole file.** `exportProject` built a `Uint8Array` of the entire export just to look at container metadata — a second in-memory copy of a file that can be hundreds of megabytes on a phone. `fileHasAudio` now reads at most two 4 MB windows (head, plus the trailer for an MP4 written with `moov` last); three tests pin the byte budget and the trailer case.
- **Three fine-motor controls were still under 44 px.** Measured at 412 px with `pointer: coarse`: transport buttons 34×32, Guides 24 px tall, the project-name field 16.5 px tall. `.t-btn`, `.guides-btn` and `.project-name` are now 44 px tall; re-measured 44×44, 66×44 and 41×44 with no horizontal overflow. Trim handles stay 34 px wide on purpose — a 412 px timeline cannot spare 44 px twice, and the clip body drags too.
- **Memory:** importing a 15.8 MB / 90 s stereo WAV raised the JS heap from 7.5 MB to 108.9 MB. That is the dominant cost of a large import and the number to watch on a phone.
- **Android UA run:** with a Pixel / Android 14 UA string the app renders at 412×915, `(pointer: coarse)` is true, there is no horizontal overflow, and `MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,m4a.40.2')` is false while the export still completes as `video/mp4;codecs=avc1.42E01E` through the next candidate in `pickMimeType`.
- **Cancel and restart:** cancelling mid-render returns to idle with no error; the next export of the same 11 s cut finished in about 27 s at 0.7 MB, with no "no sound" warning.
- **Reload recovery:** reloading the page restored the project (5 clips) with no dialog left open, and export stayed usable.
- **Backgrounding is still unverified.** Two attempts to freeze the renderer (CDP `Page.setWebLifecycleState`) mid-export left the headless page unresponsive for the rest of the run. The app itself came back on reload, but that proves nothing about a real Android background/foreground cycle — test it on the phone.

## Dependency advisories — measured path

`npm audit` reports `vite` high (`<=6.4.3`) and `esbuild` moderate (`<=0.24.2`, pulled in by vite as `^0.21.3`). npm's suggested fix is `vite@8.4.1`, a major that also needs `@vitejs/plugin-react@6` (peer `vite: ^8`).

A smaller path is verified: **`vite@6.4.6`**. It is outside the vulnerable range, depends on `esbuild ^0.25.0`, and the installed `@vitejs/plugin-react@4.7.0` already declares `vite: ^4.2.0 || ^5 || ^6 || ^7`. Tested in a scratch copy of this tree: install clean, `npm test` 66/66 (that commit's suite), `vite build` exit 0 (56 modules, 273.81 kB JS at 88.04 kB gzip), and `npm audit` reports **0 vulnerabilities**. Both packages are dev-only and absent from `dist/`; the upgrade belongs in its own PR, not this one.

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
