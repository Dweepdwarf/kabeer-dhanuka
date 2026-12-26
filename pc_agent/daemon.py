"""VISION Phase 4 — Local PC Agent Daemon (Windows-first, cross-platform fallback).

Runs exclusively on 127.0.0.1:8788 with optional bearer token auth
(`JARVIS_PC_AGENT_TOKEN`). Only executes actions already authorized by the
central VISION Policy Engine; BLOCKED security actions are permanently refused
here as defense-in-depth.
"""

from __future__ import annotations

import hmac
import os
import platform
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

try:
    import psutil  # type: ignore
except ImportError:  # pragma: no cover
    psutil = None  # type: ignore

IS_WINDOWS = sys.platform == "win32"

BLOCKED_ACTIONS = {
    "security.bypass_lock_screen",
    "security.bypass_password_2fa",
    "security.disable_antivirus",
    "security.read_credential_store",
    "security.exfiltrate_secrets",
    "security.wipe_os_root",
}

APP_MAP_WIN = {
    "chrome": "chrome.exe",
    "google chrome": "chrome.exe",
    "edge": "msedge.exe",
    "microsoft edge": "msedge.exe",
    "firefox": "firefox.exe",
    "vscode": "code",
    "vs code": "code",
    "spotify": "spotify.exe",
    "whatsapp": "whatsapp:",
    "whatsapp desktop": "whatsapp:",
    "telegram": "tg:",
    "telegram desktop": "tg:",
    "discord": "discord:",
    "discord desktop": "discord:",
    "slack": "slack:",
    "slack desktop": "slack:",
    "instagram": "https://www.instagram.com/",
    "youtube": "https://www.youtube.com/",
    "youtube music": "https://music.youtube.com/",
    "onedrive": "https://onedrive.live.com/",
    "dropbox": "https://www.dropbox.com/",
    "trello": "https://trello.com/",
    "notion": "https://www.notion.so/",
    "github": "https://github.com/",
    "word": "winword.exe",
    "microsoft word": "winword.exe",
    "excel": "excel.exe",
    "powerpoint": "powerpnt.exe",
    "notepad": "notepad.exe",
    "calculator": "calc.exe",
    "calc": "calc.exe",
    "explorer": "explorer.exe",
    "file explorer": "explorer.exe",
    "task manager": "taskmgr.exe",
    "terminal": "wt.exe",
    "settings": "ms-settings:",
}

app = FastAPI(title="VISION PC Agent Daemon", version="4.0.0")
_AGENT_TOKEN = os.environ.get("JARVIS_PC_AGENT_TOKEN", "").strip()
_KILL_SWITCH = False


def _verify_token(authorization: Optional[str] = Header(default=None)) -> None:
    """Fail closed: refuse all privileged requests unless JARVIS_PC_AGENT_TOKEN is configured."""
    if not _AGENT_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="PC Agent is locked until JARVIS_PC_AGENT_TOKEN is configured.",
        )
    expected = f"Bearer {_AGENT_TOKEN}"
    if not authorization or not hmac.compare_digest(authorization.strip(), expected):
        raise HTTPException(status_code=401, detail="Invalid or missing PC agent token.")


def _verify_google_token(authorization: Optional[str] = Header(default=None)) -> None:
    """Google credential operations fail closed unless a local bearer token is configured."""
    if not _AGENT_TOKEN:
        raise HTTPException(status_code=503, detail="Google OAuth is disabled until JARVIS_PC_AGENT_TOKEN is configured.")
    expected = f"Bearer {_AGENT_TOKEN}"
    if not authorization or not hmac.compare_digest(authorization.strip(), expected):
        raise HTTPException(status_code=401, detail="Invalid or missing local Google OAuth token.")


class ExecutePayload(BaseModel):
    actionId: str = Field(..., min_length=1, max_length=100)
    inputs: Dict[str, Any] = Field(default_factory=dict)



