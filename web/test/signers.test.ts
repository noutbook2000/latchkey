// npm test. Other signers of the account: what their weights mean, and that a request to take one off
// can hold nothing else.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Account, Asset, Keypair, Networks, Operation, SignerKey, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { ON_TESTNET, testnet } from '../src/lib/config';
import { assertOnlyAddsOnTestnet, assertOnlyCloses, assertOnlyRemoves, UnsafeRequest } from '../src/lib/guard';
import { NotYoursAlone, removeSigners } from '../src/lib/latchkey';
import { readSigners, weigh, weightOf } from '../src/lib/signers';
import { Chain } from '../src/lib/soroban';
import { LATCHKEY, owner, ownerKey, permits, thief } from './requests';

const other = (n: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)).publicKey();
const MARK = 'GA2T6GR7VXXXBETTERSAFETHANSORRYXXXPROTECTEDBYLOBSTRVAULT';
const SECRET = StrKey.encodeSha256Hash(Buffer.alloc(32, 5));
const PREPARED = StrKey.encodePreAuthTx(Buffer.alloc(32, 6));

// ───────────── what the weights mean ─────────────

test('on an ordinary account one more signer is one more owner', () => {
  assert.deepEqual(weigh([1, 0, 0, 0], [{ key: thief, weight: 1 }]), {
    others: [{ key: thief, weight: 1, alone: true }],
    own: 1, pay: 1, ownPays: true, ownDecides: true,
  });
});
test('a signer below the weight of a payment is not an owner', () => {
  const s = weigh([2, 1, 2, 2], [{ key: thief, weight: 1 }]);
  assert.deepEqual([s.others[0].alone, s.ownPays, s.ownDecides], [false, true, true]);
});
test('a thief who raised the thresholds leaves the owner with nothing to decide', () => {
  const s = weigh([1, 10, 10, 10], [{ key: thief, weight: 10 }]);
  assert.deepEqual([s.others[0].alone, s.ownPays, s.ownDecides], [true, false, false]);
});
test('the own key can pay but not decide, or decide and then not pay: neither may take others off', () => {
  assert.deepEqual([weigh([1, 1, 1, 2], []).ownPays, weigh([1, 1, 1, 2], []).ownDecides], [true, false]);
  assert.equal(weigh([1, 1, 2, 1], []).ownDecides, false);
  assert.equal(weigh([1, 2, 1, 1], []).ownDecides, false); // it could not even send a transaction
  assert.equal(weigh([0, 0, 0, 0], []).ownPays, false);
});
test('the mark of a guarding service is named, and never counted as an owner', () => {
  const s = weigh([10, 20, 20, 20], [{ key: MARK, weight: 1 }, { key: other(3), weight: 10 }]);
  assert.deepEqual([s.mark, s.others.map((o) => o.key), s.others[0].alone], ['LOBSTR Vault', [other(3)], false]);
});
test('the strongest signer comes first', () => {
  const s = weigh([1, 0, 5, 5], [{ key: other(3), weight: 1 }, { key: other(4), weight: 9 }]);
  assert.deepEqual(s.others.map((o) => o.weight), [9, 1]);
});

// ───────────── the check before the signature ─────────────

type Op = ReturnType<typeof Operation.setOptions>;
const asks = (ops: Op[], { source = owner, network = Networks.TESTNET as string, fee = '100' } = {}) => {
  const tx = new TransactionBuilder(new Account(source, '1'), { fee, networkPassphrase: network });
  for (const op of ops) tx.addOperation(op);
  return tx.setTimeout(30).build().toXDR();
};
const removes = (x: string, keys = [thief]) => () => assertOnlyRemoves(x, Networks.TESTNET, owner, keys);
const off = (key = thief) => weightOf(key, 0);

test('lets through taking off exactly the signers shown, of every kind', () => {
  const keys = [thief, SECRET, PREPARED];
  removes(asks(keys.map(off)), keys)();
});
const refused = (name: string, x: () => string, keys?: string[]) => test(name, () => assert.throws(removes(x(), keys), UnsafeRequest));
const signer = { ed25519PublicKey: thief, weight: 0 };

