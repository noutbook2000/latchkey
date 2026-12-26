# AGENTS.md

Working notes for anyone, person or tool, who builds, tests or changes this repository. The
README explains the product; this file says how the code fits together and how to check a change.

## Commands

| What | Where | Command |
| --- | --- | --- |
| contract tests (20) | repo root | `cargo test` |
| contract wasm | repo root | `stellar contract build` (Stellar CLI 30; plain `cargo build` for wasm is refused by soroban-sdk 30) |
| site, dev | `web/` | `npm ci && npm run dev` (Node 22.12+) |
| site tests (103) | `web/` | `npm test` |
| site, type check and build | `web/` | `npm run build` (`tsc -b && vite build`) |
| the demo and *Your keys*, live on testnet | `web/` | `npm run test:demo`, `npm run test:keys` (about 40 s each) |
| a second owner takes coins, is taken off, and can't any more, live on testnet | `web/` | `npm run test:owner` (about 45 s) |
| who can sign for real mainnet accounts, compared with Horizon | `web/` | `npm run test:signers` (read-only, about 40 s) |
| closing real mainnet approvals, simulated only | `web/` | `npm run test:mainnet` (read-only, about 40 s) |
| the alerts, live through ntfy | `web/` | `npm run watch:new` once, then `npm run test:watch` |
| end-to-end on testnet | repo root | `scripts/e2e-testnet.sh <owner> <stranger>` (two Stellar CLI identities) |
| count mainnet approvals again | repo root | `node scripts/scan-network.mjs` (read-only; rewrites `web/src/data/network.json`) |

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the contract tests, the wasm build,
the site tests and the site build on every push. A change is done when all four pass.

## Layout

```
contracts/latchkey/src/lib.rs    the contract: close, lower, check
contracts/latchkey/src/test.rs   its tests, rogue and broken tokens included
contracts/latchkey/tests/mainnet_copy.rs  closes real approvals on a local copy of mainnet (skipped by default)
contracts/demo-app               a stand-in for an app you once approved, testnet only
deployments/testnet.json         testnet addresses and wasm hashes; the site imports it
deployments/mainnet.json         the mainnet contract, null while there is none: then every key takes its own signature
deployments/watchlist.json       the public half of the watch list (sealed entries only)
scripts/                         deploy-testnet.sh, e2e-testnet.sh, scan-network.mjs, mainnet-copy.mjs
web/src/lib/approvals.ts         finds who can still take coins from a wallet: three searches, then a read of each pair
web/src/lib/signers.ts           who else can sign for the account itself, and what their weights mean
web/src/lib/guard.ts             the check between a token and the signature: what may be signed, and nothing else
web/src/lib/latchkey.ts          close one (mainnet), close many, lower, and the testnet practice keys
web/src/lib/wallet.ts            Varial, xBull, Albedo, Hana, Rabet, LOBSTR and the browser test wallet, behind one signer
web/src/lib/soroban.ts           simulate, sign, send, poll; takes turns between public RPCs
web/src/lib/watchlist.ts         signing up for alerts: a random topic, sealed for the watcher
web/src/lib/config.ts            networks, known apps, dollars, and what an app without a name looks like
web/src/data/network.json        the last count of mainnet approvals
web/src/screens/                 Home, Check (mainnet, #/check), Demo (#/demo), Mine (your keys, #/mine/mainnet; practice, #/mine), Watch (#/watch)
web/watcher/                     reads both networks and sends the alerts; .github/workflows/watcher.yml runs it
web/test/                        the tests; live-*.ts talk to testnet
docs/threat-model.md             threats, what stops each, what is left over
```

## Rules that are easy to break

- **On mainnet the site signs two things only:** `approve(owner, app, 0, 0)`, and `set_options` that gives a
  signer the weight 0. Nothing is ticked for the visitor there, and tests never send a mainnet transaction.
- **Never lock a wallet.** `removeSigners` reads the weights again and refuses unless the wallet's own key
  is enough, alone, to pay and to change signers. A classic operation can't be simulated, so nothing else
  would warn. The site adds a signer on testnet only, and `guard.ts` refuses it elsewhere.
- **A mark is not a guard.** LOBSTR Vault and StellarGuard mark accounts with an address that spells their
  name. Anyone can add it, a thief too, so the page says whose mark it is and never that the wallet is safe.
- **Check what the wallet hands back.** `assertSigned` in `guard.ts` compares it with the request: same
  transaction, signed for this network. LOBSTR always signs for mainnet, so it is offered only there.
- **Check the request before the wallet sees it.** A token is somebody else's code, and its `approve`
  can ask for a transfer of the owner's other coins in the same signature. Every transaction to be
  signed goes through `guard.ts`, which accepts exactly the listed approvals and nothing else. A new
  kind of request needs its own check there and its own cases in `web/test/guard.test.ts` or `signers.test.ts`.
- **Nothing the owner signs may depend on the ledger.** The transaction runs a few ledgers after it
  was signed, so an argument read from `env.ledger()` would no longer match. That is why `close`
  passes a constant (test `the_signature_still_fits_in_a_later_ledger`).
- **The `///` comments in `contracts/latchkey/src/lib.rs` are part of the wasm.** Changing one changes
  the hash, and the deployed contract would no longer match this code.
- **No upgrade function and no admin, on purpose.** A fix ships as a new contract through
  `scripts/deploy-testnet.sh`.
- **One bad token must not hold the others.** The contract skips a token that fails. One that never
  finishes spends the whole budget and can't be skipped, so the site finds it and leaves it out.
- **A failed read is not a zero.** When a balance or an allowance can't be read, the page says so.
  It must never show as "nothing to take".
- **A guess is called a guess.** `LOOKS_LIKE` in `config.ts` names an app by what its code does. The page
  says that nobody has published its name.
- **Public RPCs keep about 7 days of events**, and an approval can last 180. `approvals.ts` covers the
  rest with the wallet's own transactions and a direct question about every app seen this week.
- **The watcher signs nothing.** Its key only opens the sealed watch list: `.keys/watcher.jwk` on a
  machine, the `WATCHER_KEY` secret on GitHub. Never print it or commit it. Logs hold counts, never
  wallets or topics. ntfy.sh allows 250 messages a day from one address, so alerts are opt-in.
- **Testnet can get dear.** On Dec 22, 2026 storage there cost thousands of times more than usual, so
  the fee limit in `guard.ts` is 100 XLM on testnet and 1 XLM on mainnet.
