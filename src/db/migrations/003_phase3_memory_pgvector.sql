-- JARVIS Phase 3: Persistent Memory, pgvector Embeddings, Multi-Device Sync & RLS
-- Target: Neon PostgreSQL 15+ with pgvector extension
-- Safe to run multiple times (idempotent).

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users
CREATE TABLE IF NOT EXISTS p3_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  private_mode INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Devices (for multi-device sync & revocation / vault key rotation)
CREATE TABLE IF NOT EXISTS p3_devices (
  device_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'desktop',
  vault_key_fingerprint TEXT,
  revoked INTEGER NOT NULL DEFAULT 0,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_devices_user ON p3_devices (user_id, revoked);

-- 3. Conversations (with rolling summary compression)
CREATE TABLE IF NOT EXISTS p3_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Jarvis Conversation',
  rolling_summary TEXT NOT NULL DEFAULT '',
  summary_turn_count INTEGER NOT NULL DEFAULT 0,
  privacy_level TEXT NOT NULL DEFAULT 'personal'
    CHECK (privacy_level IN ('public', 'personal', 'private')),
  vector_clock JSONB NOT NULL DEFAULT '{}'::jsonb,
  tombstone INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_conversations_user ON p3_conversations (user_id, updated_at DESC);

-- 4. Messages
CREATE TABLE IF NOT EXISTS p3_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES p3_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  brain_id TEXT,
  privacy_level TEXT NOT NULL DEFAULT 'personal'
    CHECK (privacy_level IN ('public', 'personal', 'private')),
  token_estimate INTEGER NOT NULL DEFAULT 0,
  vector_clock JSONB NOT NULL DEFAULT '{}'::jsonb,
  tombstone INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_messages_conv ON p3_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_p3_messages_user ON p3_messages (user_id, updated_at DESC);

-- 5. Memories (layered long-term, episodic, task/project, preference, contact)
CREATE TABLE IF NOT EXISTS p3_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('fact', 'preference', 'contact', 'episode', 'task')),
  layer TEXT NOT NULL DEFAULT 'long_term' CHECK (layer IN ('short_term', 'long_term', 'episodic', 'task')),
  content TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  importance REAL NOT NULL DEFAULT 0.6,
  source_conversation_id TEXT,
  privacy_level TEXT NOT NULL DEFAULT 'personal'
    CHECK (privacy_level IN ('public', 'personal', 'private')),
  device_id TEXT NOT NULL DEFAULT 'default',
  vector_clock JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_timestamps JSONB NOT NULL DEFAULT '{}'::jsonb,
  tombstone INTEGER NOT NULL DEFAULT 0,
  last_mentioned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_memories_user_type ON p3_memories (user_id, memory_type, tombstone, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_p3_memories_user_updated ON p3_memories (user_id, updated_at DESC);

-- 6. Local Vector Embeddings (384-dim bge-small / nomic-class compatible)
CREATE TABLE IF NOT EXISTS p3_embeddings (
  memory_id TEXT PRIMARY KEY REFERENCES p3_memories(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL DEFAULT 'local-hash-ngram-384',
  dimensions INTEGER NOT NULL DEFAULT 384,
  embedding vector(384) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_embeddings_user ON p3_embeddings (user_id);
-- Optional HNSW index for large Neon deployments (uncomment when rows > 1000):
-- CREATE INDEX IF NOT EXISTS idx_p3_embeddings_hnsw ON p3_embeddings USING hnsw (embedding vector_cosine_ops);

-- 7. Per-User Settings
CREATE TABLE IF NOT EXISTS p3_settings (
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  setting_key TEXT NOT NULL,
  setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  device_id TEXT NOT NULL DEFAULT 'default',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, setting_key)
);

-- 8. Sync Log
CREATE TABLE IF NOT EXISTS p3_sync_log (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('push', 'pull', 'merge', 'wipe', 'revoke')),
  table_name TEXT NOT NULL,
  record_id TEXT,
  outcome TEXT NOT NULL,
  conflicts_resolved INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_sync_log_user ON p3_sync_log (user_id, created_at DESC);

-- 9. Audit Log
CREATE TABLE IF NOT EXISTS p3_audit_log (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES p3_users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL DEFAULT 'default',
  event_type TEXT NOT NULL,
  privacy_level TEXT NOT NULL DEFAULT 'personal',
  destination TEXT,
  blocked INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p3_audit_log_user ON p3_audit_log (user_id, created_at DESC);

-- ============================================================================
-- ROW-LEVEL SECURITY (RLS) scoped by current_setting('app.current_user_id', true)
-- Every query/transaction on Neon sets: SELECT set_config('app.current_user_id', $1, true);
-- ============================================================================

ALTER TABLE p3_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE p3_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'p3_devices', 'p3_conversations', 'p3_messages', 'p3_memories',
    'p3_embeddings', 'p3_settings', 'p3_sync_log', 'p3_audit_log'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_user_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY rls_user_isolation ON %I USING (user_id = current_setting(''app.current_user_id'', true)) WITH CHECK (user_id = current_setting(''app.current_user_id'', true))',
      tbl
    );
  END LOOP;
END
$$;

DROP POLICY IF EXISTS rls_users_self ON p3_users;
CREATE POLICY rls_users_self ON p3_users
  USING (id = current_setting('app.current_user_id', true))
  WITH CHECK (id = current_setting('app.current_user_id', true));
