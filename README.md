# Presenter Notes Overlay

A small always-on-top notes window for your second monitor. Microsoft Teams screen sharing, recordings and screenshots don't capture it.

- **Follow mode (teleprompter):** listens to your microphone and highlights your place in the script as you read it.
- **Assist mode:** shows a live transcript of the mic or system audio. When someone asks a question, a short answer from Claude appears that you can say out loud.

API keys stay in the Electron main process. The UI never sees them.

## Setup

1. Install **Node.js 20 or newer** from https://nodejs.org.
2. In this folder, run:
   ```
   npm install
   ```
3. Copy `.env.example` to `.env` and fill it in:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   DEEPGRAM_API_KEY=...
   CLAUDE_MODEL=claude-sonnet-5-5
   DEEPGRAM_LANG=en
   ```
4. Start the app:
   ```
   npm start
   ```
   The overlay opens at the top centre of your primary monitor, the one in front of you, so you can read near the camera. Pick another monitor in Settings and it opens there from then on.

On first use, Windows may ask for microphone permission. Allow it under *Settings → Privacy & security → Microphone → Let desktop apps access your microphone*.

## Hotkeys

The default prefix is **Ctrl+Alt**. It's not Ctrl+Shift because Teams uses Ctrl+Shift+M (mute) and Ctrl+Shift+E (share screen), and a global hotkey would take those keys away from Teams. To change the prefix, set `HOTKEY_PREFIX` in `.env`, e.g. `HOTKEY_PREFIX=CommandOrControl+Shift`.

| Keys (prefix +) | Action |
|---|---|
| S | Open / close settings |
| PageDown | Next slide |
| PageUp | Start of this slide (press again: previous slide) |
| J, then a number | Jump to slide N (e.g. J, 7). Enter jumps at once, Esc cancels |
| K | Slide marking mode |
| U | Put the window right under the camera |
| P | Switch profile: sitting ↔ standing |
| H | Hide / show overlay |
| T | Switch mode (Follow ↔ Assist) |
| E | Edit / save script |
| R | Reset script position to start |
| ← / → | Move position back / forward 5 words |
| + / − | Font size up / down |
| G | Ghost mode (clicks pass through to the window behind) |
| 9 / 0 | Opacity down / up (0.2 – 1.0, default 0.92) |
| Space | Ask Claude now |
| M | Switch audio source (microphone ↔ system audio) |
| C | Clear transcript and answer |
| ↑ / ↓ | Scroll transcript (or script) |
| Q | Quit |

Every shortcut can be changed in **Settings → Kısayollar**. Click *Değiştir*, then press a key combination or a mouse button (middle click, side buttons, or Ctrl/Alt/Shift + any click). Plain left or right clicks can't be assigned. You can also give each slide its own "go to slide N" shortcut. Keyboard shortcuts need at least one modifier, except F1–F24 and numpad keys. Mouse shortcuts use the `uiohook-napi` global hook. Custom bindings, window position and opacity are saved in `settings.json` in Electron's userData folder.

**Keyboard notes:**
- On layouts that use **AltGr** (German, Turkish, Polish, …), Ctrl+Alt is the same as AltGr. While the app runs, it would catch characters like AltGr+Q (`@`) or AltGr+E (`€`). Use `HOTKEY_PREFIX=CommandOrControl+Shift+Alt` instead.
- Some Intel graphics drivers use Ctrl+Alt+Arrow to rotate the screen. Turn that off in the Intel graphics control panel, or change the prefix.
- If another app already owns a hotkey, the app lists the failed keys in the status line at startup.

## Using it

**Settings (prefix + S, or the ⚙ button):** monitor, audio source (any microphone or system audio), font size, line spacing, how text you've already read looks (dim / very faint / hidden / unchanged), where the reading line sits, script loading, slides and shortcuts.

**Script format:** plain text. A line starting with `#` is a slide heading (e.g. `# 3 · Literature · ~40 sn`); it's shown but not read. `**words**` are shown as highlighted keywords. [scripts/wattscale.txt](scripts/wattscale.txt) is a ready example and loads automatically on first start.

**Slides:** when a script has `#` headings, each heading starts a slide. If it has none, the app asks whether to use paragraphs as slides or let you mark them yourself. In marking mode (prefix + K), click a word to start a slide there, click a badge to remove it, and right-click a badge to name it. While you ad-lib, tracking waits where it is. When you get back to a slide, jump to it (prefix + J, then the number) and tracking continues from there. You can also click any word to continue from that word.

**Follow mode:** paste your script (E), then press E again to save. Read aloud and the highlighting follows you:
- words already read: dimmed green
- current word: yellow
- words still to come: normal

The view keeps the current word centred. You can skip words, ad-lib, or get misheard by the speech-to-text, and it catches up when you return to the script. If it loses its place, nudge with ←/→ or reset with R.

