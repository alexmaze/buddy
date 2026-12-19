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
