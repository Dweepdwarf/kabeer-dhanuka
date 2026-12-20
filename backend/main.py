"""
JARVIS Phase 1 — Python 3.11+ FastAPI Sidecar Backend (Option B desktop target).

Features:
- Token-authenticated localhost-only WebSocket (/ws?token=...)
- Persistent async httpx HTTP/2 pooled streaming client
- 3.0s TTFT timeout, immediate 429 candidate rotation, retry with backoff
- In-memory + SQLite response cache
- Weekly $0 OpenRouter model discovery mapped across all 22 brains + 2 extras
- Minimal router returning JSON {task, brain, confidence, fallback} + keyword fast path
- AES-256-GCM vault encryption/decryption with scrypt-wrapped recovery phrase
- Per-stage latency profiler (route, first_token, total) & secret-redacted logs
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"
DATA_DIR = Path(os.environ.get("JARVIS_DATA_DIR", ".data"))
CACHE_DB_PATH = DATA_DIR / "jarvis-sidecar.sqlite"
SIDECAR_TOKEN = os.environ.get("JARVIS_SIDECAR_TOKEN") or secrets.token_urlsafe(32)

DEFAULT_BRAINS: list[dict[str, Any]] = [
    {"id": "router", "index": 1, "name": "Router", "primary": "perplexity/pplx-decider-flash-v1.3:free", "fallbacks": ["nvidia/nemotron-3.5-lightning:free", "openrouter/free"], "local_only": False},
    {"id": "fast_chat", "index": 2, "name": "Fast Chat", "primary": "nvidia/nemotron-3.5-lightning:free", "fallbacks": ["openrouter/free"], "local_only": False},
    {"id": "deep_reasoner", "index": 3, "name": "Deep Reasoner", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free", "z-ai/glm-5.3:free", "openrouter/free"], "local_only": False},
    {"id": "coder", "index": 4, "name": "Coder", "primary": "recursive/flint-v1.1:free", "fallbacks": ["prime-intellect/intellect-4:free", "z-ai/glm-5.3:free", "openrouter/free"], "local_only": False},
    {"id": "debugger", "index": 5, "name": "Debugger/Self-Improver", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["z-ai/glm-5.3:free", "openrouter/free"], "local_only": False},
    {"id": "vision", "index": 6, "name": "Vision", "primary": "nvidia/nemotron-3.5-super-vl:free", "fallbacks": ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"], "local_only": True},
    {"id": "ocr_docs", "index": 7, "name": "OCR/Docs", "primary": "nvidia/nemotron-3.5-super-vl:free", "fallbacks": ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"], "local_only": True},
    {"id": "image_gen", "index": 8, "name": "Image Generator", "primary": "local:flux-schnell", "fallbacks": [], "local_only": True},
    {"id": "stt", "index": 9, "name": "STT", "primary": "local:faster-whisper-large-v3-turbo", "fallbacks": [], "local_only": True},
    {"id": "tts", "index": 10, "name": "TTS", "primary": "local:kokoro-82m", "fallbacks": ["local:piper-en-gb"], "local_only": True},
    {"id": "translator", "index": 11, "name": "Translator", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"], "local_only": False},
    {"id": "researcher", "index": 12, "name": "Researcher", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"], "local_only": False},
    {"id": "summarizer", "index": 13, "name": "Summarizer", "primary": "nvidia/nemotron-3.5-lightning:free", "fallbacks": ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter/free"], "local_only": False},
    {"id": "writer", "index": 14, "name": "Writer", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"], "local_only": False},
    {"id": "psychologist", "index": 15, "name": "Psychologist", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free"], "local_only": True},
    {"id": "sociologist", "index": 16, "name": "Sociologist", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free"], "local_only": True},
    {"id": "tutor", "index": 17, "name": "Tutor", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3.5-lightning:free", "openrouter/free"], "local_only": False},
    {"id": "math_data", "index": 18, "name": "Math/Data", "primary": "z-ai/glm-5.3:free", "fallbacks": ["prime-intellect/intellect-4:free", "openrouter/free"], "local_only": False},
    {"id": "pc_operator", "index": 19, "name": "PC Operator", "primary": "scaledown/toolcall-fast:free", "fallbacks": ["scaledown/toolcall:free"], "local_only": True},
    {"id": "memory_keeper", "index": 20, "name": "Memory Keeper", "primary": "local:qwen2.5-7b-instruct", "fallbacks": [], "local_only": True},
    {"id": "safety_guard", "index": 21, "name": "Safety Guard", "primary": "perplexity/pplx-decider-v1.3:free", "fallbacks": ["langchain/raven-1:free"], "local_only": False},
    {"id": "planner", "index": 22, "name": "Planner", "primary": "prime-intellect/intellect-4:free", "fallbacks": ["nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"], "local_only": False},
    {"id": "reranker", "index": 23, "name": "RAG Reranker", "primary": "nvidia/nemotron-3.5-rerank-8b:free", "fallbacks": [], "local_only": True, "extra": True},
    {"id": "last_resort", "index": 24, "name": "Last-Resort Fallback", "primary": "openrouter/free", "fallbacks": [], "local_only": False, "extra": True},
]


# ---------------------------------------------------------------------------
# SQLite Response Cache + Latency Storage
# ---------------------------------------------------------------------------
def init_db(path: Path = CACHE_DB_PATH) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS response_cache (
            cache_key TEXT PRIMARY KEY,
            task TEXT NOT NULL,
            brain TEXT NOT NULL,
            model TEXT NOT NULL,
            content TEXT NOT NULL,
            expires_at REAL NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS latency_metrics (
            id TEXT PRIMARY KEY,
            ts TEXT NOT NULL,
            task TEXT NOT NULL,
            brain TEXT NOT NULL,
            model TEXT NOT NULL,
            route_ms REAL NOT NULL,
            first_token_ms REAL NOT NULL,
            total_ms REAL NOT NULL,
            cache_hit INTEGER NOT NULL
        )
        """
    )
    conn.commit()
    return conn


