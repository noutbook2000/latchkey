// The pieces every list of keys is made of, on mainnet and on testnet.
import { useEffect, useState } from 'react';
import type { Approval, Report, Source } from '../lib/approvals';
import { LOOKS_LIKE } from '../lib/config';
import { and, coins, day, shortAddress } from '../lib/format';
import { Ring } from './Ring';

const SEARCHES: Record<Source, string> = {
  recent: 'Approvals from the last 7 days',
  history: 'This wallet’s own transactions',
  known: 'Every app seen with a key this week',
};

/** While it looks, one key on the ring keeps changing: each cut is one of the `apps` it asks about. */
export function Searching({ done, apps, known = SEARCHES.known }: { done: Source[]; apps: string[]; known?: string }) {
  const [cut, setCut] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setCut((c) => c + 1), 170);
    return () => clearInterval(timer);
  }, []);
  const lines = { ...SEARCHES, known };
  return (
    <main className="check empty searching" aria-live="polite">
      <Ring className="check-ring" keys={[{ id: 'looking', cut: apps[cut % apps.length], tone: 'paper' }]} ground="var(--pink)" />
      <h1>
        Looking
        <br />
        for keys
      </h1>
      <ul className="searches">
        {(Object.keys(lines) as Source[]).map((s) => (
          <li key={s} className={done.includes(s) ? 'done' : ''}>
            {lines[s]}
          </li>
        ))}
      </ul>
    </main>
  );
}

/** What this report can't vouch for, in words. */
export function doubtsOf({ failed, unread, historyCut }: Report): string[] {
  return [
    failed.length > 0 && `One search did not answer (${and(failed.map((f) => SEARCHES[f].toLowerCase()))}), so some keys may be missing.`,
    unread > 0 && `${unread === 1 ? 'One approval' : `${unread} approvals`} could not be read, so ${unread === 1 ? 'it is' : 'they are'} missing from this page.`,
    historyCut && 'This wallet is very busy: we read its last 2,000 transactions, not all of them.',
  ].filter(Boolean) as string[];
}

export function Doubts({ report, again }: { report: Report; again: () => void }) {
  const doubts = doubtsOf(report);
  if (!doubts.length) return null;
  return (
    <div className="doubts" role="alert">
      {doubts.map((d) => (
        <p key={d}>{d}</p>
      ))}
      {(report.failed.length > 0 || report.unread > 0) && (
        <button className="btn" onClick={again}>
          Search again
        </button>
      )}
    </div>
  );
}

export const idOf = (a: Approval) => `${a.spender}${a.token}`;
export const nameOf = (a: Approval) => a.app ?? `App ${shortAddress(a.spender)}`;

/** "Swap app can take 5,000 XLM" and the terms under it. */
export function KeyWords({ a, explorer }: { a: Approval; explorer: string }) {
  const guess = LOOKS_LIKE[a.spender];
  return (
    <>
      <h2>
        {nameOf(a)} {a.reach > 0 ? `can take ${coins(a.reach)}` : 'has a key to your'} {a.symbol}
      </h2>
      <p>
        {a.reach === 0 && 'Nothing there to take today. '}You allowed {a.unlimited ? 'any amount' : `${coins(a.allowance)} ${a.symbol}`}
        {a.until ? `, until ${day(a.until)}` : ''}.{' '}
        <a href={`${explorer}/contract/${a.spender}`} target="_blank" rel="noreferrer">
          See this app on Stellar Expert
        </a>
      </p>
      {guess && (
        <p>
          This app has no published name. We call it a card because it works like{' '}
          <a href={guess.url} target="_blank" rel="noreferrer">
            {guess.like}
          </a>
          . {guess.so}
        </p>
      )}
    </>
  );
}
