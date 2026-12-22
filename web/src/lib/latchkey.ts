// What a wallet can do with its keys on testnet: take some back, or lower one. Every request goes
// through the guard before the wallet sees it.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { TESTNET, testnet } from './config';
import { assertOnlyApproves, assertOnlyCloses, assertOnlyLowers, UnsafeRequest, type Permit } from './guard';
import { ContractError, invoke, prepare, sv, type Signer } from './soroban';

/** Most keys one signature can take back (the contract's own limit). */
export const MOST_AT_ONCE = 20;
const DAY_LEDGERS = 17_280;

const permitVal = (p: Permit) => sv.struct({ token: sv.addr(p.token), spender: sv.addr(p.spender) });
const guarded = (signer: Signer, check: (txXdr: string, passphrase: string) => void): Signer => ({
  address: signer.address,
  sign: (txXdr, passphrase) => {
    check(txXdr, passphrase);
    return signer.sign(txXdr, passphrase);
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
export async function closeKeys(signer: Signer, permits: Permit[]) {
  const safe = guarded(signer, (x, p) => assertOnlyCloses(x, p, TESTNET.latchkey, signer.address, permits));
  try {
    const { hash, result } = await invoke(testnet, safe, TESTNET.latchkey, 'close', closing(signer.address, permits));
    const outcomes = (result as (number | bigint)[]).map(Number);
    return { hash, left: permits.filter((_, i) => outcomes[i] !== 0 && outcomes[i] !== 1) };
  } catch (e) {
    if (!saidNo(e) || permits.length === 1) throw e;
    const bad = await spoilers(signer.address, permits);
    throw bad.length && bad.length < permits.length ? new SpoiledBy(bad) : e;
  }
}

/**
 * One rogue token is enough to spoil the request for the whole list: it can ask for more than its
 * approval, or never finish. Tries every key on its own, with nothing to sign, to find which.
 */
async function spoilers(owner: string, permits: Permit[]) {
  const bad: Permit[] = [];
  for (let i = 0; i < permits.length; i += 4) {
    await Promise.all(
      permits.slice(i, i + 4).map(async (p) => {
        try {
          assertOnlyCloses(await prepare(testnet, owner, TESTNET.latchkey, 'close', closing(owner, [p])), TESTNET.passphrase, TESTNET.latchkey, owner, [p]);
        } catch (e) {
          if (!saidNo(e)) throw e;
          bad.push(p);
        }
      }),
    );
  }
  return bad;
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

/** Whether this address has ever held testnet XLM. Without it, it can't send anything. */
export async function isFunded(address: string) {
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));
  const r = await testnet.call<{ entries?: unknown[] }>('getLedgerEntries', { keys: [key.toXDR('base64')] });
  return (r.entries ?? []).length > 0;
}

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
  if (e instanceof UnsafeRequest) return m;
  if (e instanceof ContractError) {
    if (e.code === 3) return 'This app has less than that left already. Search again to see the current limit.';
    return 'The network ran this request and refused it. Nothing changed.';
  }
  if (/pop-?up.*block|block.*pop-?up/i.test(m)) return 'The browser blocked the wallet’s window. Allow pop-ups for this site and try again.';
  if (/declin|reject|denied|cancel|closed/i.test(m)) return 'Not signed, so nothing changed.';
  if (/failed to fetch|load failed|networkerror|timed? ?out/i.test(m)) return 'The network did not answer. Try again in a moment.';
  return m.length > 200 ? `${m.slice(0, 200)}…` : m;
}
