# FlowRead architecture and module contract

Electron, plain JavaScript, no bundler. The page is loaded from `file://` and must stay there: saved scripts live in that origin's localStorage. Main process is CommonJS, renderer is native ES modules.

## Compatibility rules
- `userData` stays `%APPDATA%/presenter-notes-overlay`. `FLOWREAD_USER_DATA` overrides it for tests.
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
| Main process | `main.js`, `main/`, `preload.js` |
| Tests | `tests/unit/`, `tests/sim/`, `tests/e2e/` |

## Events (`on(name, fn)` / `emit(name, data)` from `state.mjs`)
| Event | Data | Emitted by |
|---|---|---|
| `pointer` | `{ pointer, prev, reason }`, reason: `speech resync timed manual undo load` | follow |
| `playback` | `{ status, pacing, countdown }`, status: `ready countdown running paused`; countdown: seconds left or 0 | follow/playback |
| `tracking` | `{ status, canUndo }`, status: `following holding searching` | follow |
| `audio` | `{ status, message? }`, status: `off connecting live error` | audio-session |
| `transcript` | `{ text, isFinal }` | audio-session |
| `capture` | CaptureStatus | boot |
| `view` | none; typography, column or size settings changed | profiles |
| `mode` | none; `state.mode` switched between follow and assist | controls |

## `renderer/follow.mjs`
The only module that changes `doc.pointer`.
`handleTranscript(ev)`, `scriptLoaded({ restore })`, `jumpTo(i)`, `nudge(n)`, `restart()`, `prevSentence()`, `nextSentence()`, `undoJump()`, `togglePlay()`, `startCountdown()`, `setPacing('voice'|'timed')`, `setWpm(n)`, `getPlayback()`.
- Voice pacing is `running` at launch, as in v1. Paused ignores speech. Timed pacing starts `ready` and needs no microphone.
- Persists `position` as `{ hash, pointer }`; restored only when the script hash matches.

## `renderer/tracker.mjs` (pure)
`createTracker(words)` where `words` is `[{ n, raw }]`, returning
`{ update({ text, isFinal, start?, duration?, words? }), moveTo(i), reset(), undo(), pointer, log }`.
`update` returns `{ pointer, changed, reason, status }`.

## `renderer/scroll-controller.mjs`
The only module that sets `scrollTop` on `#follow`. `scheduleScroll(instant = false)` keeps the current word's line on the reading line; `manualScroll(deltaPx)`; `isManual()`.
Reading line position: `readingRatio()` returns `{ top: 0.12, upper: 0.26, center: 0.5 }[state.focusPos]`.
It relies on reader-view for `wordBox(i)`.

## `renderer/reader-view.mjs`
- `renderScript()` builds the DOM from `parseScript()` and fills `doc.words[i].el`, `doc.heads[i].el`, `doc.paras`, `doc.sentences`. Does not move the pointer.
- `paint(prev, next)` updates classes only for affected words and sentences. `follow.mjs` calls it.
- `wordBox(i)` returns `{ top, height }` of the word's visual line inside `#follow` content.
- `#follow` is the scroll container. Top and bottom padding must allow the first and last line to reach the reading line. Use CSS variable `--reading-ratio`, set by `applyView()`.

## Interface functions other modules may call
`chrome.status(msg, { info, ms })`, `chrome.renderChrome()`, `profiles.applyView()`, `profiles.switchProfile(name)`, `profiles.placeUnderCamera()`, `slides.computeSlides()`, `slides.updateSlideLabel()`, `slides.gotoSlide(n)`, `slides.slideStep(dir)`, `slides.onScriptChanged(isNew)`, `slides.enterMarking()/leaveMarking()`, `editor.enterEdit()/leaveEdit()`, `assistant.ask()/clearAssist()/scrollActive(dir)/onAssistTranscript(text, isFinal)`, `settings.openSettings()/closeSettings()/refreshMics()`, `shortcuts.refreshBindings()/ACTION_LABELS/bindInfo`, `controls.initControls()`, `controls.showJumpDigits(textOrNull)`, `controls.setWindowState({ ghost, opacity })`.

## New state fields (persisted by `applyView()` unless noted)
`fontWeight` 300–700, `textOpacity` 0.3–1, `highlight` `sentence|line|word|off`, `pacing` `voice|timed` and `wpm` 60–260 (persisted by follow), `countdown` seconds 0–10 (0 = off).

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
