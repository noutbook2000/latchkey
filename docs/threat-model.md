# Threat model

What could go wrong when you use Latchkey, what stops it, what is left over, and where it is tested.
This covers the contract on testnet
([`CAA3SNOE…LJUHR`](https://stellar.expert/explorer/testnet/contract/CAA3SNOEBB5IA4ATALQR2PBTCEB6KLZTD2MMFGQXYSELDEVPHKNLJUHR))
and the site, which works on both networks. On mainnet there is no contract of ours. Nothing here has been audited.

## What Latchkey may do

The contract holds no coins, stores nothing, and has no admin and no upgrade function. It can do two
things, each only with the owner's signature:

- `close` sets approvals to zero;
- `lower` makes one approval smaller, never bigger and never zero.

So the worst a bug in the contract could do by itself is leave an approval open. The real danger is
the signature: closing an approval means calling the token, and a token is somebody else's code.

## The signature

A Soroban signature covers a tree of calls. For three approvals the honest tree is

```
close(owner, 3 approvals)
  approve(owner, app 1, 0, 0)
  approve(owner, app 2, 0, 0)
  approve(owner, app 3, 0, 0)
```

The tree comes from a simulation, and any token in the list can add to it. A rogue token's `approve`
can ask for `transfer(owner, thief, everything)` of a different coin, such as USDC. Signed as it
comes, that transfer goes through: the test `a_rogue_token_cannot_reach_other_coins` does exactly
that in its last step, and the coins are gone.

That is why the site reads the tree before the wallet sees it
([`guard.ts`](../web/src/lib/guard.ts)). It must hold one Latchkey call for this owner and, under it,
only `approve(owner, app, 0, 0)` for pairs that were on the list, with nothing below them. Anything
else stops the request, and the wallet is never asked. `lower` and the demo approvals have the same
check, down to the exact amount and end date. On mainnet the tree is one line,
`approve(owner, app, 0, 0)` on the coin itself, and the same rule holds: exactly that, with nothing
below it. A network fee above 1 XLM is refused too (100 on
testnet, where storage can get thousands of times dearer within hours and the coins are play money).

Taking another signer off the account is not a contract call but a plain Stellar operation,
`set_options`. The same operation can take the owner's own key away or raise what a payment takes, so it
has a check of its own: the owner's account, exactly the signers that were ticked, weight 0, and no other
field set.

What the wallet hands back is checked too: it has to be the same transaction, with a signature that fits
this network. Some wallets sign for the network they are switched to, whatever the page asks for.

## Threats

| Threat | What stops it | What is left over | Tested by |
| --- | --- | --- | --- |
| **A rogue token** asks for more than closing its approval | The check above. In the contract, a signature for zero approvals gives a token no way to move anything else. | A site other than this one may skip the check. Read what your wallet shows. | `a_rogue_token_cannot_reach_other_coins`, `the_signature_covers_only_approvals_of_zero`; site: 34 cases in `guard.test.ts` |
| **Somebody added a second signer** to your account and can take everything, with no approval at all | The site reads the signers off the account and puts them first, with a crown on their key. If your own key still decides, they go with one signature, on mainnet too. | If the thief has already raised the thresholds, your key can't undo it alone. The page says so, offers nothing to sign, and tells you to send nothing more there. | `npm run test:owner`: a theft, the removal, and the next theft refused; `a thief who raised the thresholds leaves the owner with nothing to decide` |
| **Removing a signer locks the wallet**, because the others were needed | The weights are read again right before signing. The site refuses unless your own key alone can send, pay and change signers. | You can still remove a backup key you wanted to keep. Nothing is ticked for you on mainnet, and the page warns you. | `the weights are read again before signing: a wallet that would lock is never asked to sign` |
| **A thief dresses up as a guard** by adding the mark of LOBSTR Vault next to their own key | The mark is named together with the words that anyone can put it there. The thief's own key is listed like any other. | You have to know whether you set the guard up. | `the mark of a guarding service is named, and never counted as an owner` |
| **The wallet hands back something else:** another transaction, no signature, or a signature for another network | The site compares it with what it asked for, and sends nothing that differs. | A signature by another signer of the same account can't be checked here: the network judges it. | 6 cases in `guard.test.ts`; `what the wallet signed for another network is never sent` |
| **You close a key you still need** on mainnet, and a card or an app stops working | Nothing is ticked until you tick it, and the page says what happens to an app without its key. | Giving the key back is up to the app: it will ask for a new approval. | |
| **A fake token puts itself on your list.** Anyone can deploy a token that says you approved something, under any name, "USDC" included | It can't take real coins: an approval works only inside its own token. Dollars are added up by contract address, never by name. | The row shows the name the token gave itself. Look at the contract before you trust a name. | |
| **One bad token blocks the whole list.** It asks for too much, or never finishes: running out of budget is the one failure a contract can't catch | The site tries each approval alone, with nothing to sign, names the ones at fault and unticks them. The rest close on the next press. A lost connection is never blamed on a token. | That approval stays open. It is an approval of the bad token itself, not of your other coins. | `a_token_that_never_stops_fails_the_whole_call`; site: `names the tokens that spoil the list, and signs nothing`, `never blames a token for a lost connection` |
| **A token fails or lies** while closing | Every approval is closed on its own and read back. If the token still reports an allowance, the answer is `Failed`, not `Closed`, and the others close. | A token that lies in both answers can't be told from an honest one. Only its own coins are at stake. | `a_broken_token_does_not_keep_the_others_open`, `a_token_that_only_pretends_to_close_is_reported` |
| **Someone else** closes or lowers your approvals | Both functions need the owner's signature. | None known. | `nobody_else_can_close_or_lower` |
| **An app hurries** and takes coins while you are closing | Nothing can. Until the transaction lands, the approval is open. | A transaction takes a few seconds. What was taken before it does not come back. | |
| **Lowering gives an app a second helping.** You see 500 left, the app takes 450, and "lower to 100" would hand it 50 more | `lower` reads the allowance in the same call and refuses unless the new limit is below what is left. | None known. | `lower_never_hands_back_what_was_already_spent`, `lower_only_ever_goes_down` |
| **The signature no longer fits** when the network runs it, a few seconds after signing | Nothing the owner signs depends on the ledger number or the time. | None known. See [Fixed while building](#fixed-while-building). | `the_signature_still_fits_in_a_later_ledger` |
| **An approval is missed** and the page looks clean | Three searches run side by side: a week of `approve` events, the wallet's own transactions, and a direct question about every app seen holding approvals. What could not be searched or read is named on the page. | One kind can escape: older than 7 days, sent by an app for you, to an app nobody else used this week. The page says so. In a very busy wallet, only the last 2,000 transactions are read, and the page says that too. | compared by hand with approvals already known from mainnet events: none that was still open was missed |
| **A public server lies** about the ledger | On mainnet, three servers from different operators take turns, so one that is down does not matter. After you sign something, a server that has not seen it yet is not believed. | Their answers are not compared. A server that hides an approval could make a wallet look clean. It can't get more signed than the page shows: the check reads the request itself. | |
| **The site is replaced** by someone else's code | The site is static files, with no server of its own. Your wallet shows the calls it signs. | A changed site can ask for anything and skip its own check. The wallet's screen is the last line. | |
| **The test wallet's key** leaks | It is made for testnet, holds play money, and can't be picked on the mainnet page. | The key sits in the browser's local storage, where any script on the page could read it. Don't send real coins to it. | |
| **Your address** is seen | There are no accounts and no analytics. The address you check stays after the `#` in the link, which browsers don't send to the site's host. | The public Stellar servers that answer the search see it, together with your IP address. | |
| **A fake alert** sends you to a page that steals coins | Alerts go to a topic with a random name, 80 bits long, kept by your browser and your phone. The entry on the list is sealed for the watcher (P-256, AES-GCM), so nobody can look the name up. | Whoever learns the name can post to it. ntfy.sh sees names and messages. | `an entry shows neither the wallet nor the topic, and never looks the same twice`, `a copied, changed or made-up entry does not open` |
| **A rogue coin speaks through an alert.** A coin picks its own name, and the name could hold a link | Only letters and digits, 12 at most, get into a message. Anything else becomes "a coin". | None known. | `a made-up coin can neither drown real alerts nor put its words into a message` |
| **Someone drowns the real alert.** Anyone can deploy a coin that says you approved something, hundreds of times | Alerts about such coins stop after five per topic in a run, and half of the messages are kept for coins run by Stellar's own asset contract, whose approvals can't be made up. | Someone could sign up many busy wallets and use up the free messages of ntfy.sh for that hour. Alerts then wait for the next run. | the same test |
| **A new signer goes unnoticed**: the network sends no event for one | Every round the watcher compares the account with how it was, and remembers a new signer only once its message is out. A signer added between two runs rings in the next one. | What was there before you started watching does not ring: check the wallet first. | 9 cases in `watch.test.ts` |
| **An alert is lost** | What could not be delivered stays in line, and the next run starts before it. An approval nobody could read rings anyway after three tries. | The watcher runs on GitHub's free schedule and can be away for up to an hour. Testnet is wiped a few times a year, and the list with it: the alerts page then says to start again, but only when you open it. | `while ntfy is down the alert waits, and the next run starts before it`, `while a network is down its alert waits too, and does not hold up anything else`, `an approval nobody can read rings after three tries instead of staying silent` |
| **Who watches whom** leaks | Entries are sealed and sent from accounts used once. The watcher's log holds counts only. What it keeps between runs about signers are marks (HMAC-SHA-256) that nobody can match to a wallet without its key. | The watcher's key opens the whole list. Whoever got it could read every wallet and topic, and send fake alerts. It can't touch any coins. | `the log never names a wallet or a topic`, `what is kept between runs names no wallet and no signer, and forgets wallets nobody watches` |
| **The demo apps** are taken for real ones | They exist on testnet only. Anyone can make them take coins from a wallet that approved them, which is the point of the demo, and anyone can make them give everything back to its owner. | None of this would exist on mainnet. | `takes_nothing_without_an_approval`, `gives_everything_back_once_and_only_to_the_owner` |

## What Latchkey does not see

Approvals and signers are two ways to let others at your coins. These are more, and Latchkey says nothing
about them:

- **the rules of a smart wallet:** a contract keeps its own list of who may sign;
- **coins already inside an app**: deposits, pool shares, open orders;
- **transactions you signed** that someone is still holding.

Neither an open approval nor another signer is proof of anything bad. Most apps need an approval to work,
and a backup key or a wallet shared on purpose has another signer.

## Known limits

1. **It can't undo.** Closing stops the next withdrawal, not the last one.
2. **Twenty at a time.** A longer list takes more than one signature.
3. **One signature per key on mainnet.** Closing several at once, and lowering, need the contract, which is
   on testnet only.
4. **No audit.**

## Fixed while building

- **The first contract could not close anything on chain.** It passed the current ledger number to
  `approve` as the end date. The owner signed ledger 6,377,541, the transaction ran in 6,377,542, and
  the two no longer matched. The transaction
  [went through](https://stellar.expert/explorer/testnet/tx/fdfeba6b61471a1da7b92bf30da64394d3cc767a574d31d34b54e058cf44308b),
  but every approval in it came back as `Failed`. Unit tests had passed, because in a test nothing
  happens between signing and running. Now the end date of a closed approval is the constant 0, and
  the test `the_signature_still_fits_in_a_later_ledger` runs a signature in a later ledger. There is
  no upgrade function, so the fix is a new contract.
- **"Nothing to take" when nobody had looked.** A balance that could not be read counted as zero, so
  a slow server made a wallet look safe. Now it counts as unread, and the page says so.
- **"This wallet can't have given any keys", said to one that had.** A wallet can be closed while an approval
  it gave lives on. The mainnet page now always looks.
- **"Refused" when the network was down.** The demo showed any error as proof that the app had lost
  its key. Now only the token's own answer, error 9, counts.
- **Anyone could spoil your search.** An `approve` event with a value of the wrong shape, from any contract
  and with your address in it, made the search of recent events fail. Now such events are skipped: they
  can't be approvals.
- **One bad token could keep the whole list open**, and the page did not say which. Found while
  writing this document; see the third row of the table.
- **The demo approvals skipped the check** that everything else goes through. Found the same way.

## How it was checked

- **20 contract tests**, 17 for Latchkey and 3 for the demo app. The coins in them are real Stellar
  Asset Contracts, the code that runs USDC on mainnet; the rogue tokens are written for the tests.
- **A real wallet, on a copy.** [`mainnet_copy.rs`](../contracts/latchkey/tests/mainnet_copy.rs) loads
  the ledger entries of one mainnet wallet and closes its 10 real approvals with the built wasm, on
  this machine only: one signature, every approval at zero, every balance untouched, 4.1 million
  instructions of the 400 million a transaction may use.
- **Real approvals, nothing signed.** On December 26, 2026 `npm run test:mainnet` took 351 approvals that were
  open on mainnet. 290 were given by wallets that have since been closed. For the other 61 the site's
  request to close was accepted in a simulation, and passed the check above, 61 times out of 61.
- **Real signers, read twice.** On December 26, 2026 `npm run test:signers` read 741 mainnet accounts that had
  just sent a payment. 23 have another signer, and Horizon, a second source, gave the same signers and
  weights for all 23. For 19 of them one of those signers is enough to take everything. In 5 of the 19 the
  account's own key can still take it off. In 10 more the own key weighs nothing at all, so they were probably
  set up that way.
- **103 site tests**: 78 on what stands around the signature, 25 on the alerts. Four live runs on testnet
  (`npm run test:demo`, `npm run test:keys`, `npm run test:owner`, `npm run test:watch`), the last one
  through the real ntfy.sh.
- **Breaking it on purpose.** Forty-four changes that should be caught were made one at a time: five in the
  contract, twenty-one in the site's checks and eighteen in the alerts. The tests fail on every one. Three of
  those in the alerts got through at first, and have tests of their own now.
- **With a wallet extension.** On December 26, 2026 *Practice* was gone through with Varial on testnet: three
  approvals, one limit lowered, and all three closed with one signature.
- **Not checked:** the other wallets, and anything really sent on mainnet, a close or a removal of a signer.
