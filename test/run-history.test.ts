/**
 * Regressão do entrypoint INTEGRADO (api + indexador SSE na mesma process):
 * spawna dist/run-server.js contra um servidor OpenCode FAKE (SSE em porta
 * livre via HISTORY_OPENCODE_URL) e afirma que /health responde E que o log
 * indica o indexador conectado. SIGTERM encerra limpo (exit 0).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { spawn, execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";

const distEntry = join(process.cwd(), "dist", "run-server.js");

beforeAll(() => {
  // Verdinho não é prova: garante o ARTEFATO servido compilado.
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { stdio: "pipe" });
  expect(existsSync(distEntry)).toBe(true);
});

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

/** OpenCode fake: SSE /api/event que emite um evento e mantém a conexão viva. */
async function startFakeOpencode(): Promise<{ server: Server; port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    if (req.url === "/api/event") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = {
        type: "message.updated",
        id: "fake-1",
        data: {
          info: {
            sessionID: "ses_faketest",
            id: "msg_fake",
            text: "evento falso de teste integrado",
            time: { created: Date.now() },
          },
        },
      };
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
      return; // mantém aberta
    }
    res.writeHead(404).end();
  });
  const port = await freePort();
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return {
    server,
    port,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

describe("entrypoint integrado dist/run-server.js (api + indexador SSE)", () => {
  it("sobe /health, conecta o indexador ao SSE fake e encerra limpo no SIGTERM", async () => {
    const fake = await startFakeOpencode();
    const port = await freePort();
    const child = spawn("node", [distEntry], {
      env: {
        ...process.env,
        HISTORY_PORT: String(port),
        HISTORY_OPENCODE_URL: `http://127.0.0.1:${fake.port}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout!.on("data", (c) => (stdout += c.toString()));
    let stderr = "";
    child.stderr!.on("data", (c) => (stderr += c.toString()));
    const exit = new Promise<{ code: number | null; signal: string | null }>((r) =>
      child.on("exit", (code, signal) => r({ code, signal })),
    );
    try {
      // /health responde (API no ar)
      const deadline = Date.now() + 10_000;
      let healthy = false;
      while (Date.now() < deadline && !healthy) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`);
          healthy = res.ok;
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      expect(healthy).toBe(true);

      // indexador conectou ao stream fake (log esperado)
      const logDeadline = Date.now() + 5_000;
      while (Date.now() < logDeadline && !stdout.includes("indexador conectado ao stream")) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(stdout).toContain("history: api em :");
      expect(stdout).toContain("history: indexador conectado ao stream");

      // o evento do fake foi indexado (busca encontra o texto)
      const deadlineSearch = Date.now() + 5_000;
      let found = false;
      while (Date.now() < deadlineSearch && !found) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/search?q=falso+de+teste`);
          if (res.ok) {
            const body = (await res.json()) as { results: Array<{ snippet: string; message_id: string }> };
            found = body.results.some(
              (r) => r.message_id === "opencode:ses_faketest:msg_fake:msg",
            );
          }
        } catch {
          /* retry */
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(found).toBe(true);

      // ainda vivo antes do shutdown
      expect(child.exitCode).toBeNull();

      // shutdown limpo: SIGTERM encerra AMBOS e sai com exit 0
      child.kill("SIGTERM");
      const r = await exit;
      expect(r.signal).toBeNull();
      expect(r.code).toBe(0);
      expect(stderr).not.toMatch(/falha ao iniciar|indexador encerrado com erro/);
    } finally {
      child.kill("SIGKILL");
      await fake.close();
    }
  }, 30_000);

  it("HISTORY_OPENCODE_URL inválida → sai != 0 com mensagem clara", async () => {
    const port = await freePort();
    const child = spawn("node", [distEntry], {
      env: { ...process.env, HISTORY_PORT: String(port), HISTORY_OPENCODE_URL: "://nao-e-url" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr!.on("data", (c) => (stderr += c.toString()));
    const r = await new Promise<{ code: number | null }>((r) => child.on("exit", (code) => r({ code })));
    expect(r.code).not.toBe(0);
    expect(stderr).toMatch(/HISTORY_OPENCODE_URL inválida/);
  }, 15_000);
});
