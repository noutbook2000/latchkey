// npm run test:mainnet. Read-only: takes real approvals that are open on mainnet right now, builds the
// request that would close each one, lets the network run it for nothing, and puts it through the same
// check the wallet page uses. Nothing is signed and nothing is sent.
import { approveEvents, readApprovals, type Approve, type Health } from '../src/lib/approvals';
import { ON_MAINNET } from '../src/lib/config';
import { UnsafeRequest } from '../src/lib/guard';
import { prepareClose } from '../src/lib/latchkey';
import { CantPay, ContractError } from '../src/lib/soroban';

const MOST = Number(process.argv[2] ?? 400);
const { chain } = ON_MAINNET;
const t0 = Date.now();
const health = await chain.call<Health>('getHealth');
const span = health.latestLedger - health.oldestLedger - 100;
const parts = 14;
const events = (
  await Promise.all(
    Array.from({ length: parts }, (_, i) => {
      const start = health.oldestLedger + 50 + Math.floor((span * i) / parts);
      return approveEvents(chain, start, start + Math.min(2_500, Math.floor(span / parts)));
    }),
  )
).flat();
/** Whether the wallet has 0.01 XLM it is free to spend, after what the network makes it hold. */
async function canPay(address: string) {
  const r = await fetch(`${ON_MAINNET.horizon}/accounts/${address}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return false;
  const a = await r.json();
  const xlm = a.balances.find((b: { asset_type: string }) => b.asset_type === 'native');
  const held = (2 + a.subentry_count + a.num_sponsoring - a.num_sponsored) * 0.5 + Number(xlm.selling_liabilities);
  return Number(xlm.balance) - held >= 0.01;
}

// The last word per approval, then a few of every coin and app, so one busy app doesn't fill the list.
const last = new Map<string, Approve>();
for (const e of events.sort((a, b) => (a.id < b.id ? -1 : 1))) last.set(`${e.owner} ${e.token} ${e.spender}`, e);
const kinds = new Map<string, Approve[]>();
for (const e of last.values()) {
  if (e.amount === 0n || e.until <= health.latestLedger || e.owner[0] !== 'G') continue;
  const k = `${e.token} ${e.spender}`;
  kinds.set(k, [...(kinds.get(k) ?? []), e]);
}
const picked: Approve[] = [];
for (let i = 0; picked.length < MOST && i < 400; i++) for (const list of kinds.values()) if (list[i] && picked.length < MOST) picked.push(list[i]);
console.log(`${events.length} approve events read, ${kinds.size} pairs of coin and app, ${picked.length} approvals picked`);

const count = { open: 0, closes: 0, noFee: 0, notOnLedger: 0, refused: 0, unsafe: 0, closedSince: 0 };
const coins = new Set<string>();
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let e = picked.pop(); e; e = picked.pop()) {
      const { approvals } = await readApprovals(ON_MAINNET, e.owner, [e], health.latestLedger);
      if (!approvals.length) {
        count.closedSince++;
        continue;
      }
      count.open++;
      try {
        await prepareClose(e.owner, e);
        count.closes++;
        coins.add(approvals[0].symbol);
        if (!(await canPay(e.owner))) count.noFee++;
      } catch (x) {
        if (x instanceof CantPay) {
          count.notOnLedger++;
          continue;
        }
        if (x instanceof UnsafeRequest) count.unsafe++;
        else if (x instanceof ContractError) count.refused++;
        else throw x;
        console.log(`  ${approvals[0].symbol} ${e.token.slice(0, 6)} to ${e.spender.slice(0, 6)}: ${(x as Error).message.slice(0, 140)}`);
      }
    }
  }),
);
console.log(count, [...coins].join(', '), `${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (!count.closes || count.unsafe || count.refused) process.exit(1);
