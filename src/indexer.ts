/**
 * Indexador (plano B3): consome o stream SSE global, indexa TODAS as
 * sessões (locais e bridge, subagentes via parent), dedupe por id/event
 * (INSERT OR IGNORE no índice) e checkpoint por evento.
 */
import { OpencodeEventStream, type RawEvent } from "./opencode-client.js";
import { eventToMessages } from "./events.js";
import { ingestMessage } from "./ingest.js";
import { setCheckpoint, type Db } from "./db.js";
import { type CompiledPattern } from "./mask.js";
import type { UnifiedMessage } from "./types.js";

export interface IndexerOptions {
  baseUrl: string;
  db: Db;
  patterns: CompiledPattern[];
  palaceDir?: string;
  signal?: AbortSignal;
  /** Chamado a cada conexão SSE estabelecida (inclui reconexões). */
  onConnect?: () => void;
  /** Chamado quando a conexão cai (antes da reconexão com backoff). */
  onDisconnect?: (err: Error) => void;
  /** Header Authorization Basic opcional (OpenCode com auth habilitada). */
  authorization?: string;
}

export class Indexer {
  private readonly stream: OpencodeEventStream;
  private readonly db: Db;
  private readonly patterns;
  private readonly palaceDir?: string;
  /** Dedupe em memória do ciclo corrente (id já pode ter sido visto na conexão). */
  private seen = new Set<string>();
  stats = { events: 0, ingested: 0, duplicates: 0 };

  constructor(opts: IndexerOptions) {
    this.stream = new OpencodeEventStream({
      baseUrl: opts.baseUrl,
      signal: opts.signal,
      authorization: opts.authorization,
      onConnect: opts.onConnect,
      onDisconnect: opts.onDisconnect,
    });
    this.db = opts.db;
    this.patterns = opts.patterns;
    this.palaceDir = opts.palaceDir;
  }

  async run(): Promise<void> {
    await this.stream.run((ev) => this.handleEvent(ev));
  }

  async handleEvent(ev: RawEvent): Promise<void> {
    this.stats.events++;
    const evKey = ev.id ?? `${ev.type}:${JSON.stringify(ev.data).slice(0, 200)}`;
    if (this.seen.has(evKey)) {
      this.stats.duplicates++;
      return;
    }
    this.seen.add(evKey);
    if (this.seen.size > 10_000) this.seen = new Set(Array.from(this.seen).slice(-5_000));

    const msgs = eventToMessages(ev);
    for (const msg of msgs) {
      const res = await ingestMessage(this.db, msg, this.patterns, { palaceDir: this.palaceDir });
      if (res.ingested) this.stats.ingested++;
      else this.stats.duplicates++;
    }
    const ts = msgs[0]?.timestamp ?? Date.now();
    setCheckpoint(this.db, evKey.slice(0, 500), ts);
  }
}

/** Converte payload de POST /messages (bridge) validando o contrato. */
export function parseBridgePayload(body: unknown): UnifiedMessage {
  const b = body as Record<string, unknown>;
  for (const field of ["source", "timestamp", "session_id", "text"] as const) {
    if (b[field] === undefined) throw new Error(`campo obrigatório ausente: ${field}`);
  }
  if (b.source !== "whatsapp" && b.source !== "opencode") {
    throw new Error(`source inválido: ${String(b.source)}`);
  }
  if (typeof b.text !== "string" || !b.text.trim()) throw new Error("text vazio");
  if (typeof b.session_id !== "string" || !b.session_id) throw new Error("session_id vazio");
  return {
    source: b.source,
    timestamp: Number(b.timestamp),
    session_id: b.session_id,
    parent_session_id: optString(b.parent_session_id),
    agent: optString(b.agent),
    sender: optString(b.sender),
    chat: optString(b.chat),
    text: b.text,
    media_metadata: (b.media_metadata ?? undefined) as Record<string, unknown> | undefined,
  };
}

function optString(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}
