import type { Pool } from 'pg';

export const NEON_SCHEMA_VERSION = 2;

export const REQUIRED_NEON_TABLES = [
  'schema_migrations',
  'users',
  'memories',
  'memory_categories',
  'conversations',
  'messages',
  'projects',
  'project_tasks',
  'project_memories',
  'personal_memories',
  'knowledge_memories',
  'user_preferences',
  'emotional_context_memories',
  'emotional_interaction_patterns',
  'memory_retrieval_logs',
  'memory_versions',
  'memory_feedback',
  'attachments_metadata',
  'neon_sync_records',
  'sync_state',
] as const;

export interface NeonSchemaInspection {
  schemaVersion: number | null;
  presentTables: string[];
  missingTables: string[];
  upToDate: boolean;
}

/**
 * Inspects public tables and applied schema version without modifying data.
 */
export async function inspectNeonSchema(pool: Pool): Promise<NeonSchemaInspection> {
  const tableRes = await pool.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'`,
  );
  const presentSet = new Set(tableRes.rows.map((r) => r.table_name));
  const presentTables = REQUIRED_NEON_TABLES.filter((name) => presentSet.has(name));
  const missingTables = REQUIRED_NEON_TABLES.filter((name) => !presentSet.has(name));

  let schemaVersion: number | null = null;
  if (presentSet.has('schema_migrations')) {
    try {
      const verRes = await pool.query<{ version: number | string | null }>(
        'SELECT MAX(version) AS version FROM schema_migrations',
      );
      const val = verRes.rows[0]?.version;
      schemaVersion =
        typeof val === 'number'
          ? val
          : typeof val === 'string' && val.trim()
            ? Number(val)
            : null;
    } catch {
      schemaVersion = null;
    }
  }

  return {
    schemaVersion,
    presentTables,
    missingTables,
    upToDate: missingTables.length === 0 && (schemaVersion ?? 0) >= NEON_SCHEMA_VERSION,
  };
}

/**
 * Idempotent, versioned Neon PostgreSQL schema migration runner.
 *
 * - Version 1: sync envelope (`neon_sync_records`), `sync_state`, `attachments_metadata`, `schema_migrations`.
 * - Version 2: full relational Memory Centre schema matching `src/db/schema.ts`:
 *   `users`, `memories`, `memory_categories`, `conversations`, `messages`, `projects`,
 *   `project_tasks`, `project_memories`, `personal_memories`, `knowledge_memories`,
 *   `user_preferences`, `emotional_context_memories`, `emotional_interaction_patterns`,
 *   `memory_retrieval_logs`, `memory_versions`, `memory_feedback`.
 *
 * Uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS and ON CONFLICT DO NOTHING
 * so repeated runs are completely safe and never drop or overwrite existing records.
 */