# Google OAuth endpoints are local-only and require the configured PC-agent bearer token.
@app.get("/google/status", dependencies=[Depends(_verify_google_token)])
def google_oauth_status() -> Dict[str, Any]:
    from google_desktop_oauth import status
    return {"ok": True, **status()}


@app.post("/google/connect", dependencies=[Depends(_verify_google_token)])
def google_oauth_connect() -> Dict[str, Any]:
    from google_desktop_oauth import start_desktop_oauth
    try:
        return {"ok": True, **start_desktop_oauth()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)[:300]) from exc


@app.post("/google/disconnect", dependencies=[Depends(_verify_google_token)])
def google_oauth_disconnect() -> Dict[str, Any]:
    from google_desktop_oauth import disconnect
    disconnect()
    return {"ok": True, "connected": False, "message": "Local Google refresh token removed from Windows Credential Manager."}


@app.get("/google/gmail/messages", dependencies=[Depends(_verify_google_token)])
def google_gmail_messages(q: str = Query(default="", max_length=500), max_results: int = Query(default=20, ge=1, le=100)) -> Dict[str, Any]:
    from google_desktop_oauth import list_gmail_messages
    try:
        return {"ok": True, **list_gmail_messages(q, max_results)}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300]) from exc


@app.get("/google/gmail/messages/{message_id}", dependencies=[Depends(_verify_google_token)])
def google_gmail_message(message_id: str) -> Dict[str, Any]:
    from google_desktop_oauth import get_gmail_message
    try:
        return {"ok": True, **get_gmail_message(message_id)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300]) from exc


@app.get("/google/calendar/events", dependencies=[Depends(_verify_google_token)])
def google_calendar_events(time_min: str = Query(..., min_length=10, max_length=40), time_max: str = Query(..., min_length=10, max_length=40), max_results: int = Query(default=50, ge=1, le=250)) -> Dict[str, Any]:
    from google_desktop_oauth import list_calendar_events
    try:
        return {"ok": True, **list_calendar_events(time_min, time_max, max_results)}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300]) from exc


@app.get("/google/drive/files", dependencies=[Depends(_verify_google_token)])
def google_drive_files(q: str = Query(default="", max_length=500), page_size: int = Query(default=25, ge=1, le=100)) -> Dict[str, Any]:
    from google_desktop_oauth import list_drive_files
    try:
        return {"ok": True, **list_drive_files(q, page_size)}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300]) from exc

@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "platform": platform.system(),
        "isWindows": IS_WINDOWS,
        "killSwitch": _KILL_SWITCH,
        "pid": os.getpid(),
    }


@app.post("/kill-switch/engage", dependencies=[Depends(_verify_token)])
def engage_kill_switch() -> Dict[str, Any]:
    global _KILL_SWITCH
    _KILL_SWITCH = True
    return {"ok": True, "killSwitch": True, "message": "PC agent kill switch engaged."}


@app.post("/kill-switch/reset", dependencies=[Depends(_verify_token)])
def reset_kill_switch() -> Dict[str, Any]:
    global _KILL_SWITCH
    _KILL_SWITCH = False
    return {"ok": True, "killSwitch": False, "message": "PC agent resumed."}


@app.get("/metrics", dependencies=[Depends(_verify_token)])
def metrics() -> Dict[str, Any]:
    if psutil is None:
        return {
            "ok": True,
            "platform": platform.system(),
            "cpuPct": 0.0,
            "ramPct": 0.0,
            "diskPct": 0.0,
            "batteryPct": None,
            "topProcesses": [],
        }

    cpu_pct = psutil.cpu_percent(interval=0.1)
    vm = psutil.virtual_memory()
    disk = psutil.disk_usage("C:\\" if IS_WINDOWS else "/")
    battery = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    procs: List[Dict[str, Any]] = []
    for p in psutil.process_iter(["pid", "name", "cpu_percent", "memory_percent"]):
        try:
            procs.append(
                {
                    "pid": p.info["pid"],
                    "name": p.info["name"] or "unknown",
                    "cpuPct": round(float(p.info["cpu_percent"] or 0.0), 1),
                    "ramPct": round(float(p.info["memory_percent"] or 0.0), 1),
                }
            )
        except Exception:
            continue
    procs.sort(key=lambda x: (x["ramPct"], x["cpuPct"]), reverse=True)
    return {
        "ok": True,
        "platform": platform.system(),
        "cpuPct": round(cpu_pct, 1),
        "ramPct": round(vm.percent, 1),
        "diskPct": round(disk.percent, 1),
        "batteryPct": round(battery.percent, 1) if battery else None,
        "charging": bool(battery.power_plugged) if battery else None,
        "topProcesses": procs[:15],
    }


