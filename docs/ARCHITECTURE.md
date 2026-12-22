# FlowRead architecture and module contract

Electron, plain JavaScript, no bundler. The page is loaded from `file://` and must stay there: saved scripts live in that origin's localStorage. Main process is CommonJS, renderer is native ES modules.

## Compatibility rules
- `userData` stays `%APPDATA%/presenter-notes-overlay` (`flowread.dataFolder` in `package.json`). `FLOWREAD_USER_DATA` overrides it for tests. The portable build uses `FlowRead Data` next to its `.exe`; when that folder cannot be written it falls back to the `%APPDATA%` folder and says so.
- v1 localStorage keys keep name and format: `mode source micId script fontSize lineHeight readStyle focusPos col profile profiles marker slides settingsTab`.
- v1 `settings.json` keys keep name and format: `displayId bounds opacity bindings`. `opacity` now means background opacity.
- `hash()` and word indices in `script-parser.mjs` must not change; saved slide marks depend on them.
- Renderer never sees API keys. `sandbox`, `contextIsolation` stay on. CSP has no inline script.

## Layout
| Area | Files |
|---|---|
| State, startup, script format | `renderer/state.mjs`, `boot.mjs`, `script-parser.mjs` |
| Following and scrolling | `renderer/tracker.mjs`, `text-normalize.mjs`, `follow.mjs`, `playback.mjs`, `scroll-controller.mjs` |
| Audio and speech | `renderer/audio-session.mjs`, `stt/` |
| Interface | `index.html`, `styles/`, `renderer/chrome.mjs`, `controls.mjs`, `icons.mjs`, `reader-view.mjs`, `slides.mjs`, `editor.mjs`, `settings.mjs`, `shortcuts.mjs`, `assistant.mjs`, `profiles.mjs` |
| Main process | `main.js`, `main/`, `preload.js`; the wheel over other apps: `main/global-scroll.js` |
| Updates | `main/updater/`, `renderer/updates.mjs`, `build/installer.nsh` |
| Releases | `scripts/release/`, `.github/workflows/`, `build.bat`, `release.bat` |
| Tests | `tests/unit/`, `tests/sim/`, `tests/e2e/` |

## Events (`on(name, fn)` / `emit(name, data)` from `state.mjs`)
| Event | Data | Emitted by |
|---|---|---|
| `pointer` | `{ pointer, prev, reason }`, reason: `speech resync timed scroll manual undo load` | follow |
| `playback` | `{ status, pacing, countdown }`, status: `ready countdown running paused`; countdown: seconds left or 0 | follow/playback |
| `tracking` | `{ status, canUndo }`, status: `following holding searching` | follow |
| `audio` | `{ status, message? }`, status: `off connecting live error` | audio-session |
| `transcript` | `{ text, isFinal }` | audio-session |
| `capture` | CaptureStatus | boot |
| `view` | none; typography, column or size settings changed | profiles |
| `mode` | none; `state.mode` switched between follow and assist | controls |

## `renderer/follow.mjs`
The only module that changes `doc.pointer`.
`handleTranscript(ev)`, `scriptLoaded({ restore })`, `jumpTo(i)`, `nudge(n)`, `restart()`, `prevSentence()`, `nextSentence()`, `undoJump()`, `togglePlay()`, `startCountdown()`, `setPacing('voice'|'timed'|'scroll')`, `setWpm(n)`, `getPlayback()`.
- Voice pacing is `running` at launch, as in v1. Paused ignores speech. Timed pacing starts `ready` and needs no microphone. Scroll pacing has nothing to play: the pointer follows your own scrolling.
- Persists `position` as `{ hash, pointer }`; restored only when the script hash matches.

## `renderer/tracker.mjs` (pure)
`createTracker(words)` where `words` is `[{ n, raw }]`, returning
`{ update({ text, isFinal, start?, duration?, words? }), moveTo(i), reset(), undo(), pointer, log }`.
`update` returns `{ pointer, changed, reason, status }`.

## `renderer/scroll-controller.mjs`
The only module that sets `scrollTop` on `#follow`. `scheduleScroll(instant = false)` keeps the current word's line on the reading line; `manualScroll(deltaPx)`; `isManual()`. `wheelStep(notches)` turns wheel steps into pixels and `glideBox(box, deltaPx)` glides any other list. A jump ends a glide.
Reading line position: `readingRatio()` returns `{ top: 0.12, upper: 0.26, center: 0.5 }[state.focusPos]`.
It relies on reader-view for `wordBox(i)`.

## `main/global-scroll.js`
Sends `command wheel <notches>` while the keys in `settings.scrollKey` are held. The low-level mouse hook exists only during that time, is renewed every half second, and swallows the wheel, so the app under the pointer stays still. The mark beside the pointer is its own window with the same capture protection; when Windows does not confirm the protection, it is not shown.

## `renderer/reader-view.mjs`
- `renderScript()` builds the DOM from `parseScript()` and fills `doc.words[i].el`, `doc.heads[i].el`, `doc.paras`, `doc.sentences`. Does not move the pointer.
- `paint(prev, next)` updates classes only for affected words and sentences. `follow.mjs` calls it.
- `wordBox(i)` returns `{ top, height }` of the word's visual line inside `#follow` content.
- `#follow` is the scroll container. Top and bottom padding must allow the first and last line to reach the reading line. Use CSS variable `--reading-ratio`, set by `applyView()`.

