# Plano — Histórico Completo + RAG (`buscar-historico`)

Aprovado pelo Vicente em 2026-12-21. Gestor: orquestração; devs executam.

## Decisões do Vicente
1. Executar agora `~/Code/opencode-history` integrando bridge + sessões nativas OpenCode + skill.
2. Tokenização/chunking (normalização, opção sem acento, chunks) já na fase atual.
3. Índice E registros em texto DENTRO de `~/MemoryPalace/Historico/` (subdir próprio; não tocar no resto do palácio — território da Eduarda).
4. Retenção: guardar tudo para sempre, sem expurgo.
5. Privacidade: mascaramento na ingestão — tokens/chaves/senhas → `[REDACTED:token|chave_api|senha]`; dados sensíveis de pessoa (CPF, RG, CNH, cartão, endereço integral) → `[REDACTED:sensivel]`. Padrões configuráveis.
6. Branch própria, testes/E2E cobrindo WhatsApp + sessão local + busca pela skill.

## Arquitetura
- **Fonte A (WhatsApp):** wa-bridge grava log `messages` no próprio SQLite e envia ao history via `POST /messages`.
- **Fonte B (OpenCode nativo, incl. subagentes):** indexador consome SSE global `GET /api/event` do servidor OpenCode (HTTP cru; SDK dessincronizado) + **backfill** inicial via snapshot de `~/.local/share/opencode/opencode.db` (tabelas `session_v2`, `session_message`, `session_part` — nunca abrir o DB em produção direto).
- **Índice:** SQLite + FTS5 em `~/MemoryPalace/Historico/index.db`; registros em markdown por sessão em `~/MemoryPalace/Historico/sessoes/`.
- **Pré-processamento:** normalização (trim, unicode), chunking por trecho (~600-1000 chars, corte em parágrafo/frase), coluna de busca sem acentos/lowercase; FTS5 sobre chunks ligados à mensagem pai.
- **Consulta:** `GET /search` + skill `buscar-historico` em `~/.config/opencode/skills/`.

## Contratos
- Payload de mensagem (bridge → history e formato interno unificado):
  `{ source: "whatsapp"|"opencode", timestamp, session_id, parent_session_id?, agent?, sender?, chat?, text, media_metadata? }`
- Busca: `GET /search?q=&from=&to=&source=&agent=&session=&chat=&limit=` → `{ results: [{ message_id, session_id, source, agent, sender, chat, timestamp, snippet, score }] }`
- Bridge: `POST /messages` (mesmo payload acima).

## Passos
- B1 schema índice + FTS5 (`feat: schema do indice historico com fts5`)
- B2 normalizador + masking categorizado + chunking (`feat: normalizacao masking e chunking`)
- B3 indexador SSE com reconexão/dedupe (`feat: indexador sse do stream global`)
- B4 backfill do opencode.db via snapshot (`feat: backfill do storage nativo`)
- B7 API de busca (`feat: api de busca`)
- W5 bridge: tabela messages + log inbound/outbound (`feat: log de mensagens no store`) na branch `feat/log-mensagens` do opencode-waha-connect
- W6 bridge: push `POST /messages` ao history (`feat: integracao bridge history`)
- F1 skill `buscar-historico` (`feat: skill buscar-historico`)
- G1 gestor: testes/lint/build + E2E (msg WhatsApp + sessão local → busca pela skill)
- G2 gestor: revisão five-axis + DevMemory

## Status (fechado em 2026-12-21)
- B1–B4, B7: ✅ branch feat/indice-historico-rag (11 commits; 79 testes, lint/build ok)
- W5–W6: ✅ branch feat/log-mensagens do wa-bridge (3 commits; 308 testes)
- F1: ✅ branch feat/skill-buscar-historico (4 commits; 9 testes; instalada)
- G1: ✅ suítes rodadas pelo gestor; E2E real (backfill 130 sessões/4059 parts, POST whatsapp simulado, masking ok, busca ok)
- G2: ✅ five-axis review; DevMemory atualizado (playbook multiagente, 2 lições)
- Bugs pegos no E2E: entrypoint silencioso (fix+regressão 34493bf/10efc2d), skill crash com timestamp epoch (fix+regressão 8dc1dc6/328f122)
- ⚠️ Nota de contrato: API usa timestamp epoch ms (plano dizia ISO); bridge loga texto CRU no SQLite local (masking só no history) — decisão do Vicente pendente

## Pendente pós-entrega
- Serviço systemd para o indexer rodar contínuo (decisão do Vicente).
- E2E ao vivo com mídia real do WhatsApp.
