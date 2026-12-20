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
