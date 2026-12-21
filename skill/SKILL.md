---
name: buscar-historico
description: Buscar no histórico indexado de conversas e sessões do Vicente (WhatsApp + sessões OpenCode, incl. subagentes). Use quando precisar lembrar de algo que foi dito em conversa antiga, achar onde o gestor/Vicente falou de um assunto, recuperar decisões, ou buscar por data/fonte/agente/sessão.
---

# buscar-historico

Busca textual (FTS) sobre todo o histórico indexado: mensagens do WhatsApp, sessões
nativas OpenCode (inclusive subagentes). O serviço de histórico (history service)
precisa estar rodando localmente.

## Endpoint

```
GET {OPENCODE_HISTORY_URL}/search?q=&from=&to=&source=&agent=&session=&chat=&limit=
```

- **URL base:** env `OPENCODE_HISTORY_URL`. **Default:** `http://127.0.0.1:8790`
  (porta ainda não fixada pelo backend — se a chamada falhar, confira se o serviço
  está de pé e se a porta mudou).
- Resposta: `{ results: [{ message_id, session_id, source, agent, sender, chat, timestamp, snippet, score }] }`

## Filtros (todos opcionais, combináveis)

| Filtro | O que faz | Exemplo |
| --- | --- | --- |
| `q` | Texto a buscar (FTS; busca sem acento, case-insensitive) | `q=deploy redechat` |
| `from` | ISO 8601 — a partir de | `from=2026-12-20` |
| `to` | ISO 8601 — até | `to=2026-12-21T23:59` |
| `source` | `whatsapp` ou `opencode` | `source=whatsapp` |
| `agent` | Nome do agente (ex.: gestor, dev-frontend) | `agent=gestor` |
| `session` | ID da sessão (útil para contexto de um subagente) | `session=ses_abc` |
| `chat` | Chat do WhatsApp (número/jid) | `chat=5511...@s.whatsapp.net` |
| `limit` | Máx. de resultados (default 20) | `limit=50` |

## Como usar

**Preferência:** use o script auxiliar (já monta URL, formata snippet/score):

```bash
bash "$(dirname "$0")/buscar.sh" "deploy redechat" --from 2026-12-20 --source whatsapp --limit 10
```

Ou chame a API direto (curl):

```bash
curl -s "http://127.0.0.1:8790/search?q=deploy+redechat&from=2026-12-20&source=whatsapp&limit=10"
```

## Exemplos de pedido → chamada

- *"Buscar mensagens do WhatsApp de ontem sobre X"* →
  `q=X&source=whatsapp&from=<ontem 00:00>&to=<ontem 23:59>`
- *"Achar onde o gestor falou de Y"* →
  `q=Y&agent=gestor` (sem `source` para incluir WhatsApp + OpenCode)
- *"O que o subagente dev-frontend concluiu na sessão ses_abc?"* →
  `session=ses_abc` (pode omitir `q` p/ listar; respeita `limit`)
- *"Onde discutimos a porta do history service?"* →
  `q=port history 8790`

## Regras

1. Sempre passe `q` com termos-chave, não frases inteiras (FTS funciona melhor).
2. Se muitos resultados irrelevantes, refine com filtros antes de aumentar `limit`.
3. Interprete `score` como relevância (maior = melhor); apresente snippet recortado,
   com data, fonte e autor: `[2026-12-20 14:03 · whatsapp · Vicente] "…snippet…"`.
4. Se o serviço não responder, informe que o history service está fora do ar e
   não invente conteúdo.
5. O histórico pode conter trechos mascarados (`[REDACTED:…]`) — é esperado, não erro.
