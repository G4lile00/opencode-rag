/** Mensagem unificada (contrato do plano): bridge → history e formato interno. */
export interface UnifiedMessage {
  id?: string; // opcional; default = hash(source|session_id|timestamp|text)
  source: "whatsapp" | "opencode";
  timestamp: number; // epoch ms
  session_id: string;
  parent_session_id?: string;
  agent?: string;
  sender?: string;
  chat?: string;
  text: string;
  media_metadata?: Record<string, unknown>;
}

export interface SearchResult {
  message_id: string;
  session_id: string;
  source: string;
  agent: string | null;
  sender: string | null;
  chat: string | null;
  timestamp: number;
  snippet: string;
  score: number;
}
