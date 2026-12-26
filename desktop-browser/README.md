# VISION Browser — Standalone Windows Electron + Chromium

VISION Browser is a standalone Windows desktop AI browser combining Chrome-style Chromium browsing, Google as the default search engine, and a built-in Comet-style VISION AI assistant synced with your VISION backend (`/api/browser/*`).

## Security Model
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on the shell window and every Chromium tab (`WebContentsView`).
- Narrow typed bridge in `preload.cjs` — zero raw `ipcRenderer` exposed.
- Strict Content Security Policy in `shell.html`.
- Blocks unsafe schemes (`javascript:`, `vbscript:`, `file:`, `data:`, `chrome:`, `edge:`, `view-source:`, `about:`) and loopback/private/metadata hosts for untrusted tab navigations.
- Persistent isolated profile partitions (`persist:vision_<safeProfileKey>`) with safe profile locking so two windows cannot corrupt the same login session.
- Never extracts passwords, cookies, `localStorage`, or `sessionStorage` for the AI side panel.
- Explicit user confirmation dialogs for permissions and downloads (extra warning for executables).
- Emergency stop (`Ctrl+Shift+Esc` or the crimson stop button) immediately pauses automation.
- Optional privacy-safe local crash logging (`VISION_CRASH_LOGS=1`) strips query strings, tokens, and cookies.

## Run on Windows

```powershell
cd desktop-browser
npm install
npm start
```

Optional environment variables:
- `VISION_BACKEND_URL` — defaults to `http://127.0.0.1:3000`.
- `VISION_AUTO_UPDATE=1` — opt-in to packaged `electron-updater` checks (requires installing `electron-updater` and configuring `build.publish`).
- `VISION_CRASH_LOGS=1` — opt-in to sanitized local error logs under `%APPDATA%/VISION Browser/logs/`.

## Build Windows Installer (`.exe`)

```powershell
cd desktop-browser
npm install
npm run dist:win
```

Output NSIS installer is written to `desktop-browser/dist/`. `deleteAppDataOnUninstall` is `false` so upgrades preserve `%APPDATA%` profiles, saved sessions, and bookmarks.

## Keyboard Shortcuts
- `Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+T` — New tab / Close tab / Reopen closed tab
- `Ctrl+L` / `Ctrl+F` / `Ctrl+R` / `Ctrl+D` — Focus address bar / Find in page / Reload / Bookmark
- `Ctrl+H` / `Ctrl+J` — History / Downloads
- `Ctrl+Tab` / `Ctrl+Shift+Tab` — Switch tabs
- `Ctrl++` / `Ctrl+-` / `Ctrl+0` — Zoom in / Zoom out / Reset zoom
- `F11` — Fullscreen
- `Ctrl+Shift+Esc` — Emergency stop AI automation

> Note: Electron/Chromium binaries and Windows NSIS packaging are not available inside the cloud Linux sandbox; run `npm install`, live persistent cookie login checks (e.g., Instagram/YouTube), and `npm run dist:win` directly on Windows.
