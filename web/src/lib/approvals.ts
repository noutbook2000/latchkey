// Finds who can still take coins from a wallet. Read-only.
//
// The network has no list of approvals by wallet, so three searches run side by side:
//   recent   every `approve` event of this wallet that the public RPC still keeps (about 7 days);
//   history  the wallet's own transactions, for approvals it sent itself up to 180 days ago;
//   known    a direct question to the network about every app seen holding approvals lately. This
//            is the one that finds older approvals an app sent on the wallet's behalf.
// Then each pair found is read from the ledger, so only what is still open counts.
//
// A fourth question, who else can sign for the wallet, needs no search: see signers.ts.
import { Address, scValToNative, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { DOLLARS, LEDGER_SECONDS, ON_MAINNET, type Pair as Known, type Place } from './config';
import { readSigners, type Signers } from './signers';
import { ContractError, sv, type Chain } from './soroban';

export type Approval = {
  token: string;
  spender: string;
  app?: string;
  symbol: string;
  decimals: number;
  /** In coins, not in the token's smallest unit. */
  allowance: number;
  balance: number;
  /** What it could take right now. */
  reach: number;
  isDollar: boolean;
  unlimited: boolean;
  until?: Date;
  /** The ledger it ends at, 0 when the token didn't say. */
  untilLedger: number;
};
export type Source = 'signers' | 'recent' | 'history' | 'known';
/**
 * `failed` searches and `unread` approvals are what this report can't vouch for: the page must say
 * so, because "nothing found" and "couldn't look" are different answers.
 */
export type Report = {
  address: string;
  approvals: Approval[];
  /** Missing for a contract, for an address that is not on the ledger, and when it could not be read. */
  signers?: Signers;
  failed: Source[];
  unread: number;
  historyCut: boolean;
};

type Pair = Known & { until?: number };
const DAY = 86_400_000;
const LONGEST = 180 * DAY; // an approval can't outlive the network's longest storage period
const HISTORY_PAGES = 10;

export function parseAddress(text: string): string | null {
  const a = text.trim();
  return StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a) ? a : null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ───────────── recent: approve events ─────────────

/** An app was given an approval, or had it changed. Zero means it was closed. */
export type Approve = { id: string; ledger: number; tx: string; token: string; owner: string; spender: string; amount: bigint; until: number };
type Event = { id: string; contractId: string; ledger: number; txHash: string; topic: string[]; value: string };
const APPROVE = xdr.ScVal.scvSymbol('approve').toXDR('base64');

/**
 * Anyone can deploy a contract that calls its events "approve" and fills them with anything. What
 * doesn't have the shape of an approval is not one, and must not stop the search.
 */
export function readApprove(e: Event): Approve | null {
  try {
    const native = (x: string) => scValToNative(xdr.ScVal.fromXDR(x, 'base64'));
    const [owner, spender] = [String(native(e.topic[1])), String(native(e.topic[2]))];
    if (!parseAddress(owner) || !parseAddress(spender)) return null;
    const v = native(e.value);
    const [amount, until] = Array.isArray(v) ? v : [v.amount, v.live_until_ledger ?? v.expiration_ledger];
    return { id: e.id, ledger: e.ledger, tx: e.txHash, token: e.contractId, owner, spender, amount: BigInt(amount), until: Number(until) };
  } catch {
    return null;
  }
}

/** Every `approve` event from `start` up to, not including, `end`: of one wallet, or of all. */
export async function approveEvents(chain: Chain, start: number, end: number, owner?: string): Promise<Approve[]> {
  const from = owner ? sv.addr(owner).toXDR('base64') : '*';
  const found: Approve[] = [];
  for (let cursor = ''; ; ) {
    const r = await chain.call<{ events: Event[]; cursor?: string }>('getEvents', {
      filters: [{ type: 'contract', topics: [[APPROVE, from, '*', '*'], [APPROVE, from, '*']] }],
      pagination: cursor ? { limit: 1_000, cursor } : { limit: 1_000 },
      ...(cursor ? {} : { startLedger: start, endLedger: end }),
    });
    found.push(...r.events.flatMap((e) => readApprove(e) ?? []));
    if (!r.cursor || r.cursor === cursor || Number(BigInt(r.cursor.split('-')[0]) >> 32n) >= end - 1) return found;
    cursor = r.cursor;
  }
}

async function recent({ chain }: Place, owner: string, health: Health): Promise<Pair[]> {
  const first = health.oldestLedger + 50;
  const parts = 6;
  const edges = Array.from({ length: parts + 1 }, (_, i) => first + Math.floor(((health.latestLedger - first) * i) / parts));
  return (await Promise.all(edges.slice(0, -1).map((start, i) => approveEvents(chain, start, edges[i + 1], owner)))).flat();
}

// ───────────── history: the wallet's own transactions ─────────────

const get = (o: unknown, name: string): unknown => {
  const v = (o as Record<string, unknown> | null)?.[name];
  return typeof v === 'function' ? (v as () => unknown).call(o) : v;
};

function approvesIn(node: unknown, owner: string, out: Pair[]) {
  const f = get(node, 'function');
  const c = get(f, 'contractFn') ?? get(f, 'value');
  if (String(get(c, 'functionName')) === 'approve') {
    const [from, spender, , until] = (get(c, 'args') as never[]).map((a) => scValToNative(a));
    if (from === owner) out.push({ token: Address.fromScAddress(get(c, 'contractAddress') as never).toString(), spender: String(spender), until: Number(until) });
  }
  for (const n of (get(node, 'subInvocations') as unknown[]) ?? []) approvesIn(n, owner, out);
}

/** One more try when the server is slow or busy. */
export async function patiently(url: string) {
  const ask = () => fetch(url, { signal: AbortSignal.timeout(8_000) });
  const first = await ask().catch(() => null);
  if (first && first.status !== 429 && first.status < 500) return first;
  await pause(1_000);
  return ask();
}

async function history(place: Place, owner: string): Promise<{ pairs: Pair[]; cut: boolean }> {
  if (!StrKey.isValidEd25519PublicKey(owner)) return { pairs: [], cut: false }; // smart wallets don't send transactions
  type Page = { _embedded: { records: { created_at: string; successful: boolean; envelope_xdr: string }[] }; _links: { next: { href: string } } };
  const pairs: Pair[] = [];
  let url = `${place.horizon}/accounts/${owner}/transactions?limit=200&order=desc`;
  for (let page = 0; page < HISTORY_PAGES; page++) {
    const r = await patiently(url);
    if (r.status === 404) return { pairs, cut: false };
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    const j = (await r.json()) as Page;
    for (const t of j._embedded.records) {
      if (Date.parse(t.created_at) < Date.now() - LONGEST) return { pairs, cut: false };
      if (!t.successful) continue;
      const tx = TransactionBuilder.fromXDR(t.envelope_xdr, place.passphrase);
      for (const op of ('innerTransaction' in tx ? tx.innerTransaction : tx).operations) {
        if (op.type === 'invokeHostFunction') for (const a of op.auth ?? []) approvesIn(get(a, 'rootInvocation'), owner, pairs);
      }
    }
    if (j._embedded.records.length < 200) return { pairs, cut: false };
    url = j._links.next.href;
  }
  return { pairs, cut: true };
}

// ───────────── what is still open ─────────────

export type Health = { latestLedger: number; oldestLedger: number };
const field = (k: string, a: string) => new xdr.ScMapEntry({ key: sv.sym(k), val: sv.addr(a) });
/** Where Stellar's own asset contract keeps an approval. */
const entryKey = (p: Pair, owner: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(p.token).toScAddress(),
      key: sv.vec([sv.sym('Allowance'), xdr.ScVal.scvMap([field('from', owner), field('spender', p.spender)])]),
      durability: xdr.ContractDataDurability.temporary,
    }),
  ).toXDR('base64');

