# FlowRead

A teleprompter overlay for Windows. It follows your voice, stays on top of other windows, and is left out of screen recordings.

- **Voice pacing:** listens to your microphone and keeps the line you are reading on a fixed reading line.
- **Timed pacing:** scrolls at a set number of words per minute. No microphone or internet needed.
- **Assistant:** shows a live transcript. When someone asks a question, Claude suggests short answers.

## Install

Run `FlowRead-Setup-2.0.0.exe`, or `FlowRead-Portable-2.0.0.exe` without installing. The files are not signed, so Windows SmartScreen shows a warning the first time: choose *More info*, then *Run anyway*.

To run from source, install Node.js 20 or newer, then:

```
npm install
npm start
```

`Baslat.bat` does the same with a double-click.

## Speech recognition key

Voice pacing uses [Deepgram](https://deepgram.com). Add your key in **Settings → Screen & audio → API keys**. It is encrypted with your Windows account and never shown again. The assistant needs an Anthropic key in the same place.

A `.env` file still works, in the project folder or next to the `.exe`. A key saved in Settings wins over `.env`. See `.env.example` for every option.

## Reading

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
| Page Up / Page Down | Previous / next slide | + / − | Text size |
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
- The Windows *Open file* dialog is hidden too, a moment after it opens. To be safe, load scripts before you record.

## Development

| Command | Purpose |
|---|---|
| `npm test` | Unit tests, including replays of real speech recognition |
| `npm run test:sim` | Simulated readings with stumbles, skips and recognition errors |
| `npm run test:e2e` | Drives the real app in throwaway profiles. The capture test needs `ffmpeg` |
| `npm run dist` | Builds the installer and portable app into `dist/` |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the modules and what must stay compatible with version 1.

**Local speech recognition:** set `STT_PROVIDER=whisper` and `STT_WS_URL`. The protocol is documented in [stt/whisper-local.js](stt/whisper-local.js).

**`electron.exe` not found:** run `node node_modules/electron/install.js`.
