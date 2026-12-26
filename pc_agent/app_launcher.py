"""VISION — Allowlisted Windows Application Discovery, Launching & Verification Service.

Discovery order on Windows (zero arbitrary shell execution):
  1. Windows Start Menu / Store / UWP registrations (Get-StartApps)
  2. App Execution Aliases (%LOCALAPPDATA%\\Microsoft\\WindowsApps)
  3. Windows Registry App Paths (HKLM / HKCU)
  4. Start Menu .lnk shortcuts
  5. Known executable names via shutil.which / Program Files
  6. Approved URI schemes (ms-settings:, spotify:, whatsapp:, etc.)
  7. Approved HTTPS web URL fallback (for web+desktop apps like Instagram, YouTube)

Every launch runs with shell=False and verifies the resulting process or visible window.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.parse
import webbrowser
from typing import Any, Dict, List, Optional, Tuple

try:
    import psutil  # type: ignore
except ImportError:  # pragma: no cover
    psutil = None  # type: ignore

IS_WINDOWS = sys.platform == "win32"

ALLOWLISTED_APPS: Dict[str, Dict[str, Any]] = {
    "instagram": {
        "label": "Instagram",
        "exes": [],
        "uwp_hints": ["instagram", "facebook.instagrambeta"],
        "shortcut_hints": ["instagram"],
        "process_hints": ["instagram"],
        "url": "https://www.instagram.com/",
    },
    "youtube": {
        "label": "YouTube",
        "exes": [],
        "uwp_hints": ["youtube"],
        "shortcut_hints": ["youtube"],
        "process_hints": ["youtube"],
        "url": "https://www.youtube.com/",
    },
    "google": {
        "label": "Google",
        "exes": [],
        "uwp_hints": [],
        "shortcut_hints": [],
        "process_hints": [],
        "url": "https://www.google.com/",
    },
    "gmail": {
        "label": "Gmail",
        "exes": [],
        "uwp_hints": ["gmail"],
        "shortcut_hints": ["gmail"],
        "process_hints": [],
        "url": "https://mail.google.com/",
    },
    "chrome": {
        "label": "Google Chrome",
        "exes": ["chrome.exe"],
        "uwp_hints": ["google chrome"],
        "shortcut_hints": ["google chrome", "chrome"],
        "process_hints": ["chrome"],
        "known_paths": [
            r"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
            r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
            r"%LocalAppData%\Google\Chrome\Application\chrome.exe",
        ],
    },
    "edge": {
        "label": "Microsoft Edge",
        "exes": ["msedge.exe"],
        "uri": "microsoft-edge:",
        "shortcut_hints": ["microsoft edge"],
        "process_hints": ["msedge"],
    },
    "firefox": {
        "label": "Firefox",
        "exes": ["firefox.exe"],
        "shortcut_hints": ["firefox"],
        "process_hints": ["firefox"],
        "known_paths": [
            r"%ProgramFiles%\Mozilla Firefox\firefox.exe",
            r"%ProgramFiles(x86)%\Mozilla Firefox\firefox.exe",
        ],
    },
    "spotify": {
        "label": "Spotify",
        "exes": ["spotify.exe"],
        "uri": "spotify:",
        "uwp_hints": ["spotify"],
        "shortcut_hints": ["spotify"],
        "process_hints": ["spotify"],
        "url": "https://open.spotify.com/",
    },
    "whatsapp": {
        "label": "WhatsApp",
        "exes": [],
        "uri": "whatsapp:",
        "uwp_hints": ["whatsapp"],
        "shortcut_hints": ["whatsapp"],
        "process_hints": ["whatsapp"],
        "url": "https://web.whatsapp.com/",
    },
    "discord": {
        "label": "Discord",
        "exes": ["discord.exe"],
        "uri": "discord:",
        "uwp_hints": ["discord"],
        "shortcut_hints": ["discord"],
        "process_hints": ["discord"],
        "url": "https://discord.com/app",
    },
    "telegram": {
        "label": "Telegram",
        "exes": ["telegram.exe"],
        "uri": "tg:",
        "uwp_hints": ["telegram"],
        "shortcut_hints": ["telegram"],
        "process_hints": ["telegram"],
        "url": "https://web.telegram.org/",
    },
    "slack": {
        "label": "Slack",
        "exes": ["slack.exe"],
        "uri": "slack:",
        "uwp_hints": ["slack"],
        "shortcut_hints": ["slack"],
        "process_hints": ["slack"],
        "url": "https://app.slack.com/",
    },
    "vscode": {
        "label": "VS Code",
        "exes": ["code.cmd", "code.exe", "code"],
        "uwp_hints": ["visual studio code"],
        "shortcut_hints": ["visual studio code"],
        "process_hints": ["code"],
        "known_paths": [r"%LocalAppData%\Programs\Microsoft VS Code\Code.exe"],
    },
    "explorer": {
        "label": "File Explorer",
        "exes": ["explorer.exe"],
        "shortcut_hints": ["file explorer"],
        "process_hints": ["explorer"],
    },
    "settings": {
        "label": "Windows Settings",
        "exes": [],
        "uri": "ms-settings:",
        "process_hints": ["systemsettings"],
    },
    "notepad": {
        "label": "Notepad",
        "exes": ["notepad.exe"],
        "process_hints": ["notepad"],
    },
    "calculator": {
        "label": "Calculator",
        "exes": ["calc.exe"],
        "uri": "ms-calculator:",
        "process_hints": ["calculator", "calculatorapp"],
    },
    "task_manager": {
        "label": "Task Manager",
        "exes": ["taskmgr.exe"],
        "process_hints": ["taskmgr"],
    },
    "terminal": {
        "label": "Windows Terminal",
        "exes": ["wt.exe"],
        "process_hints": ["windowsterminal"],
    },
    "word": {
        "label": "Microsoft Word",
        "exes": ["winword.exe"],
        "shortcut_hints": ["word"],
        "process_hints": ["winword"],
    },
    "excel": {
        "label": "Microsoft Excel",
        "exes": ["excel.exe"],
        "shortcut_hints": ["excel"],
        "process_hints": ["excel"],
    },
    "powerpoint": {
        "label": "Microsoft PowerPoint",
        "exes": ["powerpnt.exe"],
        "shortcut_hints": ["powerpoint"],
        "process_hints": ["powerpnt"],
    },
    "notion": {
        "label": "Notion",
        "exes": ["notion.exe"],
        "uwp_hints": ["notion"],
        "shortcut_hints": ["notion"],
        "process_hints": ["notion"],
        "url": "https://www.notion.so/",
    },
    "github": {"label": "GitHub", "exes": [], "url": "https://github.com/"},
    "x": {"label": "X", "exes": [], "url": "https://x.com/"},
    "reddit": {"label": "Reddit", "exes": [], "url": "https://www.reddit.com/"},
    "onedrive": {"label": "OneDrive", "exes": ["onedrive.exe"], "url": "https://onedrive.live.com/", "process_hints": ["onedrive"]},
    "dropbox": {"label": "Dropbox", "exes": ["dropbox.exe"], "url": "https://www.dropbox.com/", "process_hints": ["dropbox"]},
}

ALLOWLISTED_FOLDERS: Dict[str, str] = {
    "downloads": "Downloads",
    "documents": "Documents",
    "desktop": "Desktop",
    "pictures": "Pictures",
}

_ALIASES = {
    "google chrome": "chrome",
    "microsoft edge": "edge",
    "msedge": "edge",
    "mozilla firefox": "firefox",
    "vs code": "vscode",
    "visual studio code": "vscode",
    "file explorer": "explorer",
    "windows explorer": "explorer",
    "windows settings": "settings",
    "pc settings": "settings",
    "calc": "calculator",
    "task manager": "task_manager",
    "windows terminal": "terminal",
    "microsoft word": "word",
    "microsoft excel": "excel",
    "microsoft powerpoint": "powerpoint",
    "twitter": "x",
    "insta": "instagram",
    "ig": "instagram",
    "yt": "youtube",
    "whatsapp desktop": "whatsapp",
}


def normalize_app_id(raw: str) -> Optional[str]:
    cleaned = raw.strip().lower()
    if cleaned in ALLOWLISTED_APPS:
        return cleaned
    mapped = _ALIASES.get(cleaned)
    if mapped and mapped in ALLOWLISTED_APPS:
        return mapped
    return None


def validate_safe_url(raw_url: str) -> Optional[str]:
    value = raw_url.strip()
    if not value:
        return None
    try:
        parsed = urllib.parse.urlparse(value)
    except Exception:
        return None
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return None
    return value


def _lookup_registry_app_path(exe_name: str) -> Optional[str]:
    if not IS_WINDOWS:
        return None
    try:
        import winreg  # type: ignore

        for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            subkey = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"
            try:
                with winreg.OpenKey(hive, subkey) as key:
                    val, _ = winreg.QueryValueEx(key, "")
                    if isinstance(val, str) and os.path.exists(val.strip('"')):
                        return val.strip('"')
            except OSError:
                continue
    except Exception:
        return None
    return None


def _lookup_start_menu_app_id(hints: List[str]) -> Optional[Tuple[str, str]]:
    if not IS_WINDOWS or not hints:
        return None
    try:
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Get-StartApps | ConvertTo-Json -Compress"],
            capture_output=True,
            text=True,
            timeout=6,
            check=False,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return None
        parsed = json.loads(res.stdout)
        items = parsed if isinstance(parsed, list) else [parsed]
        for item in items:
            name = str(item.get("Name") or "")
            app_id = str(item.get("AppID") or "")
            low = name.lower()
            low_id = app_id.lower()
            if any(h in low or h in low_id for h in hints):
                return (name, app_id)
    except Exception:
        return None
    return None


def _lookup_start_menu_shortcut(hints: List[str]) -> Optional[str]:
    if not IS_WINDOWS or not hints:
        return None
    roots = [
        os.path.join(os.environ.get("PROGRAMDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs"),
        os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs"),
    ]
    for root in roots:
        if not root or not os.path.isdir(root):
            continue
        for dirpath, _dirnames, filenames in os.walk(root):
            for fname in filenames:
                if not fname.lower().endswith(".lnk"):
                    continue
                low = fname.lower()
                if any(h in low for h in hints):
                    return os.path.join(dirpath, fname)
    return None


def resolve_windows_app(app_name: str, fallback_url: Optional[str] = None) -> Dict[str, Any]:
    app_id = normalize_app_id(app_name)
    if not app_id:
        return {"found": False, "reason": f"'{app_name}' is not on the allowlisted application catalog."}

    spec = ALLOWLISTED_APPS[app_id]

    if IS_WINDOWS:
        # 1. Start Menu / Store / UWP app registration
        uwp = _lookup_start_menu_app_id(spec.get("uwp_hints", []))
        if uwp:
            return {"found": True, "appId": app_id, "label": spec["label"], "method": "uwp_appsfolder", "target": uwp[1], "displayName": uwp[0]}

        # 2. WindowsApps execution alias & known install paths
        winapps_dir = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WindowsApps")
        for exe in spec.get("exes", []):
            alias_path = os.path.join(winapps_dir, exe)
            if os.path.exists(alias_path):
                return {"found": True, "appId": app_id, "label": spec["label"], "method": "execution_alias", "target": alias_path}
            reg_path = _lookup_registry_app_path(exe)
            if reg_path:
                return {"found": True, "appId": app_id, "label": spec["label"], "method": "registry_app_path", "target": reg_path}
            which_path = shutil.which(exe)
            if which_path:
                return {"found": True, "appId": app_id, "label": spec["label"], "method": "path_executable", "target": which_path}

        for raw_p in spec.get("known_paths", []):
            expanded = os.path.expandvars(raw_p)
            if os.path.exists(expanded):
                return {"found": True, "appId": app_id, "label": spec["label"], "method": "known_path", "target": expanded}

        # 3. Start Menu .lnk shortcut
        lnk = _lookup_start_menu_shortcut(spec.get("shortcut_hints", []))
        if lnk:
            return {"found": True, "appId": app_id, "label": spec["label"], "method": "start_menu_shortcut", "target": lnk}

        # 4. Approved URI scheme
        if spec.get("uri"):
            return {"found": True, "appId": app_id, "label": spec["label"], "method": "uri_scheme", "target": spec["uri"]}

    # 5. Approved HTTPS URL fallback
    safe_url = validate_safe_url(fallback_url or spec.get("url") or "")
    if safe_url:
        return {"found": True, "appId": app_id, "label": spec["label"], "method": "web_url_fallback", "target": safe_url}

    return {"found": False, "appId": app_id, "label": spec["label"], "reason": f"Desktop app '{spec['label']}' was not found on this machine."}


def _find_matching_process_or_window(hints: List[str], label: str) -> Tuple[bool, str]:
    needles = [h.lower() for h in hints if h]
    if label:
        needles.append(label.lower())
    if not needles:
        return (False, "No process or window hints available.")

    if psutil is not None:
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pname = str(proc.info.get("name") or "").lower()
                if any(n in pname for n in needles):
                    return (True, f"Observed running process '{proc.info.get('name')}' (PID {proc.info.get('pid')}).")
            except Exception:
                continue

    if IS_WINDOWS:
        try:
            import win32gui  # type: ignore

            found_title: List[str] = []

            def _cb(h: int, out: List[str]) -> None:
                if win32gui.IsWindowVisible(h):
                    t = win32gui.GetWindowText(h) or ""
                    if t and any(n in t.lower() for n in needles):
                        out.append(t)

            win32gui.EnumWindows(_cb, found_title)
            if found_title:
                return (True, f"Observed visible window '{found_title[0][:80]}'.")
        except Exception:
            pass

    return (False, "Process/window not yet observed after launch.")


def launch_and_verify_app(app_name: str, fallback_url: Optional[str] = None) -> Dict[str, Any]:
    resolved = resolve_windows_app(app_name, fallback_url)
    if not resolved.get("found"):
        return {
            "ok": False,
            "verified": False,
            "message": resolved.get("reason") or f"Could not resolve '{app_name}'.",
        }

    method = resolved["method"]
    target = resolved["target"]
    label = resolved["label"]
    spec = ALLOWLISTED_APPS[resolved["appId"]]

    if not IS_WINDOWS:
        return {
            "ok": True,
            "verified": False,
            "method": method,
            "target": target,
            "message": f"[Non-Windows preview] Resolved {label} via {method} ({target}); real OS launch requires Windows.",
        }

    try:
        if method == "uwp_appsfolder":
            subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{target}"], shell=False)
        elif method in ("execution_alias", "registry_app_path", "path_executable", "known_path"):
            subprocess.Popen([target], shell=False)
        elif method in ("start_menu_shortcut", "uri_scheme"):
            os.startfile(target)  # type: ignore[attr-defined]
        elif method == "web_url_fallback":
            opened = webbrowser.open(target)
            if not opened:
                return {"ok": False, "verified": False, "message": f"Windows did not open browser URL {target}."}
    except Exception as exc:
        return {"ok": False, "verified": False, "message": f"Launch failed via {method}: {str(exc)[:180]}"}

    # Observe & verify for up to 2.4 seconds
    hints = list(spec.get("process_hints", []))
    if method == "web_url_fallback":
        hints.extend(["chrome", "msedge", "firefox", "brave"])
    verified = False
    detail = "Launch issued; awaiting window focus."
    for _ in range(6):
        time.sleep(0.4)
        ok_obs, obs_detail = _find_matching_process_or_window(hints, label)
        if ok_obs:
            verified = True
            detail = obs_detail
            break

    return {
        "ok": True,
        "verified": verified,
        "appId": resolved["appId"],
        "method": method,
        "target": target,
        "message": f"Launched {label} via {method}. {detail}",
    }


def open_safe_url(raw_url: str) -> Dict[str, Any]:
    safe = validate_safe_url(raw_url)
    if not safe:
        return {"ok": False, "verified": False, "message": "Only valid http:// or https:// URLs are allowed."}
    if not IS_WINDOWS:
        return {"ok": True, "verified": False, "url": safe, "message": f"[Non-Windows preview] Would open {safe}."}
    opened = webbrowser.open(safe)
    if not opened:
        return {"ok": False, "verified": False, "message": f"Browser launch failed for {safe}."}
    time.sleep(0.6)
    verified, detail = _find_matching_process_or_window(["chrome", "msedge", "firefox", "brave"], "")
    return {
        "ok": True,
        "verified": verified,
        "url": safe,
        "message": f"Opened {safe} in default browser. {detail}",
    }


def open_allowlisted_folder(folder_key: str) -> Dict[str, Any]:
    sub = ALLOWLISTED_FOLDERS.get(folder_key.strip().lower())
    if not sub:
        return {"ok": False, "verified": False, "message": "Only Downloads, Documents, Desktop, or Pictures folders are allowed."}
    target = os.path.join(os.path.expanduser("~"), sub)
    if not os.path.isdir(target):
        return {"ok": False, "verified": False, "message": f"Folder '{sub}' does not exist at {target}."}
    if not IS_WINDOWS:
        return {"ok": True, "verified": False, "path": target, "message": f"[Non-Windows preview] Would open {target}."}
    subprocess.Popen(["explorer.exe", target], shell=False)
    time.sleep(0.5)
    verified, detail = _find_matching_process_or_window(["explorer"], sub)
    return {"ok": True, "verified": verified, "path": target, "message": f"Opened {sub} folder. {detail}"}


def switch_to_window(window_query: str) -> Dict[str, Any]:
    needle = window_query.strip().lower()
    if not needle:
        return {"ok": False, "verified": False, "message": "Window query is required."}
    if not IS_WINDOWS:
        return {"ok": True, "verified": False, "message": f"[Non-Windows preview] Would switch to '{window_query}'."}
    import win32gui  # type: ignore

    matches: List[Tuple[int, str]] = []

    def _cb(h: int, out: List[Tuple[int, str]]) -> None:
        if win32gui.IsWindowVisible(h):
            title = win32gui.GetWindowText(h) or ""
            if needle in title.lower():
                out.append((h, title))

    win32gui.EnumWindows(_cb, matches)
    if not matches:
        return {"ok": False, "verified": False, "message": f"No open window matching '{window_query}'."}
    hwnd, title = matches[0]
    win32gui.SetForegroundWindow(hwnd)
    time.sleep(0.25)
    fg = win32gui.GetForegroundWindow()
    verified = int(fg or 0) == int(hwnd)
    return {
        "ok": True,
        "verified": verified,
        "windowTitle": title,
        "message": f"Switched to '{title}'." if verified else f"Requested focus for '{title}' (OS kept another foreground window).",
    }