export async function runNeonMigrations(pool: Pool): Promise<{
  applied: boolean;
  version: number;
  appliedVersions: number[];
  presentTables: string[];
  missingTables: string[];
}> {
  const client = await pool.connect();
  const appliedVersions: number[] = [];

  try {
    await client.query('BEGIN');

    // Version tracking table always created first
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingVerRes = await client.query<{ version: number | string }>(
      'SELECT version FROM schema_migrations',
    );
    const appliedSet = new Set(existingVerRes.rows.map((r) => Number(r.version)));

    // --- Migration v1: Sync envelope, sync state, attachment metadata ---
    await client.query(`
      CREATE TABLE IF NOT EXISTS neon_sync_records (
        id TEXT PRIMARY KEY,
        scope_key TEXT NOT NULL,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at_ms TEXT NOT NULL,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (scope_key, record_type, record_id)
      );
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS neon_sync_records_scope_updated_idx
        ON neon_sync_records (scope_key, updated_at_ms);
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS sync_state (
        scope_key TEXT PRIMARY KEY,
        last_successful_sync_at TIMESTAMPTZ,
        last_sync_status TEXT NOT NULL DEFAULT 'idle',
        pending_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS attachments_metadata (
        id TEXT PRIMARY KEY,
        scope_key TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        storage_ref TEXT NOT NULL,
        sha256 TEXT,
        related_record_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS attachments_meta_scope_idx
        ON attachments_metadata (scope_key, updated_at);
    `);

    if (!appliedSet.has(1)) {
      await client.query(
        `INSERT INTO schema_migrations (version, description)
         VALUES ($1, $2)
         ON CONFLICT (version) DO NOTHING`,
        [
          1,
          'Initial Neon PostgreSQL sync envelope, sync_state, attachments_metadata, and version tracking',
        ],
      );
      appliedVersions.push(1);
    }

    // --- Migration v2: Complete relational Memory Centre schema ---
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        uid TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL DEFAULT '',
        auto_memory_extraction BOOLEAN NOT NULL DEFAULT TRUE,
        emotional_memory_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        retention_days_short_term INTEGER NOT NULL DEFAULT 30,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source_label TEXT NOT NULL,
        is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
        keywords TEXT NOT NULL DEFAULT '',
        project_goal TEXT,
        project_decisions TEXT,
        project_progress TEXT,
        project_next_steps TEXT,
        confidence REAL NOT NULL DEFAULT 1.0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS memories_user_id_idx ON memories (user_id);`);
    await client.query(
      `CREATE INDEX IF NOT EXISTS memories_user_category_idx ON memories (user_id, category);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS memory_categories (
        id TEXT PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'knowledge',
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_categories_user_idx ON memory_categories (user_id);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_categories_slug_idx ON memory_categories (slug);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT 'New conversation',
        summary TEXT,
        active_task TEXT,
        active_goal TEXT,
        temporary_instructions TEXT,
        recent_subjects JSONB NOT NULL DEFAULT '[]'::jsonb,
        emotional_tone TEXT DEFAULT 'neutral',
        status TEXT NOT NULL DEFAULT 'active',
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS conversations_user_updated_idx ON conversations (user_id, updated_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS conversations_expires_idx ON conversations (expires_at);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        emotion TEXT DEFAULT 'neutral',
        user_emotion TEXT DEFAULT 'neutral',
        jarvis_emotion TEXT DEFAULT 'neutral',
        sphere_expression TEXT DEFAULT 'neutral',
        model_label TEXT,
        agent TEXT,
        task TEXT,
        via_voice BOOLEAN NOT NULL DEFAULT FALSE,
        language TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS messages_conversation_created_idx ON messages (conversation_id, created_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS messages_user_created_idx ON messages (user_id, created_at);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        purpose TEXT NOT NULL DEFAULT '',
        requirements TEXT NOT NULL DEFAULT '',
        goals TEXT NOT NULL DEFAULT '',
        decisions TEXT NOT NULL DEFAULT '',
        files_resources JSONB NOT NULL DEFAULT '[]'::jsonb,
        problems TEXT NOT NULL DEFAULT '',
        previous_attempts TEXT NOT NULL DEFAULT '',
        current_progress TEXT NOT NULL DEFAULT '',
        next_steps TEXT NOT NULL DEFAULT '',
        version_number INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        keywords TEXT NOT NULL DEFAULT '',
        last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS projects_user_updated_idx ON projects (user_id, updated_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS projects_user_status_idx ON projects (user_id, status);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS project_tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        priority TEXT NOT NULL DEFAULT 'medium',
        notes TEXT NOT NULL DEFAULT '',
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS project_tasks_project_status_idx ON project_tasks (project_id, status);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS project_tasks_user_idx ON project_tasks (user_id);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS project_memories (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        memory_type TEXT NOT NULL DEFAULT 'note',
        importance REAL NOT NULL DEFAULT 0.7,
        confidence REAL NOT NULL DEFAULT 0.9,
        source_type TEXT NOT NULL DEFAULT 'auto_extracted',
        source_label TEXT NOT NULL DEFAULT 'Project conversation',
        keywords TEXT NOT NULL DEFAULT '',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        retrieval_count INTEGER NOT NULL DEFAULT 0,
        last_retrieved_at TIMESTAMPTZ,
        is_archived BOOLEAN NOT NULL DEFAULT FALSE,
        version INTEGER NOT NULL DEFAULT 1,
        conflict_status TEXT NOT NULL DEFAULT 'none',
        conflicting_with_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS project_memories_project_idx ON project_memories (project_id, updated_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS project_memories_user_idx ON project_memories (user_id, is_archived);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS personal_memories (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category_slug TEXT NOT NULL DEFAULT 'personal',
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        memory_kind TEXT NOT NULL DEFAULT 'fact',
        is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
        user_approved BOOLEAN NOT NULL DEFAULT TRUE,
        importance REAL NOT NULL DEFAULT 0.75,
        confidence REAL NOT NULL DEFAULT 0.9,
        source_type TEXT NOT NULL DEFAULT 'explicit',
        source_label TEXT NOT NULL DEFAULT 'Saved note',
        inference_reason TEXT,
        keywords TEXT NOT NULL DEFAULT '',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        retrieval_count INTEGER NOT NULL DEFAULT 0,
        last_retrieved_at TIMESTAMPTZ,
        is_archived BOOLEAN NOT NULL DEFAULT FALSE,
        version INTEGER NOT NULL DEFAULT 1,
        conflict_status TEXT NOT NULL DEFAULT 'none',
        conflicting_with_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS personal_memories_user_updated_idx ON personal_memories (user_id, updated_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS personal_memories_user_cat_idx ON personal_memories (user_id, category_slug);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS personal_memories_conflict_idx ON personal_memories (user_id, conflict_status);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS knowledge_memories (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category_slug TEXT NOT NULL DEFAULT 'reference',
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        knowledge_type TEXT NOT NULL DEFAULT 'note',
        source_reference TEXT,
        summary TEXT,
        importance REAL NOT NULL DEFAULT 0.7,
        confidence REAL NOT NULL DEFAULT 0.95,
        source_type TEXT NOT NULL DEFAULT 'explicit',
        source_label TEXT NOT NULL DEFAULT 'Knowledge note',
        keywords TEXT NOT NULL DEFAULT '',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        retrieval_count INTEGER NOT NULL DEFAULT 0,
        last_retrieved_at TIMESTAMPTZ,
        is_archived BOOLEAN NOT NULL DEFAULT FALSE,
        version INTEGER NOT NULL DEFAULT 1,
        conflict_status TEXT NOT NULL DEFAULT 'none',
        conflicting_with_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS knowledge_memories_user_updated_idx ON knowledge_memories (user_id, updated_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS knowledge_memories_user_cat_idx ON knowledge_memories (user_id, category_slug);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS user_preferences (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        preference_key TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'communication',
        label TEXT NOT NULL,
        value TEXT NOT NULL,
        rationale TEXT,
        user_approved BOOLEAN NOT NULL DEFAULT TRUE,
        importance REAL NOT NULL DEFAULT 0.85,
        confidence REAL NOT NULL DEFAULT 0.95,
        source_type TEXT NOT NULL DEFAULT 'explicit',
        source_label TEXT NOT NULL DEFAULT 'User preference',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        retrieval_count INTEGER NOT NULL DEFAULT 0,
        last_retrieved_at TIMESTAMPTZ,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS user_preferences_user_cat_idx ON user_preferences (user_id, category);`,
    );
    await client.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS user_preferences_user_key_uidx ON user_preferences (user_id, preference_key);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS emotional_context_memories (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        user_emotion_cue TEXT NOT NULL DEFAULT 'neutral',
        user_secondary_emotions JSONB NOT NULL DEFAULT '[]'::jsonb,
        response_intention TEXT NOT NULL DEFAULT 'neutral',
        sphere_expression TEXT NOT NULL DEFAULT 'neutral',
        context_summary TEXT NOT NULL,
        support_style TEXT,
        was_helpful BOOLEAN,
        is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
        is_uncertain_observation BOOLEAN NOT NULL DEFAULT TRUE,
        confidence REAL NOT NULL DEFAULT 0.55,
        source_type TEXT NOT NULL DEFAULT 'inferred',
        expires_at TIMESTAMPTZ NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS emotional_context_user_created_idx ON emotional_context_memories (user_id, created_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS emotional_context_expires_idx ON emotional_context_memories (expires_at);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS emotional_interaction_patterns (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        pattern_key TEXT NOT NULL,
        observation TEXT NOT NULL,
        preferred_response_style TEXT NOT NULL,
        evidence_count INTEGER NOT NULL DEFAULT 1,
        confidence REAL NOT NULL DEFAULT 0.5,
        user_approved BOOLEAN NOT NULL DEFAULT FALSE,
        dismissed BOOLEAN NOT NULL DEFAULT FALSE,
        last_observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS emotional_patterns_user_idx ON emotional_interaction_patterns (user_id, dismissed);`,
    );
    await client.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS emotional_patterns_user_key_uidx ON emotional_interaction_patterns (user_id, pattern_key);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS memory_retrieval_logs (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        conversation_id TEXT,
        query_text TEXT NOT NULL,
        memory_table TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        relevance_score REAL NOT NULL DEFAULT 0,
        retrieval_reason TEXT NOT NULL DEFAULT 'keyword_match',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_retrieval_user_created_idx ON memory_retrieval_logs (user_id, created_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_retrieval_item_idx ON memory_retrieval_logs (memory_table, memory_id);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS memory_versions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        memory_table TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        version_number INTEGER NOT NULL DEFAULT 1,
        snapshot JSONB NOT NULL,
        change_reason TEXT NOT NULL DEFAULT 'updated',
        changed_by TEXT NOT NULL DEFAULT 'user',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_versions_lookup_idx ON memory_versions (user_id, memory_table, memory_id);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_versions_created_idx ON memory_versions (user_id, created_at);`,
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS memory_feedback (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        memory_table TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        feedback_type TEXT NOT NULL,
        comment TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_feedback_user_idx ON memory_feedback (user_id, created_at);`,
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS memory_feedback_item_idx ON memory_feedback (memory_table, memory_id);`,
    );

    if (!appliedSet.has(2)) {
      await client.query(
        `INSERT INTO schema_migrations (version, description)
         VALUES ($1, $2)
         ON CONFLICT (version) DO NOTHING`,
        [
          2,
          'Complete Memory Centre relational schema: users, memories, categories, conversations, messages, projects, project_tasks, project_memories, personal_memories, knowledge_memories, user_preferences, emotional memory, retrieval logs, versions, and feedback',
        ],
      );
      appliedVersions.push(2);
    }

    await client.query('COMMIT');

    const inspection = await inspectNeonSchema(pool);
    return {
      applied: appliedVersions.length > 0,
      version: inspection.schemaVersion ?? NEON_SCHEMA_VERSION,
      appliedVersions,
      presentTables: inspection.presentTables,
      missingTables: inspection.missingTables,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
