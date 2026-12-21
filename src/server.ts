/**
 * Serviço HTTP do opencode-history (plano rag-historico, B7/W6-receptor):
 * - POST /messages  → ingestão (payload unificado do bridge/skill; idempotente)
 * - GET  /search    → busca FTS5 com filtros de metadados
 * - GET  /health    → liveness
 *
 * Porta: env HISTORY_PORT (override), DEFAULT 8790 em 127.0.0.1 — casa com o
 * default da skill buscar-historico (OPENCODE_HISTORY_URL=http://127.0.0.1:8790),
 * sem ajuste manual.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

import { searchMessages, parseTimeParam, type SearchFilters } from "./search.js";
import { ingestMessage } from "./ingest.js";
import { compilePatterns, loadPatterns, type CompiledPattern } from "./mask.js";
import { DEFAULT_PATTERNS } from "./mask.js";
import type { Db } from "./db.js";
import type { UnifiedMessage } from "./types.js";

export const DEFAULT_HISTORY_PORT = 8790;
export const DEFAULT_HISTORY_HOST = "127.0.0.1";

/** HISTORY_PORT: inteiro > 0; ausente/vazio → 8790 (default da skill). */
export function resolveHistoryPort(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_HISTORY_PORT;
  const port = Number.parseInt(value, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`HISTORY_PORT inválida: "${raw}" (use inteiro entre 1 e 65535)`);
  }
  return port;
}

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function readBody(req: http.IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, "payload excede o limite"));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

function validateMessage(raw: unknown): UnifiedMessage {
  if (typeof raw !== "object" || raw === null) throw new HttpError(400, "payload deve ser um objeto JSON");
  const msg = raw as Record<string, unknown>;
  if (msg.source !== "whatsapp" && msg.source !== "opencode") {
    throw new HttpError(400, 'source deve ser "whatsapp" ou "opencode"');
  }
  if (typeof msg.session_id !== "string" || msg.session_id.length === 0) {
    throw new HttpError(400, "session_id é obrigatório");
  }
  if (typeof msg.timestamp !== "number" || !Number.isFinite(msg.timestamp)) {
    throw new HttpError(400, "timestamp deve ser epoch ms numérico");
  }
  if (typeof msg.text !== "string" || msg.text.trim().length === 0) {
    throw new HttpError(400, "text é obrigatório");
  }
  return msg as unknown as UnifiedMessage;
}

/** Handler puro (testável sem socket): request → {status, body}. */
export async function handleRequest(
  db: Db,
  patterns: CompiledPattern[],
  method: string,
  url: string,
  body: string,
  opts: { palaceDir?: string } = {},
): Promise<{ status: number; body: unknown }> {
  const parsed = new URL(url, "http://127.0.0.1");
  const path = parsed.pathname.replace(/\/+$/, "") || "/";

  if (method === "GET" && path === "/health") {
    return { status: 200, body: { ok: true } };
  }

  if (method === "POST" && path === "/messages") {
    let raw: unknown;
    try {
      raw = JSON.parse(body === "" ? "{}" : body);
    } catch {
      throw new HttpError(400, "body não é JSON válido");
    }
    const msg = validateMessage(raw);
    const result = await ingestMessage(db, msg, patterns, opts);
    return { status: 200, body: result };
  }

  if (method === "GET" && path === "/search") {
    const q = parsed.searchParams.get("q");
    if (q === null || q.trim() === "") throw new HttpError(400, "parâmetro q é obrigatório");
    let from: number | undefined;
    let to: number | undefined;
    try {
      from = parseTimeParam(parsed.searchParams.get("from"));
      to = parseTimeParam(parsed.searchParams.get("to"));
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : "filtro de tempo inválido");
    }
    const limitRaw = parsed.searchParams.get("limit");
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== "") {
      limit = Number.parseInt(limitRaw, 10);
      if (!Number.isInteger(limit) || limit <= 0) throw new HttpError(400, "limit deve ser inteiro positivo");
    }
    const filters: SearchFilters = {
      q,
      from,
      to,
      source: parsed.searchParams.get("source") ?? undefined,
      agent: parsed.searchParams.get("agent") ?? undefined,
      session: parsed.searchParams.get("session") ?? undefined,
      chat: parsed.searchParams.get("chat") ?? undefined,
      limit,
    };
    return { status: 200, body: { results: searchMessages(db, filters) } };
  }

  throw new HttpError(404, `rota não encontrada: ${method} ${path}`);
}

export type HistoryServer = {
  port: number;
  close(): Promise<void>;
};

/** Padrões de masking: HISTORY_MASK_PATTERNS (arquivo JSON) ou defaults. */
function resolvePatterns(envPatternsPath: string | undefined): CompiledPattern[] {
  if (envPatternsPath === undefined || envPatternsPath === "") {
    return compilePatterns(DEFAULT_PATTERNS);
  }
  return loadPatterns(envPatternsPath).patterns;
}

export function startServer(opts: {
  db: Db;
  port?: number;
  host?: string;
  palaceDir?: string;
  patternsPath?: string;
  env?: Record<string, string | undefined>;
}): Promise<HistoryServer> {
  const env = opts.env ?? process.env;
  const port = opts.port ?? resolveHistoryPort(env.HISTORY_PORT);
  const host = opts.host ?? DEFAULT_HISTORY_HOST;
  const patterns = resolvePatterns(opts.patternsPath ?? env.HISTORY_MASK_PATTERNS);
  const palaceDir = opts.palaceDir;

  const server = http.createServer((req, res) => {
    void (async () => {
      const body = req.method === "POST" ? await readBody(req) : "";
      const out = await handleRequest(opts.db, patterns, req.method ?? "GET", req.url ?? "/", body, { palaceDir });
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.body));
    })().catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : "erro interno";
      if (status >= 500) console.error("history: erro interno:", err);
      if (!res.headersSent) res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address() as AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err === undefined ? res() : rej(err)));
          }),
      });
    });
  });
}
