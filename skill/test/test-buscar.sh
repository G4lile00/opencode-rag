#!/usr/bin/env bash
# Teste da skill buscar-historico contra um servidor HTTP mock.
# Uso: bash skill/test/test-buscar.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=18790
BASE="http://127.0.0.1:$PORT"
QLOG=/tmp/opencode-history-queries.log

FIXTURE='{"results":[
 {"message_id":"m1","session_id":"ses_a","source":"whatsapp","agent":null,"sender":"Vicente","chat":"5511@s.whatsapp.net","timestamp":"2026-12-20T14:03:00Z","snippet":"deploy do redechat na sexta","score":3.2},
 {"message_id":"m2","session_id":"ses_b","source":"opencode","agent":"gestor","sender":null,"chat":null,"timestamp":"2026-12-21T09:30:00Z","snippet":"porta do history service ainda indefinida","score":1.8}]}'
printf '%s' "$FIXTURE" > /tmp/opencode-history-fixture.json

python3 - "$PORT" <<'PY' &
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[1])
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        open("/tmp/opencode-history-queries.log","a").write(self.path+"\n")
        with open("/tmp/opencode-history-fixture.json","rb") as f: body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
PY
MOCK_PID=$!
trap 'kill $MOCK_PID 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -sf "$BASE/ping" >/dev/null 2>&1 && break; sleep 0.1; done

fail=0
check() { # desc, expected_substring, actual
  if grep -qF "$2" <<<"$3"; then echo "OK: $1"; else echo "FALHOU: $1"; echo "--- saída:"; echo "$3"; fail=1; fi
}

out=$(OPENCODE_HISTORY_URL="$BASE" bash "$DIR/../buscar.sh" "deploy redechat")
check "formatacao com data/fonte/autor" "[2026-12-20 14:03 · whatsapp · 5511@s.whatsapp.net · Vicente]" "$out"
check "snippet presente" "deploy do redechat na sexta" "$out"
check "score presente" "score 3.2" "$out"

out=$(OPENCODE_HISTORY_URL="$BASE" bash "$DIR/../buscar.sh" "porta" --agent gestor --from 2026-12-21 --limit 5 --json)
check "json intacto com --json" '"message_id":"m2"' "$out"
last=$(tail -1 "$QLOG")
check "query montada com filtros" "/search?q=porta&agent=gestor&from=2026-12-21&limit=5" "$(python3 -c "import urllib.parse,sys;print(urllib.parse.unquote(sys.argv[1]))" "$last")"

# --- regressao: API real retorna timestamp como epoch ms (int), score numerico e campos ausentes
FIXTURE2='{"results":[
 {"message_id":"m3","session_id":"ses_c","source":"whatsapp","agent":null,"sender":"Eduarda","chat":"554899999@c.us","timestamp":1766338200000,"snippet":"quanto custa a alimentacao para coelhos?","score":-14},
 {"message_id":"m4","session_id":"ses_d","source":"opencode","timestamp":1797614503430,"score":0}] }'
printf '%s' "$FIXTURE2" > /tmp/opencode-history-fixture.json
out=$(OPENCODE_HISTORY_URL="$BASE" bash "$DIR/../buscar.sh" "alimentacao coelhos" 2>&1) || true
check "regressao: timestamp epoch ms e score inteiro nao quebram" "[2025-12-21 17:30 · whatsapp · 554899999@c.us · Eduarda] (score -14)" "$out"
check "regressao: data legivel derivada do epoch" "[2025-12-21" "$out"
check "regressao: campos ausentes viram ?" "[2026-12-18 17:21 · opencode · ?] (score 0)" "$out"

if OPENCODE_HISTORY_URL="http://127.0.0.1:18999" bash "$DIR/../buscar.sh" "x" >/dev/null 2>&1; then
  echo "FALHOU: deveria errar com serviço fora do ar"; fail=1
else
  echo "OK: erro claro quando serviço fora do ar"
fi

[ $fail -eq 0 ] && echo "TODOS OS TESTES PASSARAM" || exit 1
