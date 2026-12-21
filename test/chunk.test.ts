import { describe, it, expect } from "vitest";
import { chunkText } from "../src/chunk.js";

const paragraph = (n: number) =>
  Array.from({ length: n }, (_, i) => `Parágrafo ${i}: ` + "lorem ipsum dolor sit amet ".repeat(5)).join("\n\n");

describe("chunking (~600–1000 chars)", () => {
  it("texto curto vira um chunk único", () => {
    expect(chunkText("pequeno")).toEqual([{ index: 0, text: "pequeno" }]);
  });

  it("texto vazio não gera chunk", () => {
    expect(chunkText("")).toEqual([]);
  });

  it("texto longo é fatiado dentro do limite", () => {
    const chunks = chunkText(paragraph(30));
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1000);
    // cada chunk (exceto o último) tem tamanho mínimo razoável
    for (const c of chunks.slice(0, -1)) expect(c.text.length).toBeGreaterThanOrEqual(550);
  });

  it("corta em parágrafo, não no meio da palavra", () => {
    const text = "A ".repeat(400) + "\n\n" + "B ".repeat(400); // ~800 + ~800
    const chunks = chunkText(text, { min: 600, max: 1000 });
    for (const c of chunks) expect(c.text.startsWith(" ") || c.text.startsWith("B") || c.text.startsWith("A")).toBe(true);
    expect(chunks.every((c) => !c.text.endsWith(" ")) || chunks.length === 1).toBe(true);
  });

  it("frase gigante sem parágrafo é cortada dura no máximo", () => {
    const giant = "x".repeat(3000);
    const chunks = chunkText(giant);
    expect(chunks.length).toBe(3);
    expect(chunks[0]!.text.length).toBeLessThanOrEqual(1000);
    expect(chunks.map((c) => c.text).join("")).toBe(giant);
  });

  it("resto curto é absorvido pelo chunk anterior quando cabe", () => {
    const text = "A ".repeat(300) + "\n\n" + "fim curto"; // ~600 + 9 chars
    const chunks = chunkText(text, { min: 600, max: 1000 });
    expect(chunks[chunks.length - 1]!.text).toContain("fim curto");
  });

  it("indexa os chunks sequencialmente", () => {
    const chunks = chunkText(paragraph(30));
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  });

  it("max < min lança erro", () => {
    expect(() => chunkText("abc", { min: 100, max: 50 })).toThrow();
  });
});
