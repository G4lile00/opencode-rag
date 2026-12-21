/**
 * Backfill (plano B4): snapshot de ~/.local/share/opencode/opencode.db
 * via VACUUM INTO (NUNCA abrir o DB original em produção direto — WAL ativo),
 * ler session_v2/session_message/session_part e popular o índice de forma
 * idempotente (INSERT OR IGNORE por id determinístico).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestMessage } from "./ingest.js";
import { type CompiledPattern } from "./mask.js";
import type { Db } from "./db.js";
import type { UnifiedMessage } from "./types.js";

export interface BackfillOptions {
  sourceDbPath: string;
  db: Db;
  patterns: CompiledPattern[];
  palaceDir?: string;
  /** Snapshot já criado externamente (testes): não copiar, usar direto. */
  snapshotPath?: string;
}

export interface BackfillResult {
  sessions: number;
  partsIndexadas: number;
  duplicatas: number;
}

interface SessionRow {
  id: string; parent_id: string | null; slug: string; title: string | null;
  agent: string | null; time_created: number;
}
interface MessageRow {
  id: string; session_id: string; type: string; time_created: number; data: string;
}
interface PartRow {
  message_id: string; session_id: string; ordinal: number; type: string;
  time_created: number | null; data: string;
}

export function snapshotSourceDb(sourceDbPath: string, destPath: string): void {
  const src = new DatabaseSync(sourceDbPath, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${destPath}'`);
  } finally {
    src.close();
  }
}

export async function backfill(opts: BackfillOptions): Promise<BackfillResult> {
  const tmp = opts.snapshotPath ? null : mkdtempSync(join(tmpdir(), "opencode-history-"));
  let snapshotPath = opts.snapshotPath;
  try {
    if (!snapshotPath && tmp) {
      snapshotPath = join(tmp, "snapshot.db");
      snapshotSourceDb(opts.sourceDbPath, snapshotPath);
    }
    return await backfillFromSnapshot(opts.db, snapshotPath!, opts.patterns, opts.palaceDir);
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

async function backfillFromSnapshot(
  db: Db,
  snapshotPath: string,
  patterns: CompiledPattern[],
  palaceDir?: string,
): Promise<BackfillResult> {
  const snap = new DatabaseSync(snapshotPath, { readOnly: true });
  const compiled = patterns;
  const result: BackfillResult = { sessions: 0, partsIndexadas: 0, duplicatas: 0 };
  try {
    const sessions = snap
      .prepare("SELECT id, parent_id, slug, title, agent, time_created FROM session_v2")
      .all() as unknown as SessionRow[];
    result.sessions = sessions.length;

    const byId = new Map(sessions.map((s) => [s.id, s]));
    const parts = snap
      .prepare(
        `SELECT message_id, session_id, ordinal, type, time_created, data
         FROM session_part WHERE type IN ('text', 'reasoning') ORDER BY session_id, message_id, ordinal`,
      )
      .all() as unknown as PartRow[];
    const msgType = new Map(
      (snap.prepare("SELECT id, session_id, type, time_created, data FROM session_message").all() as unknown as MessageRow[])
        .map((m) => [m.id, m]),
    );

    for (const part of parts) {
      const parsed = safeParse(part.data) as { text?: string; time?: { created?: number } } | null;
      const text = parsed?.text ?? "";
      if (!text.trim()) continue;
      const sess = byId.get(part.session_id);
      const parentMsg = msgType.get(part.message_id);
      const ts = parsed?.time?.created ?? parentMsg?.time_created ?? sess?.time_created ?? Date.now();
      const msg: UnifiedMessage = {
        source: "opencode",
        timestamp: ts,
        session_id: part.session_id,
        parent_session_id: sess?.parent_id ?? undefined,
        agent: sess?.agent ?? undefined,
        sender: parentMsg?.type ?? undefined, // user | assistant
        text,
        // id determinístico: mesmo part repetido no backfill = duplicata ignorada
        id: `opencode:${part.session_id}:${part.message_id}:${part.ordinal}`,
      };
      const res = await ingestMessage(db, msg, compiled, { palaceDir });
      if (res.ingested) result.partsIndexadas++;
      else result.duplicatas++;
    }
  } finally {
    snap.close();
  }
  return result;
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
