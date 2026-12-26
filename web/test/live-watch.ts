// npm run test:watch. The alerts from end to end, on testnet and the real ntfy.sh: a wallet is put on
// the list, gives an app a key, lets in a second owner, and both messages have to arrive. Needs the watcher's key, see main.ts.
// Another watcher of the same list may be running and send the same messages, so they are not counted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET } from '../src/lib/config';
import { addStranger, closeKeys, fund, giveKey, toUnits } from '../src/lib/latchkey';
import type { Signer } from '../src/lib/soroban';
import { newTopic, NTFY, putOnList } from '../src/lib/watchlist';
import type { Post } from '../watcher/message';
import { importKey, marker, NETWORKS, post, readList } from '../watcher/network';
import { Watcher } from '../watcher/watcher';

const t0 = Date.now();
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);
const kp = Keypair.random();
const me: Signer = {
  address: kp.publicKey(),
  sign: async (x, p) => {
    const tx = TransactionBuilder.fromXDR(x, p);
    tx.sign(kp);
    return tx.toXDR();
  },
};
const topic = newTopic();
const [app] = TESTNET.apps;
const inbox = async () => {
  const r = await fetch(`${NTFY}/${topic}/json?poll=1&since=all`);
  return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Post);
};

const jwk = process.env.WATCHER_KEY || fs.readFileSync('../.keys/watcher.jwk', 'utf8');
const watcher = new Watcher({ networks: NETWORKS, list: readList(await importKey(jwk)), mark: await marker(jwk), post, log: say });
await Promise.all([fund(me.address), putOnList({ address: me.address, topic, on: true })]);
say('a new wallet, and its entry on the list');
const until = async (what: string, done: () => Promise<boolean>) => {
  for (let i = 0; i < 8; i++) {
    await watcher.pass();
    if (await done()) return say(what);
    await new Promise((r) => setTimeout(r, 2_000));
  }
  assert.fail(`never happened: ${what}`);
};
const got = async (what: RegExp) => (await inbox()).find((m) => what.test(`${m.title}. ${m.message}`));
await until('the welcome arrived', async () => !!(await got(/^Latchkey is watching/)));
await giveKey(me, app.id, toUnits('5,000', 7)!);
await until('the alert arrived', async () => !!(await got(/has a key/)));
const alert = (await got(/has a key/))!;
assert.equal(alert.title, `Testnet: ${app.name} has a key to your wallet`);
assert.match(alert.message, /^It can take up to 5,000 XLM from /);
assert.equal(alert.priority, 5);
say(`"${alert.title}. ${alert.message}"`);
await addStranger(me);
await until('the alert about a second owner arrived', async () => !!(await got(/^Testnet: Your wallet has a new owner\. .* can take everything/)));
await closeKeys(me, [{ token: TESTNET.token, spender: app.id }]);
await putOnList({ address: me.address, topic, on: false });
await until('taken off the list', async () => !watcher.watched.has(me.address));
await giveKey(me, app.id, toUnits('1', 7)!);
await watcher.pass();
await new Promise((r) => setTimeout(r, 2_000));
await watcher.pass();
assert.equal(await got(/up to 1 XLM/), undefined);
say('nothing more after stopping');
