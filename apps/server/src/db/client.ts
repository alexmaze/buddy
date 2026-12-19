import { migrate } from './migrations.js';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export type BuddyDB = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  db: BuddyDB;
  sqlite: Database.Database;
  close: () => void;
}

const INIT_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS children (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'bear',
  theme_color TEXT NOT NULL DEFAULT '#F59E0B',
  pin_hash TEXT,
  hidden_character_ids_json TEXT NOT NULL DEFAULT '[]',
  subtitle_mode TEXT NOT NULL DEFAULT 'pinyin',
  single_session_reminder_min INTEGER NOT NULL DEFAULT 20,
  daily_limit_min INTEGER NOT NULL DEFAULT 45,
  bedtime_start TEXT NOT NULL DEFAULT '21:00',
  bedtime_end TEXT NOT NULL DEFAULT '07:00',
  temp_extension_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  lore_json TEXT NOT NULL,
  voice_provider TEXT NOT NULL DEFAULT 'volcengine',
  voice_id TEXT NOT NULL,
  expressions_json TEXT NOT NULL,
  peer_relations_json TEXT NOT NULL DEFAULT '[]',
  model_override_json TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS child_character_relations (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  has_met INTEGER NOT NULL DEFAULT 0,
  relationship_stage TEXT NOT NULL DEFAULT 'first_meet',
  effective_turns INTEGER NOT NULL DEFAULT 0,
  session_count INTEGER NOT NULL DEFAULT 0,
  child_preferred_name TEXT,
  memory_json TEXT NOT NULL,
  today_status TEXT,
  today_status_date TEXT,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_child_character_rel
  ON child_character_relations(child_id, character_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  client_type TEXT NOT NULL DEFAULT 'web',
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  emotion_label TEXT NOT NULL DEFAULT 'calm',
  summary_text TEXT NOT NULL DEFAULT '',
  safety_level TEXT NOT NULL DEFAULT 'unassessed'
);
CREATE INDEX IF NOT EXISTS idx_sessions_child_char ON sessions(child_id, character_id);
CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  expression TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS safety_alerts (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  severity TEXT NOT NULL DEFAULT 'high_risk',
  category TEXT NOT NULL DEFAULT 'other',
  summary TEXT NOT NULL,
  excerpt_json TEXT NOT NULL DEFAULT '[]',
  is_resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_child_resolved ON safety_alerts(child_id, is_resolved);

CREATE TABLE IF NOT EXISTS daily_usage (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  total_seconds INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_daily_usage_child_date ON daily_usage(child_id, date);

CREATE TABLE IF NOT EXISTS exploration_cards (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  quiz_question TEXT NOT NULL DEFAULT '',
  html_content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_child_char
  ON exploration_cards(child_id, character_id, created_at);

CREATE TABLE IF NOT EXISTS whispers (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'global',
  character_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TEXT,
  progress_log_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_whispers_child_status ON whispers(child_id, status);

CREATE TABLE IF NOT EXISTS manager_messages (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_summary_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_manager_msgs_child ON manager_messages(child_id, created_at);
`;

export function openDatabase(dbPath: string): DatabaseHandle {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('busy_timeout = 5000');
  sqlite.exec(INIT_SQL);

  // Idempotent migration for existing databases created before model_override_json existed
  const charCols = sqlite.prepare(`PRAGMA table_info(characters)`).all() as Array<{ name: string }>;
  if (!charCols.some((c) => c.name === 'model_override_json')) {
    sqlite.exec(`ALTER TABLE characters ADD COLUMN model_override_json TEXT`);
  }

  // Idempotent migration to drop legacy age_group column and add multi-child profile columns
  const childCols = sqlite.prepare(`PRAGMA table_info(children)`).all() as Array<{ name: string }>;
  if (childCols.some((c) => c.name === 'age_group')) {
    sqlite.exec(`ALTER TABLE children DROP COLUMN age_group`);
  }
  if (!childCols.some((c) => c.name === 'avatar')) {
    sqlite.exec(`ALTER TABLE children ADD COLUMN avatar TEXT NOT NULL DEFAULT 'bear'`);
  }
  if (!childCols.some((c) => c.name === 'theme_color')) {
    sqlite.exec(`ALTER TABLE children ADD COLUMN theme_color TEXT NOT NULL DEFAULT '#F59E0B'`);
  }
  if (!childCols.some((c) => c.name === 'pin_hash')) {
    sqlite.exec(`ALTER TABLE children ADD COLUMN pin_hash TEXT`);
  }
  if (!childCols.some((c) => c.name === 'hidden_character_ids_json')) {
    sqlite.exec(`ALTER TABLE children ADD COLUMN hidden_character_ids_json TEXT NOT NULL DEFAULT '[]'`);
  }

  migrate(sqlite);
  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  };
}
