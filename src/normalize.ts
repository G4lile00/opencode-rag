/**
 * Normalização de texto para o índice (plano rag-historico B2).
 * - normalizeText: unicode NFC + trim — texto canônico persistido.
 * - searchKey: NFC → lowercase → remove diacríticos — coluna de busca / FTS5.
 */
export function normalizeText(raw: string): string {
  return raw.normalize("NFC").trim();
}

/** Remove diacríticos e normaliza espaços em branco (runs → 1 espaço). */
export function searchKey(raw: string): string {
  const nfc = raw.normalize("NFC").toLowerCase();
  const semAcento = nfc
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC");
  return semAcento.replace(/\s+/g, " ").trim();
}
