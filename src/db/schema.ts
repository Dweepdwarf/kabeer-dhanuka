import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * 1. users — authenticated owner accounts and memory preferences
 */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  autoMemoryExtraction: boolean('auto_memory_extraction').notNull().default(true),
  emotionalMemoryEnabled: boolean('emotional_memory_enabled').notNull().default(true),
  retentionDaysShortTerm: integer('retention_days_short_term').notNull().default(30),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Legacy table preserved untouched for non-destructive migration & backward compatibility.
 */
export const memories = pgTable(
  'memories',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    sourceLabel: text('source_label').notNull(),
    isSensitive: boolean('is_sensitive').notNull().default(false),
    keywords: text('keywords').notNull().default(''),
    projectGoal: text('project_goal'),
    projectDecisions: text('project_decisions'),
    projectProgress: text('project_progress'),
    projectNextSteps: text('project_next_steps'),
    confidence: real('confidence').notNull().default(1.0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('memories_user_id_idx').on(table.userId),
    index('memories_user_category_idx').on(table.userId, table.category),
  ],
);

/**
 * 2. memory_categories — user-defined and system categories for organizing memories
 */
export const memoryCategories = pgTable(
  'memory_categories',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    label: text('label').notNull(),
    description: text('description').notNull().default(''),
    kind: text('kind').notNull().default('knowledge'),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('memory_categories_user_idx').on(table.userId),
    index('memory_categories_slug_idx').on(table.slug),
  ],
);

/**
 * 3. conversations — short-term memory sessions with expiry & active context
 */
export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull().default('New conversation'),
    summary: text('summary'),
    activeTask: text('active_task'),
    activeGoal: text('active_goal'),
    temporaryInstructions: text('temporary_instructions'),
    recentSubjects: jsonb('recent_subjects').$type<string[]>().notNull().default([]),
    emotionalTone: text('emotional_tone').default('neutral'),
    status: text('status').notNull().default('active'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_user_updated_idx').on(table.userId, table.updatedAt),
    index('conversations_expires_idx').on(table.expiresAt),
  ],
);

/**
 * 4. messages — individual conversation turns inside short-term memory
 */
export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    emotion: text('emotion').default('neutral'),
    userEmotion: text('user_emotion').default('neutral'),
    jarvisEmotion: text('jarvis_emotion').default('neutral'),
    sphereExpression: text('sphere_expression').default('neutral'),
    modelLabel: text('model_label'),
    agent: text('agent'),
    task: text('task'),
    viaVoice: boolean('via_voice').notNull().default(false),
    language: text('language'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_conversation_created_idx').on(table.conversationId, table.createdAt),
    index('messages_user_created_idx').on(table.userId, table.createdAt),
  ],
);

/**
 * 5. projects — independent project workspaces for continuity tracking
 */
export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    purpose: text('purpose').notNull().default(''),
    requirements: text('requirements').notNull().default(''),
    goals: text('goals').notNull().default(''),
    decisions: text('decisions').notNull().default(''),
    filesResources: jsonb('files_resources').$type<string[]>().notNull().default([]),
    problems: text('problems').notNull().default(''),
    previousAttempts: text('previous_attempts').notNull().default(''),
    currentProgress: text('current_progress').notNull().default(''),
    nextSteps: text('next_steps').notNull().default(''),
    versionNumber: integer('version_number').notNull().default(1),
    status: text('status').notNull().default('active'),
    keywords: text('keywords').notNull().default(''),
    lastAccessedAt: timestamp('last_accessed_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('projects_user_updated_idx').on(table.userId, table.updatedAt),
    index('projects_user_status_idx').on(table.userId, table.status),
  ],
);

/**
 * 6. project_tasks — completed and pending tasks scoped per project
 */
export const projectTasks = pgTable(
  'project_tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    status: text('status').notNull().default('pending'),
    priority: text('priority').notNull().default('medium'),
    notes: text('notes').notNull().default(''),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('project_tasks_project_status_idx').on(table.projectId, table.status),
    index('project_tasks_user_idx').on(table.userId),
  ],
);

