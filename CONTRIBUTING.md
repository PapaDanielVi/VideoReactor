# Contributing to VideoReactor

Thanks for helping improve VideoReactor.

## Local Setup

Requires Node.js 20+ and Google Chrome.

```bash
git clone https://github.com/PapaDanielVi/VideoReactor.git
cd VideoReactor
npm install
npm run test
npm run build
```

Load the `dist/` directory in `chrome://extensions` with Developer mode enabled. Use `npm run dev` to rebuild automatically on file changes, then click reload on the extension card in Chrome.

## Project Layout

- `src/shared/`: Pure TypeScript modules (OBS WebSocket v5 client, SHA-256 auth, WebRTC SDP/bitrate tuning, layout math, ad-gate state machine, receiver HTML builder, stream lifecycle helpers).
- `src/background/`: Manifest V3 service worker handling tab lifecycle, keep-alive stream IDs, and message routing.
- `src/content/`: YouTube capture script (`ISOLATED` world) and `#movie_player` quality bridge (`MAIN` world).
- `src/popup/`: Toolbar popup UI.
- `src/studio/`: Reactor Studio full-page control deck UI.
- `tests/`: Vitest unit test suite.

## Pull Requests

1. Keep PRs focused on a single bug fix or feature.
2. Add or update unit tests in `tests/` for shared logic changes.
3. Make sure `npm run test` and `npm run build` pass before opening the PR.
