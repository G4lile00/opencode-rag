/**
 * Regressão do entrypoint (bug do E2E: `node dist/server.js` saía com exit 0
 * silencioso porque nada chamava startServer). Este teste spawnar o CLI
 * COMPILADO e afirma que /health responde; e que porta ocupada termina
 * != 0 com mensagem clara.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { runServerMain } from "../src/run-server.js";

const distEntry = join(process.cwd(), "dist", "run-server.js");

beforeAll(() => {
  // O teste é sobre o ARTEFATO servido (lição DevMemory: verdinho não é prova) —
  // garante dist compilado antes de spawnar.
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { stdio: "pipe" });
  expect(existsSync(distEntry)).toBe(true);
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error("porta 0"))));
    });
    srv.on("error", reject);
  });
}

interface SpawnResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

function spawnEntry(env: Record<string, string>): { result: Promise<SpawnResult>; child: ReturnType<typeof spawn> } {
  const child = spawn("node", [distEntry], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", (c) => (stdout += c.toString()));
  child.stderr!.on("data", (c) => (stderr += c.toString()));
  const result = new Promise<SpawnResult>((resolve, reject) => {
    child.on("exit", (code, signal) => resolve({ code, signal, stdout, stderr }));
    child.on("error", reject);
  });
  return { result, child };
}

describe("entrypoint dist/run-server.js (regressão do npm start)", () => {
  it("mantém o processo vivo e /health responde", async () => {
    const port = await freePort();
    const { result, child } = spawnEntry({ HISTORY_PORT: String(port) });
    try {
      // BUG original: processo morria com exit 0 antes de qualquer request.
      const healthy = await pollHealth(port, 10_000);
      expect(healthy).toBe(true);
      // segue vivo depois do /health
      const after = await waitMs(300);
      expect(child.exitCode).toBeNull(); // ainda rodando
      expect(after).toBe(true);
    } finally {
      child.kill("SIGTERM");
      const r = await result;
      expect(["SIGTERM", null]).toContain(r.signal); // encerrado por nós, não por si
    }
  }, 20_000);

  it("porta ocupada → processo sai != 0 com mensagem clara", async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(port, "127.0.0.1", r));
    try {
      const { result } = spawnEntry({ HISTORY_PORT: String(port) });
      const r = await result;
      expect(r.code).not.toBe(0);
      expect(r.code).not.toBeNull();
      expect(r.stderr).toMatch(/porta \d+ já está em uso/);
      expect(r.stdout).not.toMatch(/ouvindo em/);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  }, 20_000);

  it("runServerMain retorna 1 em porta ocupada (sem derrubar o test runner)", async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(port, "127.0.0.1", r));
    try {
      const code = await runServerMain({ HISTORY_PORT: String(port) }, process.cwd());
      expect(code).toBe(1);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });
});

async function pollHealth(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return true;
    } catch {
      /* ainda não subiu */
    }
    await waitMs(100);
  }
  return false;
}

function waitMs(ms: number): Promise<boolean> {
  return new Promise((r) => setTimeout(() => r(true), ms));
}