/**
 * 7. project_memories — granular decisions, attempts, constraints, and notes per project
 */
export const projectMemories = pgTable(
  'project_memories',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    memoryType: text('memory_type').notNull().default('note'),
    importance: real('importance').notNull().default(0.7),
    confidence: real('confidence').notNull().default(0.9),
    sourceType: text('source_type').notNull().default('auto_extracted'),
    sourceLabel: text('source_label').notNull().default('Project conversation'),
    keywords: text('keywords').notNull().default(''),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    retrievalCount: integer('retrieval_count').notNull().default(0),
    lastRetrievedAt: timestamp('last_retrieved_at'),
    isArchived: boolean('is_archived').notNull().default(false),
    version: integer('version').notNull().default(1),
    conflictStatus: text('conflict_status').notNull().default('none'),
    conflictingWithId: text('conflicting_with_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('project_memories_project_idx').on(table.projectId, table.updatedAt),
    index('project_memories_user_idx').on(table.userId, table.isArchived),
  ],
);

/**
 * 8. personal_memories — durable user-approved personal facts, goals, workflows & instructions
 */
export const personalMemories = pgTable(
  'personal_memories',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    categorySlug: text('category_slug').notNull().default('personal'),
    title: text('title').notNull(),
    content: text('content').notNull(),
    memoryKind: text('memory_kind').notNull().default('fact'),
    isSensitive: boolean('is_sensitive').notNull().default(false),
    userApproved: boolean('user_approved').notNull().default(true),
    importance: real('importance').notNull().default(0.75),
    confidence: real('confidence').notNull().default(0.9),
    sourceType: text('source_type').notNull().default('explicit'),
    sourceLabel: text('source_label').notNull().default('Saved note'),
    inferenceReason: text('inference_reason'),
    keywords: text('keywords').notNull().default(''),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    retrievalCount: integer('retrieval_count').notNull().default(0),
    lastRetrievedAt: timestamp('last_retrieved_at'),
    isArchived: boolean('is_archived').notNull().default(false),
    version: integer('version').notNull().default(1),
    conflictStatus: text('conflict_status').notNull().default('none'),
    conflictingWithId: text('conflicting_with_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('personal_memories_user_updated_idx').on(table.userId, table.updatedAt),
    index('personal_memories_user_cat_idx').on(table.userId, table.categorySlug),
    index('personal_memories_conflict_idx').on(table.userId, table.conflictStatus),
  ],
);

/**
 * 9. knowledge_memories — notes, research, explanations, summaries & references
 */
export const knowledgeMemories = pgTable(
  'knowledge_memories',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    categorySlug: text('category_slug').notNull().default('reference'),
    title: text('title').notNull(),
    content: text('content').notNull(),
    knowledgeType: text('knowledge_type').notNull().default('note'),
    sourceReference: text('source_reference'),
    summary: text('summary'),
    importance: real('importance').notNull().default(0.7),
    confidence: real('confidence').notNull().default(0.95),
    sourceType: text('source_type').notNull().default('explicit'),
    sourceLabel: text('source_label').notNull().default('Knowledge note'),
    keywords: text('keywords').notNull().default(''),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    retrievalCount: integer('retrieval_count').notNull().default(0),
    lastRetrievedAt: timestamp('last_retrieved_at'),
    isArchived: boolean('is_archived').notNull().default(false),
    version: integer('version').notNull().default(1),
    conflictStatus: text('conflict_status').notNull().default('none'),
    conflictingWithId: text('conflicting_with_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('knowledge_memories_user_updated_idx').on(table.userId, table.updatedAt),
    index('knowledge_memories_user_cat_idx').on(table.userId, table.categorySlug),
  ],
);

/**
 * 10. user_preferences — structured communication, learning, and emotional response preferences
 */
