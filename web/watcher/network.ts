// The servers the watcher talks to: Stellar's (reads only) and ntfy.
import { TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { approveEvents, assetContracts, patiently, readApprovals, type Approve, type Health } from '../src/lib/approvals';
import { ON_MAINNET, ON_TESTNET, TESTNET, type Place } from '../src/lib/config';
import { readSigners } from '../src/lib/signers';
import { LIST, NTFY, sealedIn, unseal } from '../src/lib/watchlist';
import type { Post } from './message';
import type { Listed, Network } from './watcher';

const START = 180; // ledgers, about 15 minutes: with no state, begin a little before now
const PIECE = 8_000; // ledgers in one request; the servers stop at 10,000

function network(name: Network['name'], place: Place): Network {
  const own = new Map<string, boolean>();
  let latest = 0;
  return {
    name,
    explorer: place.explorer,
    since: async (ledger) => {
      const health = await place.chain.call<Health>('getHealth');
      latest = Math.max(latest, health.latestLedger);
      const first = Math.max(ledger ?? health.latestLedger - START, health.oldestLedger + 50);
      const events: Approve[] = [];
      for (let at = first; at <= health.latestLedger; at += PIECE) {
        events.push(...(await approveEvents(place.chain, at, Math.min(at + PIECE, health.latestLedger + 1))));
      }
      return { events, latest: health.latestLedger };
    },
    look: async (e) => {
      const { approvals, unread } = await readApprovals(place, e.owner, [{ token: e.token, spender: e.spender, until: e.until }], latest);
      return approvals[0] ?? (unread.length ? 'unread' : 'closed');
    },
    isOwnAsset: async (token) => {
      if (!own.has(token)) own.set(token, (await assetContracts(place, [token])).has(token));
      return own.get(token)!;
    },
    signers: (addresses) => readSigners(place.chain, addresses),
  };
}
export const NETWORKS = [network('mainnet', ON_MAINNET), network('testnet', ON_TESTNET)];

/** The entries of the list that open with this key. Anything else sent to its account is skipped. */
export const readList = (key: CryptoKey) => async (after: string): Promise<Listed[]> => {
  type Page = { _embedded: { records: { created_at: string; paging_token: string; envelope_xdr: string }[] } };
  const found: Listed[] = [];
  for (let place = after; ; ) {
    const r = await patiently(`${TESTNET.horizon}/accounts/${LIST.account}/transactions?order=asc&limit=200${place ? `&cursor=${place}` : ''}`);
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    const { records } = ((await r.json()) as Page)._embedded;
    for (const t of records) {
      place = t.paging_token;
      const tx = TransactionBuilder.fromXDR(t.envelope_xdr, TESTNET.passphrase) as Transaction;
      if ('innerTransaction' in tx) continue;
      const entry = await unseal(sealedIn(tx), tx.source, key);
      if (entry) found.push({ ...entry, at: Date.parse(t.created_at), place });
    }
    if (records.length < 200) return found;
  }
};

export async function post(p: Post) {
  const r = await fetch(NTFY, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(p),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`ntfy answered ${r.status}`);
}

/** Turns text into a mark that only the holder of the watcher's key can make, or match to a wallet. */
export async function marker(jwk: string) {
  const raw = new TextEncoder().encode(`latchkey signers ${JSON.parse(jwk).d}`);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async (text: string) => Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))).toString('base64url').slice(0, 22);
}

export const importKey = (jwk: string) =>
  crypto.subtle.importKey('jwk', JSON.parse(jwk), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
