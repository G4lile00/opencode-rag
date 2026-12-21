/** CLI de backfill: node dist/backfill-run.js [--source caminho] [--no-markdown] */
import { join } from "node:path";
import { homedir } from "node:os";
import { openDb } from "./db.js";
import { loadPatterns } from "./mask.js";
import { backfill } from "./backfill.js";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith("--") ? args[i + 1] : undefined;
};

const source = flag("source") ?? join(homedir(), ".local/share/opencode/opencode.db");
const palace = join(homedir(), "MemoryPalace");
const { patterns, warning } = loadPatterns("patterns.json");
if (warning) console.warn("[history]", warning);
if (warning) console.warn("[history]", warning);

const db = openDb(join(palace, "Historico", "index.db"));
const result = await backfill({ sourceDbPath: source, db, patterns, palaceDir: palace });
console.log("backfill:", result);
process.exit(0);
