import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from 'drizzle-orm/sqlite-core';

export const appConfigTable = sqliteTable('app_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const childrenTable = sqliteTable('children', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ageGroup: text('age_group').notNull().default('7yo'),
  subtitleMode: text('subtitle_mode').notNull().default('pinyin'),
  singleSessionReminderMin: integer('single_session_reminder_min').notNull().default(20),
  dailyLimitMin: integer('daily_limit_min').notNull().default(45),
  bedtimeStart: text('bedtime_start').notNull().default('21:00'),
  bedtimeEnd: text('bedtime_end').notNull().default('07:00'),
  tempExtensionUntil: text('temp_extension_until'),
  createdAt: text('created_at').notNull(),
});

export const charactersTable = sqliteTable('characters', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  loreJson: text('lore_json').notNull(),
  voiceProvider: text('voice_provider').notNull().default('volcengine'),
  voiceId: text('voice_id').notNull(),
  expressionsJson: text('expressions_json').notNull(),
  peerRelationsJson: text('peer_relations_json').notNull().default('[]'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
});

/**
 * Strictly isolated per (child_id, character_id).
 * No character may ever read another character's relation row.
 */
export const childCharacterRelationsTable = sqliteTable(
  'child_character_relations',
  {
    id: text('id').primaryKey(),
    childId: text('child_id')
      .notNull()
      .references(() => childrenTable.id, { onDelete: 'cascade' }),
    characterId: text('character_id')
      .notNull()
      .references(() => charactersTable.id, { onDelete: 'cascade' }),
    hasMet: integer('has_met', { mode: 'boolean' }).notNull().default(false),
    relationshipStage: text('relationship_stage').notNull().default('first_meet'),
    effectiveTurns: integer('effective_turns').notNull().default(0),
    sessionCount: integer('session_count').notNull().default(0),
    childPreferredName: text('child_preferred_name'),
    memoryJson: text('memory_json').notNull(),
    todayStatus: text('today_status'),
    todayStatusDate: text('today_status_date'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uniq_child_character_rel').on(table.childId, table.characterId),
  ],
);

export const sessionsTable = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    childId: text('child_id')
      .notNull()
      .references(() => childrenTable.id, { onDelete: 'cascade' }),
    characterId: text('character_id')
      .notNull()
      .references(() => charactersTable.id, { onDelete: 'cascade' }),
    clientType: text('client_type').notNull().default('web'),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    status: text('status').notNull().default('active'), // active | summarized
    emotionLabel: text('emotion_label').notNull().default('calm'),
    summaryText: text('summary_text').notNull().default(''),
    safetyLevel: text('safety_level').notNull().default('normal'),
  },
  (table) => [
    index('idx_sessions_child_char').on(table.childId, table.characterId),
    index('idx_sessions_started_at').on(table.startedAt),
  ],
);

export const messagesTable = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessionsTable.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // user | assistant
    content: text('content').notNull(),
    expression: text('expression'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_messages_session').on(table.sessionId, table.createdAt)],
);

export const safetyAlertsTable = sqliteTable(
  'safety_alerts',
  {
    id: text('id').primaryKey(),
    childId: text('child_id')
      .notNull()
      .references(() => childrenTable.id, { onDelete: 'cascade' }),
    characterId: text('character_id')
      .notNull()
      .references(() => charactersTable.id, { onDelete: 'cascade' }),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessionsTable.id, { onDelete: 'cascade' }),
    severity: text('severity').notNull().default('high_risk'), // attention | high_risk
    category: text('category').notNull().default('other'),
    summary: text('summary').notNull(),
    excerptJson: text('excerpt_json').notNull().default('[]'),
    isResolved: integer('is_resolved', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_alerts_child_resolved').on(table.childId, table.isResolved)],
);

export const dailyUsageTable = sqliteTable(
  'daily_usage',
  {
    id: text('id').primaryKey(),
    childId: text('child_id')
      .notNull()
      .references(() => childrenTable.id, { onDelete: 'cascade' }),
    date: text('date').notNull(), // YYYY-MM-DD
    totalSeconds: integer('total_seconds').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('uniq_daily_usage_child_date').on(table.childId, table.date)],
);
