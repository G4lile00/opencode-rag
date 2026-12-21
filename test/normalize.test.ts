import { describe, it, expect } from "vitest";
import { normalizeText, searchKey } from "../src/normalize.js";

describe("normalização", () => {
  it("normaliza unicode NFC e faz trim", () => {
    expect(normalizeText("  cafe\u0301  ")).toBe("café"); // e+\u0301 compõe em NFC
    expect(normalizeText("texto\n\tcom espaços")).toBe("texto\n\tcom espaços"); // só trim nas bordas
  });

  it("searchKey remove acentos e faz lowercase", () => {
    expect(searchKey("Consciência Õbvia ÁÉÍ")).toBe("consciencia obvia aei");
    expect(searchKey("PÊSSEGO")).toBe("pessego");
  });

  it("colapsa espaços em branco", () => {
    expect(searchKey("a   b\t\nc")).toBe("a b c");
  });

  it("busca com e sem acento produzem a MESMA chave", () => {
    expect(searchKey("documentação")).toBe(searchKey("documentacao"));
  });
});
