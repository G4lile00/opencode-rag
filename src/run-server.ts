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
import { Indexer } from "./indexer.js";
import { resolveBasicAuth } from "./opencode-client.js";

/** Default da porta do servidor OpenCode (HTTP cru /api/event). */
export const DEFAULT_OPENCODE_URL = "http://127.0.0.1:4096";

/** HISTORY_OPENCODE_URL: URL http(s) válida; ausente/vazia → default do opencode. */
export function resolveOpencodeUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) return DEFAULT_OPENCODE_URL;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`HISTORY_OPENCODE_URL inválida: "${raw}" (use URL http(s) completa)`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`HISTORY_OPENCODE_URL inválida: "${raw}" (protocolo deve ser http/https)`);
  }
  return parsed.toString().replace(/\/$/, "");
}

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
    console.log(`history: api em :${server.port} (http://${DEFAULT_HISTORY_HOST}:${server.port})`);

    // Indexador SSE na mesma process: consome /api/event do OpenCode e indexa
    // na mesma DB aberta pela API. Reconexão com backoff é do OpencodeEventStream.
    const opencodeUrl = resolveOpencodeUrl(env.HISTORY_OPENCODE_URL);
    const abort = new AbortController();
    const indexer = new Indexer({
      baseUrl: opencodeUrl,
      db,
      patterns,
      palaceDir: palace,
      signal: abort.signal,
      authorization: resolveBasicAuth(env),
      onConnect: () => console.log("history: indexador conectado ao stream"),
      onDisconnect: (err) => console.warn(`history: indexador desconectado (${err.message}) — reconectando`),
    });
    const indexerDone = indexer.run().catch((err: unknown) => {
      console.error("history: indexador encerrado com erro:", err instanceof Error ? err.message : err);
    });
    console.log(`history: ouvindo em http://${DEFAULT_HISTORY_HOST}:${server.port}`);

    // Shutdown limpo: encerra SSE, fecha HTTP e só então fecha a DB.
    let shuttingDown = false;
    const shutdown = async (sig: string): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`history: recebido ${sig} — encerrando`);
      abort.abort();
      await indexerDone.catch(() => {});
      await server.close().catch(() => {});
      db.close();
      process.exit(0);
    };
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));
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
