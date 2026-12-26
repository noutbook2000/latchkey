// npm run test:owner. A second owner of a wallet, on testnet: it takes coins with its own signature, is
// taken off, and its next signature is worth nothing. Then a secret, a prepared transaction and a
// stranger go with one signature. Last, a thief who took over the account: here nothing can be signed.
import assert from 'node:assert/strict';
import { Asset, Keypair, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { ON_TESTNET, testnet } from '../src/lib/config';
import { addStranger, fund, NotYoursAlone, removeSigners } from '../src/lib/latchkey';
import { readSigners, weightOf } from '../src/lib/signers';
import { NeedsOthers, prepareClassic, submit, type Signer } from '../src/lib/soroban';

const t0 = Date.now();
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);
const signedBy = (kp: Keypair) => async (x: string, p: string) => {
  const tx = TransactionBuilder.fromXDR(x, p);
  tx.sign(kp);
  return tx.toXDR();
};
const [mine, thief] = [Keypair.random(), Keypair.random()];
let asked = 0;
const me: Signer = { address: mine.publicKey(), sign: (x, p) => (asked++, signedBy(mine)(x, p)) };
const look = async () => (await readSigners(testnet, [me.address])).signers.get(me.address)!;
type Operations = Parameters<typeof prepareClassic>[2];
const send = async (kp: Keypair, operations: Operations) =>
  submit(testnet, await signedBy(kp)(await prepareClassic(testnet, me.address, operations), testnet.passphrase));
const steal = () => send(thief, [Operation.payment({ destination: thief.publicKey(), asset: Asset.native(), amount: '100' })] as unknown as Operations);

await Promise.all([fund(me.address), fund(thief.publicKey())]);
assert.deepEqual(await look(), { others: [], own: 1, pay: 1, ownPays: true, ownDecides: true });
say('a new wallet, one owner');

await send(mine, [weightOf(thief.publicKey(), 1)]);
assert.deepEqual((await look()).others, [{ key: thief.publicKey(), weight: 1, alone: true }]);
say(`a second owner took 100 XLM with its own signature, tx ${(await steal()).hash}`);
const { hash } = await removeSigners(me, [thief.publicKey()], ON_TESTNET);
assert.deepEqual((await look()).others, []);
await assert.rejects(steal(), NeedsOthers);
say(`taken off, and the next theft is refused, tx ${hash}`);

const secret = StrKey.encodeSha256Hash(Buffer.alloc(32, 5));
const prepared = StrKey.encodePreAuthTx(Buffer.alloc(32, 6));
await send(mine, [weightOf(secret, 1), weightOf(prepared, 1)]);
const { stranger } = await addStranger(me);
const three = (await look()).others.map((s) => s.key);
assert.deepEqual([...three].sort(), [secret, prepared, stranger].sort());
asked = 0;
say(`three more, of three kinds, gone with one signature, tx ${(await removeSigners(me, three, ON_TESTNET)).hash}`);
assert.deepEqual([asked, (await look()).others], [1, []]);

await send(mine, [weightOf(thief.publicKey(), 10)]);
await send(thief, [Operation.setOptions({ lowThreshold: 10, medThreshold: 10, highThreshold: 10 })]);
const lost = await look();
assert.deepEqual([lost.ownPays, lost.ownDecides], [false, false]);
asked = 0;
await assert.rejects(removeSigners(me, [thief.publicKey()], ON_TESTNET), NotYoursAlone);
assert.equal(asked, 0);
await assert.rejects(send(mine, [weightOf(thief.publicKey(), 0)]), NeedsOthers);
say('after a thief takes over, the page signs nothing, and the network would refuse it too');
