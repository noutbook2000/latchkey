// What a wallet can do with its keys: take them back, take other signers off the account, and on
// testnet also lower one. Every request
// goes through the guard before the wallet sees it, and once more when the wallet hands it back.
import { Keypair } from '@stellar/stellar-sdk';
import { ON_MAINNET, ON_TESTNET, TESTNET, testnet, type Place } from './config';
import { assertOnlyAddsOnTestnet, assertOnlyApproves, assertOnlyCloses, assertOnlyLowers, assertOnlyRemoves, assertSigned, UnsafeRequest, type Permit } from './guard';
import { readSigners, weightOf } from './signers';
import { CantPay, ContractError, invoke, NeedsOthers, prepare, prepareClassic, submit, sv, type Signer } from './soroban';

/** Most keys one signature can take back (the contract's own limit). */
export const MOST_AT_ONCE = 20;
const DAY_LEDGERS = 17_280;

const permitVal = (p: Permit) => sv.struct({ token: sv.addr(p.token), spender: sv.addr(p.spender) });
const guarded = (signer: Signer, check: (txXdr: string, passphrase: string) => void): Signer => ({
  address: signer.address,
  sign: async (txXdr, passphrase) => {
    check(txXdr, passphrase);
    const signed = await signer.sign(txXdr, passphrase);
    assertSigned(txXdr, signed, passphrase, signer.address);
    return signed;
  },
});

/** Nothing was signed, because of the tokens of these keys. The others can go without them. */
export class SpoiledBy extends Error {
  constructor(readonly permits: Permit[]) {
    super('Nothing was signed: some tokens on the list would not close safely.');
  }
}

const closing = (owner: string, permits: Permit[]) => [sv.addr(owner), sv.vec(permits.map(permitVal))];
/** The network or the guard said no. Anything else, like no connection, says nothing about a token. */
const saidNo = (e: unknown) => e instanceof ContractError || e instanceof UnsafeRequest;

/** Takes these keys back with one signature. `left` are the ones a token refused to close. */
export async function closeKeys(signer: Signer, permits: Permit[], place: Place = ON_TESTNET) {
  const latchkey = place.latchkey!;
  const safe = guarded(signer, (x, p) => assertOnlyCloses(x, p, latchkey, signer.address, permits));
  try {
    const { hash, result } = await invoke(place.chain, safe, latchkey, 'close', closing(signer.address, permits));
    const outcomes = (result as (number | bigint)[]).map(Number);
    return { hash, left: permits.filter((_, i) => outcomes[i] !== 0 && outcomes[i] !== 1) };
  } catch (e) {
    if (!saidNo(e) || permits.length === 1) throw e;
    const bad = await spoilers(signer.address, permits, place);
    throw bad.length && bad.length < permits.length ? new SpoiledBy(bad) : e;
  }
}

/**
 * One rogue token is enough to spoil the request for the whole list: it can ask for more than its
 * approval, or never finish. Tries every key on its own, with nothing to sign, to find which.
 */
async function spoilers(owner: string, permits: Permit[], place: Place) {
  const latchkey = place.latchkey!;
  const bad: Permit[] = [];
  for (let i = 0; i < permits.length; i += 4) {
    await Promise.all(
      permits.slice(i, i + 4).map(async (p) => {
        try {
          assertOnlyCloses(await prepare(place.chain, owner, latchkey, 'close', closing(owner, [p])), place.passphrase, latchkey, owner, [p]);
        } catch (e) {
          if (!saidNo(e)) throw e;
          bad.push(p);
        }
      }),
    );
  }
  return bad;
}

const closingOne = (owner: string, p: Permit) => [sv.addr(owner), sv.addr(p.spender), sv.i128(0n), sv.u32(0)];

/** The request that takes one key back on the token itself, checked but not signed. */
export async function prepareClose(owner: string, permit: Permit, place: Place = ON_MAINNET) {
  const request = await prepare(place.chain, owner, permit.token, 'approve', closingOne(owner, permit));
  assertOnlyApproves(request, place.passphrase, owner, permit, 0n, 0);
  return request;
}

/**
 * Takes one key back with no contract of ours in between: `approve` of zero on the token itself. One
 * signature, one key. This is how it works on mainnet.
 */
export async function closeKey(signer: Signer, permit: Permit, place: Place = ON_MAINNET) {
  const safe = guarded(signer, (x, p) => assertOnlyApproves(x, p, signer.address, permit, 0n, 0));
  const { hash } = await invoke(place.chain, safe, permit.token, 'approve', closingOne(signer.address, permit));
  return { hash };
}