refused('refuses to take off somebody else', () => asks([off(other(3))]));
refused('refuses one more signer than shown', () => asks([off(), off(other(3))]));
refused('refuses fewer signers than shown', () => asks([off()]), [thief, SECRET]);
refused('refuses a signer that stays, with another weight', () => asks([weightOf(thief, 1)]));
refused('refuses to lock the owner out on the way', () => asks([Operation.setOptions({ signer, masterWeight: 0 })]));
refused('refuses to change what a payment takes on the way', () => asks([Operation.setOptions({ signer, medThreshold: 10 })]));
refused('refuses to change the home domain on the way', () => asks([Operation.setOptions({ signer, homeDomain: 'evil.example' })]));
refused('refuses a payment next to the removal', () => asks([off(), Operation.payment({ destination: thief, asset: Asset.native(), amount: '5' }) as unknown as Op], {}), [thief, thief]);
refused('refuses a payment in place of the removal', () => asks([Operation.payment({ destination: thief, asset: Asset.native(), amount: '5' }) as unknown as Op]));
refused('refuses a removal on another account', () => asks([off()], { source: other(3) }));
refused('refuses an operation that acts for another account', () => asks([Operation.setOptions({ signer, source: other(3) })]));
refused('refuses a removal with nothing in it to sign for', () => asks([off()]), []);
refused('refuses a removal with a network fee far too high', () => asks([off()], { fee: '1000000001' }));
test('a removal does not pass for a close, or a close for a removal', () => {
  assert.throws(() => assertOnlyCloses(asks([off()]), Networks.TESTNET, LATCHKEY, owner, permits), UnsafeRequest);
});

test('a signer is added on testnet only, one at a time, with the least weight', () => {
  const adds = (ops: Op[], network: string = Networks.TESTNET) => () => assertOnlyAddsOnTestnet(asks(ops, { network }), network, owner, thief);
  adds([weightOf(thief, 1)])();
  assert.throws(adds([weightOf(thief, 1)], Networks.PUBLIC), UnsafeRequest);
  assert.throws(adds([weightOf(thief, 2)]), UnsafeRequest);
  assert.throws(adds([weightOf(other(3), 1)]), UnsafeRequest);
  assert.throws(adds([weightOf(thief, 1), weightOf(other(3), 1)]), UnsafeRequest);
});

// ───────────── the ledger, and the page's own steps ─────────────

/** What the network would say about an account with these signers. */
const entry = (address: string, thresholds: number[], signers: { key: string; weight: number }[]) => {
  const accountId = Keypair.fromPublicKey(address).xdrAccountId();
  const data = xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId, balance: 5n, seqNum: 1n, numSubEntries: signers.length, inflationDest: null, flags: 0, homeDomain: '',
      thresholds: Buffer.from(thresholds) as never,
      signers: signers.map((s) => new xdr.Signer({ key: SignerKey.decodeAddress(s.key), weight: s.weight })),
      ext: xdr.AccountEntryExt.v0(),
    } as never),
  );
  return { key: xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })).toXDR('base64'), xdr: data.toXDR('base64') };
};
const answers = (result: () => object) => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ result: result() }))) as typeof fetch;
};
const realFetch = globalThis.fetch;
test.afterEach(() => void (globalThis.fetch = realFetch));

test('signers are read off the account, every kind by its own name', async () => {
  const signers = [thief, SECRET, PREPARED].map((key) => ({ key, weight: 1 }));
  answers(() => ({ latestLedger: 7, entries: [entry(owner, [1, 0, 0, 0], signers)] }));
  const r = await readSigners(testnet, [owner, thief]);
  assert.equal(r.ledger, 7);
  assert.equal(r.signers.has(thief), false); // not on the ledger: left out, not called clean
  assert.deepEqual(r.signers.get(owner)!.others.map((o) => o.key).sort(), [thief, SECRET, PREPARED].sort());
});

test('the weights are read again before signing: a wallet that would lock is never asked to sign', async () => {
  let asked = 0;
  const wallet = { address: owner, sign: async (x: string) => (asked++, x) };
  answers(() => ({ latestLedger: 7, entries: [entry(owner, [1, 10, 10, 10], [{ key: thief, weight: 10 }])] }));
  await assert.rejects(removeSigners(wallet, [thief], ON_TESTNET), NotYoursAlone);
  assert.equal(asked, 0);
});

test('a wallet that hands back something else than the removal sends nothing', async () => {
  const server = testnet.server as unknown as Record<string, unknown>;
  server.getAccount = async () => new Account(owner, '1');
  server.sendTransaction = async () => assert.fail('nothing should be sent');
  answers(() => ({ latestLedger: 7, entries: [entry(owner, [1, 0, 0, 0], [{ key: thief, weight: 1 }])] }));
  const swapped = async (_: string, p: string) => {
    const tx = TransactionBuilder.fromXDR(asks([weightOf(thief, 255)]), p);
    tx.sign(ownerKey);
    return tx.toXDR();
  };
  await assert.rejects(removeSigners({ address: owner, sign: swapped }, [thief], ON_TESTNET), /different transaction/);
});

test('a server that has not seen our last transaction yet is not believed', async () => {
  const chain = new Chain(['https://behind.test', 'https://ahead.test'], Networks.TESTNET);
  chain.wrote(100);
  globalThis.fetch = (async (url: string) => new Response(JSON.stringify({ result: { latestLedger: url.includes('behind') ? 99 : 100 } }))) as typeof fetch;
  for (let i = 0; i < 3; i++) assert.equal((await chain.call<{ latestLedger: number }>('getLedgerEntries')).latestLedger, 100);
});