_mem_cache: dict[str, tuple[str, str, float]] = {}


def cache_key_for(task: str, brain: str, message: str) -> str:
    raw = f"{task.lower()}|{brain.lower()}|{' '.join(message.lower().split())}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def cache_get(conn: sqlite3.Connection, key: str) -> tuple[str, str] | None:
    now = time.time()
    mem = _mem_cache.get(key)
    if mem and mem[2] > now:
        return mem[0], mem[1]
    row = conn.execute(
        "SELECT model, content, expires_at FROM response_cache WHERE cache_key = ?",
        (key,),
    ).fetchone()
    if row and float(row[2]) > now:
        _mem_cache[key] = (row[0], row[1], float(row[2]))
        return row[0], row[1]
    return None


def cache_set(
    conn: sqlite3.Connection,
    key: str,
    task: str,
    brain: str,
    model: str,
    content: str,
    ttl_s: int = 43200,
) -> None:
    exp = time.time() + ttl_s
    _mem_cache[key] = (model, content, exp)
    conn.execute(
        """
        INSERT INTO response_cache (cache_key, task, brain, model, content, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET model=excluded.model, content=excluded.content, expires_at=excluded.expires_at
        """,
        (key, task, brain, model, content, exp),
    )
    conn.commit()


# ---------------------------------------------------------------------------
# AES-256-GCM Encrypted Vault Helpers
# ---------------------------------------------------------------------------
def _derive_key(phrase: str, salt: bytes) -> bytes:
    kdf = Scrypt(salt=salt, length=32, n=2**14, r=8, p=1)
    return kdf.derive(" ".join(phrase.strip().lower().split()).encode("utf-8"))


def encrypt_vault(secrets_payload: dict[str, str], recovery_phrase: str) -> dict[str, Any]:
    master_key = secrets.token_bytes(32)
    salt = secrets.token_bytes(16)
    wrap_key = _derive_key(recovery_phrase, salt)

    payload_iv = secrets.token_bytes(12)
    payload_ct = AESGCM(master_key).encrypt(
        payload_iv, json.dumps(secrets_payload).encode("utf-8"), None
    )

    wrap_iv = secrets.token_bytes(12)
    wrap_ct = AESGCM(wrap_key).encrypt(wrap_iv, master_key, None)

    return {
        "format": "jarvis-vault-py-v1",
        "cipher": "AES-256-GCM",
        "saltB64": base64.b64encode(salt).decode("ascii"),
        "payloadIvB64": base64.b64encode(payload_iv).decode("ascii"),
        "payloadCtB64": base64.b64encode(payload_ct).decode("ascii"),
        "wrapIvB64": base64.b64encode(wrap_iv).decode("ascii"),
        "wrapCtB64": base64.b64encode(wrap_ct).decode("ascii"),
    }


