/**
 * API de busca (plano B7): FTS5 sobre chunks.search (sem acento/lowercase),
 * filtros pelos metadados da mensagem pai, snippet + score bm25.
 * GET /search?q=&from=&to=&source=&agent=&session=&chat=&limit=
 */
import type { Db } from "./db.js";
import { searchKey } from "./normalize.js";
import type { SearchResult } from "./types.js";

export interface SearchFilters {
  q: string;
  from?: number; // epoch ms
  to?: number;
  source?: string;
  agent?: string;
  session?: string;
  chat?: string;
  limit?: number;
}

/** Converte a query em MATCH seguro: cada token vira prefixo entre aspas. */
export function queryToMatch(q: string): string {
  const norm = searchKey(q);
  const tokens = norm.split(" ").filter((t) => t.length > 0);
  if (tokens.length === 0) throw new Error("busca vazia");
  return tokens.map((t) => `"${t.replaceAll('"', "")}"*`).join(" AND ");
}

export function searchMessages(db: Db, filters: SearchFilters): SearchResult[] {
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
  const match = queryToMatch(filters.q);

  const conds: string[] = ["chunks_fts MATCH ?"];
  const params: (string | number)[] = [match];
  if (filters.from !== undefined) (conds.push("m.timestamp >= ?"), params.push(filters.from));
  if (filters.to !== undefined) (conds.push("m.timestamp <= ?"), params.push(filters.to));
  if (filters.source) (conds.push("m.source = ?"), params.push(filters.source));
  if (filters.agent) (conds.push("m.agent = ?"), params.push(filters.agent));
  if (filters.session) (conds.push("m.session_id = ?"), params.push(filters.session));
  if (filters.chat) (conds.push("m.chat = ?"), params.push(filters.chat));

  const sql = `
    SELECT m.id, m.session_id, m.source, m.agent, m.sender, m.chat, m.timestamp,
           snippet(chunks_fts, 0, '«', '»', ' … ', 16) AS snippet,
           bm25(chunks_fts) AS score
    FROM chunks_fts
    JOIN chunks c ON c.id = chunks_fts.rowid
    JOIN messages m ON m.id = c.message_id
    WHERE ${conds.join(" AND ")}
    ORDER BY score
    LIMIT ${limit}`;

  const rows = db.prepare(sql).all(...params) as Array<{
    id: string; session_id: string; source: string; agent: string | null;
    sender: string | null; chat: string | null; timestamp: number;
    snippet: string; score: number;
  }>;
  return rows.map((r) => ({
    message_id: r.id,
    session_id: r.session_id,
    source: r.source,
    agent: r.agent,
    sender: r.sender,
    chat: r.chat,
    timestamp: r.timestamp,
    snippet: r.snippet,
    score: r.score,
  }));
}

/** Aceita epoch ms (número) ou ISO 8601 / "YYYY-MM-DD". */
export function parseTimeParam(v: string | null): number | undefined {
  if (v === null || v === "") return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new Error(`parâmetro de tempo inválido: ${v}`);
  return t;
}
