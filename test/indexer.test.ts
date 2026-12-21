import { describe, it, expect, beforeEach } from "vitest";
import { eventToMessages } from "../src/events.js";
import { parseEventLine, OpencodeEventStream } from "../src/opencode-client.js";
import { Indexer, parseBridgePayload } from "../src/indexer.js";
import { compilePatterns, DEFAULT_PATTERNS } from "../src/mask.js";
import { makeMemoryIndex } from "./fixtures.js";
import { searchMessages } from "../src/search.js";
import type { Db } from "../src/db.js";

describe("parseEventLine (SSE cru)", () => {
  it("parseia linha data: com payload em data", () => {
    const ev = parseEventLine(JSON.stringify({ type: "message.part.updated", data: { part: {} } }));
    expect(ev?.type).toBe("message.part.updated");
  });
  it("aceita payload em properties (variação 2.4.4)", () => {
    const ev = parseEventLine(JSON.stringify({ type: "session.idle", properties: { sessionID: "s1" } }));
    expect(ev?.data).toEqual({ sessionID: "s1" });
  });
  it("linha inválida/parcial → null", () => {
    expect(parseEventLine("{quebrado")).toBeNull();
    expect(parseEventLine("{}")).toBeNull();
  });
});

describe("eventToMessages (fonte OpenCode, incl. subagentes)", () => {
  it("message.part.updated → mensagem indexável", () => {
    const msgs = eventToMessages({
      type: "message.part.updated",
      data: { part: { id: "prt_1", messageID: "msg_1", sessionID: "ses_x", type: "text", text: "texto do part", time: { created: 123 } } },
    });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ source: "opencode", session_id: "ses_x", text: "texto do part" });
    expect(msgs[0]!.id).toBe("opencode:ses_x:msg_1:prt_1");
  });
  it("part de tool (sem texto) → nada indexado", () => {
    const msgs = eventToMessages({
      type: "message.part.updated",
      data: { part: { id: "p", messageID: "m", sessionID: "s", type: "tool" } },
    });
    expect(msgs).toHaveLength(0);
  });
  it("message.updated com text direto → indexável", () => {
    const msgs = eventToMessages({
      type: "message.updated",
      data: { info: { id: "m1", sessionID: "s1", text: "direto", time: { created: 5 } } },
    });
    expect(msgs[0]!.text).toBe("direto");
  });
});

describe("Indexer sobre stream simulado", () => {
  let db: Db;
  let indexer: Indexer;
  beforeEach(() => {
    ({ db } = makeMemoryIndex());
    indexer = new Indexer({ baseUrl: "http://x", db, patterns: DEFAULT_PATTERNS });
  });

  it("indexa eventos SSE e escreve no índice", async () => {
    await indexer.handleEvent({
      type: "message.part.updated",
      data: { part: { id: "p1", messageID: "m1", sessionID: "ses_sse", type: "text", text: "documento do histórico sse", time: { created: 1 } } },
    });
    expect(indexer.stats.ingested).toBe(1);
    expect(searchMessages(db, { q: "documento sse" })).toHaveLength(1);
  });

  it("dedupe por id de evento", async () => {
    const ev = { type: "message.part.updated", id: "evt_9", data: { part: { id: "p", messageID: "m", sessionID: "s", type: "text", text: "cadastra uma vez só" } } };
    await indexer.handleEvent(ev);
    await indexer.handleEvent(ev);
    expect(indexer.stats.duplicates).toBe(1);
    expect(searchMessages(db, { q: "cadastra uma vez" })).toHaveLength(1);
  });

  it("mesma part enviada 2x (idempotência por id de mensagem)", async () => {
    const part = { id: "p1", messageID: "m1", sessionID: "s1", type: "text", text: "part repetida" };
    await indexer.handleEvent({ type: "message.part.updated", data: { part } });
    await indexer.handleEvent({ type: "message.part.updated", data: { part } });
    expect(searchMessages(db, { q: "part repetida" })).toHaveLength(1);
    expect(indexer.stats.duplicates).toBeGreaterThanOrEqual(1);
  });
});

describe("OpencodeEventStream reconexão (fetch fake)", () => {
  it("reconecta com backoff após falha e processa eventos", async () => {
    const lines = [
      'data: {"type":"message.part.updated","data":{"part":{"id":"p","messageID":"m","sessionID":"s","type":"text","text":"veio do stream fake","time":{"created":1}}}}',
    ];
    let attempts = 0;
    const fakeFetch = (async () => {
      attempts++;
      if (attempts === 1) throw new Error("conexao caiu");
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(lines.join("\n") + "\n"));
          c.close();
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;

    const { db } = makeMemoryIndex();
    const indexer = new Indexer({ baseUrl: "http://fake", db, patterns: DEFAULT_PATTERNS });
    const ac = new AbortController();
    const stream = new OpencodeEventStream({ baseUrl: "http://fake", fetchImpl: fakeFetch, initialBackoffMs: 1, maxBackoffMs: 5, signal: ac.signal });
    // roda em background até processar 1 evento, depois aborta
    const running = stream.run((ev) => indexer.handleEvent(ev));
    await new Promise((r) => setTimeout(r, 80));
    ac.abort();
    await running.catch(() => {});
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(searchMessages(db, { q: "stream fake" })).toHaveLength(1);
  });
});

describe("parseBridgePayload (POST /messages)", () => {
  const ok = { source: "whatsapp", timestamp: 123, session_id: "s", text: "oi" };
  it("aceita payload válido e preenche opcionais", () => {
    const m = parseBridgePayload({ ...ok, agent: "edu", chat: "c" });
    expect(m).toMatchObject({ source: "whatsapp", agent: "edu", chat: "c" });
  });
  it("rejeita payload sem campo obrigatório / source inválido", () => {
    expect(() => parseBridgePayload({ ...ok, text: undefined })).toThrow(/text/);
    expect(() => parseBridgePayload({ ...ok, source: "email" })).toThrow(/source/);
    expect(() => parseBridgePayload({ ...ok, session_id: "" })).toThrow(/session_id/);
    expect(() => parseBridgePayload({})).toThrow();
  });
});
