# Android device checklist — TGG CUT STUDIO

Everything in `docs/ANDROID-BETA-REPORT.md` was measured in desktop Chromium with
Android emulation. The checks below are the ones that need real hardware, because
they depend on the OS lifecycle, the real media picker and the Downloads
provider — none of which a desktop browser can impersonate.

Run each block on the phone, in Chrome, against the QA build. Record pass/fail
and anything surprising; a "fail" with a screenshot is more useful than a
careful "probably fine".

**Record once, at the start**

- Chrome version (`chrome://version` → first line)
- Android version and device model
- Whether the tab came from a normal Chrome tab or an installed shortcut / PWA

---

## 1. Backgrounding during an export

Emulation could not test this: freezing the headless renderer wedged the page, so
anything about a real background/foreground cycle is unknown.

1. Import two clips, keep the cut around 10–15 s.
2. Start an export and let it reach roughly 30 %.
3. Press Home (do not switch apps with the recents gesture; Home is the cleanest
   background case). Wait 10 s.
4. Reopen Chrome from the launcher (not from recents) and return to the tab.
5. Watch what the dialog does.

**What we already know the code does:** `MediaRecorder` capture is wall-clock, so
a backgrounded tab hands back an empty file (the dialog then errors with "Keep
this tab in the foreground and export again") or finishes early with a short file.
Both are honest failures, not hangs.

**Pass:** a clear message appears, Cancel/Done works, and a second export
succeeds without reloading. **Fail:** spinner forever, or a download that no
player opens. If it downloads, check the file plays and has the right length.

Repeat with a 30 s screen-off (lock the phone mid-export) — screen off is the
harshest case for a mobile browser.

## 2. Long export

1. Build a cut of at least 60 s (duplicate one clip several times).
2. Export at "Standard" 1080 × 1920.
3. Time it. A desktop Chromium run needed ~27 s of wall clock for an 11 s cut, so
   a phone will be slower than real time; the question is whether it finishes.

**Pass:** file downloads, plays, has sound, and the progress bar actually moves.
**Fail:** the tab is killed (Chrome reloads the page), or the file is truncated.
Note the point at which memory pressure hits — that is the number we need.

## 3. Gallery import

The media bin uses the file picker. On Android that means the system Photo Picker
or the Files app, both of which can hand back content URIs and HEIC images.

1. Import one video from the camera (Photos app), one HEIC photo and one MP3.
2. Confirm each appears with a thumbnail and a duration.
3. Reload the page and confirm all three come back (IndexedDB restore).

**Pass:** all three import, thumbnails render, they survive a reload.
**Fail:** HEIC renders as a black/blank frame, or a large video fails to probe
(the importer gives up after 15 s — report how long it took).

Also try importing a 2-minute 4K video, which is the realistic "I shot it on my
phone" case: it is the first media size we could not test here (browser upload
limits stopped at 25 MB).

## 4. Downloads export

1. Export a short clip.
2. Tap Download and confirm the notification / Downloads entry appears.
3. Open the file from Downloads and from the Gallery/Photos app.
4. Check duration, audio and orientation (portrait project must stay portrait).

**Pass:** the file is playable from both apps without a re-encode.
**Fail:** a black thumbnail in Gallery, no audio, or a "can't play" error — note
the container shown in the export dialog (`video/mp4;codecs=avc1…` vs WebM).

## 5. Touch and layout spot-check

Measured to 44 px in emulation at 412 × 915; confirm on the real screen.

- Transport buttons, Guides toggle, project-name field: comfortable to hit.
- Trim handles are intentionally 34 px wide — check they are still usable with a
  thumb, and say so if they are not.
- Rotate to landscape and back mid-edit: nothing should disappear or overflow.

## 6. Report back

For each block: pass/fail, what you saw, and if it failed, a screenshot plus the
Chrome version. If the tab reloaded unexpectedly, say when — that is memory
pressure and it is the most valuable single data point in this list.
