# VideoReactor

[![Release](https://img.shields.io/github/v/release/PapaDanielVi/VideoReactor)](https://github.com/PapaDanielVi/VideoReactor/releases/latest)
[![CI](https://github.com/PapaDanielVi/VideoReactor/actions/workflows/ci.yml/badge.svg)](https://github.com/PapaDanielVi/VideoReactor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)](public/manifest.json)

Stream clean, UI-free YouTube videos and stereo audio directly into an OBS Studio scene from Google Chrome. No companion desktop app, no external relay servers, and no YouTube timeline, settings menu, or player overlays in your broadcast.

Built for reaction streamers, Twitch/YouTube creators, and video essayists who want a dedicated studio controller tab while OBS receives a clean raw video feed.

## Screenshots

### OBS Studio Clean Feed (60 fps, 1.5% CPU, dedicated Audio Mixer track)

![VideoReactor clean YouTube video feed inside OBS Studio 33 with zero player UI and dedicated audio mixer track](screenshots/obs-clean-feed.png)

### VideoReactor Studio Control Deck

![VideoReactor Studio Chrome extension tab showing OBS WebSocket v5 connection, codec and bitrate controls, layout presets, and playback transport](screenshots/studio-control-deck.png)

### One-Click "React in OBS" Button on YouTube

![VideoReactor React in OBS button integrated into the YouTube video action bar](screenshots/youtube-react-button.png)

## Why VideoReactor

Capturing a browser window for YouTube reactions usually means cropping out player chrome, leaking the scrub bar whenever you pause, or fighting desktop audio bleed. VideoReactor pulls raw decoded frames straight from YouTube's `<video>` element via `HTMLVideoElement.captureStream()` and sends them directly to an OBS Browser Source over localhost WebRTC (`127.0.0.1`), signaled through OBS Studio's built-in WebSocket v5 server.

Because the stream comes straight from your logged-in Chrome tab, it works on YouTube videos that block embedding, supports YouTube Shorts (9:16), and keeps your YouTube Premium session intact.

## Features

- Clean raw video in OBS: Hides the YouTube timeline, play/pause icons, settings gear, title bar, hover overlays, and end cards automatically.
- Dedicated Reactor Studio tab: Watch a clean preview, control playback (play/pause, seek, skip, speed, YouTube quality), load new YouTube URLs, and manage OBS without touching the YouTube tab.
- Zero companion app required: Connects straight to OBS Studio 28+ WebSocket v5 (`ws://127.0.0.1:4455`), creates the scene and Browser Source automatically, and routes video audio into its own OBS Audio Mixer track (`reroute_audio: true`).
- High-resolution localhost WebRTC: Resolution-scaled bitrate targets up to 4K60 (10 to 50 Mbps), 256 kbps stereo Opus audio, selectable codecs (`H.264`, `VP9`, `AV1`, `VP8`), live encoder diagnostics (`YT` vs `OBS` resolution, FPS, Mbps, limitation reason), and auto-paused Studio preview while live.
- Live YouTube quality switching synced to OBS: Change YouTube quality (`2160p60`, `1440p60`, `1080p60`, `720p`, `Auto`) from inside Reactor Studio and keep OBS matched to the native resolution.
- Automated OBS scenes and 8 layout presets: Fullscreen, Reaction Split (right 72% with space for webcam/chat), four PiP corners, and two 9:16 Shorts layouts that auto-adapt when you switch between landscape videos and vertical Shorts.
- Ad handling built for live streams: Freezes the last clean video frame in OBS using an async 2-slot `ImageBitmap` buffer (transparent on pre-roll ads) or hides the OBS source completely, mutes OBS and local audio during ads, and auto-clicks YouTube's Skip button when ready.
- Self-healing playback lifecycle: Automatically recovers across YouTube SPA video switches, page refreshes, off-YouTube navigations, and closed YouTube tabs.

## Architecture

```mermaid
flowchart LR
    YT["YouTube Tab (Content Script)\n- video.captureStream() raw frames\n- Web Audio split (OBS + Local Gain)\n- MAIN-world quality API bridge"]
    STUDIO["Reactor Studio Tab\n- Transport & YouTube quality controls\n- OBS WebSocket v5 automation\n- WebRTC signaling relay"]
    WS["OBS WebSocket v5\nws://127.0.0.1:4455"]
    OBS["OBS Browser Source\n(VideoReactor Feed)\n- Receive-only localhost WebRTC\n- Dedicated OBS audio track"]

    YT <-- "Playback commands & signaling" --> STUDIO
    STUDIO <-- "Scene RPC & CustomEvent signaling" --> WS
    WS <-- "CustomEvent signaling" --> OBS
    YT == "Direct localhost WebRTC (up to 4K60 + 256k stereo)" ==> OBS
```

## Quick Start

### 1. Enable OBS WebSocket Server

Open OBS Studio (version 28 or newer) and go to:

`Tools -> WebSocket Server Settings -> Enable WebSocket server`

Keep the default port `4455` and copy your password (or leave authentication disabled for local-only use).

### 2. Install VideoReactor in Chrome

Option A (Prebuilt Release):
1. Download `VideoReactor-v1.0.0-chrome.zip` from [Releases](https://github.com/PapaDanielVi/VideoReactor/releases/latest) and unzip it.
2. Open `chrome://extensions`, turn on Developer mode, click Load unpacked, and select the unzipped folder.

Option B (Build from Source):
```bash
git clone https://github.com/PapaDanielVi/VideoReactor.git
cd VideoReactor
npm install
npm run build
```
Then load the generated `dist/` folder in `chrome://extensions`.

### 3. Start a Reaction Scene

1. Open any YouTube video or Short in Chrome.
2. Click the VideoReactor icon in the Chrome toolbar and click Open Reactor Studio.
3. In Studio, enter your OBS WebSocket password (if enabled) and click Connect OBS.
4. Click Provision Scene & Browser Source, then click Start OBS Stream.
5. Pick a layout preset (Fullscreen, Split, PiP, or Shorts 9:16) and control playback from Studio.

If your OBS build ever restricts inline `data:` URLs in `obs-browser`, expand Advanced: OBS Receiver Delivery in Studio and click Save Local Receiver HTML & Apply to switch automatically to a local file (`is_local_file: true`).

## Keyboard Shortcuts (in Reactor Studio)

| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `Left` / `Right` | Skip -5s / +5s |
| `J` / `L` | Skip -10s / +10s |
| `M` | Mute / Unmute local Chrome audio (OBS keeps audio) |
| `H` | Panic Hide / Show video source in OBS |

## Known Limitations

- Paid Widevine DRM streams (such as rented YouTube Movies) are blocked from `captureStream()` by Chrome and output black frames. Standard YouTube videos, livestreams, and Shorts work normally.
- Launching from the Chrome toolbar popup (rather than the in-page button) enables `chrome.tabCapture` 60 fps keep-alive so Chrome does not throttle background video decoding when the YouTube tab is behind Reactor Studio.

## Development

```bash
npm install
npm run test       # Run Vitest unit tests
npm run typecheck  # Strict TypeScript check
npm run build      # Production build into dist/
npm run dev        # Watch build into dist/
```

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

MIT. See [LICENSE](LICENSE).