/** Reads approvals straight from the ledger: 200 per request, the end date included. */
async function readEntries({ chain }: Place, pairs: Pair[], owner: string) {
  const keys = pairs.map((p) => entryKey(p, owner));
  const out = new Map<string, { amount: bigint; until: number }>();
  for (let i = 0; i < keys.length; i += 200) {
    const r = await chain.call<{ entries?: { key: string; xdr: string }[] }>('getLedgerEntries', { keys: keys.slice(i, i + 200) });
    for (const e of r.entries ?? []) {
      const data = get(xdr.LedgerEntryData.fromXDR(e.xdr, 'base64'), 'value');
      const v = scValToNative(get(data, 'val') as never) as { amount: bigint; live_until_ledger: number };
      out.set(e.key, { amount: BigInt(v.amount), until: Number(v.live_until_ledger) });
    }
  }
  return pairs.map((p, i) => ({ ...p, entry: out.get(keys[i]) }));
}

/** Which of these tokens are Stellar's own asset contract (USDC and the like). */
export async function assetContracts({ chain }: Place, tokens: string[]) {
  const keys = tokens.map((t) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(t).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ).toXDR('base64'),
  );
  const out = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const r = await chain.call<{ entries?: { key: string; xdr: string }[] }>('getLedgerEntries', { keys: keys.slice(i, i + 200) });
    for (const e of r.entries ?? []) {
      const data = get(xdr.LedgerEntryData.fromXDR(e.xdr, 'base64'), 'value');
      const executable = get(get(get(data, 'val'), 'value'), 'executable');
      if (get(executable, 'type') === 'contractExecutableStellarAsset') out.add(tokens[keys.indexOf(e.key)]);
    }
  }
  return out;
}

