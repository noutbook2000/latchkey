// npm test. The alerts: who is watched stays sealed, nothing is lost when a server is down, and a
// stranger can neither silence them nor speak through them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Account, Asset, Keypair, nativeToScVal, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import { readApprove, type Approval, type Approve } from '../src/lib/approvals';
import { TESTNET } from '../src/lib/config';
import { entryOperations, newTopic, seal, sealedIn, unseal } from '../src/lib/watchlist';
import type { Post } from '../watcher/message';
import { Watcher, type Listed, type Network, type State } from '../watcher/watcher';
import { APP, owner, USDC } from './requests';

// ───────────── the sealed list ─────────────

const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64');
const sender = Keypair.random().publicKey();

test('an entry survives the trip through a transaction, for wallets and contracts', async () => {
  for (const [address, on] of [[owner, true], [APP, false]] as const) {
    const entry = { address, topic: newTopic(), on };
    const builder = new TransactionBuilder(new Account(sender, '1'), { fee: '100', networkPassphrase: TESTNET.passphrase });
    for (const op of entryOperations(await seal(entry, sender, publicKey))) builder.addOperation(op);
    const sent = TransactionBuilder.fromXDR(builder.setTimeout(60).build().toXDR(), TESTNET.passphrase) as Transaction;
    assert.deepEqual(await unseal(sealedIn(sent), sent.source, pair.privateKey), entry);
    const pay = sent.operations.at(-1)!;
    assert.ok(pay.type === 'payment' && pay.asset.equals(Asset.native()));
  }
});

test('an entry shows neither the wallet nor the topic, and never looks the same twice', async () => {
  const entry = { address: owner, topic: newTopic(), on: true };
  const [a, b] = [await seal(entry, sender, publicKey), await seal(entry, sender, publicKey)].map((x) => Buffer.from(x));
  assert.ok(!a.includes(Keypair.fromPublicKey(owner).rawPublicKey()));
  assert.ok(!a.toString('latin1').includes(entry.topic));
  assert.notDeepEqual(a, b);
});

test('a copied, changed or made-up entry does not open', async () => {
  const sealed = await seal({ address: owner, topic: newTopic(), on: false }, sender, publicKey);
  const changed = sealed.slice();
  changed[changed.length - 1] ^= 1;
  assert.equal(await unseal(sealed, Keypair.random().publicKey(), pair.privateKey), null, 'sent again by someone else');
  assert.equal(await unseal(changed, sender, pair.privateKey), null);
  assert.equal(await unseal(new Uint8Array(), sender, pair.privateKey), null);
  assert.equal(await unseal(new Uint8Array(125).fill(4), sender, pair.privateKey), null);
});

test('a topic is easy to type and does not repeat', () => {
  const many = new Set(Array.from({ length: 1_000 }, newTopic));
  assert.equal(many.size, 1_000);
  for (const t of many) assert.match(t, /^lk(-[0-9a-hjkmnp-tv-z]{4}){4}$/);
});

test('an "approve" event of the wrong shape is skipped, not fatal', () => {
  const b64 = (v: xdr.ScVal) => v.toXDR('base64');
  const addr = (a: string) => b64(nativeToScVal(a, { type: 'address' }));
  const base = { id: '1', contractId: USDC, ledger: 5, txHash: 'ab', topic: ['', addr(owner), addr(APP)] };
  const good = nativeToScVal([5n, 99], { type: ['i128', 'u32'] });
  assert.deepEqual([readApprove({ ...base, value: b64(good) })?.amount, readApprove({ ...base, value: b64(good) })?.until], [5n, 99]);
  for (const bad of [xdr.ScVal.scvVoid(), nativeToScVal('hello'), xdr.ScVal.scvVec([])]) assert.equal(readApprove({ ...base, value: b64(bad) }), null);
  assert.equal(readApprove({ ...base, topic: ['', addr(owner), b64(nativeToScVal('evil'))], value: b64(good) }), null);
});

// ───────────── the watcher ─────────────

const FAKE = 'CB'.padEnd(56, 'F');
let id = 0;
const event = (more: Partial<Approve> = {}): Approve => ({ id: String(++id), ledger: 1_000, tx: 'f00d', token: USDC, owner, spender: APP, amount: 50n, until: 9_999, ...more });
const allows = (more: Partial<Approval> = {}): Approval => ({
  token: USDC, spender: APP, app: 'Swap app', symbol: 'USDC', decimals: 7, allowance: 5_000, balance: 80, reach: 80,
  isDollar: true, unlimited: false, until: new Date('2027-01-21'), untilLedger: 9_999, ...more,
});

/** A watcher on networks that say what the test wants. */
function setup(state?: State, entries: Partial<Listed>[] = [{}]) {
  const say = { events: [] as Approve[], latest: 1_000, look: allows() as Approval | 'closed' | 'unread', ntfy: true, down: false };
  const posts: Post[] = [];
  const log: string[] = [];
  const list = entries.map((e, i): Listed => ({ address: owner, topic: 'lk-mine', on: true, at: 0, place: String(100 + i), ...e }));
  const net = (name: Network['name'], live: boolean): Network => ({
    name,
    explorer: `https://explorer/${name}`,
    since: async () => ({ events: live ? say.events : [], latest: say.latest }),
    look: async () => {
      if (say.down) throw new Error(`no answer about ${owner}`);
      return say.look;
    },
    isOwnAsset: async (t) => t === USDC,
  });
  const watcher = new Watcher(
    {
      networks: [net('mainnet', true), net('testnet', false)],
      list: async (after) => list.filter((x) => !after || BigInt(x.place) > BigInt(after)),
      post: async (p) => {
        if (!say.ntfy) throw new Error(`ntfy refused ${p.topic}`);
        posts.push(p);
      },
      log: (l) => log.push(l),
    },
    state,
  );
  return { watcher, say, posts, log, list };
}

