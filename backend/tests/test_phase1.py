from pathlib import Path
from backend.main import (
    DEFAULT_BRAINS,
    cache_get,
    cache_key_for,
    cache_set,
    decrypt_vault,
    encrypt_vault,
    init_db,
    route_local,
)


def test_22_brains_plus_extras():
    assert len(DEFAULT_BRAINS) == 24
    memory = next(b for b in DEFAULT_BRAINS if b["id"] == "memory_keeper")
    assert memory["local_only"] is True


def test_router_fast_path_and_rules():
    fp = route_local("time")
    assert fp.fast_path is True
    assert fp.route_ms < 50

    code_route = route_local("Write a TypeScript function to sort numbers")
    assert code_route.task == "code"
    assert code_route.brain == "coder"

    tr = route_local("Translate hello to Hindi")
    assert tr.task == "translate"
    assert tr.brain == "translator"


def test_sqlite_cache_roundtrip(tmp_path: Path):
    db = init_db(tmp_path / "cache.sqlite")
    key = cache_key_for("chat", "fast_chat", "hello world")
    assert cache_get(db, key) is None
    cache_set(db, key, "chat", "fast_chat", "nvidia/nemotron-3.5-lightning:free", "Hi!")
    assert cache_get(db, key) == ("nvidia/nemotron-3.5-lightning:free", "Hi!")


def test_vault_aes256gcm_roundtrip():
    phrase = "amber anchor apex arc atlas aurora axis beacon birch blade bloom bolt"
    bundle = encrypt_vault(
        {"openRouterApiKey": "sk-or-test-key", "neonDatabaseUrl": "postgresql://u:p@h/db"},
        phrase,
    )
    recovered = decrypt_vault(bundle, phrase)
    assert recovered["openRouterApiKey"] == "sk-or-test-key"
    assert recovered["neonDatabaseUrl"] == "postgresql://u:p@h/db"