/** Asks the network about these approvals and keeps what is still open. `unread` are the ones it gave no answer about. */
export async function readApprovals(place: Place, address: string, pairs: Pair[], latestLedger: number): Promise<{ approvals: Approval[]; unread: Known[] }> {
  const { chain } = place;
  const maybeOpen = pairs.filter((p) => !p.until || p.until > latestLedger);
  const read = await readEntries(place, maybeOpen, address);
  // An asset contract with no entry has nothing open. Any other token keeps its approvals in its own
  // way, so ask the token itself.
  const others = read.filter((p) => !p.entry);
  const standard = await assetContracts(place, [...new Set(others.map((p) => p.token))]);
  const unread: Known[] = [];
  const asked = await Promise.all(
    others
      .filter((p) => !standard.has(p.token))
      .map(async (p) => {
        try {
          const amount = await chain.read<bigint>(p.token, 'allowance', [sv.addr(address), sv.addr(p.spender)]);
          return { token: p.token, spender: p.spender, amount: BigInt(amount), until: p.until ?? 0 };
        } catch {
          unread.push(p);
          return { token: p.token, spender: p.spender, amount: 0n, until: 0 };
        }
      }),
  );
  const open = [
    ...read.flatMap((p) => (p.entry ? [{ token: p.token, spender: p.spender, amount: p.entry.amount, until: p.entry.until }] : [])),
    ...asked,
  ].filter((p) => p.amount > 0n && (p.until === 0 || p.until > latestLedger));

  // No balance means nothing to take only when the token says so. When it could not be read, the
  // approval counts as unread: a failed request must never look like good news.
  const tokens = new Map(
    await Promise.all(
      [...new Set(open.map((p) => p.token))].map(async (t) => {
        try {
          const [symbol, decimals, balance] = await Promise.all([
            chain.read<string>(t, 'symbol'),
            chain.read<number>(t, 'decimals'),
            chain.read<bigint>(t, 'balance', [sv.addr(address)]).catch((e) => {
              if (e instanceof ContractError) return 0n; // this wallet can't hold the coin at all
              throw e;
            }),
          ]);
          return [t, { symbol: symbol === 'native' ? 'XLM' : symbol, decimals: Number(decimals), unit: 10 ** Number(decimals), balance: BigInt(balance) }] as const;
        } catch {
          return [t, null] as const;
        }
      }),
    ),
  );
  const approvals = open.flatMap((p): Approval[] => {
    const t = tokens.get(p.token);
    if (!t) {
      unread.push(p);
      return [];
    }
    return [
      {
        token: p.token,
        spender: p.spender,
        app: place.names.get(p.spender),
        symbol: t.symbol,
        decimals: t.decimals,
        allowance: Number(p.amount) / t.unit,
        balance: Number(t.balance) / t.unit,
        reach: Number(p.amount < t.balance ? p.amount : t.balance) / t.unit,
        isDollar: DOLLARS.has(p.token),
        unlimited: p.amount >= 10n ** 17n,
        until: p.until ? new Date(Date.now() + (p.until - latestLedger) * LEDGER_SECONDS * 1_000) : undefined,
        untilLedger: p.until,
      },
    ];
  });
  approvals.sort(byDanger);
  return { approvals, unread };
}

