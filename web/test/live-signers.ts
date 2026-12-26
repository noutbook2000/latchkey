// npm run test:signers. Read-only, on mainnet: takes accounts that have just sent a payment, reads who
// else can sign for them, and compares every answer that names somebody with Horizon, a second source.
// Prints counts only: these are other people's wallets.
import assert from 'node:assert/strict';
import { patiently } from '../src/lib/approvals';
import { MAINNET, ON_MAINNET } from '../src/lib/config';
import { readSigners } from '../src/lib/signers';

const PAGES = Number(process.argv[2] ?? 12);
const ask = async <T>(url: string) => {
  const r = await patiently(url);
  if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
  return (await r.json()) as T;
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Page = { _embedded: { records: { source_account: string; paging_token: string }[] } };
const wallets = new Set<string>();
let before = '';
for (let i = 0; i < PAGES; i++) {
  const page = await ask<Page>(`${MAINNET.horizon}/payments?order=desc&limit=200${before && `&cursor=${before}`}`);
  for (const p of page._embedded.records) wallets.add(p.source_account);
  // Far apart, so one busy app doesn't fill the sample: about ten minutes between pages.
  before = String(BigInt(page._embedded.records.at(-1)!.paging_token) - (120n << 32n));
  await pause(300);
}
const { signers } = await readSigners(ON_MAINNET.chain, [...wallets]);
const shared = [...signers].filter(([, s]) => s.others.length || s.mark);

type Account = { signers: { key: string; weight: number }[]; thresholds: { med_threshold: number } };
let same = 0;
for (const [address, s] of shared) {
  const a = await ask<Account>(`${MAINNET.horizon}/accounts/${address}`);
  const theirs = a.signers.filter((x) => x.key !== address && x.weight > 0).map((x) => `${x.key} ${x.weight}`);
  const ours = s.others.map((x) => `${x.key} ${x.weight}`);
  for (const x of ours) assert.ok(theirs.includes(x), 'Horizon does not know a signer we show');
  assert.equal(theirs.length - ours.length, s.mark ? 1 : 0, 'Horizon knows a signer we do not show');
  assert.equal(s.own, a.signers.find((x) => x.key === address)?.weight ?? 0);
  assert.equal(s.pay, Math.max(1, a.thresholds.med_threshold));
  same++;
  await pause(150);
}
const count = (what: (s: (typeof shared)[number][1]) => boolean) => shared.filter(([, s]) => what(s)).length;
console.log({
  accounts: signers.size,
  withAnotherSigner: count((s) => s.others.length > 0),
  oneOfThemIsEnoughToPay: count((s) => s.others.some((o) => o.alone)),
  andTheOwnKeyCanTakeItOff: count((s) => s.others.some((o) => o.alone) && s.ownDecides),
  ownKeyCantPayAlone: count((s) => !s.ownPays),
  marked: count((s) => !!s.mark),
  sameOnHorizon: `${same} of ${shared.length}`,
});
if (process.env.SHOW) for (const [a, s] of shared.slice(0, 40)) console.error(a, s.own, s.pay, s.ownDecides, s.others.map((o) => `${o.weight}${o.alone ? '!' : ''}`).join(), s.mark ?? '');
