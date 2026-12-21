"""VISION Phase 4 — System Tray Icon, Global Hotkeys, Startup Installer,
and Windows Explorer "Ask Vision" Context Menu Helper.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import urllib.request
import webbrowser

JARVIS_URL = os.environ.get("JARVIS_APP_URL", "http://127.0.0.1:3000").rstrip("/")
AGENT_URL = os.environ.get("JARVIS_PC_AGENT_URL", "http://127.0.0.1:8788").rstrip("/")
AGENT_TOKEN = os.environ.get("JARVIS_PC_AGENT_TOKEN", "").strip()


_muted_state = False


def _post_json(url: str, payload: dict | None = None) -> None:
    import json

    headers = {"Content-Type": "application/json"}
    if AGENT_TOKEN and url.startswith(AGENT_URL):
        headers["Authorization"] = f"Bearer {AGENT_TOKEN}"
    data = json.dumps(payload or {}).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=2):
            pass
    except Exception:
        pass


def trigger_kill_switch() -> None:
    _post_json(f"{JARVIS_URL}/api/v2/pc/kill-switch/engage", {"source": "tray", "reason": "Tray or hotkey kill switch"})
    _post_json(f"{AGENT_URL}/kill-switch/engage")


def open_jarvis_window() -> None:
    webbrowser.open(JARVIS_URL)


def toggle_mute() -> None:
    global _muted_state
    _muted_state = not _muted_state
    _post_json(f"{AGENT_URL}/execute", {"actionId": "audio.mute", "inputs": {"muted": _muted_state}})


def install_windows_startup(python_exe: str | None = None, script_path: str | None = None) -> str:
    """Register VISION PC agent in HKCU Run (no admin / no security bypass)."""
    if sys.platform != "win32":
        return "Startup registration is Windows-only (HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run)."
    import winreg  # type: ignore

    exe = python_exe or sys.executable
    target = script_path or os.path.abspath(__file__)
    cmd = f'"{exe}" "{target}" --headless'
    with winreg.OpenKey(
        winreg.HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        0,
        winreg.KEY_SET_VALUE,
    ) as key:
        winreg.SetValueEx(key, "VISION_PC_Agent", 0, winreg.REG_SZ, cmd)
    return "Registered VISION PC Agent for current-user startup."


def generate_ask_jarvis_context_menu_reg(output_path: str) -> str:
    """Generate an opt-in .reg file adding 'Ask Vision' to Windows Explorer right-click menu."""
    jarvis_esc = JARVIS_URL.replace('"', "")
    content = (
        "Windows Registry Editor Version 5.00\r\n\r\n"
        "[HKEY_CURRENT_USER\\Software\\Classes\\*\\shell\\AskVision]\r\n"
        '@="Ask Vision about this file"\r\n'
        f'"Icon"="shell32.dll,23"\r\n\r\n'
        "[HKEY_CURRENT_USER\\Software\\Classes\\*\\shell\\AskVision\\command]\r\n"
        f'@="cmd.exe /c start \\"\\" \\"{jarvis_esc}/?file=%1\\""\r\n'
    )
    with open(output_path, "w", encoding="utf-8") as fh:
        fh.write(content)
    return output_path


def run_tray() -> None:
    import keyboard  # type: ignore
    import pystray  # type: ignore
    from PIL import Image, ImageDraw  # type: ignore

    # Start daemon headless in a child process
    daemon_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "daemon.py")
    daemon_proc = subprocess.Popen([sys.executable, daemon_script], shell=False)

    # Global hotkeys: summon & emergency kill switch
    try:
        keyboard.add_hotkey("ctrl+shift+space", open_jarvis_window)
        keyboard.add_hotkey("ctrl+shift+escape", trigger_kill_switch)
    except Exception:
        pass

    img = Image.new("RGB", (64, 64), (10, 10, 14))
    draw = ImageDraw.Draw(img)
    draw.ellipse((12, 12, 52, 52), outline=(220, 20, 60), width=5)
    draw.ellipse((24, 24, 40, 40), fill=(220, 20, 60))

    def _on_quit(icon: "pystray.Icon", _item: object) -> None:
        daemon_proc.terminate()
        icon.stop()

    def _google_connect(icon: "pystray.Icon") -> None:
        def _run() -> None:
            try:
                from google_desktop_oauth import start_desktop_oauth
                result = start_desktop_oauth()
                icon.notify(result.get("message", "Google sign-in started."), "VISION")
            except Exception as exc:
                icon.notify(str(exc)[:240], "Google connection failed")
        threading.Thread(target=_run, daemon=True).start()

    def _google_status(icon: "pystray.Icon") -> None:
        try:
            from google_desktop_oauth import status
            state = status()
            label = "Connected" if state.get("connected") else "Not connected"
            account = state.get("account")
            icon.notify(f"{label}{': ' + account if account else ''}", "Google Workspace")
        except Exception as exc:
            icon.notify(str(exc)[:240], "Google status unavailable")

    def _google_disconnect(icon: "pystray.Icon") -> None:
        try:
            from google_desktop_oauth import disconnect
            disconnect()
            icon.notify("Local Google refresh token removed.", "Google Workspace")
        except Exception as exc:
            icon.notify(str(exc)[:240], "Google disconnect failed")


    def _whatsapp_open(icon: "pystray.Icon") -> None:
        try:
            from whatsapp_desktop import launch
            result = launch()
            icon.notify(result.get("message", "Opening WhatsApp Desktop."), "WhatsApp")
        except Exception as exc:
            icon.notify(str(exc)[:220], "WhatsApp could not open")

    def _whatsapp_status(icon: "pystray.Icon") -> None:
        try:
            from whatsapp_desktop import get_status
            state = get_status()
            label = "Running" if state.get("running") else "Not running"
            icon.notify(label, "WhatsApp Desktop")
        except Exception as exc:
            icon.notify(str(exc)[:220], "WhatsApp status unavailable")

    menu = pystray.Menu(
        pystray.MenuItem("Open VISION", lambda _i, _m: open_jarvis_window()),
        pystray.MenuItem("Connected Apps", pystray.Menu(
            pystray.MenuItem("Open Discord", lambda _i, _m: __import__("webbrowser").open("discord:")),
            pystray.MenuItem("Open Telegram", lambda _i, _m: __import__("webbrowser").open("tg:")),
            pystray.MenuItem("Open Instagram", lambda _i, _m: __import__("webbrowser").open("https://www.instagram.com/")),
            pystray.MenuItem("Open X", lambda _i, _m: __import__("webbrowser").open("https://x.com/")),
        )),
        pystray.MenuItem("WhatsApp Desktop", pystray.Menu(
            pystray.MenuItem("Open WhatsApp", lambda icon, _m: _whatsapp_open(icon)),
            pystray.MenuItem("Connection status", lambda icon, _m: _whatsapp_status(icon)),
        )),
        pystray.MenuItem("Google Workspace", pystray.Menu(
            pystray.MenuItem("Connect account", lambda icon, _m: _google_connect(icon)),
            pystray.MenuItem("Connection status", lambda icon, _m: _google_status(icon)),
            pystray.MenuItem("Disconnect account", lambda icon, _m: _google_disconnect(icon)),
        )),
        pystray.MenuItem("Toggle Mute", lambda _i, _m: threading.Thread(target=toggle_mute, daemon=True).start()),
        pystray.MenuItem("KILL SWITCH (Ctrl+Shift+Esc)", lambda _i, _m: threading.Thread(target=trigger_kill_switch, daemon=True).start()),
        pystray.MenuItem("Quit", _on_quit),
    )
    icon = pystray.Icon("VISION", img, "VISION PC Agent", menu)
    icon.run()


if __name__ == "__main__":
    if "--gen-reg" in sys.argv:
        out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ask_vision_context_menu.reg")
        print(f"Generated {generate_ask_jarvis_context_menu_reg(out)}")
    elif "--install-startup" in sys.argv:
        print(install_windows_startup())
    else:
        run_tray()
