import { describe, it, expect, beforeAll } from "vitest";
import { backfill } from "../src/backfill.js";
import { DEFAULT_PATTERNS } from "../src/mask.js";
import { makeOpencodeFixture, makeMemoryIndex } from "./fixtures.js";
import { searchMessages } from "../src/search.js";
import type { Db } from "../src/db.js";

let db: Db;
let fixturePath: string;

beforeAll(() => {
  fixturePath = makeOpencodeFixture();
  ({ db } = makeMemoryIndex());
});

describe("backfill via snapshot do opencode.db", () => {
  it("indexa parts das DUAS fontes de texto (user + assistant) e subagente", async () => {
    const r = await backfill({ sourceDbPath: fixturePath, db, patterns: DEFAULT_PATTERNS });
    expect(r.sessions).toBe(2);
    expect(r.partsIndexadas).toBe(3); // user text, assistant text, subagente text (tool não)
    expect(r.duplicatas).toBe(0);
  });

  it("busca com acento encontra texto do backfill", async () => {
    expect(searchMessages(db, { q: "documentaçao" }).length).toBeGreaterThanOrEqual(1);
    expect(searchMessages(db, { q: "subagente" }).length).toBe(1);
  });

  it("subagente recebe parent_session_id e agente da sessão", () => {
    const r = searchMessages(db, { q: "subagente" })[0]!;
    const row = db.prepare("SELECT parent_session_id, agent, sender FROM messages WHERE id = ?").get(r.message_id) as {
      parent_session_id: string | null; agent: string | null; sender: string | null;
    };
    expect(row.parent_session_id).toBe("ses_pai");
    expect(row.agent).toBe("plan");
    expect(row.sender).toBe("assistant");
  });

  it("mascara segredo no texto do backfill", () => {
    const all = searchMessages(db, { q: "senha", limit: 10 });
    // snippet vem da coluna search (lowercase, sem acento)
    const masked = all.filter((r) => /redacted:«?senha/i.test(r.snippet));
    expect(masked.length).toBeGreaterThanOrEqual(1);
    const raw = db.prepare("SELECT count(*) c FROM messages WHERE text LIKE '%SuperSecreto99%'").get() as { c: number };
    expect(raw.c).toBe(0);
  });

  it("é IDEMPOTENTE: rodar de novo → 0 indexadas, 3 duplicatas, índice intacto", async () => {
    const before = (db.prepare("SELECT count(*) c FROM messages").get() as { c: number }).c;
    const r2 = await backfill({ sourceDbPath: fixturePath, db, patterns: DEFAULT_PATTERNS });
    expect(r2.partsIndexadas).toBe(0);
    expect(r2.duplicatas).toBe(3);
    const after = (db.prepare("SELECT count(*) c FROM messages").get() as { c: number }).c;
    expect(after).toBe(before);
    expect(searchMessages(db, { q: "documentacao" }).length).toBeGreaterThanOrEqual(1);
  });
});
