import { describe, it, expect } from "vitest";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compilePatterns, loadPatterns, maskText, DEFAULT_PATTERNS } from "../src/mask.js";

const p = compilePatterns(DEFAULT_PATTERNS);

describe("mascaramento na ingestão (casos reais)", () => {
  it(" mascara chave de API OpenAI (sk-...)", () => {
    const out = maskText("use a chave sk-proj-AbCdEfGh1234567890IjKlMnOpQrStUv", p);
    expect(out).not.toContain("sk-proj-AbCdEfGh");
    expect(out).toContain("[REDACTED:chave_api]");
  });

  it("mascara Bearer token", () => {
    const out = maskText("Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.abc123", p);
    expect(out).toContain("[REDACTED:token]");
    expect(out).not.toContain("eyJhbGciOiJIUzI1NiIsInR5");
  });

  it("mascara senha=... e password: ...", () => {
    expect(maskText("senha=MinhaS3cr3t!", p)).toContain("[REDACTED:senha]");
    expect(maskText("password:hunter2extra", p)).toContain("[REDACTED:senha]");
  });

  it("mascara CPF (com e sem máscara)", () => {
    expect(maskText("CPF do cliente: 123.456.789-00", p)).toContain("[REDACTED:sensivel]");
    expect(maskText("documento 12345678909", p)).toContain("[REDACTED:sensivel]");
  });

  it("mascara cartão de crédito", () => {
    expect(maskText("cartão 4012 8888 8888 1881", p)).toContain("[REDACTED:sensivel]");
  });

  it("mascara endereço integral em linha própria", () => {
    expect(maskText("moradia:\nRua das Flores, 123 - Centro, São Paulo", p)).toContain("[REDACTED:sensivel]");
  });

  it("NÃO mascara texto comum", () => {
    const t = "Rodei npm test e a suíte passou com 42 testes.";
    expect(maskText(t, p)).toBe(t);
  });

  it("mascara em QUALQUER ordem: múltiplos padrões no mesmo texto", () => {
    const out = maskText("sk-AbCdEfGhIjKlMnOpQr e senha=abc12345", p);
    expect(out).toContain("[REDACTED:chave_api]");
    expect(out).toContain("[REDACTED:senha]");
    expect(out).not.toContain("sk-");
  });
});

describe("patterns.json configurável", () => {
  it("carrega padrões customizados substituindo os embutidos", () => {
    const dir = mkdtempSync(join(tmpdir(), "mask-"));
    const file = join(dir, "patterns.json");
    writeFileSync(file, JSON.stringify([{ category: "cnpj", pattern: "\\b\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}\\b" }]));
    const { patterns, warning } = loadPatterns(file);
    expect(warning).toBeUndefined();
    const out = maskText("CNPJ 12.345.678/0001-99 ok", patterns);
    expect(out).toContain("[REDACTED:cnpj]");
    expect(out).not.toContain("0001-99");
  });

  it("arquivo inexistente usa padrões embutidos", () => {
    const { patterns, warning } = loadPatterns("/nao/existe/patterns.json");
    expect(warning).toBeUndefined();
    expect(maskText("sk-AbCdEfGhIjKlMnOpQr", patterns)).toContain("[REDACTED:chave_api]");
  });

  it("JSON inválido cai no padrão embutido com aviso", () => {
    const dir = mkdtempSync(join(tmpdir(), "mask-"));
    const file = join(dir, "patterns.json");
    writeFileSync(file, "{quebrado");
    const { warning } = loadPatterns(file);
    expect(warning).toMatch(/inválido/);
  });
});
