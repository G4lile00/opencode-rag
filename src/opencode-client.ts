/**
 * Cliente HTTP CRU do servidor OpenCode (lição DevMemory: SDK
 * @opencode-ai/sdk dessincronizado do opencode 2.4.4 — usar HTTP cru).
 * Stream SSE global GET /api/event com reconexão + backoff.
 */
export interface RawEvent {
  type: string;
  data: Record<string, unknown>;
  id?: string;
}

/** Header Authorization Basic a partir de credenciais do OpenCode (como o wa-bridge). */
export function basicAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

/** Ambas as envs definidas → header Basic; caso contrário undefined (sem auth). */
export function resolveBasicAuth(env: Record<string, string | undefined>): string | undefined {
  const user = env.HISTORY_OPENCODE_USERNAME?.trim();
  const pass = env.HISTORY_OPENCODE_PASSWORD;
  if (!user || !pass) return undefined;
  return basicAuthHeader(user, pass);
}

export interface OpencodeEventStreamOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  signal?: AbortSignal;
  /** Header Authorization Basic (opcional — ausente em dev/testes sem auth). */
  authorization?: string;
  /** Conexão SSE estabelecida com sucesso (por reconexão também). */
  onConnect?: () => void;
  /** Conexão caiu/erro; o cliente já agenda reconexão com backoff. */
  onDisconnect?: (err: Error) => void;
}

/** Uma conexão SSE persistente com backoff exponencial (500ms → 30s). */
export class OpencodeEventStream {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly signal?: AbortSignal;
  private readonly authorization?: string;

  constructor(opts: OpencodeEventStreamOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.initialBackoffMs = opts.initialBackoffMs ?? 500;
    this.maxBackoffMs = opts.maxBackoffMs ?? 30_000;
    this.signal = opts.signal;
    this.authorization = opts.authorization;
    this.onConnect = opts.onConnect;
    this.onDisconnect = opts.onDisconnect;
  }

  private readonly onConnect?: () => void;
  private readonly onDisconnect?: (err: Error) => void;

  async run(onEvent: (ev: RawEvent) => void | Promise<void>): Promise<void> {
    let backoff = this.initialBackoffMs;
    for (;;) {
      if (this.signal?.aborted) return;
      try {
        const headers: Record<string, string> = { Accept: "text/event-stream" };
        if (this.authorization) headers.Authorization = this.authorization;
        const res = await this.fetchImpl(`${this.baseUrl}/api/event`, {
          headers,
          signal: this.signal,
        });
        if (!res.ok || !res.body) throw new Error(`OpenCode ${res.status} em /api/event`);
        backoff = this.initialBackoffMs; // conexão ok: zera backoff
        this.onConnect?.();
        await this.readStream(res.body, onEvent);
      } catch (err) {
        if (this.signal?.aborted) return;
        const e = err instanceof Error ? err : new Error(String(err));
        this.onDisconnect?.(e);
        console.error("[history] stream /api/event encerrado:", e.message);
      }
      if (this.signal?.aborted) return;
      await sleep(backoff);
      backoff = Math.min(backoff * 2, this.maxBackoffMs);
    }
  }

  private async readStream(
    stream: ReadableStream<Uint8Array>,
    onEvent: (ev: RawEvent) => void | Promise<void>,
  ): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let idx = buffer.indexOf("\n");
        while (idx !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          idx = buffer.indexOf("\n");
          if (!line.startsWith("data:")) continue;
          const ev = parseEventLine(line.slice(5).trim());
          if (ev) await onEvent(ev);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}

export function parseEventLine(json: string): RawEvent | null {
  try {
    const parsed = JSON.parse(json) as {
      type?: string;
      id?: string;
      data?: Record<string, unknown>;
      properties?: Record<string, unknown>;
    };
    if (typeof parsed.type !== "string" || parsed.type === "") return null;
    return {
      type: parsed.type,
      id: typeof parsed.id === "string" ? parsed.id : undefined,
      data: parsed.data ?? parsed.properties ?? {},
    };
  } catch {
    return null; // linha parcial/inválida: ignora
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
