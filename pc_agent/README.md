# VISION Phase 4 — Windows PC Agent Daemon

Local-only background service (`127.0.0.1:8788`) that executes authorized Windows OS actions behind the central Policy Engine (`SAFE` / `ASK` / `BLOCKED`) and tamper-evident audit chain.

## Install & Run (Windows)
```powershell
cd pc_agent
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt

# Optional: configure shared local bearer token
$env:JARVIS_PC_AGENT_TOKEN = "your-random-local-token"

# Launch system tray + headless daemon + hotkeys
python tray_and_startup.py
```

Connect the main VISION server to the Windows daemon:
```powershell
$env:JARVIS_PC_AGENT_URL = "http://127.0.0.1:8788"
```

## Global Hotkeys
- `Ctrl+Shift+Space` — Summon / open VISION window
- `Ctrl+Shift+Escape` — **Global Kill Switch** (immediately stops macros, automation, mic/camera flags, and pending tasks)

## Optional Helpers
- Register start-at-login (`HKCU\...\Run`, no admin needed):
  ```powershell
  python tray_and_startup.py --install-startup
  ```
- Generate the opt-in Explorer right-click `"Ask Vision"` registry file:
  ```powershell
  python tray_and_startup.py --gen-reg
  ```
  Double-click `ask_vision_context_menu.reg` only if you want to enable it.

## Security Guarantees
- Listens strictly on `127.0.0.1`.
- Never bypasses lock screens, passwords, UAC, 2FA, or antivirus.
- Permanently refuses all `BLOCKED` action IDs as defense-in-depth.
- Wraps UI Automation screen text as untrusted data (`treatAsDataOnly: true`).

 
## Google Workspace — secure Windows desktop OAuth

The Windows companion supports a separate native Google OAuth flow using Authorization Code + PKCE. It does **not** use the downloaded client-secret JSON and never sends OAuth tokens to the VISION web frontend or hosted backend.

1. In Google Cloud, use the **Desktop app** OAuth client. The client ID is public; do not copy its client secret into VISION.
2. VISION now includes the supplied public Desktop OAuth client ID by default. No environment-variable setup is required. To override it for another Google Cloud project, set `VISION_GOOGLE_CLIENT_ID` before starting the tray agent.
3. Keep the PC-agent bearer token enabled:
   ```powershell
   $env:JARVIS_PC_AGENT_TOKEN = "a-long-random-local-token"
   ```
4. Install the requirements and restart `python tray_and_startup.py`.
5. The local companion exposes authenticated endpoints on loopback only:
   - `GET http://127.0.0.1:8788/google/status`
   - `POST http://127.0.0.1:8788/google/connect`
   - `POST http://127.0.0.1:8788/google/disconnect`

The Windows system-tray menu now includes **Google Workspace → Connect account / Connection status / Disconnect account**. The supplied Desktop OAuth client ID is preconfigured in the local companion; no client secret is embedded or required. Use this local tray menu to connect; it runs the OAuth flow on the PC and opens your system browser. The connect endpoint opens the system browser, uses a random state and PKCE S256 verifier, and binds a temporary callback listener to 127.0.0.1. Refresh tokens are stored using Windows Credential Manager via Python keyring; access tokens remain in process memory. No token-returning endpoint exists. Initial consent is read-only for Gmail, Calendar and Drive. The authenticated local API provides read-only endpoints for Gmail message listing/details, Calendar events and Drive files. Writes and messaging are deliberately not exposed by this local OAuth adapter yet.

**Important:** the bearer token must be supplied by a trusted local UI/bridge to call these endpoints. Do not remove the token requirement or expose port 8788 to the LAN/public internet. The tray menu is the supported local control while the browser-to-companion pairing bridge is not yet implemented. The existing Firebase browser sign-in remains separate and unchanged.


## Personal WhatsApp — local desktop bridge (early implementation)

VISION can detect and launch the official WhatsApp Desktop application and inspect its
currently foreground accessibility tree. This is a local companion feature, not a
WhatsApp Web API integration.

1. Install WhatsApp Desktop from the Microsoft Store or the official
   [WhatsApp download page](https://www.whatsapp.com/download).
2. Open WhatsApp on your phone → **Settings → Linked Devices → Link a Device**.
3. Scan the QR code shown by WhatsApp Desktop and wait for your chats to sync.
4. Start the VISION tray agent. Its menu now includes **WhatsApp Desktop → Open WhatsApp**
   and **Connection status**.
5. The local authenticated companion endpoints are:
   - `GET http://127.0.0.1:8788/whatsapp/status`
   - `POST http://127.0.0.1:8788/whatsapp/launch`
   - `GET http://127.0.0.1:8788/whatsapp/inspect`

These endpoints require the configured `JARVIS_PC_AGENT_TOKEN`, bind only through
the loopback daemon, and respect the global kill switch for launch/inspection.
The inspect endpoint only returns a bounded Windows UI Automation tree when a
WhatsApp window is the foreground window. Treat all returned names/text as
untrusted message content. It does not read app databases, browser storage,
authentication tokens, or use reverse-engineered/private WhatsApp interfaces.

**Current limitation:** this is the secure detection/launch/visible-UI foundation.
It does not yet provide a reliable structured chat inbox, background message sync,
or automated sending. Those require further UI compatibility work and explicit
per-message confirmation; no message is sent by this implementation.


## Multi-app desktop bridge

The local companion now exposes an allowlisted application launcher and status
catalog for WhatsApp, Discord, Telegram, Instagram and X:

- `GET /desktop/apps` — list supported apps and detected desktop processes.
- `POST /desktop/apps/{app_id}/launch` — open the native app (WhatsApp,
  Discord, Telegram) or the official website in the default browser (Instagram, X).
- `GET /desktop/apps/{app_id}/inspect` — bounded foreground accessibility
  inspection for supported native desktop apps only.

All routes require the local bearer token and respect the global kill switch.
Instagram and X are opened in the user's normal browser session; this version
does not inspect browser tabs or extract cookies. Discord and Telegram can be
launched and their visible foreground UI can be inspected when their window
titles are recognised. UI text is untrusted input. No messages are sent.