export const userPreferences = pgTable(
  'user_preferences',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    preferenceKey: text('preference_key').notNull(),
    category: text('category').notNull().default('communication'),
    label: text('label').notNull(),
    value: text('value').notNull(),
    rationale: text('rationale'),
    userApproved: boolean('user_approved').notNull().default(true),
    importance: real('importance').notNull().default(0.85),
    confidence: real('confidence').notNull().default(0.95),
    sourceType: text('source_type').notNull().default('explicit'),
    sourceLabel: text('source_label').notNull().default('User preference'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    retrievalCount: integer('retrieval_count').notNull().default(0),
    lastRetrievedAt: timestamp('last_retrieved_at'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('user_preferences_user_cat_idx').on(table.userId, table.category),
    uniqueIndex('user_preferences_user_key_uidx').on(table.userId, table.preferenceKey),
  ],
);

/**
 * 11. emotional_context_memories — temporary, uncertain conversational emotional cues
 * Never stores permanent psychological diagnoses or raw audio.
 */
export const emotionalContextMemories = pgTable(
  'emotional_context_memories',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    /** Signal A: tentative user emotional cue (uncertain observation, not fact) */
    userEmotionCue: text('user_emotion_cue').notNull().default('neutral'),
    userSecondaryEmotions: jsonb('user_secondary_emotions').$type<string[]>().notNull().default([]),
    /** Signal B: JARVIS's response intention */
    responseIntention: text('response_intention').notNull().default('neutral'),
    /** Signal C: Visual sphere expression */
    sphereExpression: text('sphere_expression').notNull().default('neutral'),
    contextSummary: text('context_summary').notNull(),
    supportStyle: text('support_style'),
    wasHelpful: boolean('was_helpful'),
    isSensitive: boolean('is_sensitive').notNull().default(false),
    isUncertainObservation: boolean('is_uncertain_observation').notNull().default(true),
    confidence: real('confidence').notNull().default(0.55),
    sourceType: text('source_type').notNull().default('inferred'),
    expiresAt: timestamp('expires_at').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('emotional_context_user_created_idx').on(table.userId, table.createdAt),
    index('emotional_context_expires_idx').on(table.expiresAt),
  ],
);

/**
 * 12. emotional_interaction_patterns — evidence-based recurring style preferences
 * Never makes permanent psychological labels; requires user review/approval.
 */
export const emotionalInteractionPatterns = pgTable(
  'emotional_interaction_patterns',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    patternKey: text('pattern_key').notNull(),
    observation: text('observation').notNull(),
    preferredResponseStyle: text('preferred_response_style').notNull(),
    evidenceCount: integer('evidence_count').notNull().default(1),
    confidence: real('confidence').notNull().default(0.5),
    userApproved: boolean('user_approved').notNull().default(false),
    dismissed: boolean('dismissed').notNull().default(false),
    lastObservedAt: timestamp('last_observed_at').defaultNow().notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('emotional_patterns_user_idx').on(table.userId, table.dismissed),
    uniqueIndex('emotional_patterns_user_key_uidx').on(table.userId, table.patternKey),
  ],
);

/**
 * 13. memory_retrieval_logs — explains what memories were retrieved and why
 */
export const memoryRetrievalLogs = pgTable(
  'memory_retrieval_logs',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: text('conversation_id'),
    queryText: text('query_text').notNull(),
    memoryTable: text('memory_table').notNull(),
    memoryId: text('memory_id').notNull(),
    relevanceScore: real('relevance_score').notNull().default(0),
    retrievalReason: text('retrieval_reason').notNull().default('keyword_match'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('memory_retrieval_user_created_idx').on(table.userId, table.createdAt),
    index('memory_retrieval_item_idx').on(table.memoryTable, table.memoryId),
  ],
);

/**
 * 14. memory_versions — immutable revision snapshots for version history & conflict resolution
 */
export const memoryVersions = pgTable(
  'memory_versions',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memoryTable: text('memory_table').notNull(),
    memoryId: text('memory_id').notNull(),
    versionNumber: integer('version_number').notNull().default(1),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    changeReason: text('change_reason').notNull().default('updated'),
    changedBy: text('changed_by').notNull().default('user'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('memory_versions_lookup_idx').on(table.userId, table.memoryTable, table.memoryId),
    index('memory_versions_created_idx').on(table.userId, table.createdAt),
  ],
);