def _win_open_app(app_name: str) -> str:
    from app_launcher import launch_and_verify_app

    result = launch_and_verify_app(app_name)
    return str(result.get("message") or f"Processed {app_name}.")


def _win_snap_window(position: str, window_title: str = "") -> str:
    if not IS_WINDOWS:
        return f"[Preview on {platform.system()}] Would snap '{window_title or 'active window'}' {position}."
    import win32con  # type: ignore
    import win32gui  # type: ignore

    hwnd = win32gui.GetForegroundWindow()
    if window_title:
        needle = window_title.lower()

        def _enum_cb(h: int, out: List[int]) -> None:
            if win32gui.IsWindowVisible(h) and needle in win32gui.GetWindowText(h).lower():
                out.append(h)

        matches: List[int] = []
        win32gui.EnumWindows(_enum_cb, matches)
        if matches:
            hwnd = matches[0]
            win32gui.SetForegroundWindow(hwnd)

    if not hwnd:
        return "No target window found."

    if position == "maximize":
        win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
        return "Maximized window."
    if position == "minimize":
        win32gui.ShowWindow(hwnd, win32con.SW_MINIMIZE)
        return "Minimized window."

    import win32api  # type: ignore

    screen_w = win32api.GetSystemMetrics(0)
    screen_h = win32api.GetSystemMetrics(1) - 48
    bounds = {
        "left": (0, 0, screen_w // 2, screen_h),
        "right": (screen_w // 2, 0, screen_w // 2, screen_h),
        "top": (0, 0, screen_w, screen_h // 2),
        "bottom": (0, screen_h // 2, screen_w, screen_h // 2),
    }.get(position, (0, 0, screen_w // 2, screen_h))
    win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
    win32gui.MoveWindow(hwnd, bounds[0], bounds[1], bounds[2], bounds[3], True)
    return f"Snapped window {position}."


def _win_set_volume(mode: str, value: float = 10.0) -> str:
    if not IS_WINDOWS:
        return f"[Preview on {platform.system()}] Volume {mode} ({value})."
    from ctypes import POINTER, cast  # type: ignore
    from comtypes import CLSCTX_ALL  # type: ignore
    from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume  # type: ignore

    devices = AudioUtilities.GetSpeakers()
    interface = devices.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
    vol = cast(interface, POINTER(IAudioEndpointVolume))
    current = vol.GetMasterVolumeLevelScalar()
    if mode == "set":
        target = max(0.0, min(1.0, float(value) / 100.0))
    elif mode == "up":
        target = min(1.0, current + (float(value) / 100.0))
    else:
        target = max(0.0, current - (float(value) / 100.0))
    vol.SetMasterVolumeLevelScalar(target, None)
    return f"Volume set to {round(target * 100)}%."


def _win_set_mute(muted: bool) -> str:
    if not IS_WINDOWS:
        return f"[Preview on {platform.system()}] Mute set to {muted}."
    from ctypes import POINTER, cast  # type: ignore
    from comtypes import CLSCTX_ALL  # type: ignore
    from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume  # type: ignore

    devices = AudioUtilities.GetSpeakers()
    interface = devices.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
    vol = cast(interface, POINTER(IAudioEndpointVolume))
    vol.SetMute(1 if muted else 0, None)
    return "Audio muted." if muted else "Audio unmuted."


def _win_lock_screen() -> str:
    if not IS_WINDOWS:
        return f"[Preview on {platform.system()}] Lock screen requested."
    import ctypes

    ctypes.windll.user32.LockWorkStation()
    return "Workstation locked."


def _win_set_brightness(value: float) -> str:
    """Set the built-in Windows display brightness through the WMI monitor API."""
    if not IS_WINDOWS:
        raise RuntimeError("Display brightness control is available only on Windows.")
    level = max(0, min(100, int(round(value))))
    script = (
        "$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods; "
        "if (-not $m) { throw 'No brightness-controllable internal display was found.' }; "
        f"$m | ForEach-Object {{ Invoke-CimMethod -InputObject $_ -MethodName WmiSetBrightness "
        f"-Arguments @{{Timeout=1; Brightness={level}}} | Out-Null }}; "
        f"Write-Output 'Display brightness set to {level}%.'"
    )
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
        capture_output=True,
        text=True,
        timeout=8,
        check=False,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "Windows rejected the brightness request.").strip()
        raise RuntimeError(detail[:220])
    return (result.stdout.strip() or f"Display brightness set to {level}%.") 


def _win_get_display_status() -> Dict[str, Any]:
    if not IS_WINDOWS:
        raise RuntimeError("Display status is available only on Windows.")
    script = (
        "$b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | "
        "Select-Object -First 1 -ExpandProperty CurrentBrightness; "
        "if ($null -eq $b) { @{supported=$false; brightness=$null} | ConvertTo-Json -Compress } "
        "else { @{supported=$true; brightness=[int]$b} | ConvertTo-Json -Compress }"
    )
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True,
        text=True,
        timeout=8,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or "Unable to read display status.").strip()[:220])
    import json
    return json.loads(result.stdout.strip() or "{}")


@app.get("/display/status", dependencies=[Depends(_verify_token)])
def display_status() -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    try:
        return {"ok": True, **_win_get_display_status()}
    except Exception as exc:
        raise HTTPException(status_code=501, detail=str(exc)[:220]) from exc


def _win_screenshot() -> str:
    import mss  # type: ignore

    out_dir = os.path.join(os.path.expanduser("~"), "Pictures", "VISION")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"jarvis_{int(time.time())}.png")
    with mss.mss() as sct:
        sct.shot(output=out_path)
    return f"Screenshot saved to {out_path}."


@app.post("/execute", dependencies=[Depends(_verify_token)])
def execute_action(payload: ExecutePayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    if payload.actionId in BLOCKED_ACTIONS:
        raise HTTPException(status_code=403, detail=f"Action {payload.actionId} is permanently BLOCKED.")

    aid = payload.actionId
    inp = payload.inputs

    try:
        if aid == "window.open_app":
            msg = _win_open_app(str(inp.get("app", "")))
        elif aid == "window.snap":
            msg = _win_snap_window(str(inp.get("position", "left")), str(inp.get("window", "")))
        elif aid == "window.focus":
            target_win = str(inp.get("window", "")).strip()
            if not IS_WINDOWS:
                msg = f"[Preview on {platform.system()}] Would focus '{target_win}'."
            else:
                import win32gui  # type: ignore
                needle = target_win.lower()
                matches: List[int] = []
                def _find_focus(h: int, out: List[int]) -> None:
                    if win32gui.IsWindowVisible(h) and needle in win32gui.GetWindowText(h).lower():
                        out.append(h)
                win32gui.EnumWindows(_find_focus, matches)
                if matches:
                    win32gui.SetForegroundWindow(matches[0])
                    msg = f"Focused '{target_win}'."
                else:
                    msg = f"No visible window matching '{target_win}'."
        elif aid == "window.close":
            target_win = str(inp.get("window", "")).strip()
            if not IS_WINDOWS:
                msg = f"[Preview on {platform.system()}] Would close '{target_win}'."
            else:
                import win32con  # type: ignore
                import win32gui  # type: ignore
                needle = target_win.lower()
                matches = []
                def _find_close(h: int, out: List[int]) -> None:
                    if win32gui.IsWindowVisible(h) and needle in win32gui.GetWindowText(h).lower():
                        out.append(h)
                win32gui.EnumWindows(_find_close, matches)
                if matches:
                    win32gui.PostMessage(matches[0], win32con.WM_CLOSE, 0, 0)
                    msg = f"Sent close request to '{target_win}'."
                else:
                    msg = f"No visible window matching '{target_win}'."
        elif aid == "audio.volume":
            msg = _win_set_volume(str(inp.get("mode", "set")), float(inp.get("value", 10)))
        elif aid == "audio.mute":
            msg = _win_set_mute(bool(inp.get("muted", True)))
        elif aid == "system.brightness":
            msg = _win_set_brightness(float(inp.get("value", 50)))
        elif aid == "system.lock":
            msg = _win_lock_screen()
        elif aid == "system.screenshot":
            msg = _win_screenshot()
        elif aid == "system.open_settings":
            msg = _win_open_app("settings")
        elif aid == "screen.read_tree":
            if IS_WINDOWS:
                import uiautomation as auto  # type: ignore

                win = auto.GetForegroundControl()
                children = []
                for child in (win.GetChildren() or [])[:25]:
                    children.append({"role": child.ControlTypeName, "text": (child.Name or "")[:160]})
                return {"ok": True, "actionId": aid, "treatAsDataOnly": True, "elements": children}
            msg = "UI Automation tree reader requires Windows."
        else:
            msg = f"Action '{aid}' acknowledged (adapter stub on {platform.system()})."
        return {"ok": True, "actionId": aid, "message": msg}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Adapter error: {exc}") from exc


# Personal WhatsApp Desktop — local-only, authenticated UI bridge.
# This does not access WhatsApp databases, browser storage, session tokens, or private APIs.
@app.get("/whatsapp/status", dependencies=[Depends(_verify_google_token)])
def whatsapp_desktop_status() -> Dict[str, Any]:
    from whatsapp_desktop import get_status
    return {"ok": True, **get_status()}


@app.post("/whatsapp/launch", dependencies=[Depends(_verify_google_token)])
def whatsapp_desktop_launch() -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from whatsapp_desktop import launch
    try:
        return {"ok": True, **launch()}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:220]) from exc


@app.get("/whatsapp/inspect", dependencies=[Depends(_verify_google_token)])
def whatsapp_desktop_inspect(max_controls: int = Query(default=80, ge=1, le=150)) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from whatsapp_desktop import inspect_active_window
    try:
        return {"ok": True, **inspect_active_window(max_controls=max_controls)}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=501, detail=str(exc)[:220]) from exc



