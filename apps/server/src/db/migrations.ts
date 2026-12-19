import type Database from 'better-sqlite3';

// Append migrations. Existing installations predate schema versioning.
const migrations = [
  `
  CREATE TABLE family_sessions (
    id TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    child_id TEXT REFERENCES children(id) ON DELETE SET NULL,
    child_until INTEGER
  );
  CREATE TRIGGER revoke_family_sessions AFTER UPDATE OF value ON app_config
    WHEN NEW.key = 'family_password_hash' AND OLD.value <> NEW.value
    BEGIN DELETE FROM family_sessions; END;
  CREATE TRIGGER revoke_child_grants AFTER UPDATE OF pin_hash ON children
    WHEN OLD.pin_hash IS NOT NEW.pin_hash
    BEGIN UPDATE family_sessions SET child_id = NULL, child_until = NULL WHERE child_id = NEW.id; END;
  CREATE TABLE rest_windows (
    child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    window_id TEXT NOT NULL,
    turns INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (child_id, window_id)
  );
  ALTER TABLE sessions ADD COLUMN review_attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN next_review_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX idx_sessions_review ON sessions(status, next_review_at, started_at);
  CREATE INDEX idx_sessions_child_status ON sessions(child_id, status, started_at);
  UPDATE sessions SET status = 'empty'
    WHERE status = 'summarized' AND summary_text = ''
    AND NOT EXISTS (SELECT 1 FROM messages WHERE session_id = sessions.id AND role = 'user');
  CREATE TABLE manager_checkpoints (
    child_id TEXT PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  INSERT INTO manager_checkpoints SELECT children.id, app_config.value, app_config.updated_at
    FROM children JOIN app_config ON app_config.key = 'manager_compaction_' || children.id;
  DELETE FROM app_config WHERE key GLOB 'manager_compaction_*' OR key = 'debug_panel_enabled';
  `,
  `
  ALTER TABLE messages ADD COLUMN safety_state TEXT;
  CREATE INDEX idx_messages_safety ON messages(session_id) WHERE safety_state IS NOT NULL;
  `,
  `
  ALTER TABLE sessions ADD COLUMN invitation_id TEXT;
  CREATE INDEX idx_sessions_invitations ON sessions(child_id, character_id, started_at DESC)
    WHERE invitation_id IS NOT NULL;
  `,
  `
  ALTER TABLE messages ADD COLUMN suggested INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE opening_candidates (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    version TEXT NOT NULL, direction TEXT NOT NULL, topic TEXT NOT NULL, activity TEXT NOT NULL,
    question TEXT NOT NULL, opening TEXT NOT NULL, reply TEXT NOT NULL,
    fingerprint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    UNIQUE(character_id,version,fingerprint)
  );
  CREATE INDEX idx_opening_candidates ON opening_candidates(character_id,version,status,expires_at);
  CREATE TABLE opening_jobs (
    id TEXT PRIMARY KEY, character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    version TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL,
    accepted INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER,
    created_at INTEGER NOT NULL, finished_at INTEGER
  );
  CREATE UNIQUE INDEX idx_opening_inflight ON opening_jobs(character_id) WHERE status='running';
  CREATE TABLE opening_exposures (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL,
    child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    version TEXT NOT NULL, candidate TEXT NOT NULL, topic TEXT NOT NULL,
    angle TEXT NOT NULL, activity TEXT NOT NULL, fingerprint TEXT NOT NULL,
    created_at INTEGER NOT NULL, valid_until INTEGER NOT NULL, shown_at INTEGER,
    skips INTEGER NOT NULL DEFAULT 0, feedback TEXT
  );
  CREATE INDEX idx_opening_pair ON opening_exposures(child_id,character_id,shown_at DESC);
  CREATE INDEX idx_opening_expiry ON opening_exposures(valid_until);
  CREATE TABLE opening_threads (
    id TEXT PRIMARY KEY, source TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
    evidence TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    version TEXT NOT NULL, anchors TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    offered_to TEXT, closed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_threads_pair ON opening_threads(child_id,character_id,expires_at);
  `,
];

export function migrate(sqlite: Database.Database): void {
  sqlite
    .transaction(() => {
      const version = sqlite.pragma('user_version', { simple: true }) as number;
      if (version > migrations.length) throw new Error('数据库版本高于当前应用，已停止启动');
      for (let i = version; i < migrations.length; i++) {
        sqlite.exec(migrations[i]!);
        sqlite.pragma(`user_version = ${i + 1}`);
      }
    })
    .immediate();
}
