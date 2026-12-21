/**
 * Tradução de eventos SSE do OpenCode (todas as sessões, incluindo
 * subagentes) em UnifiedMessage. Defensivo: só parte com texto é indexada.
 * Eventos observados no 2.4.4: message.updated, message.part.updated.
 */
import type { RawEvent } from "./opencode-client.js";
import type { UnifiedMessage } from "./types.js";

interface PartLike {
  type?: string;
  text?: string;
  id?: string;
  sessionID?: string;
  messageID?: string;
  time?: { created?: number };
}

/** Extrai mensagens indexáveis de um evento cru (0..N por evento). */
export function eventToMessages(ev: RawEvent): UnifiedMessage[] {
  const out: UnifiedMessage[] = [];
  const pushPart = (p: PartLike, fallbackSession: string | undefined) => {
    const text = typeof p.text === "string" ? p.text : "";
    const session = p.sessionID ?? fallbackSession;
    if (!text.trim() || !session) return;
    const t = p.type ?? "text";
    if (t !== "text" && t !== "reasoning") return;
    out.push({
      source: "opencode",
      timestamp: p.time?.created ?? Date.now(),
      session_id: session,
      id: `opencode:${session}:${p.messageID ?? "?"}:${p.id ?? 0}`,
      text,
    });
  };

  const d = ev.data as Record<string, unknown>;
  if (ev.type === "message.part.updated" && d.part && typeof d.part === "object") {
    const part = d.part as PartLike;
    pushPart(part, typeof d.sessionID === "string" ? d.sessionID : undefined);
  } else if (ev.type === "message.updated" && d.info && typeof d.info === "object") {
    // message.updated traz a mensagem (parts podem vir depois); só texto direto.
    const info = d.info as { sessionID?: string; text?: string; id?: string; time?: { created?: number } };
    if (typeof info.text === "string" && info.text.trim() && info.sessionID) {
      out.push({
        source: "opencode",
        timestamp: info.time?.created ?? Date.now(),
        session_id: info.sessionID,
        id: `opencode:${info.sessionID}:${info.id ?? "?"}:msg`,
        text: info.text,
      });
    }
  }
  return out;
}