# Multi-app desktop bridge. Only allowlisted applications can be launched or inspected.
@app.get("/desktop/apps", dependencies=[Depends(_verify_google_token)])
def desktop_apps() -> Dict[str, Any]:
    from whatsapp_desktop import list_supported_apps
    return {"ok": True, **list_supported_apps()}


@app.post("/desktop/apps/{app_id}/launch", dependencies=[Depends(_verify_google_token)])
def desktop_app_launch(app_id: str) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from whatsapp_desktop import launch_app
    try:
        return {"ok": True, **launch_app(app_id)}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:220]) from exc


@app.get("/desktop/apps/{app_id}/inspect", dependencies=[Depends(_verify_google_token)])
def desktop_app_inspect(app_id: str, max_controls: int = Query(default=80, ge=1, le=150)) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from whatsapp_desktop import inspect_app_foreground
    try:
        return {"ok": True, **inspect_app_foreground(app_id, max_controls)}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=501, detail=str(exc)[:220]) from exc


def _allowed_file_roots() -> List[str]:
    configured = os.environ.get("JARVIS_FILE_SANDBOX", "").strip()
    if configured:
        return [os.path.realpath(p.strip()) for p in configured.split(os.pathsep) if p.strip()]
    home = os.path.expanduser("~")
    return [
        os.path.realpath(os.path.join(home, sub))
        for sub in ("Documents", "Downloads", "Desktop", "Pictures")
    ]


