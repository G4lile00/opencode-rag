/**
 * Registros em TEXTO (markdown) por sessão em
 * ~/MemoryPalace/Historico/sessoes/<data>/<slug>.md
 * Único subdiretório do projeto dentro do palácio.
 */
import { appendFile } from "node:fs/promises";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export function markdownDir(baseDir: string): string {
  return join(baseDir, "Historico", "sessoes");
}

export function sessionSlug(sessionId: string): string {
  return sessionId.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "sessao";
}

export function dateDirOf(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Cria o arquivo da sessão se não existir (com cabeçalho) e anexa a mensagem. */
export async function appendMarkdown(
  palaceDir: string,
  msg: { session_id: string; timestamp: number; sender?: string; agent?: string; source: string; text: string; parent_session_id?: string },
): Promise<string> {
  const dir = join(markdownDir(palaceDir), dateDirOf(msg.timestamp));
  const file = join(dir, `${sessionSlug(msg.session_id)}.md`);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file)) {
    const header =
      `# Sessão ${msg.session_id}\n\n` +
      `- Fonte: ${msg.source}\n` +
      (msg.agent ? `- Agente: ${msg.agent}\n` : "") +
      (msg.parent_session_id ? `- Sessão pai: ${msg.parent_session_id}\n` : "") +
      `- Criado: ${new Date(msg.timestamp).toISOString()}\n\n---\n\n`;
    await appendFile(file, header, "utf8");
  }
  const hora = new Date(msg.timestamp).toISOString().slice(11, 16);
  const autor = msg.sender ?? msg.agent ?? msg.source;
  await appendFile(file, `## ${hora} — ${autor}\n\n${msg.text}\n\n`, "utf8");
  return file;
}

