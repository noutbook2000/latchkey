// npm test. Builds the requests a wallet would be asked to sign, honest and rogue, and checks that
// only the honest one gets through.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Networks } from '@stellar/stellar-sdk';
import { assertOnlyApproves, assertOnlyCloses, assertOnlyLowers, UnsafeRequest } from '../src/lib/guard';
import { sv } from '../src/lib/soroban';
import { APP, approve, close, contract, LATCHKEY, type Node, owner, permits, request, requestFor, ROGUE, steal, thief, USDC } from './requests';

const check = (...roots: Node[]) => () => assertOnlyCloses(request(...roots), Networks.TESTNET, LATCHKEY, owner, permits);
const refused = (name: string, ...roots: Node[]) => test(name, () => assert.throws(check(...roots), UnsafeRequest));

test('lets through one close of exactly the list', check(close([approve(USDC), approve(ROGUE)])));
test('lets through a list where something was already closed', check(close([approve(USDC)])));

refused('refuses a transfer hidden inside a token', close([approve(USDC), approve(ROGUE, 0n, 0, APP, [steal])]));
refused('refuses a transfer next to the approvals', close([approve(USDC), steal]));
refused('refuses a second request in the same transaction', close([approve(USDC)]), steal);
refused('refuses an approval that is not zero', close([approve(USDC, 1n)]));
refused('refuses an app that is not on the list', close([approve(USDC, 0n, 0, thief)]));
refused('refuses a token that is not on the list', close([approve(contract(7))]));
refused('refuses another contract', close([approve(USDC)], contract(6)));
refused('refuses another function', close([approve(USDC)], LATCHKEY, 'lower'));
refused('refuses a request with nothing to sign for');

test('refuses a network fee far above the real one', () => {
  const asks = (fee: string, network = Networks.TESTNET) => () =>
    assertOnlyCloses(requestFor(fee, close([approve(USDC)])), network, LATCHKEY, owner, permits);
  asks('10000000', Networks.PUBLIC)();
  assert.throws(asks('10000001', Networks.PUBLIC), UnsafeRequest);
  asks('1000000000')(); // play money, and testnet can get dear
  assert.throws(asks('1000000001'), UnsafeRequest);
});

// lower: one approval, to exactly the amount and the end the visitor saw
const lower = (inner: Node[], c = LATCHKEY, fn = 'lower'): Node => ({ c, fn, args: [sv.addr(owner)], inner });
const checkLower = (...roots: Node[]) => () => assertOnlyLowers(request(...roots), Networks.TESTNET, LATCHKEY, owner, permits[0], 100n, 777);
const lowerRefused = (name: string, ...roots: Node[]) => test(name, () => assert.throws(checkLower(...roots), UnsafeRequest));

test('lets through one lower to exactly this limit', checkLower(lower([approve(USDC, 100n, 777)])));
lowerRefused('refuses a higher limit than shown', lower([approve(USDC, 101n, 777)]));
lowerRefused('refuses a later end than shown', lower([approve(USDC, 100n, 778)]));
lowerRefused('refuses a lower for another token', lower([approve(ROGUE, 100n, 777)]));
lowerRefused('refuses a lower for another app', lower([approve(USDC, 100n, 777, thief)]));
lowerRefused('refuses a transfer hidden inside the token', lower([approve(USDC, 100n, 777, APP, [steal])]));
lowerRefused('refuses a transfer next to the lower', lower([approve(USDC, 100n, 777), steal]));
lowerRefused('refuses a close in place of a lower', close([approve(USDC)]));
lowerRefused('refuses a lower with nothing to sign for', lower([]));

// approve: a key given on purpose, to one app
const checkGive = (...roots: Node[]) => () => assertOnlyApproves(request(...roots), Networks.TESTNET, owner, permits[0], 100n, 777);
const giveRefused = (name: string, ...roots: Node[]) => test(name, () => assert.throws(checkGive(...roots), UnsafeRequest));

test('lets through one key of exactly this size', checkGive(approve(USDC, 100n, 777)));
giveRefused('refuses a bigger key than shown', approve(USDC, 101n, 777));
giveRefused('refuses a key that lasts longer than shown', approve(USDC, 100n, 778));
giveRefused('refuses a key for another app', approve(USDC, 100n, 777, thief));
giveRefused('refuses a key to another coin', approve(ROGUE, 100n, 777));
giveRefused('refuses a transfer hidden inside the key', approve(USDC, 100n, 777, APP, [steal]));
giveRefused('refuses a transfer next to the key', approve(USDC, 100n, 777), steal);
