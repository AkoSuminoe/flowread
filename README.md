# FlowRead

**A teleprompter for Windows that listens.** It follows your voice while you read, holds its place when you stumble, and can leave itself out of screen recordings.

![Platform: Windows](https://img.shields.io/badge/platform-Windows-343946?style=flat)
![Electron 45](https://img.shields.io/badge/Electron-45-4FA8A8?style=flat)
![Vanilla ES modules](https://img.shields.io/badge/UI-vanilla_ES_modules-343946?style=flat)
![Tests: 42 unit, 40 end to end](https://img.shields.io/badge/tests-42_unit_%7C_40_end_to_end-4FA8A8?style=flat)

[![FlowRead from start to finish: paste a script, countdown, voice following, a stumble, a skipped line, timed pacing, settings, and hiding from the recording](docs/demo/flowread-demo.gif)](docs/demo/flowread-demo.mp4)

*The real app in a real screen capture ([watch as video](docs/demo/flowread-demo.mp4)). The spoken words are scripted so the demo is repeatable. In step 8 the window is still on the screen; Windows leaves it out of the capture.*

## What it does

- **Follows your voice.** The line you are reading stays at one height, near your camera.
- **Forgives mistakes.** Pause, repeat yourself or go off script and it waits. Skip a sentence and it catches up.
- **Works without a microphone.** Timed pacing scrolls at a set number of words per minute, offline.
- **Stays out of recordings.** One switch asks Windows to exclude the window, then checks that the setting is active.
- **Stays out of the way.** Always on top, see-through, click-through, and controlled by global shortcuts.

| Reading | See-through |
|---|---|
| ![Reading view with the current sentence bright and the current word underlined](docs/screenshots/reading.png) | ![See-through view over other content](docs/screenshots/see-through.png) |
| **Countdown** | **Settings with live preview** |
| ![Countdown over the dimmed script](docs/screenshots/countdown.png) | ![Settings with a live preview](docs/screenshots/settings.png) |

## The hard problem

Following a voice sounds simple: find the last few words in the script and scroll there. The first version did that, and it could jump six lines ahead in the middle of a sentence.

Two things caused it. Live speech recognition keeps revising itself, so a partial result can shrink, vanish and come back, and the same words were counted twice. And people repeat phrases: "I want to" appears many times in a speech, so the last three words often matched the wrong place. In one live session the position jumped from word 12 to word 55.

The [tracker](renderer/tracker.mjs) now works differently:

1. **It aligns the whole phrase**, starting from the last confirmed position, and holds still when a partial result shrinks or empties. Extra speech costs nothing, skipping script text costs points, and rare words count for more than common ones.
2. **A long jump needs evidence.** To recover after a skip, the phrase must share at least two words with the new place that do not occur near the current one, or match ten words or more.
3. **Mistakes can be undone.** Rereading moves the position back, and one shortcut undoes the last jump.

| | First version | Now |
|---|---:|---:|
| False jumps in 2,800 simulated readings of deliberately repetitive scripts | 1,772 | 17 |
| Words needed to catch up after a skipped sentence (median) | 3 | 4 |

The simulation adds stumbles, skips and recognition errors. On ordinary scripts it found no false jumps. The 17 that remain are mostly about one line long.

## How it fits together

```mermaid
flowchart LR
    mic[Microphone] --> audio
    subgraph Renderer [Renderer, sandboxed]
        audio[audio-session] -->|transcript| follow[follow]
        follow <-->|position| tracker[tracker]
        follow --> view[reader-view]
        settings[settings]
    end
    audio <-->|audio, speech events| bridge[preload bridge]
    settings -->|capture switch| bridge
    bridge <--> main[Main process]
    main <-->|WebSocket| stt[Deepgram or local server]
    main <-->|set and read back| win[Win32 display affinity]
```

- **[Capture protection](main/capture-protection.js)** calls the Windows API, reads the result back, and only then reports success. A test takes real captures with three Windows methods: the window is fully visible with hiding off and absent with it on.
- **[Audio sessions](renderer/audio-session.mjs)** discard late audio and transcripts that belong to an earlier session, so stale results cannot move the text.
- **[Text matching](renderer/text-normalize.mjs)** treats "30 percent", "30%" and "thirty percent" as the same words, while each one stays tied to what is shown on screen.
- **[Key storage](main/keys.js)** encrypts API keys with the user's Windows account. The page can save a key but never read one back.

No bundler and no UI framework: the interface is plain HTML, CSS and JavaScript modules. A 10,000-word script renders in about 40 ms. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module contract.

## Testing

| Suite | What it proves |
|---|---|
| **Unit** · `npm test` | 42 tests, including replays of real speech recognition output |
| **Simulation** · `npm run test:sim` | Thousands of imperfect readings; any false jump on an ordinary script fails the run |
| **End to end** · `npm run test:e2e` | 40 tests that drive the real app, with a fake microphone and real screen captures |

**Stack:** Electron 45 · JavaScript · WebSockets · Deepgram · Win32 through koffi · node:test · Playwright · electron-builder

**Known limits:** not yet tested with OBS, Teams, Zoom or Windows 10, or across monitors with different scaling. A camera, capture card or mirrored display still shows the window.

---

## Install

Install Node.js 22.12 or newer, then:

```
git clone https://github.com/AkoSuminoe/flowread.git
cd flowread
npm install
npm start
```

Double-clicking `start.bat` installs what is missing and starts the app. `npm run dist` builds an installer and a portable `.exe` into `dist/`. They are not signed, so Windows SmartScreen shows a warning the first time.

FlowRead opens with a sample script. Timed pacing works straight away; voice pacing needs a speech recognition key or your own local server.

## Speech recognition key

Voice pacing uses [Deepgram](https://deepgram.com). Add your key in **Settings → Screen & audio → API keys**. It is encrypted with your Windows account and never shown again. The optional assistant, which shows a live transcript and suggests short answers to questions, needs an Anthropic key in the same place.

A `.env` file still works, in the project folder or next to the `.exe`. A key saved in Settings wins over `.env`. See `.env.example` for every option.

## Using it

Paste or open a script, then read aloud. The current sentence is bright, the current word is underlined, and text you have read fades.

- Pause, repeat yourself, stumble or go off script: the text waits for you.
- Skip a sentence: the text catches up after a few words. **Undo jump** takes you back.
- Click any word to continue from there. Scroll by hand to look ahead; following resumes when you read on.
- Closing the app keeps your place in the script.

**Script format:** plain text. A line starting with `#` is a slide heading, shown but not read. `**words**` are highlighted.

**On camera:** use *Place under camera*, a line length of 26 to 32 characters, and the reading line set to *Top* or *Upper*. This keeps your eyes near the lens.

## Shortcuts

All shortcuts work while another app is in front. New installs use **Ctrl+Shift+Alt** plus:

| Key | Action | Key | Action |
|---|---|---|---|
| Enter | Pause or resume | S | Settings |
| 3 | Start countdown | E | Edit or save script |
| B / N | Previous / next sentence | H | Hide or show FlowRead |
| Z | Undo last jump | G | Click-through on or off |
| R | Back to the start | U | Place under camera |
| ← / → | Back / forward 5 words | P | Sitting or standing profile |
| Page Up / Page Down | Start of this slide, or previous / next slide | + / − | Text size |
| J, then a number | Go to a slide | 9 / 0 | Background opacity |
| K | Mark slides | A | Voice or timed pacing |
| ↑ / ↓ | Scroll | , / . | Slower / faster |
| T | Reader or assistant | Space | Ask Claude |
| M | Microphone or system audio | C | Clear transcript |
| Q | Quit | | |

Change any of them in **Settings → Shortcuts**, including mouse buttons. With the FlowRead window focused, Space pauses and ← / → move by sentence.

## Hide from Screen Capture

On by default. FlowRead asks Windows to exclude its window from capture, then reads the setting back. The status under the switch tells you what Windows reported.

"Windows confirms this window is excluded" means the setting is active. It does not prove that every recorder respects it, so make a short test recording with your own setup.

- Needs Windows 10 version 2004 or later.
- A camera pointed at your screen, a hardware capture card, a mirrored display or a projector still shows the window.
- The Windows *Open file* dialog is hidden too, but only a moment after it opens. To be safe, load scripts before you record.

## Development notes

The end-to-end tests run in throwaway profiles. The capture test needs `ffmpeg` on the path.

**Local speech recognition:** set `STT_PROVIDER=whisper` and `STT_WS_URL`. The protocol is documented in [stt/whisper-local.js](stt/whisper-local.js).

**`electron.exe` not found:** run `node node_modules/electron/install.js`.

## Author

**Yasin Berktan Solmaz** · [github.com/AkoSuminoe](https://github.com/AkoSuminoe)
