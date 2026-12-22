// npm run test:keys. The "Your keys" page without the page, on testnet: three approvals are found,
// one is lowered, two are taken back with one signature, and the third stays as it was.
import assert from 'node:assert/strict';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { findApprovals } from '../src/lib/approvals';
import { ON_TESTNET, TESTNET } from '../src/lib/config';
import { closeKeys, fund, giveKey, isFunded, lowerKey, toUnits } from '../src/lib/latchkey';
import { ContractError, type Signer } from '../src/lib/soroban';

const kp = Keypair.random();
const me: Signer = {
  address: kp.publicKey(),
  sign: async (x, p) => {
    const tx = TransactionBuilder.fromXDR(x, p);
    tx.sign(kp);
    return tx.toXDR();
  },
};
const t0 = Date.now();
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);
const look = async () => {
  const r = await findApprovals(me.address, () => {}, ON_TESTNET);
  assert.deepEqual([r.failed, r.unread], [[], 0]);
  return r.approvals;
};

assert.equal(await isFunded(me.address), false);
await fund(me.address);
assert.equal(await isFunded(me.address), true);
assert.equal((await look()).length, 0);
say('a new wallet, no keys');
for (const a of TESTNET.apps) await giveKey(me, a.id, toUnits('5,000', 7)!);
const all = await look();
assert.deepEqual(all.map((a) => [a.app, a.symbol, a.allowance]).sort(), TESTNET.apps.map((a) => [a.name, 'XLM', 5000]).sort());
say('three keys found, 5,000 XLM each');
const [agent, ...rest] = TESTNET.apps.map((x) => all.find((a) => a.spender === x.id)!);
const { hash } = await lowerKey(me, agent, toUnits('12.5', 7)!, agent.untilLedger);
const lowered = (await look()).find((a) => a.spender === agent.spender)!;
assert.equal(lowered.allowance, 12.5);
assert.equal(lowered.untilLedger, agent.untilLedger);
say(`one lowered to 12.5 XLM, same end, tx ${hash}`);
await assert.rejects(lowerKey(me, agent, toUnits('13', 7)!, agent.untilLedger), (e) => e instanceof ContractError && e.code === 3);
say('raising it again is refused');
const closed = await closeKeys(me, rest);
assert.deepEqual(closed.left, []);
assert.deepEqual((await look()).map((a) => [a.app, a.allowance]), [[agent.app, 12.5]]);
say(`two taken back with one signature, tx ${closed.hash}`);
