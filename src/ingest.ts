/**
 * Pipeline de ingestão (plano B2): normaliza → mascara → chunk → grava
 * (messages + chunks + FTS) → registro markdown. Idempotente por id.
 */
import { createHash } from "node:crypto";
import { normalizeText, searchKey } from "./normalize.js";
import { maskText, toCompiled, type CompiledPattern, type MaskPattern } from "./mask.js";
import { chunkText } from "./chunk.js";
import type { Db } from "./db.js";
import type { UnifiedMessage } from "./types.js";
import { appendMarkdown } from "./markdown.js";

export function messageIdFor(msg: UnifiedMessage): string {
  if (msg.id) return msg.id;
  const h = createHash("sha256")
    .update(`${msg.source}|${msg.session_id}|${msg.timestamp}|${msg.text}`)
    .digest("hex")
    .slice(0, 24);
  return `${msg.source}:${msg.session_id}:${h}`;
}

const insertMessage = (db: Db) =>
  db.prepare(
    `INSERT OR IGNORE INTO messages (id, source, session_id, parent_session_id, agent, sender, chat, timestamp, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
const insertChunk = (db: Db) =>
  db.prepare(
    `INSERT INTO chunks (message_id, idx, text, search) VALUES (?, ?, ?, ?)`,
  );

export interface IngestResult {
  ingested: boolean; // false = duplicata (id já existe)
  messageId: string;
  chunks: number;
}

export async function ingestMessage(
  db: Db,
  raw: UnifiedMessage,
  patterns: MaskPattern[] | CompiledPattern[],
  opts: { palaceDir?: string } = {},
): Promise<IngestResult> {
  const compiled = toCompiled(patterns);
  const text = maskText(normalizeText(raw.text), compiled);
  if (!text) throw new Error("mensagem sem texto após normalização/mascaramento");
  const id = messageIdFor({ ...raw, text });
  const msg: UnifiedMessage = { ...raw, text, id };

  const ins = insertMessage(db);
  const res = ins.run(
    id,
    msg.source,
    msg.session_id,
    msg.parent_session_id ?? null,
    msg.agent ?? null,
    msg.sender ?? null,
    msg.chat ?? null,
    msg.timestamp,
    text,
    Date.now(),
  );
  if (res.changes === 0) {
    return { ingested: false, messageId: id, chunks: 0 };
  }

  const chunks = chunkText(text);
  const insChunk = insertChunk(db);
  for (const chunk of chunks) {
    insChunk.run(id, chunk.index, chunk.text, searchKey(chunk.text));
  }

  if (opts.palaceDir) {
    await appendMarkdown(opts.palaceDir, {
      session_id: msg.session_id,
      timestamp: msg.timestamp,
      sender: msg.sender,
      agent: msg.agent,
      source: msg.source,
      text,
      parent_session_id: msg.parent_session_id,
    });
  }
  return { ingested: true, messageId: id, chunks: chunks.length };
}