/**
 * 15. memory_feedback — user accuracy/helpfulness feedback on stored or retrieved memories
 */
export const memoryFeedback = pgTable(
  'memory_feedback',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memoryTable: text('memory_table').notNull(),
    memoryId: text('memory_id').notNull(),
    feedbackType: text('feedback_type').notNull(),
    comment: text('comment'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('memory_feedback_user_idx').on(table.userId, table.createdAt),
    index('memory_feedback_item_idx').on(table.memoryTable, table.memoryId),
  ],
);

/**
 * 16. attachments_metadata — file references & metadata stored outside PostgreSQL
 */
export const attachmentsMetadata = pgTable(
  'attachments_metadata',
  {
    id: text('id').primaryKey(),
    scopeKey: text('scope_key').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    storageRef: text('storage_ref').notNull(),
    sha256: text('sha256'),
    relatedRecordId: text('related_record_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('attachments_meta_scope_idx').on(table.scopeKey, table.updatedAt),
  ],
);

/**
 * 17. neon_sync_records — cloud-side versioned sync envelope preventing duplicates & safe conflict merges
 */
export const neonSyncRecords = pgTable(
  'neon_sync_records',
  {
    id: text('id').primaryKey(),
    scopeKey: text('scope_key').notNull(),
    recordType: text('record_type').notNull(),
    recordId: text('record_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    version: integer('version').notNull().default(1),
    updatedAtMs: text('updated_at_ms').notNull(),
    deleted: boolean('deleted').notNull().default(false),
    syncedAt: timestamp('synced_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('neon_sync_records_scope_type_id_uidx').on(
      table.scopeKey,
      table.recordType,
      table.recordId,
    ),
    index('neon_sync_records_scope_updated_idx').on(table.scopeKey, table.updatedAtMs),
  ],
);

/**
 * 18. sync_state — per-scope synchronization checkpoints and health status
 */
export const syncState = pgTable('sync_state', {
  scopeKey: text('scope_key').primaryKey(),
  lastSuccessfulSyncAt: timestamp('last_successful_sync_at'),
  lastSyncStatus: text('last_sync_status').notNull().default('idle'),
  pendingCount: integer('pending_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  lastError: text('last_error'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 19. schema_migrations — tracks applied Neon database schema versions
 */
export const schemaMigrations = pgTable('schema_migrations', {
  version: integer('version').primaryKey(),
  description: text('description').notNull(),
  appliedAt: timestamp('applied_at').defaultNow().notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type MemoryRow = typeof memories.$inferSelect;
export type MemoryCategoryRow = typeof memoryCategories.$inferSelect;
export type ConversationRow = typeof conversations.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectTaskRow = typeof projectTasks.$inferSelect;
export type ProjectMemoryRow = typeof projectMemories.$inferSelect;
export type PersonalMemoryRow = typeof personalMemories.$inferSelect;
export type KnowledgeMemoryRow = typeof knowledgeMemories.$inferSelect;
export type UserPreferenceRow = typeof userPreferences.$inferSelect;
export type EmotionalContextMemoryRow = typeof emotionalContextMemories.$inferSelect;
export type EmotionalInteractionPatternRow = typeof emotionalInteractionPatterns.$inferSelect;
export type MemoryRetrievalLogRow = typeof memoryRetrievalLogs.$inferSelect;
export type MemoryVersionRow = typeof memoryVersions.$inferSelect;
export type MemoryFeedbackRow = typeof memoryFeedback.$inferSelect;
export type AttachmentMetadataRow = typeof attachmentsMetadata.$inferSelect;
export type NeonSyncRecordRow = typeof neonSyncRecords.$inferSelect;
export type SyncStateRow = typeof syncState.$inferSelect;
export type SchemaMigrationRow = typeof schemaMigrations.$inferSelect;
