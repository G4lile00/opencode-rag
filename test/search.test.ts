import { describe, it, expect, beforeAll } from "vitest";
import { searchMessages, queryToMatch, parseTimeParam } from "../src/search.js";
import { ingestMessage } from "../src/ingest.js";
import { compilePatterns, DEFAULT_PATTERNS } from "../src/mask.js";
import { makeMemoryIndex } from "./fixtures.js";
import type { Db } from "../src/db.js";

const patterns = compilePatterns(DEFAULT_PATTERNS);
let db: Db;

beforeAll(async () => {
  ({ db } = makeMemoryIndex());
  const msgs = [
    { source: "opencode" as const, timestamp: 1_700_000_000_000, session_id: "ses_a", agent: "build", sender: "user", text: "Explique a documentação do projeto RAG." },
    { source: "whatsapp" as const, timestamp: 1_700_000_500_000, session_id: "ses_b", chat: "grupo@s.whatsapp.net", sender: "vicente", text: "Como está a organização da documentação interna?" },
    { source: "opencode" as const, timestamp: 1_700_001_000_000, session_id: "ses_a", agent: "plan", text: "Outro assunto totalmente irrelevante sobre futebol." },
  ];
  for (const m of msgs) await ingestMessage(db, m, patterns);
});

describe("busca FTS", () => {
  it("encontra por palavra com acento mesmo sem acento na query", () => {
    const r = searchMessages(db, { q: "documentaçao" });
    expect(r.length).toBe(2);
  });
  it("encontra SEM acento na query, texto COM acento", () => {
    const r = searchMessages(db, { q: "documentacao" });
    expect(r.length).toBe(2);
    expect(r[0]!.snippet).toBeTruthy();
    expect(r[0]!.score).toBeLessThan(0); // bm25 negativo = mais relevante
  });
  it("múltiplos termos são AND", () => {
    expect(searchMessages(db, { q: "documentacao rag" }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao futebol" }).length).toBe(0);
  });
  it("filtros: source, agent, session, chat", () => {
    expect(searchMessages(db, { q: "documentacao", source: "whatsapp" }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", agent: "build" }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", session: "ses_b" }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", chat: "grupo@s.whatsapp.net" }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", source: "whatsapp", agent: "build" }).length).toBe(0);
  });
  it("filtros from/to por timestamp", () => {
    expect(searchMessages(db, { q: "documentacao", from: 1_700_000_100_000 }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", to: 1_700_000_100_000 }).length).toBe(1);
    expect(searchMessages(db, { q: "documentacao", from: 1_700_000_100_000, to: 1_700_000_600_000 }).length).toBe(1);
  });
  it("limit respeita o teto", () => {
    expect(searchMessages(db, { q: "documentacao", limit: 1 }).length).toBe(1);
  });
  it("query vazia lança erro", () => {
    expect(() => searchMessages(db, { q: "   " })).toThrow();
  });
  it("metadados da mensagem pai vêm no resultado", () => {
    const r = searchMessages(db, { q: "rag" })[0]!;
    expect(r).toMatchObject({ session_id: "ses_a", source: "opencode", agent: "build", sender: "user" });
    expect(r.message_id).toBeTruthy();
  });
});

describe("queryToMatch", () => {
  it("tokeniza e vira prefixo entre aspas", () => {
    expect(queryToMatch("Documentação RAG")).toBe('"documentacao"* AND "rag"*');
  });
  it("query só de espaços → erro", () => {
    expect(() => queryToMatch("  ")).toThrow();
  });
});

describe("parseTimeParam", () => {
  it("aceita epoch ms e ISO", () => {
    expect(parseTimeParam("1700000000000")).toBe(1_700_000_000_000);
    expect(parseTimeParam("2023-11-14T22:13:20.000Z")).toBe(1_700_000_000_000);
  });
  it("aceita null/vazio como undefined", () => {
    expect(parseTimeParam(null)).toBeUndefined();
    expect(parseTimeParam("")).toBeUndefined();
  });
  it("rejeita lixo", () => {
    expect(() => parseTimeParam("ontem")).toThrow();
  });
});
