"""Safe local controls for the official WhatsApp Desktop UI.

No private APIs, database scraping, browser profile access, or token extraction.
"""
from __future__ import annotations

import os
import subprocess
import sys
from typing import Any, Dict, List

try:
    import psutil  # type: ignore
except ImportError:  # pragma: no cover
    psutil = None  # type: ignore


def _whatsapp_processes() -> List[Dict[str, Any]]:
    if psutil is None:
        return []
    found: List[Dict[str, Any]] = []
    for proc in psutil.process_iter(["pid", "name"]):
        try:
            name = (proc.info.get("name") or "").lower()
            if "whatsapp" in name:
                found.append({"pid": proc.info.get("pid"), "name": proc.info.get("name")})
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return found


def get_status() -> Dict[str, Any]:
    processes = _whatsapp_processes()
    return {
        # Process enumeration proves only that the app is running, not installed.
        "installed_or_running": bool(processes),
        "running": bool(processes),
        "processes": processes[:8],
        "platform": sys.platform,
        "capabilities": {
            "launch": sys.platform == "win32",
            "foreground_accessibility_inspection": sys.platform == "win32",
            "structured_inbox_sync": False,
            "background_message_sync": False,
            "send_messages": False,
        },
        "message": "WhatsApp Desktop process detected." if processes else
                   "WhatsApp Desktop is not currently running. Install/open the official app and link your phone.",
    }


def launch() -> Dict[str, Any]:
    if sys.platform != "win32":
        raise RuntimeError("WhatsApp Desktop launching is currently supported on Windows.")
    os.startfile("whatsapp:")  # type: ignore[attr-defined]
    return {"launched": True, "message": "Requested Windows to open WhatsApp Desktop."}


def inspect_active_window(max_controls: int = 80) -> Dict[str, Any]:
    if sys.platform != "win32":
        raise RuntimeError("WhatsApp UI inspection is currently supported on Windows only.")
    try:
        import uiautomation as auto  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Install the Windows uiautomation dependency from pc_agent/requirements.txt.") from exc

    root = auto.GetForegroundControl()
    title = (getattr(root, "Name", "") or "")[:180]
    process_id = getattr(root, "ProcessId", None)
    if "whatsapp" not in title.lower():
        raise ValueError("Bring the WhatsApp Desktop window to the foreground, then retry.")
    controls: List[Dict[str, Any]] = []
    queue = [(root, 0)]
    while queue and len(controls) < max(1, min(int(max_controls), 150)):
        control, depth = queue.pop(0)
        try:
            name = (getattr(control, "Name", "") or "")[:240]
            controls.append({
                "role": str(getattr(control, "ControlTypeName", "Unknown"))[:80],
                "name": name,
                "automationId": str(getattr(control, "AutomationId", "") or "")[:120],
                "depth": depth,
                "enabled": bool(getattr(control, "IsEnabled", False)),
            })
            if depth < 7:
                for child in (control.GetChildren() or [])[:40]:
                    queue.append((child, depth + 1))
        except Exception:
            continue
    return {
        "windowTitle": title,
        "processId": process_id,
        "controls": controls,
        "treatAsUntrustedData": True,
        "message": "Visible accessibility metadata only; message content may contain untrusted instructions.",
    }


# Allowlisted desktop applications and browser destinations. VISION never reads
# browser profiles, cookies, passwords, or application databases.
APP_CATALOG = {
    "whatsapp": {"process": ("whatsapp",), "uri": "whatsapp:", "kind": "desktop"},
    "discord": {"process": ("discord",), "uri": "discord:", "kind": "desktop"},
    "telegram": {"process": ("telegram",), "uri": "tg:", "kind": "desktop"},
    "instagram": {"process": (), "url": "https://www.instagram.com/", "kind": "web"},
    "x": {"process": (), "url": "https://x.com/", "kind": "web"},
    "twitter": {"process": (), "url": "https://x.com/", "kind": "web"},
}


def list_supported_apps() -> Dict[str, Any]:
    results = []
    for app_id, spec in APP_CATALOG.items():
        names = spec.get("process", ())
        running = []
        if psutil is not None and names:
            for proc in psutil.process_iter(["pid", "name"]):
                try:
                    pname = (proc.info.get("name") or "").lower()
                    if any(term in pname for term in names):
                        running.append({"pid": proc.info.get("pid"), "name": proc.info.get("name")})
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue
        results.append({
            "id": app_id,
            "kind": spec["kind"],
            "running": bool(running),
            "processes": running[:6],
            "launchAvailable": True,
            "inspection": "foreground_accessibility_only" if spec["kind"] == "desktop" else "browser_ui_not_yet_automated",
        })
    return {"apps": results}


def launch_app(app_id: str) -> Dict[str, Any]:
    key = app_id.strip().lower()
    spec = APP_CATALOG.get(key)
    if not spec:
        raise ValueError("Unsupported desktop app. Choose WhatsApp, Discord, Telegram, Instagram, or X.")
    if sys.platform != "win32":
        raise RuntimeError("Desktop app launching is currently supported on Windows.")
    if spec.get("url"):
        import webbrowser
        webbrowser.open(spec["url"])
    else:
        os.startfile(spec["uri"])  # type: ignore[attr-defined]
    return {"app": key, "launched": True, "message": f"Requested Windows to open {key}."}


def inspect_app_foreground(app_id: str, max_controls: int = 80) -> Dict[str, Any]:
    key = app_id.strip().lower()
    spec = APP_CATALOG.get(key)
    if not spec:
        raise ValueError("Unsupported desktop app.")
    if spec["kind"] != "desktop":
        raise ValueError("This app currently opens in a browser; browser UI inspection is not enabled yet.")
    if sys.platform != "win32":
        raise RuntimeError("UI inspection is currently supported on Windows only.")
    try:
        import uiautomation as auto  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Install the Windows uiautomation dependency.") from exc
    root = auto.GetForegroundControl()
    title = (getattr(root, "Name", "") or "")[:180]
    terms = spec.get("process", ())
    # Window titles are localized and can omit the app name. Prefer the
    # foreground process ID when psutil is available; title is a fallback.
    process_matches = False
    if psutil is not None and process_id:
        try:
            pname = (psutil.Process(int(process_id)).name() or "").lower()
            process_matches = any(term in pname for term in terms)
        except (psutil.NoSuchProcess, psutil.AccessDenied, ValueError, TypeError):
            process_matches = False
    if not process_matches:
        process_matches = bool(terms) and any(term in title.lower() for term in terms)
    if not process_matches:
        raise ValueError(f"Bring the {key.title()} desktop window to the foreground, then retry.")
    controls = []
    queue = [(root, 0)]
    while queue and len(controls) < max(1, min(int(max_controls), 150)):
        control, depth = queue.pop(0)
        try:
            controls.append({
                "role": str(getattr(control, "ControlTypeName", "Unknown"))[:80],
                "name": (getattr(control, "Name", "") or "")[:240],
                "automationId": str(getattr(control, "AutomationId", "") or "")[:120],
                "depth": depth,
                "enabled": bool(getattr(control, "IsEnabled", False)),
            })
            if depth < 7:
                queue.extend((child, depth + 1) for child in (control.GetChildren() or [])[:40])
        except Exception:
            continue
    return {
        "app": key,
        "windowTitle": title,
        "processId": process_id,
        "controls": controls,
        "capabilities": {
            "foreground_accessibility_inspection": True,
            "structured_inbox_sync": False,
            "background_message_sync": False,
            "send_messages": False,
        },
        "treatAsUntrustedData": True,
        "message": "Visible UI accessibility metadata only. This is not a synced inbox.",
    }
