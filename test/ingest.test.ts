import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestMessage } from "../src/ingest.js";
import { compilePatterns, DEFAULT_PATTERNS } from "../src/mask.js";
import type { UnifiedMessage } from "../src/types.js";
import { makeMemoryIndex } from "./fixtures.js";
const patterns = compilePatterns(DEFAULT_PATTERNS);
const base: UnifiedMessage = {
  source: "whatsapp",
  timestamp: 1_700_000_000_000,
  session_id: "sess_wa_1@s.whatsapp.net",
  chat: "5511999999999@s.whatsapp.net",
  sender: "5511999999999",
  text: "mensagem com senha=AbcDef123456 dentro",
};

describe("pipeline de ingestão", () => {
  it("grava mensagem mascarada + chunks + FTS e registra markdown", async () => {
    const { db } = makeMemoryIndex();
    const palace = mkdtempSync(join(tmpdir(), "palace-"));
    const res = await ingestMessage(db, base, patterns, { palaceDir: palace });
    expect(res.ingested).toBe(true);
    expect(res.chunks).toBe(1);
    const row = db.prepare("SELECT text FROM messages WHERE id = ?").get(res.messageId) as { text: string };
    expect(row.text).toContain("[REDACTED:senha]");
    expect(row.text).not.toContain("AbcDef123456");
    const md = db.prepare("SELECT count(*) c FROM chunks_fts").get() as { c: number };
    expect(md.c).toBe(1);
  });

  it("é idempotente: mesma mensagem 2x → segunda é duplicata", async () => {
    const { db } = makeMemoryIndex();
    await ingestMessage(db, base, patterns);
    const res2 = await ingestMessage(db, base, patterns);
    expect(res2.ingested).toBe(false);
    expect(res2.chunks).toBe(0);
    const c = db.prepare("SELECT count(*) c FROM messages").get() as { c: number };
    expect(c.c).toBe(1);
  });

  it("sem id: id determinístico = source|session|ts|texto", async () => {
    const { db } = makeMemoryIndex();
    const r1 = await ingestMessage(db, base, patterns);
    const r2 = await ingestMessage(db, { ...base }, patterns); // mesmo payload
    expect(r2.messageId).toBe(r1.messageId);
    expect(r2.ingested).toBe(false);
  });

  it("mensagem longa gera vários chunks ligados à mensagem pai", async () => {
    const { db } = makeMemoryIndex();
    const long: UnifiedMessage = { ...base, text: "parágrafo ".repeat(300) };
    const res = await ingestMessage(db, long, patterns);
    expect(res.chunks).toBeGreaterThan(1);
    const c = db.prepare("SELECT count(*) c FROM chunks WHERE message_id = ?").get(res.messageId) as { c: number };
    expect(c.c).toBe(res.chunks);
  });

  it("texto só de espaços após mascaramento → erro, nada gravado", async () => {
    const { db } = makeMemoryIndex();
    await expect(ingestMessage(db, { ...base, text: "   " }, patterns)).rejects.toThrow();
    const c = db.prepare("SELECT count(*) c FROM messages").get() as { c: number };
    expect(c.c).toBe(0);
  });

  it("escreve markdown em <palácio>/Historico/sessoes/<data>/<slug>.md", async () => {
    const { db } = makeMemoryIndex();
    const palace = mkdtempSync(join(tmpdir(), "palace2-"));
    await ingestMessage(db, base, patterns, { palaceDir: palace });
    const day = new Date(base.timestamp);
    const dir = join(palace, "Historico", "sessoes", `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`);
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = readdirSync(dir);
    expect(files).toEqual(["sess_wa_1-s-whatsapp-net.md"]);
    const content = readFileSync(join(dir, files[0]!), "utf8");
    expect(content).toContain("5511999999999");
    expect(content).toContain("[REDACTED:senha]");
    expect(content).not.toContain("AbcDef123456");
  });
});
