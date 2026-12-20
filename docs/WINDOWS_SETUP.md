# JARVIS Phase 1 — Setup, Build & Acceptance Testing

## What Runs Live Here vs. Desktop (Option B)
- **Live in this Web Preview (port 3000)**: React 19 + Vite + Three.js particle sphere Home page, Express (`server.ts`) API v2, native `node:sqlite` cache & latency DB, 22-brain registry & weekly `$0` OpenRouter discovery, minimal router + keyword fast path, OpenRouter V2 streaming SSE client, AES-256-GCM encrypted vault + recovery phrase, client-side Google Drive `appDataFolder` sync, 3-step Setup Wizard, and streamlined Settings panels.
- **Scaffolded for Windows Desktop**: Python 3.11+ FastAPI sidecar (`/backend/main.py` with HTTP/2 `httpx`, token-auth localhost `/ws`), Tauri Rust shell (`/native/tauri/src/main.rs` with OS keychain via `keyring`). Native Windows OS control, GPU local models (`faster-whisper`, Qwen, SD/FLUX), and OS keychain run only when packaged with Tauri on your desktop machine.

## Dev & Build Commands

### Web / Node.js (Preview & Local)
```bash
npm install
npm run dev      # runs tsx server.ts on http://localhost:3000
npm run build    # vite production build -> dist/
npm run lint     # tsc --noEmit
node --import tsx --test tests/phase1.test.ts
```

### Python FastAPI Sidecar (Windows / Local Desktop)
```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --host 127.0.0.1 --port 8765
pytest backend/tests/test_phase1.py
```

### Tauri Desktop Build (Windows)
```bash
cargo install tauri-cli --version "^2"
cd native/tauri && cargo tauri dev
cd native/tauri && cargo tauri build
```

## Phase 1 Acceptance Checklist
1. **Navigation**: Confirm only **Home** and **Settings** appear in the sidebar (vision/creative/memory/agents/intelligence/activity removed).
2. **Home UI preserved**: Confirm the Three.js atomic sphere renders smoothly on Home with no brain names displayed on Home.
3. **3-Step Setup Wizard**: Open **Settings → Keys & vault → Open 3-Step Setup Wizard** and verify exactly 3 steps: (1) OpenRouter API key, (2) Neon connection string, (3) Google sign-in + Drive vault — each with a **Test connection** button.
4. **Encrypted Vault**: Create a vault, save the one-time 12-word recovery phrase, sync to Drive `appDataFolder`, and test key rotation & restore.
5. **Fast Path & Sphere Commands**: Type `time`, `date`, `zoom in`, `turn sphere crimson`, or `reset sphere` on Home — responds immediately via keyword fast path (<5 ms route time).
6. **Streaming + Router + Attribution**: Send a coding or translation query — tokens stream inline on Home, and **Settings → Brains & routing** shows which brain answered.
7. **Discovery**: Click **Verify $0 Models Now** in **Settings → Brains & routing** to refresh free OpenRouter models.
8. **Latency Profiler & Logs**: Open **Settings → Latency panel** (avg route, avg first token, avg total, p95 TTFT, slowest stage, cache hit rate) and **Settings → Logs** (zero secrets).
9. **Performance Mode**: Toggle **Turbo / Balanced / Battery** in **Settings → Performance mode**.
