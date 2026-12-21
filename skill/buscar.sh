#!/usr/bin/env bash
# buscar-historico — consulta o history service (GET /search)
# Uso: buscar.sh "termos de busca" [--from ISO] [--to ISO] [--source whatsapp|opencode]
#                [--agent NOME] [--session ID] [--chat JID] [--limit N] [--json]
# Env: OPENCODE_HISTORY_URL (default http://127.0.0.1:8790)
set -euo pipefail

BASE="${OPENCODE_HISTORY_URL:-http://127.0.0.1:8790}"

usage() { grep '^# Uso:' -A3 "$0" | sed 's/^# \?//'; exit 1; }

[ $# -ge 1 ] || usage
Q="$1"; shift

url="$BASE/search?q=$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))' "$Q")"
while [ $# -gt 0 ]; do
  case "$1" in
    --json) JSON=1 ;;
    --from|--to|--source|--agent|--session|--chat|--limit)
      val="$2"; [ $# -ge 2 ] || usage
      url="$url&${1#--}=$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))' "$val")"
      shift ;;
    *) usage ;;
  esac
  shift
done

resp=$(curl -sf --max-time 15 "$url") || {
  echo "ERRO: history service não respondeu em $BASE" >&2
  echo "Verifique se está rodando e se OPENCODE_HISTORY_URL está correto." >&2
  exit 2
}

if [ "${JSON:-}" = 1 ]; then echo "$resp"; exit 0; fi

python3 - "$resp" <<'PY'
import json, sys
from datetime import datetime, timezone

data = json.loads(sys.argv[1])
results = data.get("results", [])
if not results:
    print("Nenhum resultado.")
    sys.exit(0)

def s(v):  # tolera campos ausentes e tipos inesperados (API real: score numerico)
    if v is None: return ""
    return v if isinstance(v, str) else str(v)

def fmt_ts(v):
    # timestamp pode vir como ISO 8601 (string) ou epoch em ms (int/float)
    t = s(v)
    if isinstance(v, (int, float)):
        try:
            t = datetime.fromtimestamp(v / 1000 if v > 1e11 else v, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")
        except (ValueError, OverflowError, OSError):
            return t
    else:
        t = t.replace("T", " ")
    return t[:16]

for r in results:
    if not isinstance(r, dict): continue
    ts = fmt_ts(r.get("timestamp"))
    src = s(r.get("source")) or "?"
    who = s(r.get("sender")) or s(r.get("agent")) or "?"
    chat = f" · {s(r['chat'])}" if r.get("chat") else ""
    snip = s(r.get("snippet")).replace("\n", " ").strip()
    print(f"[{ts} · {src}{chat} · {who}] (score {s(r.get('score'))}) {snip}")
    print(f"    session={s(r.get('session_id'))} msg={s(r.get('message_id'))}")
PY
