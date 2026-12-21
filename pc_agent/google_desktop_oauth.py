"""Local-only Google Desktop OAuth for VISION.

The OAuth client ID is public by design. No client secret is read or used.
Refresh tokens are stored in the OS credential vault through keyring; access
tokens remain memory-only. This module never returns tokens over HTTP.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

SERVICE_NAME = "VISION Google Workspace"
DEFAULT_CLIENT_ID = "455025836429-anpeeosu8vgcl8154jpdn28rvc8ohn9j.apps.googleusercontent.com"
CLIENT_ID = os.environ.get("VISION_GOOGLE_CLIENT_ID", DEFAULT_CLIENT_ID).strip()
KEYRING_USERNAME = "primary-account"
SCOPES = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/drive.readonly",
]
_lock = threading.RLock()
_access_token: str | None = None
_access_expires_at = 0.0
_account_email: str | None = None
_connecting = False
_last_error: str | None = None


def _vault():
    try:
        import keyring
        return keyring
    except Exception as exc:
        raise RuntimeError("Windows Credential Manager support is unavailable. Install pc_agent requirements.") from exc


def _save_refresh_token(token: str) -> None:
    if os.name != "nt":
        raise RuntimeError("Google desktop token storage is enabled only on Windows Credential Manager.")
    _vault().set_password(SERVICE_NAME, KEYRING_USERNAME, token)


def _load_refresh_token() -> str | None:
    if os.name != "nt":
        return None
    return _vault().get_password(SERVICE_NAME, KEYRING_USERNAME)


def disconnect() -> None:
    global _access_token, _access_expires_at, _account_email
    with _lock:
        _access_token = None
        _access_expires_at = 0
        _account_email = None
    if os.name == "nt":
        try:
            _vault().delete_password(SERVICE_NAME, KEYRING_USERNAME)
        except Exception:
            pass


def status() -> dict[str, Any]:
    with _lock:
        connected = bool(_access_token and time.time() < _access_expires_at)
        try:
            saved = bool(_load_refresh_token())
        except Exception:
            saved = False
        return {
            "configured": bool(CLIENT_ID),
            "connected": connected or saved,
            "account": _account_email,
            "connecting": _connecting,
            "lastError": _last_error,
            "tokenLocation": "Windows Credential Manager",
            "tokensExposedToBrowser": False,
        }


def _post_form(url: str, values: dict[str, str]) -> dict[str, Any]:
    body = urllib.parse.urlencode(values).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:500]
        raise RuntimeError(f"Google token exchange failed ({exc.code}): {detail}") from exc


def _exchange_code(code: str, verifier: str, redirect_uri: str) -> dict[str, Any]:
    return _post_form("https://oauth2.googleapis.com/token", {
        "client_id": CLIENT_ID,
        "code": code,
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
    })


def _refresh_access_token() -> str:
    global _access_token, _access_expires_at
    with _lock:
        if _access_token and time.time() < _access_expires_at - 60:
            return _access_token
        refresh = _load_refresh_token()
        if not refresh:
            raise RuntimeError("Google Workspace is not connected. Connect it from the local VISION companion.")
        data = _post_form("https://oauth2.googleapis.com/token", {
            "client_id": CLIENT_ID,
            "refresh_token": refresh,
            "grant_type": "refresh_token",
        })
        token = str(data.get("access_token") or "")
        if not token:
            raise RuntimeError("Google did not return an access token.")
        _access_token = token
        _access_expires_at = time.time() + int(data.get("expires_in", 3600))
        return token


def google_api_get(path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
    # Explicit allowlist: only read-only Google endpoints are reachable here.
    allowed_exact = {
        ("gmail.googleapis.com", "/gmail/v1/users/me/profile"),
        ("gmail.googleapis.com", "/gmail/v1/users/me/messages"),
        ("www.googleapis.com", "/calendar/v3/users/me/calendarList"),
        ("www.googleapis.com", "/calendar/v3/calendars/primary/events"),
        ("www.googleapis.com", "/drive/v3/about"),
        ("www.googleapis.com", "/drive/v3/files"),
    }
    url = "https://www.googleapis.com" + path if path.startswith("/") else path
    parsed = urllib.parse.urlparse(url)
    dynamic_gmail_message = bool(re.fullmatch(r"/gmail/v1/users/me/messages/[A-Za-z0-9_-]+", parsed.path))
    if parsed.scheme != "https" or ((parsed.hostname, parsed.path) not in allowed_exact and not (parsed.hostname == "gmail.googleapis.com" and dynamic_gmail_message)) or parsed.port not in (None, 443):
        raise ValueError("Google API endpoint is not allowlisted.")
    query = urllib.parse.urlencode(params or {})
    if query:
        url += ("&" if "?" in url else "?") + query
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {_refresh_access_token()}"})
    with urllib.request.urlopen(req, timeout=20) as response:
        return json.loads(response.read().decode())


def list_gmail_messages(query: str = "", max_results: int = 20) -> dict[str, Any]:
    if not 1 <= max_results <= 100:
        raise ValueError("max_results must be between 1 and 100.")
    params: dict[str, str] = {"maxResults": str(max_results)}
    if query.strip():
        params["q"] = query.strip()[:500]
    return google_api_get("https://gmail.googleapis.com/gmail/v1/users/me/messages", params)


def get_gmail_message(message_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", message_id):
        raise ValueError("Invalid Gmail message ID.")
    return google_api_get(f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{message_id}", {"format": "full"})


def list_calendar_events(time_min: str, time_max: str, max_results: int = 50) -> dict[str, Any]:
    if not 1 <= max_results <= 250:
        raise ValueError("max_results must be between 1 and 250.")
    params = {"timeMin": time_min, "timeMax": time_max, "maxResults": str(max_results), "singleEvents": "true", "orderBy": "startTime"}
    return google_api_get("https://www.googleapis.com/calendar/v3/calendars/primary/events", params)


def list_drive_files(query: str = "", page_size: int = 25) -> dict[str, Any]:
    if not 1 <= page_size <= 100:
        raise ValueError("page_size must be between 1 and 100.")
    params = {"pageSize": str(page_size), "orderBy": "modifiedTime desc", "fields": "files(id,name,mimeType,modifiedTime,webViewLink),nextPageToken"}
    if query.strip():
        params["q"] = query.strip()[:500]
    return google_api_get("https://www.googleapis.com/drive/v3/files", params)


def start_desktop_oauth() -> dict[str, str]:
    global _connecting, _last_error
    if os.name != "nt":
        raise RuntimeError("Desktop Google OAuth is currently supported on Windows only.")
    if not CLIENT_ID:
        raise RuntimeError("Set VISION_GOOGLE_CLIENT_ID on this Windows PC to the OAuth Desktop client ID.")
    with _lock:
        if _connecting:
            return {"started": "true", "message": "Google sign-in is already in progress."}
        _connecting = True
        _last_error = None

    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

    class CallbackHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            global _connecting, _last_error, _access_token, _access_expires_at, _account_email
            parsed = urllib.parse.urlparse(self.path)
            query = urllib.parse.parse_qs(parsed.query)
            if parsed.path != "/oauth2callback" or not secrets.compare_digest((query.get("state") or [""])[0], state):
                self.send_error(400, "Invalid OAuth state.")
                return
            code = (query.get("code") or [""])[0]
            error = (query.get("error") or [""])[0]
            try:
                if error or not code:
                    raise RuntimeError("Google sign-in was cancelled or denied.")
                data = _exchange_code(code, verifier, redirect_uri)
                access = str(data.get("access_token") or "")
                refresh = str(data.get("refresh_token") or "")
                if not access:
                    raise RuntimeError("Google did not return an access token.")
                if refresh:
                    _save_refresh_token(refresh)
                elif not _load_refresh_token():
                    raise RuntimeError("Google did not issue a refresh token. Revoke VISION access in your Google Account and reconnect.")
                with _lock:
                    _access_token = access
                    _access_expires_at = time.time() + int(data.get("expires_in", 3600))
                try:
                    profile = google_api_get("https://gmail.googleapis.com/gmail/v1/users/me/profile")
                    _account_email = str(profile.get("emailAddress") or "")
                except Exception:
                    _account_email = None
                body = b"VISION Google connection complete. You may close this tab."
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
            except Exception as exc:
                with _lock:
                    _last_error = str(exc)[:300]
                body = b"VISION could not complete Google sign-in. Return to VISION for details."
                self.send_response(400)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
            finally:
                # The callback server is driven by a single handle_request() call,
                # not serve_forever(). HTTPServer.shutdown() is only valid for the
                # latter and can block indefinitely here. The owner thread closes
                # the socket immediately after handle_request() returns.
                with _lock:
                    _connecting = False

        def log_message(self, *_args):
            return

    server = HTTPServer(("127.0.0.1", 0), CallbackHandler)
    # A single callback request is sufficient. handle_request() honours the
    # timeout; serve_forever() does not, so it could otherwise leak a listener
    # forever when the user closes the Google consent tab.
    server.timeout = 180
    port = server.server_address[1]
    redirect_uri = f"http://127.0.0.1:{port}/oauth2callback"
    params = {
        "client_id": CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
    }
    auth_url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode(params)
    def await_oauth_callback() -> None:
        global _connecting, _last_error
        try:
            server.handle_request()
            with _lock:
                if _connecting:
                    _connecting = False
                    _last_error = "Google sign-in timed out. Please try connecting again."
        finally:
            server.server_close()

    callback_thread = threading.Thread(target=await_oauth_callback, daemon=True)
    callback_thread.start()
    if not webbrowser.open(auth_url):
        with _lock:
            _connecting = False
            _last_error = "Could not open the system browser."
        server.server_close()
        raise RuntimeError("Could not open the system browser. Open the local VISION companion on this PC.")
    return {"started": "true", "message": "Google sign-in opened in your system browser."}
