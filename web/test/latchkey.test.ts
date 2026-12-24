// npm test. What stands around the signature: a request that isn't what the page showed never
// reaches the wallet, amounts are read exactly, and errors are told in plain words.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Account, Networks, scValToNative, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { byDanger } from '../src/lib/approvals';
import { ON_TESTNET, TESTNET, testnet } from '../src/lib/config';
import { UnsafeRequest, type Permit } from '../src/lib/guard';
import { closeKey, closeKeys, explain, giveKey, lowerKey, SpoiledBy, toUnits } from '../src/lib/latchkey';
import { ContractError } from '../src/lib/soroban';
import { APP, approve, close, contract, owner, ownerKey, request, ROGUE, steal, USDC } from './requests';

const permit = { token: USDC, spender: APP };
let asked = 0;
const wallet = {
  address: owner,
  sign: async (x: string, passphrase: string) => {
    asked++;
    const tx = TransactionBuilder.fromXDR(x, passphrase);
    tx.sign(ownerKey);
    return tx.toXDR();
  },
};

// A network that hands back a request the wallet would sign for nothing the page asked.
const server = testnet.server as unknown as Record<string, unknown>;
server.getAccount = async () => new Account(owner, '1');
server.getLatestLedger = async () => ({ sequence: 1_000 });
server.prepareTransaction = async (tx: Transaction) => tx;
server.sendTransaction = async () => assert.fail('nothing should be sent');

test('a request that is not the close shown never reaches the wallet', async () => {
  await assert.rejects(closeKeys(wallet, [permit]), UnsafeRequest);
  assert.equal(asked, 0);
});
test('a request that is not the lower shown never reaches the wallet', async () => {
  await assert.rejects(lowerKey(wallet, permit, 5n, 777), UnsafeRequest);
  assert.equal(asked, 0);
});

test('a request that is not the key shown never reaches the wallet', async () => {
  await assert.rejects(giveKey(wallet, APP, 5n), UnsafeRequest);
  assert.equal(asked, 0);
});

// One token on the list asks for a transfer, one never finishes, one is a stranger to the network.
const ENDLESS = contract(11);
const listIn = (tx: Transaction) => {
  const args = (tx.operations[0] as unknown as { func: { value: { args: never[] } } }).func.value.args;
  return (scValToNative(args[1]) as Permit[]).map((p) => p.token);
};
const simulate = (offline: string | null) => async (tx: Transaction) => {
  const tokens = listIn(tx);
  if (offline && tokens.length === 1 && tokens[0] === offline) throw new TypeError('Failed to fetch');
  if (tokens.includes(ENDLESS)) throw new Error('HostError: Error(Budget, ExceededLimit)');
  const tree = tokens.map((t) => approve(t, 0n, 0, APP, t === ROGUE ? [steal] : []));
  return TransactionBuilder.fromXDR(request(close(tree, TESTNET.latchkey)), TESTNET.passphrase);
};
const keyTo = (token: string) => ({ token, spender: APP });

test('names the tokens that spoil the list, and signs nothing', async () => {
  server.prepareTransaction = simulate(null);
  const list = [USDC, ROGUE, contract(12), ENDLESS, contract(13), contract(14)].map(keyTo);
  await assert.rejects(closeKeys(wallet, list), (e) => {
    assert.ok(e instanceof SpoiledBy);
    assert.deepEqual(new Set(e.permits.map((p) => p.token)), new Set([ROGUE, ENDLESS]));
    return true;
  });
  assert.equal(asked, 0);
});
test('never blames a token for a lost connection', async () => {
  server.prepareTransaction = simulate(USDC);
  await assert.rejects(closeKeys(wallet, [USDC, ROGUE].map(keyTo)), TypeError);
  assert.equal(asked, 0);
});
test('without them the same list reaches the wallet', async () => {
  server.prepareTransaction = simulate(null);
  server.sendTransaction = async () => ({ status: 'ERROR' }); // far enough: it was signed
  await assert.rejects(closeKeys(wallet, [USDC, contract(12)].map(keyTo)), /refused the transaction/);
  assert.equal(asked, 1);
});

// One key on the token itself, as on mainnet.
const theOnly = (tree: Parameters<typeof request>[0]) => async () => TransactionBuilder.fromXDR(request(tree), TESTNET.passphrase);
test('one key goes with an approval of zero, and nothing else reaches the wallet', async () => {
  asked = 0;
  server.prepareTransaction = theOnly(approve(USDC, 0n, 0, APP, [steal]));
  await assert.rejects(closeKey(wallet, permit, ON_TESTNET), UnsafeRequest);
  assert.equal(asked, 0);
  server.prepareTransaction = theOnly(approve(USDC));
  await assert.rejects(closeKey(wallet, permit, ON_TESTNET), /refused the transaction/);
  assert.equal(asked, 1);
});
test('what the wallet signed for another network is never sent', async () => {
  server.prepareTransaction = theOnly(approve(USDC));
  let sent = 0;
  server.sendTransaction = async () => (sent++, { status: 'ERROR' });
  const wrong = { address: owner, sign: (x: string) => wallet.sign(x, Networks.PUBLIC) };
  await assert.rejects(closeKey(wrong, permit, ON_TESTNET), /another network/);
  assert.equal(sent, 0);
});

test('amounts are read to the last digit', () => {
  assert.equal(toUnits('100', 7), 1_000_000_000n);
  assert.equal(toUnits(' 1,250.5 ', 7), 12_505_000_000n);
  assert.equal(toUnits('0.0000001', 7), 1n);
  assert.equal(toUnits('90071992547409.9300001', 7), 900719925474099300001n);
  assert.equal(toUnits('3', 0), 3n);
});
test('anything that is not a plain amount above zero is refused', () => {
  for (const t of ['', '0', '0.0', '-5', '1e3', 'abc', '1.2.3', '.5', '5.', '0.00000001']) assert.equal(toUnits(t, 7), null, t);
});

test('errors are told in words', () => {
  assert.match(explain(new Error('User declined access')), /Not signed/);
  assert.match(explain({ code: -4, message: 'The user rejected this request.' }), /Not signed/);
  assert.match(explain(new TypeError('Failed to fetch')), /did not answer/);
  assert.match(explain(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), /did not answer/);
  assert.match(explain(new ContractError('HostError: Error(Contract, #3)')), /less than that left/);
  assert.match(explain(new ContractError('HostError: Error(Auth, InvalidAction)')), /refused it/);
  assert.match(explain(new Error('Pop-up blocked: the browser did not open the wallet’s window.')), /pop-ups/);
});

test('the approval that can take coins now is listed before the ones that cannot', () => {
  const empty = { reach: 0, isDollar: true };
  const other = { reach: 9.7, isDollar: false };
  const small = { reach: 2, isDollar: true };
  const large = { reach: 50, isDollar: true };
  assert.deepEqual([empty, other, small, large].sort(byDanger), [large, small, other, empty]);
});
