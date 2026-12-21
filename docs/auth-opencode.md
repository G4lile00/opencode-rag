# Auth do indexador SSE (Basic auth do OpenCode)

O servidor OpenCode (127.0.0.1:4096) exige **Basic auth**. O indexador SSE
(`GET /api/event`) envia `Authorization: Basic base64(USER:PASS)` quando as
duas envs estão definidas:

- `HISTORY_OPENCODE_USERNAME`
- `HISTORY_OPENCODE_PASSWORD`

Ausentes → nenhuma auth enviada (modo dev/testes, sem header).

## Onde as credenciais ficam (NUNCA no repo)

O unit do systemd usa `EnvironmentFile=%h/.config/opencode-history/env`.
Crie o arquivo (fora do repo, mesmo padrão do .env do wa-bridge):

```sh
# ~/.config/opencode-history/env (permissão 600)
HISTORY_OPENCODE_USERNAME=<usuário>
HISTORY_OPENCODE_PASSWORD=<senha>
```

Mesmas credenciais usadas pelo bridge (`OPENCODE_USERNAME`/`OPENCODE_PASSWORD`
em ~/Code/opencode-waha-connect). Commitar credenciais = incidente.
