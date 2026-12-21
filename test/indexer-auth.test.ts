/**
 * Regressão do BUG em produção: OpenCode exige Basic auth no /api/event
 * (401 sem header). Com HISTORY_OPENCODE_USERNAME/PASSWORD definidas o
 * OpencodeEventStream envia Authorization: Basic; ausentes → sem header
 * (compatibilidade com dev/testes). Usa o padrão do run-history.test.ts:
 * entrypoint compilado + servidor fake que EXIGE auth.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { spawn, execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { basicAuthHeader, resolveBasicAuth } from "../src/opencode-client.js";

const distEntry = join(process.cwd(), "dist", "run-server.js");

beforeAll(() => {
  // Verdinho não é prova: artefato servido compilado.
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { stdio: "pipe" });
  expect(existsSync(distEntry)).toBe(true);
});

const USER = "usuarioteste";
const PASS = "senhateste";

/** OpenCode fake que EXIGE Basic auth: 401 sem header errado; SSE correto. */
function fakeOpencodeWithAuth(): { server: Server } {
  return createServer((req, res) => {
    const expected = basicAuthHeader(USER, PASS);
    if (req.headers.authorization !== expected) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(
      `data: ${JSON.stringify({
        type: "message.updated",
        id: "fake-auth-1",
        data: { info: { sessionID: "ses_authtest", id: "msg_auth", text: "evento autenticado de teste", time: { created: Date.now() } } },
      })}\n\n`,
    );
  });
}

describe("resolveBasicAuth (unit)", () => {
  it("ambas definidas → header Basic correto", () => {
    expect(resolveBasicAuth({ HISTORY_OPENCODE_USERNAME: USER, HISTORY_OPENCODE_PASSWORD: PASS })).toBe(
      basicAuthHeader(USER, PASS),
    );
    expect(basicAuthHeader(USER, PASS)).toMatch(/^Basic [A-Za-z0-9+/=]+$/);
  });
  it("ausentes/parciais → undefined (sem header)", () => {
    expect(resolveBasicAuth({})).toBeUndefined();
    expect(resolveBasicAuth({ HISTORY_OPENCODE_USERNAME: USER })).toBeUndefined();
    expect(resolveBasicAuth({ HISTORY_OPENCODE_PASSWORD: PASS })).toBeUndefined();
    expect(resolveBasicAuth({ HISTORY_OPENCODE_USERNAME: "  ", HISTORY_OPENCODE_PASSWORD: PASS })).toBeUndefined();
  });
});

describe("entrypoint com OpenCode exigindo Basic auth", () => {
  async function freePort(): Promise<number> {
    const srv = createServer();
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;
    await new Promise<void>((r) => srv.close(() => r()));
    return port;
  }

  it("com credenciais → conecta e indexa (401 não acontece)", async () => {
    const fake = fakeOpencodeWithAuth();
    const fakePort = await freePort();
    const port = await freePort(); // porta livre, serviço systemd roda na 8790
    await new Promise<void>((r) => fake.listen(fakePort, "127.0.0.1", r));
    const child = spawn("node", [distEntry], {
      env: {
        ...process.env,
        HISTORY_PORT: String(port),
        HISTORY_OPENCODE_URL: `http://127.0.0.1:${fakePort}`,
        HISTORY_OPENCODE_USERNAME: USER,
        HISTORY_OPENCODE_PASSWORD: PASS,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout!.on("data", (c) => (stdout += c.toString()));
    child.stderr!.on("data", (c) => (stderr += c.toString()));
    try {
      // conectou (sem o fix, backoff+401 e nunca este log)
      const logDeadline = Date.now() + 8_000;
      while (Date.now() < logDeadline && !stdout.includes("indexador conectado ao stream")) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(stdout).toContain("history: indexador conectado ao stream");
      expect(stderr).not.toMatch(/401|encerrado/);

      // evento autenticado foi indexado
      const deadline = Date.now() + 5_000;
      let found = false;
      while (Date.now() < deadline && !found) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/search?q=autenticado+de+teste`);
          if (res.ok) {
            const body = (await res.json()) as { results: Array<{ message_id: string }> };
            found = body.results.some((r) => r.message_id === "opencode:ses_authtest:msg_auth:msg");
          }
        } catch {
          /* retry */
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(found).toBe(true);
    } finally {
      child.kill("SIGKILL");
      fake.closeAllConnections();
      await new Promise<void>((r) => fake.close(() => r()));
    }
  }, 30_000);

  it("sem credenciais → NÃO envia header e o fake nega (comportamento pré-fix preservado)", async () => {
    const fake = fakeOpencodeWithAuth();
    const fakePort = await freePort();
    const port = await freePort();
    await new Promise<void>((r) => fake.listen(fakePort, "127.0.0.1", r));
    const child = spawn("node", [distEntry], {
      env: { ...process.env, HISTORY_PORT: String(port), HISTORY_OPENCODE_URL: `http://127.0.0.1:${fakePort}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr!.on("data", (c) => (stderr += c.toString()));
    try {
      const deadline = Date.now() + 6_000;
      while (Date.now() < deadline && !stderr.includes("/api/event")) {
        await new Promise((r) => setTimeout(r, 100));
      }
      // 401 do fake logado pelo cliente; processo segue vivo (API no ar, backoff tenta de novo)
      expect(stderr).toMatch(/OpenCode 401/);
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      expect(res.ok).toBe(true);
    } finally {
      child.kill("SIGKILL");
      fake.closeAllConnections();
      await new Promise<void>((r) => fake.close(() => r()));
    }
  }, 15_000);
});
