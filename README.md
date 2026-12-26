# Latchkey

[![ci](https://github.com/noutbook2000/latchkey/actions/workflows/ci.yml/badge.svg)](https://github.com/noutbook2000/latchkey/actions/workflows/ci.yml) [![watcher](https://github.com/noutbook2000/latchkey/actions/workflows/watcher.yml/badge.svg)](https://github.com/noutbook2000/latchkey/actions/workflows/watcher.yml)

**Who still has a key to your Stellar wallet?** Latchkey shows every app and AI agent that can still
take your coins, and everyone else who can sign for your account. Then it takes their keys back.

**Live:** https://latchkey-plum.vercel.app

**Video (1:59):** https://youtu.be/EJOlj29iSbY: a real wallet checked on mainnet, the whole testnet demo,
taking keys back on mainnet, a second owner let in and taken off, and the alerts.

<p>
  <a href="https://latchkey-plum.vercel.app"><img src="docs/img/home.jpg" width="49%" alt="Home: the question, a ring of keys cut from real apps, and a field for any wallet address"></a>
  <a href="https://latchkey-plum.vercel.app/#/mine"><img src="docs/img/keys.jpg" width="49%" alt="Your keys: three apps on the ring, two in red to take back, one in black to keep"></a>
  <a href="https://latchkey-plum.vercel.app/#/mine"><img src="docs/img/owner.jpg" width="49%" alt="Not only yours: a second owner of the wallet, a key with a crown among the keys of three apps"></a>
  <a href="https://latchkey-plum.vercel.app"><img src="docs/img/crown.jpg" width="49%" alt="One key opens everything: a red key with a crown on the ring"></a>
</p>

When you use a swap, a game or a shopping agent, you often approve it first: "you may take up to 5,000
USDC". You sign once. After that the app can take those coins at any moment, without asking you again,
until the approval runs out. On Stellar that can be 180 days. Closing the tab changes nothing.

On December 22, 2026 we read a week of approvals on mainnet. **4,947 USDC approvals from that week
were still open, and $912,259 could be taken from 3,741 wallets with no new signature.** Most of these
approvals are normal: apps need them to work. 4,874 of them belong to
[one app](https://stellar.expert/explorer/public/contract/CCZD3AOPOWAABLQCNAUXSDOBAQODUIUEGX36SGQPK6YQD3CQGTYVN6QT)
with no published name. Its [factory](https://stellar.expert/explorer/public/contract/CAYEDQP77XRVCJU47XYI23W5JQSHI72Q2SNAO3HVLY7OKB36JQRM2HQ2)
has the functions of the [card contract Stripe runs on Base](https://docs.stripe.com/issuing/bridge-stablecoin-cards/contract-security),
so these look like payment cards that spend straight from a wallet. That is our reading of the code:
Stripe's docs don't list Stellar. The owners should still be able to see such keys, and to
close the ones they are done with. `node scripts/scan-network.mjs` counts it again.

AI agents make this more urgent. An agent that pays for you holds exactly this kind of key.

**There is a bigger key.** A Stellar account can have more than one signer. Another signer with enough
weight is a second owner: one signature of it takes everything, with no limit and no end date. A thief who
had your key for a minute can leave one behind and come back later. On December 26, 2026 we
read 741 mainnet accounts that had just sent a payment. In 19 of them another signer could take
everything alone. Many of them are probably set up that way on purpose. You should know if yours is one.

## Check it in two minutes

**Open the [demo](https://latchkey-plum.vercel.app/#/demo).** One button takes you through the whole
story, live on testnet: a wallet approves three apps, a stranger makes one of them take coins, one
signature closes all three, and the next attempt is refused. Nothing to install, nothing to connect.

**Or look at a run that already happened:**

1. [A stranger makes an app take 1,000 XLM](https://stellar.expert/explorer/testnet/tx/1653ff04c947078bbfe8ce7a44b1f4fe380ba105f15f97365b659fe674a0bb0c)
   from a wallet that approved it earlier. The only signature is the stranger's.
2. [The owner closes three approvals](https://stellar.expert/explorer/testnet/tx/7a14b7a9d85284dcb17a99eeb0c66b7ee3e4f97261190930bf58d441b8b15f46):
   one transaction, one signature, 0.0014 XLM in fees. The app's next attempt is refused.
3. [Another owner lowers one approval](https://stellar.expert/explorer/testnet/tx/d7ac8181b8360c5152c2e273dd247421197a97eb787caabce1c6ae2f3b7bce02)
   from 5,000 to 12.5 XLM instead of closing it.

**Or let a thief in yourself.** On [Practice](https://latchkey-plum.vercel.app/#/mine) press "Let in a second
owner". The wallet says "Not only yours", and one signature takes the stranger off. A run of it:
[a second owner takes 100 XLM](https://stellar.expert/explorer/testnet/tx/b3622f5633c0d7dbf7e0af096311382390848166decf7226516baa25535f7439)
with its own signature, and
[the owner takes it off](https://stellar.expert/explorer/testnet/tx/3336b64742fa376573ce8b6aa9383a4c408c3eeaf93d09a2c03e83a354265c84).
Its next attempt is refused.

## How it works

**Finding the keys.** The network keeps no list of approvals by wallet, so Latchkey searches in three
ways at once:

- `approve` events of the last 7 days, which is as far back as public servers keep them;
- the wallet's own transactions, for approvals up to 180 days old;
- a direct question to the ledger about every app and coin seen with an approval on mainnet.

Then it reads each approval from the ledger, so only what is open right now is shown, with what the
app could take today. If a search fails or an approval can't be read, the page says so. "Nothing
found" and "could not look" are different answers.

**Finding other owners.** The signers and their weights are on the account itself, so this is one read, not
a search. The page says who can take everything alone, who needs others, and whether your own key can still
undo it. It also names the mark that LOBSTR Vault and StellarGuard leave on accounts they guard, and says
that anyone can add that mark.

**Taking them back.** One Soroban transaction holds one contract call, so closing ten approvals by hand
means ten transactions and ten signatures. The Latchkey contract closes up to 20 in one call:

| Function | What it does | Signature |
| --- | --- | --- |
| `close(owner, permits)` | Sets every approval in the list to zero and reads each one back. A token that fails is reported and skipped. | owner |
| `lower(owner, permit, keep, until)` | Makes one approval smaller. Refuses unless `keep` is below what the app has left at that moment. | owner |
| `check(owner, permits)` | What each approval can take right now. | none, read-only |

The contract holds no coins, stores nothing, and has no admin and no upgrade function.

It is on testnet only. **On mainnet** the site asks the coin itself: `approve(you, app, 0, 0)`. That needs
no contract of ours, and takes one signature per key. On December 26, 2026 we built that request for 351
approvals that were open on mainnet. 290 of them belong to wallets that have since been closed. For the
other 61 the network accepted the request, all 61, and it passed our check. Nothing was signed or sent.
59 of those 61 wallets have no spare XLM, so their owners would have to add some for the fee first
(`npm run test:mainnet` counts it again).

**Taking a signer off** is a plain Stellar operation with no contract in it, so it works the same on mainnet:
one signature for all of them. Before you sign, the site reads the weights again and refuses if your
wallet could end up locked. If a thief has already raised what a signature has to weigh, your key can't undo
it alone. Then the page says so and offers nothing to sign.

**Hearing about the next one.** Pick a wallet, and your phone gets a message when an app gets a key to
it or somebody new can sign for it, usually within a minute, on mainnet or testnet. It comes through [ntfy](https://ntfy.sh), a free app
with no sign-up. A small [watcher](web/watcher) runs on GitHub Actions: it reads new approvals, signs
nothing and holds no coins. The list of watched wallets is on testnet, sealed so that only the watcher
can read it. The topic your messages go to is a random name that only you know, because a name made from
your address would let anyone send you a fake "take your key back here".

**Before you sign.** Closing an approval calls the token, and a token can be hostile: it can slip a
transfer of your other coins into the same signature. The site reads the whole request first and stops
unless it holds exactly the approvals you picked, set to zero, and nothing else. When the wallet hands
the request back, the site checks that it is the same one, signed for the right network. The attack, the
checks and what is left over are in the **[threat model](docs/threat-model.md)**.

## The site

| Page | Network | What you do there |
| --- | --- | --- |
| **[Check a wallet](https://latchkey-plum.vercel.app/#/check)** | mainnet, read-only | Paste any address and see who has a key to it and who else can sign for it. Nothing to connect, nothing to sign. No address at hand? [Here is one](https://latchkey-plum.vercel.app/#/check/CAHCUKBPTW5DR5RNXOHCTJD5U76A6EEZXYZAQFRQEEQRXQ3CRUZ6Z3MO): a protocol's contract with two keys out. |
| **[Your keys](https://latchkey-plum.vercel.app/#/mine/mainnet)** | mainnet | Connect your real wallet, pick keys, take them back, one signature each. Other signers go together, with one. Nothing is picked for you. |
| **[Practice](https://latchkey-plum.vercel.app/#/mine)** | testnet | The same with play money: up to 20 keys with one signature, a lower limit for a key you keep, and a second owner to let in and throw out. |
| **[Alerts](https://latchkey-plum.vercel.app/#/watch)** | both, read-only | Get a message on your phone when a new key to a wallet, or a new signer, appears. No email, no phone number, nothing to sign. |
| **[Demo](https://latchkey-plum.vercel.app/#/demo)** | testnet | Approve three apps, watch a stranger use one, close all three, watch it fail. |

*Your keys* works with Varial (formerly Freighter), xBull, Albedo, Hana, Rabet and LOBSTR, *Practice* with
all of them except LOBSTR (it signs for mainnet only) and with a test wallet made in the browser. *Practice* has
been run from start to finish with the test wallet and with Varial. On mainnet we have not signed anything yet.

There is no server of ours, no account and no analytics. The site talks to public Stellar servers
directly, and to ntfy.sh on the alerts page.

## On testnet

| Contract | Address |
| --- | --- |
| Latchkey | [`CAA3SNOEBB5IA4ATALQR2PBTCEB6KLZTD2MMFGQXYSELDEVPHKNLJUHR`](https://stellar.expert/explorer/testnet/contract/CAA3SNOEBB5IA4ATALQR2PBTCEB6KLZTD2MMFGQXYSELDEVPHKNLJUHR) |
| Demo app "AI shopping agent" | [`CCL6L7YA6NDSO3GXE4LCESBYZQ6NUOXZ2SGN4TJSYDCW5MPMVCUUXAG3`](https://stellar.expert/explorer/testnet/contract/CCL6L7YA6NDSO3GXE4LCESBYZQ6NUOXZ2SGN4TJSYDCW5MPMVCUUXAG3) |
| Demo app "Swap app" | [`CBYQPAZEBL3XCOLO4F64TBTMRTHOCJINQMEJX3W6EFD3PFOTVGGV4NWN`](https://stellar.expert/explorer/testnet/contract/CBYQPAZEBL3XCOLO4F64TBTMRTHOCJINQMEJX3W6EFD3PFOTVGGV4NWN) |
| Demo app "Old game" | [`CCYFXNEJF5XSOV5LPLP7O2OTMXZBRRFHSZU4LCVGEHM7NOJFG5YGURMS`](https://stellar.expert/explorer/testnet/contract/CCYFXNEJF5XSOV5LPLP7O2OTMXZBRRFHSZU4LCVGEHM7NOJFG5YGURMS) |

The demo apps are ours. They stand in for apps you once approved, and work with testnet XLM only.
Addresses and wasm hashes are in [`deployments/testnet.json`](deployments/testnet.json), and the hash
of a local build matches the contract on chain.

## How to run

The site, with Node 22.12 or newer. The last command prints the address to open:

```bash
cd web
npm ci
npm run dev
```

Its checks, also in `web/`:

```bash
npm test
npm run test:demo
npm run test:keys
npm run test:owner
npm run test:signers
npm run test:mainnet
```

`npm test` runs 103 tests on what stands around the signature and on the alerts. They, the contract
tests and both builds run on every push ([`ci.yml`](.github/workflows/ci.yml)). The next three walk the demo, the
*Practice* page and the story of a second owner live on testnet, under a minute each, with fresh wallets from
the faucet. The last two read mainnet and sign nothing.

Alerts need a list and a key of your own. The first command makes both, on testnet, and puts the key in
`.keys/`, which git ignores. The second sends a real message through ntfy and waits for it. The third
is the watcher itself; on GitHub, [`watcher.yml`](.github/workflows/watcher.yml) runs it with the key in
the `WATCHER_KEY` secret.

```bash
npm run watch:new
npm run test:watch
npm run watch
```

The contracts, with Rust and [Stellar CLI](https://developers.stellar.org/docs/tools/cli):

```bash
stellar contract build
cargo test
```

There are 20 contract tests, each named after what it proves. One more is skipped by default: it closes
the 10 real approvals of a mainnet wallet on a local copy of the ledger (one signature, 4.1 million
instructions of the 400 million allowed). How to run it is at the top of
[`mainnet_copy.rs`](contracts/latchkey/tests/mainnet_copy.rs).

Your own copy on testnet, with a [Stellar CLI identity](https://developers.stellar.org/docs/tools/cli/cookbook/stellar-keys)
that has testnet XLM, and a second one to play the stranger:

```bash
scripts/deploy-testnet.sh <owner>
scripts/e2e-testnet.sh <owner> <stranger>
```

## What it can't do yet

- **On mainnet every key takes its own signature,** and limits can't be lowered there. The contract that does
  both is on testnet only. It has had no audit.
- **A wallet needs a little XLM** for the network fee, under 0.01 XLM per key.
- **One kind of key can escape the search:** older than 7 days, sent by an app on your behalf, to an
  app nobody else approved this week.
- **It can't bring coins back.** Closing stops the next withdrawal, not the last one.
- **An alert can be late.** The watcher runs on free machines and can be away for up to an hour. It then
  goes on from where it stopped, but silence is not proof that nothing happened.
- **It can't save an account a thief has locked.** Once your own key weighs too little, only the other signers
  can change that. The alert is there so that you hear about a new signer before it comes to that.
- **It doesn't see** the rules of a smart wallet, or coins already deposited in an app.

## Repository

```
contracts/latchkey   the contract: close, lower, check
contracts/demo-app   a stand-in for an app you once approved, testnet only
web                  the site (React, Vite), its tests, and the check before signing
web/watcher          sends the alerts
scripts              testnet deploy and end-to-end run, the mainnet count
deployments          testnet addresses, wasm hashes and the watch list
docs                 threat model
AGENTS.md            how the code fits together, commands, rules that are easy to break
```

## License

[MIT](LICENSE)
