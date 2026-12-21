// Serviço HTTP do history (porta default 8790 casa com a skill buscar-historico).
import { describe, expect, it, afterEach } from "vitest";

import { openDb } from "../../src/db.js";
import { compilePatterns, DEFAULT_PATTERNS } from "../../src/mask.js";
import {
  handleRequest,
  resolveHistoryPort,
  startServer,
  DEFAULT_HISTORY_PORT,
  DEFAULT_HISTORY_HOST,
} from "../../src/server.js";

const patterns = compilePatterns(DEFAULT_PATTERNS);

function makeDb() {
  return openDb(":memory:");
}

describe("resolveHistoryPort", () => {
  it("default 8790 (casa com OPENCODE_HISTORY_URL da skill)", () => {
    expect(resolveHistoryPort(undefined)).toBe(DEFAULT_HISTORY_PORT);
    expect(resolveHistoryPort("")).toBe(DEFAULT_HISTORY_PORT);
    expect(DEFAULT_HISTORY_PORT).toBe(8790);
    expect(DEFAULT_HISTORY_HOST).toBe("127.0.0.1");
  });
  it("override via HISTORY_PORT; inválida lança erro claro", () => {
    expect(resolveHistoryPort("9999")).toBe(9999);
    expect(() => resolveHistoryPort("abc")).toThrow(/HISTORY_PORT/);
    expect(() => resolveHistoryPort("0")).toThrow(/HISTORY_PORT/);
    expect(() => resolveHistoryPort("-1")).toThrow(/HISTORY_PORT/);
  });
});

const servers: Array<{ close(): Promise<void> }> = [];
async function closeAll() {
  for (const s of servers.splice(0)) await s.close();
}
describe("handleRequest", () => {
  afterEach(closeAll);
  const payload = {
    source: "whatsapp",
    timestamp: 1700000000000,
    session_id: "ses_wa_1",
    chat: "1203630@g.us",
    sender: "5599@s.whatsapp.net",
    text: "mensagem do bridge para o history",
  };

  it("POST /messages ingere e é idempotente; GET /search encontra", async () => {
    const db = makeDb();
    const first = await handleRequest(db, patterns, "POST", "/messages", JSON.stringify(payload));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ingested: true, chunks: expect.any(Number) });
    const dup = await handleRequest(db, patterns, "POST", "/messages", JSON.stringify(payload));
    expect(dup.status).toBe(200);
    expect((dup.body as { ingested: boolean }).ingested).toBe(false);

    const search = await handleRequest(db, patterns, "GET", "/search?q=bridge+history", "");
    expect(search.status).toBe(200);
    const results = (search.body as { results: Array<{ session_id?: string }> }).results;
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.session_id).toBe("ses_wa_1");
    db.close();
  });

  it("POST /messages rejeita payload inválido (handler puro lança HttpError; socket devolve 400)", async () => {
    const db = makeDb();
    for (const bad of [
      "não sou json",
      "{}",
      JSON.stringify({ ...payload, source: "telegram" }),
      JSON.stringify({ ...payload, session_id: "" }),
      JSON.stringify({ ...payload, timestamp: "ontem" }),
      JSON.stringify({ ...payload, text: "" }),
    ]) {
      await expect(handleRequest(db, patterns, "POST", "/messages", bad)).rejects.toThrow();
    }
    db.close();
  });

  it("GET /search sem q / tempo inválido / limit inválido → rejeita", async () => {
    const db = makeDb();
    await expect(handleRequest(db, patterns, "GET", "/search", "")).rejects.toThrow(/q/);
    await expect(handleRequest(db, patterns, "GET", "/search?q=x&from=ontem", "")).rejects.toThrow(/tempo/);
    await expect(handleRequest(db, patterns, "GET", "/search?q=x&limit=0", "")).rejects.toThrow(/limit/);
    db.close();
  });

  it("rotas desconhecidas → rejeita; /health → 200", async () => {
    const db = makeDb();
    expect((await handleRequest(db, patterns, "GET", "/health", "")).status).toBe(200);
    await expect(handleRequest(db, patterns, "GET", "/nao-existe", "")).rejects.toThrow(/rota/);
    await expect(handleRequest(db, patterns, "DELETE", "/messages", "")).rejects.toThrow(/rota/);
    db.close();
  });

  it("masking na ingestão: token no texto vira [REDACTED:chave_api] na mensagem indexada", async () => {
    const db = makeDb();
    const res = await handleRequest(
      db,
      patterns,
      "POST",
      "/messages",
      JSON.stringify({ ...payload, text: "minha chave api é sk-abc123def456ghi789" }),
    );
    expect(res.status).toBe(200);
    const row = db.prepare("SELECT text FROM messages").get() as { text: string };
    expect(row.text).toContain("[REDACTED:chave_api]");
    expect(row.text).not.toContain("sk-abc123def456ghi789");
    // e o snippet servido NUNCA vaza o token
    const search = await handleRequest(db, patterns, "GET", "/search?q=chave+api", "");
    const snippet = (search.body as { results: Array<{ snippet: string }> }).results[0]!.snippet;
    expect(snippet).not.toContain("sk-abc123def456ghi789");
    db.close();
  });

  it("POST /messages via socket com payload inválido → 400 JSON", async () => {
    const db = makeDb();
    const server = await startServer({ db, port: 0, patternsPath: "" });
    servers.push(server);
    const res = await fetch(`http://127.0.0.1:${server.port}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ oops",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("JSON") });
    db.close();
  });
});

describe("startServer (socket real)", () => {
  afterEach(closeAll);

  it("sobe em 127.0.0.1:8790 por default e responde /health + ciclo completo", async () => {
    const db = makeDb();
    const server = await startServer({ db, patternsPath: "", env: {} });
    servers.push(server);
    expect(server.port).toBe(DEFAULT_HISTORY_PORT);

    const health = await fetch(`http://127.0.0.1:${server.port}/health`);
    expect(health.status).toBe(200);

    const post = await fetch(`http://127.0.0.1:${server.port}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "whatsapp",
        timestamp: Date.now(),
        session_id: "ses_http",
        text: "chegou via socket",
      }),
    });
    expect(post.status).toBe(200);
    const search = await fetch(`http://127.0.0.1:${server.port}/search?q=socket`);
    const body = (await search.json()) as { results: unknown[] };
    expect(search.status).toBe(200);
    expect(body.results.length).toBe(1);
    db.close();
  });

  it("HISTORY_PORT override no socket real; 404 devolve JSON de erro", async () => {
    const db = makeDb();
    const server = await startServer({ db, patternsPath: "", env: { HISTORY_PORT: "8791" } });
    servers.push(server);
    expect(server.port).toBe(8791);
    const res = await fetch(`http://127.0.0.1:8791/inexistente`);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("rota") });
    db.close();
  });

  it("porta ocupada → rejeita com erro claro", async () => {
    const db1 = makeDb();
    const first = await startServer({ db: db1, port: 0 });
    servers.push(first);
    const db2 = makeDb();
    await expect(
      startServer({ db: db2, port: first.port }),
    ).rejects.toThrow();
    db1.close();
    db2.close();
  });
});