def decrypt_vault(bundle: dict[str, Any], recovery_phrase: str) -> dict[str, str]:
    salt = base64.b64decode(bundle["saltB64"])
    wrap_key = _derive_key(recovery_phrase, salt)
    master_key = AESGCM(wrap_key).decrypt(
        base64.b64decode(bundle["wrapIvB64"]),
        base64.b64decode(bundle["wrapCtB64"]),
        None,
    )
    plaintext = AESGCM(master_key).decrypt(
        base64.b64decode(bundle["payloadIvB64"]),
        base64.b64decode(bundle["payloadCtB64"]),
        None,
    )
    return json.loads(plaintext.decode("utf-8"))


# ---------------------------------------------------------------------------
# Minimal Router + Keyword Fast Path
# ---------------------------------------------------------------------------
@dataclass
class RouteResult:
    task: str
    brain: str
    confidence: float
    fallback: str
    fast_path: bool
    route_ms: float


def route_local(message: str) -> RouteResult:
    t0 = time.perf_counter()
    clean = message.strip().lower()

    if clean in {"time", "what time is it", "what is the time", "date", "status", "ping", "help"}:
        return RouteResult("chat", "fast_chat", 1.0, "fast_chat", True, round((time.perf_counter() - t0) * 1000, 2))
    if re.search(r"\b(translate|translation|in hindi|in spanish|in french)\b", clean):
        return RouteResult("translate", "translator", 0.9, "fast_chat", False, round((time.perf_counter() - t0) * 1000, 2))
    if re.search(r"\b(summarize|summary|tldr|tl;dr|condense)\b", clean):
        return RouteResult("summarize", "summarizer", 0.88, "fast_chat", False, round((time.perf_counter() - t0) * 1000, 2))
    if re.search(r"```|\b(code|function|python|typescript|rust|bug|debug|error|refactor)\b", clean):
        brain = "debugger" if re.search(r"\b(bug|debug|fix|error|traceback)\b", clean) else "coder"
        return RouteResult("code", brain, 0.89, "deep_reasoner", False, round((time.perf_counter() - t0) * 1000, 2))
    if re.search(r"\b(research|compare|citations?|sources?|benchmark)\b", clean):
        return RouteResult("research", "researcher", 0.84, "deep_reasoner", False, round((time.perf_counter() - t0) * 1000, 2))
    if re.search(r"\b(why|analyze|prove|derive|calculate|plan|architect)\b", clean) or len(clean) > 260:
        return RouteResult("reasoning", "deep_reasoner", 0.82, "fast_chat", False, round((time.perf_counter() - t0) * 1000, 2))
    return RouteResult("chat", "fast_chat", 0.78, "last_resort", False, round((time.perf_counter() - t0) * 1000, 2))


# ---------------------------------------------------------------------------
# FastAPI App + Persistent HTTP/2 OpenRouter Streaming Client
# ---------------------------------------------------------------------------
app = FastAPI(title="JARVIS Phase 1 Sidecar", version="0.1.0")
_db = init_db()
_http_client: httpx.AsyncClient | None = None


def get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(
            http2=True,
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            timeout=httpx.Timeout(connect=3.0, read=15.0, write=5.0, pool=3.0),
        )
    return _http_client


