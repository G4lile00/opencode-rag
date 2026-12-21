/** Fixtures compartilhadas: DB tipo opencode.db e índice em memória. */
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";

/** Cria snapshot mínimo com o schema das tabelas lidas pelo backfill. */
export function makeOpencodeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-fixture-"));
  const path = join(dir, "opencode.db");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, parent_id TEXT, slug TEXT NOT NULL,
      title TEXT, agent TEXT, time_created INTEGER NOT NULL
    );
    CREATE TABLE session_message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL,
      time_created INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE session_part (
      message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
      type TEXT NOT NULL, time_created INTEGER, data TEXT NOT NULL
    );
  `);
  db.prepare(
    "INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?)",
  ).run("ses_pai", null, "sessao-pai", "Sessão pai com acentuação", "build", 1_700_000_000_000);
  db.prepare(
    "INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?)",
  ).run("ses_filho", "ses_pai", "subagente", "Subagente (child)", "plan", 1_700_000_100_000);

  db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)").run(
    "msg_user_1", "ses_pai", "user", 1_700_000_000_500,
    JSON.stringify({ time: { created: 1_700_000_000_500 }, text: "qual a documentação do projeto?" }),
  );
  db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)").run(
    "msg_asst_1", "ses_pai", "assistant", 1_700_000_001_000,
    JSON.stringify({ time: { created: 1_700_000_001_000 }, text: "" }),
  );

  db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?, ?)").run(
    "msg_user_1", "ses_pai", 0, "text", 1_700_000_000_500,
    JSON.stringify({ type: "text", text: "qual a documentação do projeto?", time: { created: 1_700_000_000_500 } }),
  );
  db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?, ?)").run(
    "msg_asst_1", "ses_pai", 0, "text", 1_700_000_001_000,
    JSON.stringify({ type: "text", text: "A documentação fica em docs/plans/rag-historico.md com senha=SuperSecreto99 e chave sk-AbCdEfGhIjKlMnOpQrStUv.", time: { created: 1_700_000_001_000 } }),
  );
  db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?, ?)").run(
    "msg_asst_1", "ses_pai", 1, "tool", 1_700_000_001_100,
    JSON.stringify({ type: "tool", state: { status: "completed" } }),
  );
  db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)").run(
    "msg_sub_1", "ses_filho", "assistant", 1_700_000_100_000,
    JSON.stringify({ time: { created: 1_700_000_100_000 }, text: "" }),
  );
  db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?, ?)").run(
    "msg_sub_1", "ses_filho", 0, "text", 1_700_000_100_000,
    JSON.stringify({ type: "text", text: "Subagente analisou o planejamento do histórico.", time: { created: 1_700_000_100_000 } }),
  );
  db.close();
  return path;
}

export function makeMemoryIndex(): { db: ReturnType<typeof openDb>; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "idx-"));
  const path = join(dir, "index.db");
  return { db: openDb(path), path };
}
