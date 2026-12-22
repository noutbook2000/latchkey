#!/usr/bin/env bash
# The whole story on testnet: approve three apps, let a stranger trigger one of them, close all
# three with one signature, watch the next attempt fail, get the coins back.
#
# Usage: scripts/e2e-testnet.sh <owner identity> <stranger identity>
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet; OWNER=${1:?owner identity}; STRANGER=${2:?another identity}
j() { python3 -c "import json; d=json.load(open('deployments/testnet.json')); print($1)"; }
LK=$(j 'd["latchkey"]'); XLM=$(j 'd["token"]')
APP=($(j '" ".join(a["id"] for a in d["apps"])'))
ME=$(stellar keys address "$OWNER")
ERR=$(mktemp); trap 'rm -f "$ERR"' EXIT

# call <identity> <contract> <args...>: prints the result, then the transaction hash if one was sent
call() {
  local who=$1 id=$2; shift 2
  stellar contract invoke --network $NET --source-account "$who" --id "$id" -- "$@" 2>"$ERR" || { grep -m1 -iE 'error' "$ERR" | cut -c1-160; return 1; }
  grep -oE '\b[0-9a-f]{64}\b' "$ERR" | tail -1 | sed 's/^/  tx /'
}
fail() { echo "FAILED: $*"; exit 1; }
left() { stellar contract invoke --network $NET --source-account "$OWNER" --id "$XLM" --send=no -- allowance --from "$ME" --spender "$1" 2>/dev/null | tr -d '"'; }

NOW=$(curl -s https://soroban-testnet.stellar.org -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])')
LIST=$(python3 -c "import json,sys; print(json.dumps([{'token':'$XLM','spender':a} for a in sys.argv[1:]]))" "${APP[@]}")

echo "1. the owner approves three apps, 500 XLM each"
for A in "${APP[@]}"; do call "$OWNER" "$XLM" approve --from "$ME" --spender "$A" --amount 5000000000 --live_until_ledger $((NOW + 17280)); done
echo "2. a stranger makes the first app take 100 XLM; the owner signs nothing"
call "$STRANGER" "${APP[0]}" take --owner "$ME" --amount 1000000000
echo "3. what can still be taken"
stellar contract invoke --network $NET --source-account "$OWNER" --id "$LK" --send=no -- check --owner "$ME" --permits "$LIST" 2>/dev/null
echo "4. the owner closes all three with one signature"
call "$OWNER" "$LK" close --owner "$ME" --permits "$LIST"
for A in "${APP[@]}"; do [ "$(left "$A")" = 0 ] || fail "$A is still open"; done
echo "5. the stranger tries again"
if call "$STRANGER" "${APP[0]}" take --owner "$ME" --amount 1000000000; then fail "the app could still take coins"; else echo "  refused"; fi
echo "6. the app gives back what it took"
call "$STRANGER" "${APP[0]}" give_back --owner "$ME"
echo "all good"
