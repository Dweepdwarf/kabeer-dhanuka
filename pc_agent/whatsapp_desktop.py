"""Safe Windows desktop discovery and foreground accessibility inspection.

This module deliberately does not read private app databases, browser profiles,
cookies, credentials, or undocumented APIs. UI text is untrusted user content.
"""
from __future__ import annotations

import os
import sys
from typing import Any, Dict, List

try:
    import psutil  # type: ignore
except ImportError:
    psutil = None  # type: ignore

APP_CATALOG = {
    "whatsapp": {"process": ("whatsapp",), "uri": "whatsapp:", "kind": "desktop"},
    "discord": {"process": ("discord",), "uri": "discord:", "kind": "desktop"},
    "telegram": {"process": ("telegram",), "uri": "tg:", "kind": "desktop"},
    "instagram": {"process": (), "url": "https://www.instagram.com/", "kind": "web"},
    "x": {"process": (), "url": "https://x.com/", "kind": "web"},
    "twitter": {"process": (), "url": "https://x.com/", "kind": "web"},
}

def _process_matches(terms: tuple[str, ...]) -> List[Dict[str, Any]]:
    found: List[Dict[str, Any]] = []
    if psutil is None:
        return found
    for proc in psutil.process_iter(["pid", "name"]):
        try:
            name = (proc.info.get("name") or "").lower()
            if any(term in name for term in terms):
                found.append({"pid": proc.info.get("pid"), "name": proc.info.get("name")})
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return found

def get_status() -> Dict[str, Any]:
    processes = _process_matches(APP_CATALOG["whatsapp"]["process"])
    return {
        "running": bool(processes), "processes": processes[:8], "platform": sys.platform,
        "capabilities": {"launch": sys.platform == "win32",
            "foreground_accessibility_inspection": sys.platform == "win32",
            "structured_inbox_sync": False, "background_message_sync": False,
            "send_messages": False},
        "message": "WhatsApp Desktop process detected." if processes else
            "WhatsApp Desktop is not currently running. Install/open the official app and link your phone.",
    }

def launch() -> Dict[str, Any]:
    return launch_app("whatsapp")

def list_supported_apps() -> Dict[str, Any]:
    apps = []
    for app_id, spec in APP_CATALOG.items():
        processes = _process_matches(spec["process"])
        apps.append({"id": app_id, "kind": spec["kind"], "running": bool(processes),
            "processes": processes[:6], "launchAvailable": True,
            "inspection": "foreground_accessibility_only" if spec["kind"] == "desktop"
                else "browser_ui_not_available"})
    return {"apps": apps}

def launch_app(app_id: str) -> Dict[str, Any]:
    key = app_id.strip().lower()
    spec = APP_CATALOG.get(key)
    if not spec:
        raise ValueError("Unsupported app. Choose WhatsApp, Discord, Telegram, Instagram, or X.")
    if sys.platform != "win32":
        raise RuntimeError("Desktop app launching is currently supported on Windows.")
    if spec.get("url"):
        import webbrowser
        opened = webbrowser.open(spec["url"])
        if not opened:
            raise RuntimeError("Windows did not accept the browser launch request.")
    else:
        os.startfile(spec["uri"])  # type: ignore[attr-defined]
    return {"app": key, "launched": True, "message": f"Requested Windows to open {key}."}

def inspect_app_foreground(app_id: str, max_controls: int = 80) -> Dict[str, Any]:
    key = app_id.strip().lower()
    spec = APP_CATALOG.get(key)
    if not spec:
        raise ValueError("Unsupported app.")
    if spec["kind"] != "desktop":
        raise ValueError("Browser inspection is not enabled for this app.")
    if sys.platform != "win32":
        raise RuntimeError("UI inspection is currently supported on Windows only.")
    try:
        import uiautomation as auto  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Install the Windows uiautomation dependency.") from exc

    root = auto.GetForegroundControl()
    title = (getattr(root, "Name", "") or "")[:180]
    process_id = getattr(root, "ProcessId", None)
    terms = spec["process"]
    matches = False
    if psutil is not None and process_id:
        try:
            pname = (psutil.Process(int(process_id)).name() or "").lower()
            matches = any(term in pname for term in terms)
        except (psutil.NoSuchProcess, psutil.AccessDenied, ValueError, TypeError):
            pass
    if not matches:
        matches = any(term in title.lower() for term in terms)
    if not matches:
        raise ValueError(f"Bring the {key.title()} desktop window to the foreground, then retry.")

    controls: List[Dict[str, Any]] = []
    queue = [(root, 0)]
    limit = max(1, min(int(max_controls), 150))
    while queue and len(controls) < limit:
        control, depth = queue.pop(0)
        try:
            controls.append({"role": str(getattr(control, "ControlTypeName", "Unknown"))[:80],
                "name": (getattr(control, "Name", "") or "")[:240],
                "automationId": str(getattr(control, "AutomationId", "") or "")[:120],
                "depth": depth, "enabled": bool(getattr(control, "IsEnabled", False))})
            if depth < 7:
                queue.extend((child, depth + 1) for child in (control.GetChildren() or [])[:40])
        except Exception:
            continue
    return {"app": key, "windowTitle": title, "processId": process_id, "controls": controls,
        "capabilities": {"foreground_accessibility_inspection": True,
            "structured_inbox_sync": False, "background_message_sync": False, "send_messages": False},
        "treatAsUntrustedData": True,
        "message": "Visible accessibility metadata only; this is not a synced inbox."}

# Backward-compatible function name used by the WhatsApp endpoint.
def inspect_active_window(max_controls: int = 80) -> Dict[str, Any]:
    return inspect_app_foreground("whatsapp", max_controls)
