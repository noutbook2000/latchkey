#!/usr/bin/env bash
# Deploys Latchkey and three demo apps to Stellar testnet and writes deployments/testnet.json.
# The demo apps take testnet XLM, so the demo needs no token of its own. Latchkey has no admin and
# no upgrade function: a fix to the contract ships as a new contract. Demo apps that are already
# there are kept when their code hasn't changed.
#
# Usage: scripts/deploy-testnet.sh <stellar-cli identity>
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
FROM=${1:?name a stellar-cli identity that has testnet XLM}
D=deployments/testnet.json
WASM=target/wasm32v1-none/release
APPS=("AI shopping agent" "Swap app" "Old game")

sha() { shasum -a 256 "$WASM/$1.wasm" | cut -d' ' -f1; }
deploy() { stellar contract deploy --network $NET --source-account "$FROM" "$@" 2>/dev/null; }

stellar contract build >/dev/null 2>&1
XLM=$(stellar contract id asset --asset native --network $NET)

IDS=()
if [ -f "$D" ] && [ "$(python3 -c "import json; print(json.load(open('$D'))['wasm']['demo_app'])")" = "$(sha demo_app)" ]; then
  while IFS= read -r KEPT; do IDS+=("$KEPT"); done \
    < <(python3 -c "import json; [print(a['name'] + '=' + a['id']) for a in json.load(open('$D'))['apps']]")
  echo "demo apps unchanged, kept"
else
  APP_HASH=$(stellar contract upload --network $NET --source-account "$FROM" --wasm $WASM/demo_app.wasm 2>/dev/null)
  for NAME in "${APPS[@]}"; do
    IDS+=("$NAME=$(deploy --wasm-hash "$APP_HASH" -- --name "$NAME" --token "$XLM")")
  done
fi
printf '%s\n' "${IDS[@]}"

LATCHKEY=$(deploy --wasm $WASM/latchkey.wasm)
echo "latchkey $LATCHKEY"

mkdir -p deployments
python3 - "$D" "$LATCHKEY" "$XLM" "$(sha latchkey)" "$(sha demo_app)" "${IDS[@]}" <<'PY'
import datetime, json, sys
path, latchkey, xlm, sha_latchkey, sha_app, *apps = sys.argv[1:]
with open(path, "w") as f:
    json.dump({
        "network": "testnet",
        "deployedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latchkey": latchkey,
        "token": xlm,
        "apps": [dict(zip(("name", "id"), a.rsplit("=", 1))) for a in apps],
        "wasm": {"latchkey": sha_latchkey, "demo_app": sha_app},
    }, f, indent=2)
    f.write("\n")
PY
cat "$D"