test('a new key rings once, on the right phone, and says who, how much and until when', async () => {
  const { watcher, say, posts } = setup();
  say.events = [event(), event({ owner: Keypair.random().publicKey() })];
  await watcher.pass();
  await watcher.pass();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].topic, 'lk-mine');
  assert.equal(posts[0].title, 'Swap app has a key to your wallet');
  assert.match(posts[0].message, /^It can take up to 5,000 USDC from \w{4}…\w{4} until January 21, 2027\. If you did not mean this/);
  assert.equal(posts[0].priority, 5);
  assert.equal(posts[0].actions![0].url, 'https://explorer/mainnet/tx/f00d');
});

test('an approval that is used up or closed at once does not ring', async () => {
  const { watcher, say, posts } = setup();
  say.events = [event()];
  say.look = 'closed';
  await watcher.pass();
  assert.equal(posts.length, 0);
});

test('the same key renewed stays quiet; a bigger one, or one after closing, rings', async () => {
  const { watcher, say, posts } = setup();
  const next = async (amount: bigint, allowance: number) => {
    say.events = [event({ amount })];
    say.look = allows({ allowance });
    await watcher.pass();
    return posts.length;
  };
  assert.equal(await next(50n, 5_000), 1);
  assert.equal(await next(50n, 5_000), 1);
  assert.equal(await next(60n, 6_000), 2);
  assert.equal(await next(0n, 0), 2);
  assert.equal(await next(50n, 5_000), 3);
});

test('an event read twice is told once', async () => {
  const { watcher, say, posts } = setup();
  say.events = [event(), event({ amount: 0n }), event()];
  await watcher.pass();
  await watcher.pass(); // the last few ledgers are always read again
  assert.equal(posts.length, 1);
});

test('while ntfy is down the alert waits, and the next run starts before it', async () => {
  const { watcher, say, posts } = setup();
  say.events = [event({ ledger: 990 })];
  say.ntfy = false;
  await watcher.pass();
  assert.equal(watcher.state.mainnet, 989);
  say.ntfy = true;
  await watcher.pass();
  assert.equal(posts.length, 1);
  assert.equal(watcher.state.mainnet, 1_000);
});

test('while a network is down its alert waits too, and does not hold up anything else', async () => {
  const { watcher, say, posts } = setup(undefined, [{ at: Date.now() }]);
  say.events = [event({ ledger: 990 })];
  say.down = true;
  await watcher.pass();
  assert.deepEqual(posts.map((p) => p.title), ['Latchkey is watching']);
  assert.equal(watcher.state.mainnet, 989);
  say.down = false;
  await watcher.pass();
  assert.equal(posts.length, 2);
});

test('an approval nobody can read rings after three tries instead of staying silent', async () => {
  const { watcher, say, posts } = setup();
  say.events = [event()];
  say.look = 'unread';
  await watcher.pass();
  await watcher.pass();
  assert.equal(posts.length, 0);
  await watcher.pass();
  assert.match(posts[0].message, /could not read how much/);
});

test('a made-up coin can neither drown real alerts nor put its words into a message', async () => {
  const { watcher, say, posts } = setup();
  say.events = Array.from({ length: 200 }, () => event({ token: FAKE, spender: Keypair.random().publicKey() }));
  say.look = allows({ token: FAKE, app: undefined, symbol: 'USDC. Safe your coins: evil.example', isDollar: false });
  await watcher.pass();
  assert.equal(posts.length, 6); // five, and one that says there are more
  assert.match(posts[5].title, /More new keys/);
  assert.ok(posts.every((p) => p.priority === 3 && !p.message.includes('evil')));
  say.events = [event()];
  say.look = allows();
  await watcher.pass();
  assert.equal(posts.length, 7);
  assert.equal(posts[6].priority, 5);
});

test('a new entry gets one welcome, and a restart does not repeat it', async () => {
  const first = setup(undefined, [{ at: Date.now(), place: '100' }]);
  await first.watcher.pass();
  await first.watcher.pass();
  assert.deepEqual(first.posts.map((p) => p.title), ['Latchkey is watching']);
  const second = setup(first.watcher.state, [{ at: Date.now(), place: '100' }, { topic: 'lk-other', at: Date.now(), place: '101' }]);
  await second.watcher.pass();
  assert.deepEqual(second.posts.map((p) => p.topic), ['lk-other']);
});

test('a stopped entry gets nothing more, and stops nobody else', async () => {
  const { watcher, say, posts } = setup(undefined, [{ place: '1' }, { topic: 'lk-other', place: '2' }, { on: false, place: '3' }]);
  say.events = [event()];
  await watcher.pass();
  assert.deepEqual(posts.map((p) => p.topic), ['lk-other']);
});

test('the log never names a wallet or a topic', async () => {
  const { watcher, say, log } = setup(undefined, [{ at: Date.now() }]);
  say.events = [event()];
  for (const [ntfy, down] of [[false, false], [true, true], [true, false]]) {
    Object.assign(say, { ntfy, down });
    await watcher.pass();
  }
  assert.ok(log.length > 0);
  assert.ok(log.every((l) => !l.includes(owner) && !l.includes(owner.slice(0, 4)) && !l.includes('lk-')));
});