def _resolve_confined_path(raw_path: str) -> str:
    candidate = os.path.realpath(os.path.expanduser(raw_path.strip()))
    for root in _allowed_file_roots():
        root_prefix = root if root.endswith(os.sep) else root + os.sep
        if candidate == root or candidate.startswith(root_prefix):
            return candidate
    raise HTTPException(status_code=403, detail="Path is outside permitted user directories.")


@app.get("/window/active", dependencies=[Depends(_verify_token)])
def active_window() -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    if not IS_WINDOWS:
        return {"ok": True, "platform": platform.system(), "title": None, "supported": False}
    try:
        import win32gui  # type: ignore

        hwnd = win32gui.GetForegroundWindow()
        title = win32gui.GetWindowText(hwnd) if hwnd else ""
        return {"ok": True, "platform": "windows", "title": title, "hwnd": int(hwnd or 0), "supported": True}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)[:200]) from exc


@app.get("/apps/running", dependencies=[Depends(_verify_token)])
def running_apps() -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    apps: List[Dict[str, Any]] = []
    if psutil is not None:
        seen = set()
        for proc in psutil.process_iter(attrs=["pid", "name"]):
            name = str(proc.info.get("name") or "").strip()
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            apps.append({"pid": int(proc.info.get("pid") or 0), "name": name})
            if len(apps) >= 80:
                break
    return {"ok": True, "count": len(apps), "apps": apps}


