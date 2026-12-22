// Reads every approval given on Stellar mainnet in the days the public RPC keeps, checks what each
// one can still take, and writes web/src/data/network.json: the apps that hold approvals and a few
// totals. No wallet addresses are saved. Read-only.   node scripts/scan-network.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('..', import.meta.url);
const { Address, Asset, Keypair, StrKey, scValToNative, xdr } = createRequire(new URL('web/package.json', root))('@stellar/stellar-sdk');
const RPCS = ['https://mainnet.sorobanrpc.com', 'https://rpc.lightsail.network/'];
const USDC = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
const USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const NAMES = 'https://raw.githubusercontent.com/stellar-expert/public-directory/master/accounts/';

async function rpc(method, params) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(RPCS[(tries - 1) % RPCS.length], {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = await r.json();
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      if (tries === 8) throw e;
      await new Promise((r) => setTimeout(r, 1_000 * tries));
    }
  }
}

/** Runs `work` over `items`, a few at a time: the RPC is public and shared. */
async function pool(items, size, work) {
  const queue = [...items.entries()];
  const worker = async () => {
    while (queue.length) {
      const [i, item] = queue.shift();
      await work(item, i);
    }
  };
  await Promise.all(Array.from({ length: size }, worker));
}
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const native = (b64) => scValToNative(xdr.ScVal.fromXDR(b64, 'base64'));

// ── every `approve` event ──
const health = await rpc('getHealth');
const first = health.oldestLedger + 100;
const last = health.latestLedger;
const approve = xdr.ScVal.scvSymbol('approve').toXDR('base64');
const events = [];
const edges = Array.from({ length: 7 }, (_, i) => first + Math.floor(((last - first) * i) / 6));
await pool(edges.slice(0, -1), 6, async (start, i) => {
  const end = edges[i + 1];
  let cursor = null;
  while (true) {
    const page = cursor ? { limit: 1_000, cursor } : { limit: 1_000 };
    const range = cursor ? {} : { startLedger: start, endLedger: end };
    const r = await rpc('getEvents', {
      filters: [{ type: 'contract', topics: [[approve, '*', '*', '*'], [approve, '*', '*']] }],
      pagination: page,
      ...range,
    });
    events.push(...r.events.filter((e) => e.ledger < end));
    const done = !r.cursor || r.cursor === cursor || Number(BigInt(r.cursor.split('-')[0]) >> 32n) >= end - 1;
    if (done) break;
    cursor = r.cursor;
  }
});

// ── the latest one per wallet, app and coin ──
const latest = new Map();
for (const e of events.sort((a, b) => a.ledger - b.ledger)) {
  const [, owner, spender] = e.topic.map(native);
  const v = native(e.value);
  const [amount, until] = Array.isArray(v) ? v : [v.amount, v.live_until_ledger ?? v.expiration_ledger];
  latest.set([e.contractId, owner, spender].join(' '), { token: e.contractId, owner, spender, amount: BigInt(amount), until: Number(until) });
}
const live = [...latest.values()].filter((p) => p.amount > 0n && p.until > last);

// ── what the USDC ones can still take ──
const { temporary } = xdr.ContractDataDurability;
const sym = (s) => xdr.ScVal.scvSymbol(s);
const field = (k, a) => new xdr.ScMapEntry({ key: sym(k), val: new Address(a).toScVal() });
const allowanceKey = (p) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(p.token).toScAddress(),
      key: xdr.ScVal.scvVec([sym('Allowance'), xdr.ScVal.scvMap([field('from', p.owner), field('spender', p.spender)])]),
      durability: temporary,
    }),
  ).toXDR('base64');
const usdcLine = new Asset('USDC', USDC_ISSUER).toTrustLineXDRObject();
const balanceKey = (owner) =>
  xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(owner).xdrAccountId(), asset: usdcLine }),
  ).toXDR('base64');

/** The entries as base64 of their data, by key. */
async function readEntries(keys) {
  const out = new Map();
  await pool(chunks(keys, 200), 4, async (some) => {
    const r = await rpc('getLedgerEntries', { keys: some });
    for (const e of r.entries ?? []) out.set(e.key, xdr.LedgerEntryData.fromXDR(e.xdr, 'base64'));
  });
  return out;
}
/** The first field called `name` inside an XDR value, whatever wraps it. */
function dig(o, name, depth = 0) {
  if (o === null || typeof o !== 'object' || depth > 5) return undefined;
  if (o[name] !== undefined && typeof o[name] !== 'function') return o[name];
  for (const k of Object.keys(o)) {
    const found = dig(o[k], name, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

const usdc = live.filter((p) => p.token === USDC && StrKey.isValidEd25519PublicKey(p.owner));
const owners = [...new Set(usdc.map((p) => p.owner))];
const [allowances, balances] = await Promise.all([readEntries(usdc.map(allowanceKey)), readEntries(owners.map(balanceKey))]);

const apps = new Map();
const app = (id) => {
  if (!apps.has(id)) apps.set(id, { spender: id, open: 0, usd: 0n, tokens: new Set() });
  return apps.get(id);
};
for (const p of live) app(p.spender).tokens.add(p.token);
let open = 0;
const wallets = new Map(); // what all apps together could take from each: two can't take the same coin
let twice = 0n;
for (const p of usdc) {
  const entry = allowances.get(allowanceKey(p));
  const left = entry ? BigInt(scValToNative(dig(entry, 'val')).amount) : 0n;
  if (left <= 0n) continue;
  const line = balances.get(balanceKey(p.owner));
  const balance = line ? BigInt(String(dig(line, 'balance'))) : 0n;
  const reach = left < balance ? left : balance;
  open++;
  if (reach > 0n) {
    const both = (wallets.get(p.owner) ?? 0n) + reach;
    wallets.set(p.owner, both < balance ? both : balance);
    if (both > balance) twice += both - balance;
  }
  const a = app(p.spender);
  a.open++;
  a.usd += reach;
}

const usd = [...wallets.values()].reduce((a, b) => a + b, 0n);

// ── names people have published for these apps ──
await pool([...apps.values()], 6, async (a) => {
  const r = await fetch(`${NAMES}${a.spender}.json`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (r?.ok) a.name = (await r.json()).name;
});

const dollars = (v) => Math.round(Number(v) / 1e7);
const list = [...apps.values()]
  .filter((a) => a.spender.startsWith('C')) // a personal wallet is nobody's app: leave it out
  .sort((a, b) => b.open - a.open || b.tokens.size - a.tokens.size)
  .map((a) => ({ spender: a.spender, ...(a.name && { name: a.name }), open: a.open, usd: dollars(a.usd), tokens: [...a.tokens] }));
const out = {
  asOf: new Date(health.latestLedgerCloseTime * 1_000).toISOString(),
  days: Math.round(((last - first) * 5) / 86_400),
  open,
  wallets: wallets.size,
  usd: dollars(usd),
  apps: list,
};
fs.mkdirSync(new URL('web/src/data/', root), { recursive: true });
fs.writeFileSync(new URL('web/src/data/network.json', root), JSON.stringify(out, null, 1) + '\n');
console.log(`${events.length} events, ${live.length} approvals not expired`);
console.log(`USDC: ${open} open, ${wallets.size} wallets with coins, $${out.usd} (without counting $${dollars(twice)} twice)`);
console.log(`${list.length} apps, ${list.filter((a) => a.name).length} with a published name`);
for (const a of list.slice(0, 12)) console.log(' ', a.spender.slice(0, 6), a.name ?? '-', a.open, `$${a.usd}`, a.tokens.length);