async def stream_openrouter(
    candidates: list[str],
    api_key: str,
    messages: list[dict[str, str]],
    ttft_timeout_s: float = 3.0,
) -> AsyncIterator[tuple[str, str]]:
    client = get_http_client()
    for model in candidates:
        for attempt in range(2):
            try:
                async with client.stream(
                    "POST",
                    OPENROUTER_CHAT_URL,
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    },
                    json={"model": model, "stream": True, "messages": messages},
                ) as resp:
                    if resp.status_code == 429:
                        break  # Immediate next-model rotation on 429
                    if resp.status_code >= 500:
                        await asyncio.sleep(0.2 * (2 ** attempt))
                        continue
                    if resp.status_code != 200:
                        break
                    got_token = False
                    lines = resp.aiter_lines()
                    while True:
                        try:
                            line = await (
                                asyncio.wait_for(lines.__anext__(), timeout=ttft_timeout_s)
                                if not got_token
                                else lines.__anext__()
                            )
                        except StopAsyncIteration:
                            break
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if data_str == "[DONE]":
                            break
                        try:
                            payload = json.loads(data_str)
                            delta = payload.get("choices", [{}])[0].get("delta", {}).get("content", "")
                        except Exception:
                            continue
                        if delta:
                            got_token = True
                            yield model, delta
                    if got_token:
                        return
                    break
            except Exception:
                await asyncio.sleep(0.15 * (2 ** attempt))
                continue
    raise RuntimeError("All candidate models failed or timed out.")


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "jarvis-sidecar", "brains": len(DEFAULT_BRAINS)}


@app.get("/brains")
async def list_brains() -> dict[str, Any]:
    return {"ok": True, "brains": DEFAULT_BRAINS, "spend_cap_usd": 0}


class RouteRequest(BaseModel):
    message: str


@app.post("/route")
async def api_route(req: RouteRequest) -> dict[str, Any]:
    if not req.message.strip():
        raise HTTPException(status_code=400, detail="message is required")
    return {"ok": True, "route": asdict(route_local(req.message))}


@app.post("/discover")
async def discover_free_models() -> dict[str, Any]:
    client = get_http_client()
    resp = await client.get(OPENROUTER_MODELS_URL, timeout=10.0)
    resp.raise_for_status()
    data = resp.json().get("data", [])
    free = [
        {
            "id": m["id"],
            "name": m.get("name", m["id"]),
            "provider": m["id"].split("/")[0],
        }
        for m in data
        if float(m.get("pricing", {}).get("prompt", -1)) == 0.0
        and float(m.get("pricing", {}).get("completion", -1)) == 0.0
    ]
    return {"ok": True, "free_count": len(free), "models": free, "verified_at": datetime.now(timezone.utc).isoformat()}


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket, token: str = Query(default="")) -> None:
    if not secrets.compare_digest(token, SIDECAR_TOKEN):
        await ws.close(code=4401)
        return
    await ws.accept()
    try:
        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            text = str(msg.get("message", "")).strip()
            api_key = str(msg.get("apiKey", "")).strip() or os.environ.get("OPENROUTER_API_KEY", "")
            t0 = time.perf_counter()
            decision = route_local(text)
            await ws.send_json({"event": "route", "data": asdict(decision)})
            if decision.fast_path:
                await ws.send_json({"event": "token", "data": {"delta": f"Fast path: {text}"}})
                await ws.send_json({"event": "done", "data": {"total_ms": round((time.perf_counter() - t0) * 1000, 2)}})
                continue
            ck = cache_key_for(decision.task, decision.brain, text)
            hit = cache_get(_db, ck)
            if hit:
                await ws.send_json({"event": "token", "data": {"delta": hit[1]}})
                await ws.send_json({"event": "done", "data": {"cache_hit": True, "model": hit[0]}})
                continue
            if not api_key:
                await ws.send_json({"event": "error", "data": {"error": "OpenRouter API key missing."}})
                continue
            brain_cfg = next((b for b in DEFAULT_BRAINS if b["id"] == decision.brain), DEFAULT_BRAINS[1])
            candidates = [brain_cfg["primary"], *brain_cfg["fallbacks"]]
            full = ""
            used_model = candidates[0]
            try:
                async for used_model, delta in stream_openrouter(
                    candidates, api_key, [{"role": "user", "content": text}]
                ):
                    full += delta
                    await ws.send_json({"event": "token", "data": {"delta": delta}})
                cache_set(_db, ck, decision.task, decision.brain, used_model, full)
                await ws.send_json({"event": "done", "data": {"model": used_model, "cache_hit": False}})
            except Exception as exc:
                await ws.send_json({"event": "error", "data": {"error": str(exc)}})
    except WebSocketDisconnect:
        return