/** Lowers one approval to `keep`. It still ends when it did before. */
export function lowerKey(signer: Signer, permit: Permit, keep: bigint, until: number) {
  const safe = guarded(signer, (x, p) => assertOnlyLowers(x, p, TESTNET.latchkey, signer.address, permit, keep, until));
  return invoke(testnet, safe, TESTNET.latchkey, 'lower', [sv.addr(signer.address), permitVal(permit), sv.i128(keep), sv.u32(until)]);
}

/** Lets a demo app take up to `amount` of testnet XLM for a day: a key to practise on.
 * The network charges for every day, and a lot when testnet is full. */
export async function giveKey(signer: Signer, spender: string, amount: bigint) {
  const { sequence } = await testnet.server.getLatestLedger();
  const until = sequence + DAY_LEDGERS;
  const permit = { token: TESTNET.token, spender };
  const safe = guarded(signer, (x, p) => assertOnlyApproves(x, p, signer.address, permit, amount, until));
  return invoke(testnet, safe, TESTNET.token, 'approve', [sv.addr(signer.address), sv.addr(spender), sv.i128(amount), sv.u32(until)]);
}

/** Why the wallet's own key can't take a signer off: others have to sign too, or the wallet would lock. */
export class NotYoursAlone extends Error {}

/**
 * Takes these signers off the account, all with one signature. A plain Stellar operation, so it works
 * the same on mainnet. The weights are read again first: without the others the wallet's own key has
 * to be enough for everything, or nobody could use the wallet again.
 */
export async function removeSigners(signer: Signer, keys: string[], place: Place) {
  const now = (await readSigners(place.chain, [signer.address])).signers.get(signer.address);
  if (!now) throw new CantPay('missing');
  if (!now.ownDecides) throw new NotYoursAlone('Your key alone can’t do that any more. Nothing was signed.');
  const safe = guarded(signer, (x, p) => assertOnlyRemoves(x, p, signer.address, keys));
  const request = await prepareClassic(place.chain, signer.address, keys.map((k) => weightOf(k, 0)));
  return submit(place.chain, await safe.sign(request, place.passphrase));
}

/** Makes a stranger a second owner of a testnet wallet, to practise on. Its secret key is thrown away right here. */
export async function addStranger(signer: Signer) {
  const stranger = Keypair.random().publicKey();
  const safe = guarded(signer, (x, p) => assertOnlyAddsOnTestnet(x, p, signer.address, stranger));
  const request = await prepareClassic(testnet, signer.address, [weightOf(stranger, 1)]);
  return { stranger, hash: (await submit(testnet, await safe.sign(request, testnet.passphrase))).hash };
}

/** Whether this address is on testnet. Without that it can't send anything. */
export const isFunded = async (address: string) => (await readSigners(testnet, [address])).signers.has(address);

/** Free testnet XLM. */
export async function fund(address: string) {
  const r = await fetch(`${TESTNET.friendbot}/?addr=${encodeURIComponent(address)}`);
  if (!r.ok) throw new Error('The testnet faucet is busy. Try again in a minute.');
}

/** "12.5" to the token's smallest units. Null when it isn't a plain positive amount. */
export function toUnits(text: string, decimals: number): bigint | null {
  const m = text.trim().replace(/,/g, '').match(/^(\d+)(?:\.(\d+))?$/);
  if (!m || (m[2] ?? '').length > decimals) return null;
  const v = BigInt(m[1] + (m[2] ?? '').padEnd(decimals, '0'));
  return v > 0n ? v : null;
}

/** What went wrong, in words the visitor can act on. */
export function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e);
  if (e instanceof UnsafeRequest || e instanceof NotYoursAlone) return m;
  if (e instanceof NeedsOthers) return 'This wallet needs more signatures than yours, so nothing changed.';
  if (e instanceof CantPay) {
    return e.why === 'missing'
      ? 'This wallet is not on the ledger, so it can’t send a transaction. Send it a little XLM first.'
      : 'This wallet has too little XLM for the network fee. A key costs under 0.01 XLM to take back: add a little and try again.';
  }
  if (e instanceof ContractError) {
    if (e.code === 3) return 'This app has less than that left already. Search again to see the current limit.';
    return 'The network ran this request and refused it. Nothing changed.';
  }
  if (/pop-?up.*block|block.*pop-?up/i.test(m)) return 'The browser blocked the wallet’s window. Allow pop-ups for this site and try again.';
  if (/declin|reject|denied|cancel|closed/i.test(m)) return 'Not signed, so nothing changed.';
  if (/failed to fetch|load failed|networkerror|timed? ?out/i.test(m)) return 'The network did not answer. Try again in a moment.';
  return m.length > 200 ? `${m.slice(0, 200)}…` : m;
}
