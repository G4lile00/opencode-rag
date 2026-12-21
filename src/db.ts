/**
 * Schema do índice (plano B1): SQLite em ~/MemoryPalace/Historico/index.db.
 * - messages: mensagem pai (texto JÁ MASCARADO na ingestão)
 * - chunks + chunks_fts (FTS5, external content): trechos indexáveis
 * - sse_checkpoint: checkpoint do indexador (não reprocesar)
 * Retenção: tudo para sempre, sem expurgo.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  ensureSchema(db);
  return db;
}

export function ensureSchema(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      session_id TEXT NOT NULL,
      parent_session_id TEXT,
      agent TEXT,
      sender TEXT,
      chat TEXT,
      timestamp INTEGER NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(timestamp);

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      text TEXT NOT NULL,
      search TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_message ON chunks(message_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      search,
      content='chunks',
      content_rowid='id'
    );

    CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
      INSERT INTO chunks_fts(rowid, search) VALUES (new.id, new.search);
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, search) VALUES ('delete', old.id, old.search);
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, search) VALUES ('delete', old.id, old.search);
      INSERT INTO chunks_fts(rowid, search) VALUES (new.id, new.search);
    END;

    CREATE TABLE IF NOT EXISTS sse_checkpoint (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_event TEXT,
      last_ts INTEGER,
      updated_at INTEGER
    );
  `);
}

export function getCheckpoint(db: Db): { lastEvent: string | null; lastTs: number | null } {
  const row = db
    .prepare("SELECT last_event, last_ts FROM sse_checkpoint WHERE id = 1")
    .get() as { last_event: string | null; last_ts: number | null } | undefined;
  return { lastEvent: row?.last_event ?? null, lastTs: row?.last_ts ?? null };
}

export function setCheckpoint(db: Db, lastEvent: string | null, lastTs: number): void {
  db.prepare(
    `INSERT INTO sse_checkpoint (id, last_event, last_ts, updated_at) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_event = excluded.last_event,
       last_ts = excluded.last_ts, updated_at = excluded.updated_at`,
  ).run(lastEvent, lastTs, Date.now());
}
