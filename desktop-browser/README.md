# VISION Browser — Standalone Windows Electron + Chromium

This package provides the real standalone Windows desktop browser sharing the exact same backend architecture (`/api/browser/*`), bookmarks, profiles, permission rules, and AI side-panel intelligence as the Integrated VISION Browser workspace.

## Security Model
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on shell window and every Chromium tab (`WebContentsView`).
- Narrow typed bridge in `preload.cjs` — zero raw `ipcRenderer` exposed to renderer scripts.
- Blocks unsafe schemes (`javascript:`, `vbscript:`, `file:`, `data:`, `chrome:`, `edge:`).
- Per-origin permission checks (`camera`, `microphone`, `geolocation`, `notifications`, `clipboard`) synced with `/api/browser/permissions`, defaulting to prompt/deny.
- Explicit user confirmation dialog before saving any download.

## Setup on Windows

```powershell
cd desktop-browser
npm install
npm start
```

Optional: point to a remote VISION backend URL (defaults to `http://127.0.0.1:3000`):

```powershell
$env:VISION_BACKEND_URL="https://your-vision-server.example.com"
npm start
```

## Build Windows Installer (`.exe`)

```powershell
npm run dist:win
```

Output installer is generated inside `desktop-browser/dist/`.

> Note: Chromium and Electron binaries are not installed inside the cloud sandbox container, so install dependencies and build the installer directly on Windows.