@app.get("/screen/capture", dependencies=[Depends(_verify_token)])
def screen_capture_base64() -> Dict[str, Any]:
    """On-demand desktop screenshot capture ONLY (never accesses webcam/camera)."""
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    try:
        import base64
        import mss  # type: ignore
        import mss.tools  # type: ignore

        with mss.mss() as sct:
            monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
            raw = sct.grab(monitor)
            png_bytes = mss.tools.to_png(raw.rgb, raw.size)
        return {
            "ok": True,
            "mimeType": "image/png",
            "width": raw.width,
            "height": raw.height,
            "base64": base64.b64encode(png_bytes).decode("ascii"),
            "treatAsUntrustedData": True,
            "source": "desktop_screen_only",
        }
    except Exception as exc:
        raise HTTPException(status_code=501, detail=f"Screen capture unavailable: {str(exc)[:180]}") from exc


@app.get("/files/list", dependencies=[Depends(_verify_token)])
def files_list(path: str = Query(..., min_length=1, max_length=500)) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    target = _resolve_confined_path(path)
    if not os.path.isdir(target):
        raise HTTPException(status_code=404, detail="Directory not found.")
    entries = []
    for name in sorted(os.listdir(target))[:200]:
        full = os.path.join(target, name)
        try:
            st = os.stat(full)
            entries.append({
                "name": name,
                "isDir": os.path.isdir(full),
                "sizeBytes": int(st.st_size),
            })
        except OSError:
            continue
    return {"ok": True, "path": target, "entries": entries}


class FileOpPayload(BaseModel):
    path: str = Field(..., min_length=1, max_length=500)
    destination: Optional[str] = Field(default=None, max_length=500)
    confirmOverwrite: bool = False