## Interface functions other modules may call
`chrome.status(msg, { info, ms })`, `chrome.renderChrome()`, `profiles.applyView()`, `profiles.switchProfile(name)`, `profiles.placeUnderCamera()`, `slides.computeSlides()`, `slides.updateSlideLabel()`, `slides.gotoSlide(n)`, `slides.slideStep(dir)`, `slides.onScriptChanged(isNew)`, `slides.enterMarking()/leaveMarking()`, `editor.enterEdit()/leaveEdit()`, `assistant.ask()/clearAssist()/scrollActive(dir)/onAssistTranscript(text, isFinal)`, `settings.openSettings()/closeSettings()/refreshMics()`, `shortcuts.refreshBindings()/ACTION_LABELS/bindInfo`, `controls.initControls()`, `controls.showJumpDigits(textOrNull)`, `controls.setWindowState({ ghost, opacity })`.

## New state fields (persisted by `applyView()` unless noted)
`fontWeight` 300–700, `textOpacity` 0.3–1, `highlight` `sentence|line|word|off`, `pacing` `voice|timed|scroll` and `wpm` 60–260 (persisted by follow), `countdown` seconds 0–10 (0 = off).

## IPC (exposed by `preload.js`)
- `capture.get()/set(on)` resolve to and `capture:status` pushes CaptureStatus: `{ supported, enabled, state, affinity, message }`, state: `on off failed unsupported unverified`. `on` only when `GetWindowDisplayAffinity` returned `0x11`.
- `keys.status()` → `{ deepgram, anthropic, encryptionAvailable }`, each source `settings|env|none`. `keys.set('deepgram'|'anthropic', value)` with `''` to remove → same shape plus `ok`, `error?`.
- `win.expand(w, h)` / `win.restore()`: temporary bounds that are never remembered as the user's placement.
- `ghost.set(on)`, `ghost.hover(over)`.
- `getConfig()` adds `version`, `capture` (CaptureStatus), `keys`.

## Actions (ids shared by `main/bindings.js` and `shortcuts.mjs`)
v1 ids are unchanged. New ids and default key after the prefix:
`play-pause` Enter, `countdown` 3, `prev-sentence` B, `next-sentence` N, `undo-jump` Z, `toggle-pacing` A, `speed-down` `,`, `speed-up` `.`
Each sends a command with its id; speed commands send `speed` with -10 or 10.

## Language
All user-visible text is English, sentence case, short and plain. No Turkish strings remain in the app.

## Updates
**Trust.** Each release has `update.json`: `{ manifest, signature }`, where `signature` is Ed25519 over the exact `manifest` text. `main/updater/manifest.js` opens it with the public keys in `main/updater/keys.json`. Manifest: `{ schema: 1, app: 'flowread', version, channel: 'stable'|'beta', date, notes, files: { setup, portable } }`, each file `{ name, size, sha256 (hex), sha512 (base64) }`. Versions are `x.y.z` or `x.y.z-beta.n`. Nothing unsigned is trusted. Authenticode is separate and optional.

**Discovery.** `flowread.feed` in `package.json` is `{ owner, repo }`, or `{ url }` for tests. Base URLs: `https://github.com/OWNER/REPO/releases` and `https://api.github.com/repos/OWNER/REPO/releases`; with `url` both are below it (`URL/releases`, `URL/api/releases`). Only `https:` is accepted, or `http:` on `127.0.0.1`.
Stable reads `<releases>/latest/download/update.json`. Beta lists `<api>?per_page=30`, takes the highest non-draft version, and reads `<releases>/download/v<version>/update.json`. Files are at `<releases>/download/v<version>/<name>`. Stable never accepts a beta. Nothing accepts the current or an older version.

**Download.** Installed: electron-updater with a custom provider fed by the verified manifest; automatic install, downgrade, web installer and differential download are off. Portable: manual download to the folder of the `.exe`, resumable `.part`, then rename. Both check size and SHA-256 from disk afterwards. The app never replaces a portable `.exe`.

**Install.** Only for a per-user install, on quit or on "Restart and update", never when Windows is shutting down. The app copies its folder to `%LOCALAPPDATA%\<package name>-recovery\previous`, writes `job.json`, registers a RunOnce entry and starts the copy, renamed `<productName> Recovery.exe`, with `--recover`. That helper has no window. It waits for the app to exit, saves user data and the uninstall registration, checks the installer again, runs it with `/S --updated`, then runs the new version with `--startup-check=<file>`. If anything fails it puts folder, registration and user data back; the old version is copied in full before the new one is removed. If FlowRead was installed by hand in the meantime, the job ends without changing it. Setup installs only into a new or empty folder or over FlowRead, because updating and uninstalling delete the whole folder. Every step is recorded first, so an interrupted run can be finished at the next login or app start.

**`updates` in `preload.js`**
- `get()`, `check()`, `download()`, `cancel()`, `retry()`, `setPrefs(partial)` resolve to UpdateStatus; `onStatus(cb)` pushes it.
- `install()` → `{ ok, error? }`: restart and update (installed) . `reveal()` → shows the downloaded portable file in its folder. `openReleases()` opens the releases page in the browser.
- `whatsNew()` → `{ version, notes } | null`, not null once after a version change; `dismissWhatsNew()`. `changelog()` → text of `CHANGELOG.md`.
- UpdateStatus: `{ supported, portable, canInstall, state, currentVersion, latestVersion, date, size, notes, progress, lastCheck, error, result, prefs, dataFallback }`.
  - `state`: `idle checking current available downloading verifying ready installing failed offline`.
  - `progress`: `{ percent, transferred, total } | null`. `lastCheck`: ms or null. `error`: `{ code, message } | null`, message is plain English.
  - `result`: `{ ok, from, to, message } | null`, outcome of the last install until the next check.
  - `prefs`: `{ check, download, installOnQuit, notify, channel }`, defaults `true, true, true, true, 'stable'`, stored in `settings.json` under `updates`.
- `supported` is false when the app is not packaged.
- `updates:busy` (send): the page reports `true` while someone is reading or has unsaved text. While busy no automatic download starts.
