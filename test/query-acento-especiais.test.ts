/**
 * Regressão do falso bug do E2E: GET /search com q acentuado ENCODADO
 * (URLSearchParams) encontra texto sem acento; e q com aspas/caracteres
 * especiais (`coelho"`, `NEAR(`, pontuação) NÃO quebra a sintaxe do FTS —
 * responde 200 (vazio ou não), nunca 500.
 * Causa raiz do falso alarme: curl com UTF-8/espaço cru na URL (request
 * malformado) — clientes reais sempre codificam.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { handleRequest } from "../src/server.js";
import { openDb } from "../src/db.js";
import { ingestMessage } from "../src/ingest.js";
import { compilePatterns, DEFAULT_PATTERNS } from "../src/mask.js";
import type { Db } from "../src/db.js";

const patterns = compilePatterns(DEFAULT_PATTERNS);
let db: Db;

beforeAll(async () => {
  db = openDb(":memory:");
  await ingestMessage(db, {
    source: "whatsapp",
    timestamp: 1_700_000_000_000,
    session_id: "e2e_reg",
    text: "alimentacao para coelhos e capivaras",
  }, patterns);
});

/** Simula cliente real: monta a URL com URLSearchParams (encoding correto). */
async function searchRaw(q: string): Promise<{ status: number; body: { results?: unknown[]; error?: string } }> {
  const url = "/search?" + new URLSearchParams({ q }).toString();
  return handleRequest(db, patterns, "GET", url, "") as Promise<{ status: number; body: { results?: unknown[]; error?: string } }>;
}

describe("busca: query acentuada e caracteres especiais", () => {
  it("q acento-encodado encontra texto sem acento (falso bug do E2E)", async () => {
    const r = await searchRaw("alimentação coelhos");
    expect(r.status).toBe(200);
    expect(r.body.results!.length).toBe(1);
  });
  it("q em caixa alta com acento também encontra", async () => {
    const r = await searchRaw("ALIMENTAÇÃO");
    expect(r.status).toBe(200);
    expect(r.body.results!.length).toBe(1);
  });
  it('aspas em q (coelho" ou) não quebram a sintaxe FTS', async () => {
    const r = await searchRaw('coelho" ou');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.results)).toBe(true);
  });
  it("NEAR( em q não quebra a sintaxe FTS (não vira operador)", async () => {
    const r = await searchRaw("NEAR(");
    expect(r.status).toBe(200);
    expect(r.body.error).toBeUndefined();
  });
  it("pontuação só de caracteres especiais responde 200 sem 500", async () => {
    for (const q of ['"""', "***", "(((", "alimentação OR"]) {
      const r = await searchRaw(q);
      expect(r.status, `q=${q}`).toBe(200);
      expect(r.body.error, `q=${q}`).toBeUndefined();
    }
  });
  it("operadores FTS crus não vazam resultados indevidos (são tratados como texto)", async () => {
    // texto indexado não contém "or"; NEAR( tratado como termo não existe → vazio
    const r = await searchRaw("alimentação NEAR( coelhos");
    expect(r.status).toBe(200);
    expect(r.body.results!.length).toBe(0); // "near(" não existe no texto
    const r2 = await searchRaw("alimentação coelhos"); // sem NEAR → encontra
    expect(r2.body.results!.length).toBe(1);
  });
});