/**
 * With `again`, skips the slow searches and only re-reads these approvals and the known ones: for a
 * second look right after a change.
 */
export async function findApprovals(address: string, onDone: (s: Source) => void, place = ON_MAINNET, again?: Known[]): Promise<Report> {
  const { chain } = place;
  const health = await chain.call<Health>('getHealth');
  const failed: Source[] = [];
  const attempt = async <T,>(s: Source, work: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work;
    } catch {
      failed.push(s);
      return fallback;
    } finally {
      onDone(s);
    }
  };
  const whoSigns = async () => (address[0] === 'G' ? (await readSigners(chain, [address])).signers.get(address) : undefined);
  const [signers, events, past, known] = again
    ? await Promise.all([whoSigns(), again, { pairs: [], cut: false }, readEntries(place, place.known, address)])
    : await Promise.all([
        attempt('signers', whoSigns(), undefined),
        attempt('recent', recent(place, address, health), []),
        attempt('history', history(place, address), { pairs: [], cut: false }),
        attempt('known', readEntries(place, place.known, address), []),
      ]);
  if (failed.filter((s) => s !== 'signers').length === 3) throw new Error('The network did not answer. Try again in a minute.');

  // The newest end date wins; the ledger has the last word on the amount.
  const pairs = new Map<string, Pair>();
  for (const p of [...events, ...past.pairs, ...known.filter((k) => k.entry)] as Pair[]) {
    const k = `${p.token} ${p.spender}`;
    pairs.set(k, { token: p.token, spender: p.spender, until: Math.max(pairs.get(k)?.until ?? 0, p.until ?? 0) });
  }
  const { approvals, unread } = await readApprovals(place, address, [...pairs.values()], health.latestLedger);
  return { address, approvals, signers, failed, unread: unread.length, historyCut: past.cut };
}

/** What can be taken right now comes first, dollars before other coins, then the larger amount. */
export const byDanger = (a: Pick<Approval, 'reach' | 'isDollar'>, b: Pick<Approval, 'reach' | 'isDollar'>) =>
  Number(b.reach > 0) - Number(a.reach > 0) || Number(b.isDollar) - Number(a.isDollar) || b.reach - a.reach;

/** What all approvals together could take now. Two apps can't take the same coin twice. */
export function totalReach(approvals: Approval[]) {
  const byToken = Map.groupBy(approvals, (a) => a.token);
  return [...byToken.values()].map((list) => ({
    symbol: list[0].symbol,
    isDollar: list[0].isDollar,
    amount: Math.min(list[0].balance, list.reduce((s, a) => s + a.allowance, 0)),
  }));
}