**Assist mode:** the transcript scrolls live. Text still being recognised is shown in faded italics. When a finished sentence ends with `?`, the last ~12 lines go to Claude, and the answer streams into the green panel. Press Space to ask manually, for example when the speech-to-text didn't add a question mark. Press M to switch to **system audio**, which is what you need to hear other people in a Teams call. It records everything your PC plays.

## Reading without looking like it (camera on top of the monitor)

- **Line length** (Settings → Görünüm): the script sits in a centred column. About 26–34 characters per line keeps your eyes from sweeping left and right, which is the most visible sign of reading.
- **Put it under the camera** (prefix + U, or Settings → Ekran & Ses): moves the window to the top centre of its screen, as a narrow strip right under the camera.
- **Reading line "En üst"** (top): the word you're on stays near the top edge of the window, close to the lens.
- **Profiles: Oturarak / Ayakta** (prefix + P to switch). Each profile keeps its own font size, line length, line spacing, reading-line position and window position. Standing starts at a 44 px font with 26-character lines. The first time you switch, your current look is saved as Oturarak (sitting).
- **Gaze correction:** on an NVIDIA RTX GPU, NVIDIA Broadcast's *Eye Contact* effect redirects your gaze to the camera. In Teams, pick "Camera (NVIDIA Broadcast)" as your camera.

### TODO
- Keyword mode: only `**keywords**` stay bright and the rest fades, so you build the sentences yourself. Postponed for now, because the full script needs to stay readable.

## Test checklist: invisible in Teams

1. Press **Win+P** and choose **Extend**. Duplicate mode doesn't work; see the limits below.
2. Put PowerPoint (slideshow) on the monitor you will share. Put the overlay on the other monitor.
3. Start the overlay (`npm start`) and confirm you can see it.
4. Join a Teams **test meeting**, or a meeting with a second account or device.
5. Share **the screen with the slides**. Also try sharing **the screen with the overlay**: the overlay should be missing or black there too.
6. On the second account or device, confirm the overlay can't be seen.
7. Also check:
   - **Win+Shift+S** (Snipping Tool): the overlay is missing from the screenshot.
   - **OBS** display capture: the overlay is missing.
   - A Teams meeting **recording**: the overlay is missing.
8. Press G (ghost mode) and click through the overlay to advance a slide.
9. Press Q to quit. The hotkeys are released.

## Swapping speech-to-text (local faster-whisper)

All speech-to-text runs in the main process behind one interface, in [stt/index.js](stt/index.js). The UI only receives `{ text, isFinal }` events. To use a local service:

```
STT_PROVIDER=whisper
STT_WS_URL=ws://127.0.0.1:8765
```

Your Python service (for example faster-whisper `large-v3-turbo` on CUDA with Silero VAD) must follow the protocol documented in [stt/whisper-local.js](stt/whisper-local.js):

1. The service receives a JSON config frame first.
2. Then it receives binary `audio/webm;codecs=opus` chunks, 250 ms each. The first chunk contains the WebM header. Decode the stream with PyAV or ffmpeg to 16 kHz mono PCM.
3. It sends back `{"text": "...", "is_final": false|true}` messages. An interim message holds the whole current segment so far. A final message closes the segment.

To add another provider, write a new file with the same `start / send / stop` shape and register it in `stt/index.js`.

## Troubleshooting

- **`electron.exe` not found** after `npm install`: run `node node_modules/electron/install.js` to download the Electron binary.
- **`Cannot read properties of undefined (reading 'requestSingleInstanceLock')`**: your shell has `ELECTRON_RUN_AS_NODE=1` set, which some editor-integrated terminals do. Clear it, e.g. `Remove-Item Env:ELECTRON_RUN_AS_NODE` in PowerShell, then run `npm start` again.

## Known limits

- **Capture exclusion only works against software capture.** This covers Teams, Zoom, OBS, the Snipping Tool, and Game Bar recordings. It doesn't stop a camera or phone pointed at your screen.
- **Duplicate display mode** (Win+P → Duplicate), projector mirroring, and hardware capture cards show the overlay. The overlay is on the physical display signal itself.
- Exclusion needs **Windows 10 version 2004 or later**. Older builds show a black rectangle instead of hiding the window.
- Remote-desktop tools and some capture APIs (especially older or kernel-level ones) may ignore the flag.
- **macOS:** `setContentProtection` sets `sharingType = none`. Some apps built on ScreenCaptureKit (macOS 15+) still capture such windows. Test with the exact app you will use.
- **System audio** (loopback) on Windows records everything the PC plays, including notification sounds.
- Speech-to-text quality depends on your microphone. Follow mode works best with a headset mic.
#   f l o w r e a d  
 