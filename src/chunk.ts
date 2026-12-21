/**
 * Chunking por trecho (plano B2): chunks de ~600–1000 chars, corte
 * preferencial em parágrafo, depois frase; frase maior que o máximo é
 * cortada dura. Último pedaço curto é absorvido pelo chunk anterior
 * quando não excede o máximo.
 */
export type Chunk = { index: number; text: string };

export function chunkText(
  text: string,
  opts: { min?: number; max?: number } = {},
): Chunk[] {
  const min = opts.min ?? 600;
  const max = opts.max ?? 1000;
  if (max < min) throw new Error("chunk max < min");
  if (text.length <= max) return text.length === 0 ? [] : [{ index: 0, text }];

  const units = splitUnits(text);
  const out: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) out.push(current.trimEnd());
    current = "";
  };

  for (const unit of units) {
    // Unidade maior que o máximo: corta dura (por frase se possível, senão chars).
    if (unit.length > max) {
      flush();
      for (const piece of hardSplit(unit, max)) out.push(piece);
      continue;
    }
    if (current.length > 0 && current.length + unit.length > max) flush();
    current += (current ? "" : "") + unit;
    if (current.trimEnd().length >= min) flush();
  }
  flush();

  // Absorve resto curto no anterior.
  if (out.length >= 2) {
    const last = out[out.length - 1]!;
    if (last.length < min && out[out.length - 2]!.length + last.length + 1 <= max) {
      out.splice(out.length - 2, 2, out[out.length - 2]! + "\n" + last);
    }
  }
  return out.map((text, index) => ({ index, text }));
}

/** Unidades de corte: parágrafos (\n\n) intactos; parágrafo gigante vira frases. */
function* splitUnits(text: string): Generator<string> {
  for (const para of text.split(/\n{2,}/)) {
    const trimmed = para;
    if (trimmed.length > 1000) {
      let sentence = "";
      for (const s of trimmed.split(/(?<=[.!?;:\n])\s/)) {
        if (sentence && (sentence + " " + s).length > 1000) {
          yield sentence;
          sentence = s;
        } else {
          sentence = sentence ? sentence + " " + s : s;
        }
      }
      if (sentence) yield sentence;
    } else {
      yield trimmed + "\n\n";
    }
  }
}

function* hardSplit(unit: string, max: number): Generator<string> {
  let rest = unit;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(". ", max);
    if (cut < max / 2) cut = max;
    yield rest.slice(0, cut).trimEnd();
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest.trim()) yield rest.trimEnd();
}