@app.post("/files/mkdir", dependencies=[Depends(_verify_token)])
def files_mkdir(payload: FileOpPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    target = _resolve_confined_path(payload.path)
    os.makedirs(target, exist_ok=True)
    return {"ok": True, "created": target}


@app.post("/files/move", dependencies=[Depends(_verify_token)])
def files_move(payload: FileOpPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    if not payload.destination:
        raise HTTPException(status_code=400, detail="destination is required.")
    src = _resolve_confined_path(payload.path)
    dst = _resolve_confined_path(payload.destination)
    if not os.path.exists(src):
        raise HTTPException(status_code=404, detail="Source path does not exist.")
    if os.path.exists(dst) and not payload.confirmOverwrite:
        raise HTTPException(status_code=409, detail="Destination exists; explicit confirmation required to overwrite.")
    import shutil

    shutil.move(src, dst)
    return {"ok": True, "from": src, "to": dst}


class AppLaunchPayload(BaseModel):
    app: str = Field(..., min_length=1, max_length=100)
    fallbackUrl: Optional[str] = Field(default=None, max_length=500)


class UrlOpenPayload(BaseModel):
    url: str = Field(..., min_length=1, max_length=1000)


class FolderOpenPayload(BaseModel):
    folder: str = Field(..., min_length=1, max_length=40)


class WindowSwitchPayload(BaseModel):
    window: str = Field(..., min_length=1, max_length=120)


class InputActionPayload(BaseModel):
    kind: str = Field(..., min_length=1, max_length=32)  # click | scroll | type
    x: Optional[int] = None
    y: Optional[int] = None
    delta: Optional[int] = None
    text: Optional[str] = Field(default=None, max_length=500)
    userApproved: bool = False


@app.post("/apps/resolve", dependencies=[Depends(_verify_token)])
def apps_resolve(payload: AppLaunchPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from app_launcher import resolve_windows_app

    return {"ok": True, **resolve_windows_app(payload.app, payload.fallbackUrl)}


@app.post("/apps/launch", dependencies=[Depends(_verify_token)])
def apps_launch(payload: AppLaunchPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from app_launcher import launch_and_verify_app

    res = launch_and_verify_app(payload.app, payload.fallbackUrl)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail=str(res.get("message") or "App launch failed."))
    return res


@app.post("/urls/open", dependencies=[Depends(_verify_token)])
def urls_open(payload: UrlOpenPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from app_launcher import open_safe_url

    res = open_safe_url(payload.url)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("message") or "URL open failed."))
    return res


@app.post("/folders/open", dependencies=[Depends(_verify_token)])
def folders_open(payload: FolderOpenPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from app_launcher import open_allowlisted_folder

    res = open_allowlisted_folder(payload.folder)
    if not res.get("ok"):
        raise HTTPException(status_code=403, detail=str(res.get("message") or "Folder open failed."))
    return res


@app.post("/windows/switch", dependencies=[Depends(_verify_token)])
def windows_switch(payload: WindowSwitchPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    from app_launcher import switch_to_window

    res = switch_to_window(payload.window)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail=str(res.get("message") or "Window not found."))
    return res


@app.post("/input/action", dependencies=[Depends(_verify_token)])
def input_action(payload: InputActionPayload) -> Dict[str, Any]:
    if _KILL_SWITCH:
        raise HTTPException(status_code=423, detail="Kill switch engaged.")
    if not payload.userApproved:
        raise HTTPException(status_code=409, detail="Explicit user approval is required before mouse or keyboard control.")
    if not IS_WINDOWS:
        return {"ok": False, "verified": False, "message": f"Mouse/keyboard automation requires Windows (current: {platform.system()})."}
    try:
        import pyautogui  # type: ignore
    except ImportError as exc:
        raise HTTPException(status_code=501, detail="Install pyautogui inside pc_agent to enable mouse/keyboard control.") from exc

    kind = payload.kind.strip().lower()
    if kind == "click" and payload.x is not None and payload.y is not None:
        pyautogui.click(int(payload.x), int(payload.y))
        return {"ok": True, "verified": True, "message": f"Clicked ({payload.x}, {payload.y})."}
    if kind == "scroll":
        pyautogui.scroll(int(payload.delta or -400))
        return {"ok": True, "verified": True, "message": f"Scrolled {int(payload.delta or -400)}."}
    if kind == "type" and payload.text is not None:
        pyautogui.write(payload.text, interval=0.01)
        return {"ok": True, "verified": True, "message": f"Typed {len(payload.text)} character(s)."}
    raise HTTPException(status_code=400, detail="Unsupported input action or missing coordinates/text.")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8788, log_level="warning")


