/**
 * Entrypoint CLI do history (npm start → dist/run-server.js).
 * Bug corrigido: `node dist/server.js` só exportava startServer() e saía
 * com exit 0 silencioso — nenhum teste pegou porque os testes chamam a
 * função direto. Aqui o processo abre o índice, sobe o servidor e permanece
 * vivo enquanto estiver ouvindo; porta ocupada → mensagem clara + exit 1.
 *
 * runServerMain é pura o suficiente para teste (env injetável, retorna código
 * de saída); o guard de self-execution é quem chama process.exit.
 */
import { join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { openDb } from "./db.js";
import { loadPatterns } from "./mask.js";
import { startServer, resolveHistoryPort, DEFAULT_HISTORY_HOST } from "./server.js";

/** Roda o serviço; retorna código de saída (0 = servidor no ar e encerrado ok). */
export async function runServerMain(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = homedir(),
): Promise<number> {
  const port = resolveHistoryPort(env.HISTORY_PORT);
  const palace = join(homeDir, "MemoryPalace");
  const { patterns, warning } = loadPatterns(env.HISTORY_MASK_PATTERNS ?? "patterns.json");
  if (warning) console.warn("[history]", warning);
  const db = openDb(join(palace, "Historico", "index.db"));
  try {
    const server = await startServer({ db, port, palaceDir: palace });
    console.log(`history: ouvindo em http://${DEFAULT_HISTORY_HOST}:${server.port}`);
    return 0;
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "EADDRINUSE") {
      console.error(
        `history: porta ${port} já está em uso — provavelmente outro history está rodando. ` +
          `Use HISTORY_PORT=<outra porta> ou encerre o processo existente.`,
      );
      return 1;
    }
    console.error("history: falha ao iniciar:", err instanceof Error ? err.message : err);
    return 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  void runServerMain().then((code) => {
    if (code !== 0) process.exit(code);
  });
}
