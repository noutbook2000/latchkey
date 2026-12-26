// The pieces every list of keys is made of, on mainnet and on testnet.
import { useEffect, useState } from 'react';
import type { Approval, Report, Source } from '../lib/approvals';
import { LOOKS_LIKE } from '../lib/config';
import { and, coins, day, shortAddress } from '../lib/format';
import type { OtherSigner, Signers } from '../lib/signers';
import { Ring } from './Ring';

const SEARCHES: Record<Source, string> = {
  signers: 'Who else can sign for this wallet',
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

/** Another signer in a few words. */
export const signerName = ({ key }: OtherSigner) =>
  key[0] === 'X' ? 'A secret word' : key[0] === 'T' ? 'A prepared transaction' : key[0] === 'P' ? 'A signed message' : shortAddress(key);

/** "GABC…WXYZ can take everything" and why. */
export function SignerWords({ s, all, explorer }: { s: OtherSigner; all: Signers; explorer: string }) {
  const kind = s.key[0];
  return (
    <>
      <h2>
        {signerName(s)} {s.alone ? 'can take everything' : 'can sign with others'}
      </h2>
      <p>
        {kind === 'T'
          ? 'It was agreed in advance and can run at any time. We can see that it exists, not what it does. '
          : s.alone
            ? `${kind === 'G' ? 'It is a second owner' : 'Whoever has it is a second owner'}: one signature moves any coin here, with no limit and no end date. `
            : `It has ${s.weight} of the ${all.pay} votes it takes to move coins. `}
        {kind === 'G' && (
          <a href={`${explorer}/account/${s.key}`} target="_blank" rel="noreferrer">
            See this address on Stellar Expert
          </a>
        )}
      </p>
    </>
  );
}

/** Who it takes to move coins, when no other signer can do it alone. */
export function sharedBy({ others, pay, ownPays }: Signers): string {
  const together = others.reduce((s, o) => s + o.weight, 0) >= pay;
  const who = others.length === 1 ? 'Another key' : `${others.length} other keys`;
  if (!ownPays) return 'Moving coins from this wallet takes more than one signature.';
  return together ? `${who} can move its coins too, but only together.` : `${who} can sign for this wallet, but can’t move its coins without its own key.`;
}

/** What the weights mean for whoever holds the wallet's own key. Null when that key decides everything. */
export function powerOf(s: Signers): string | null {
  if (!s.others.length || s.ownDecides) return null;
  return s.ownPays
    ? 'This wallet’s own key can move coins, but it can’t take the others off by itself.'
    : 'This wallet’s own key can’t move coins or take the others off by itself. If you set it up that way, all is well. If you did not, send nothing more here.';
}

/** The mark of a guarding service, without taking its word for it. */
export const markOf = (s?: Signers) => (s?.mark ? `It carries the mark of ${s.mark}. Anyone can put that mark on a wallet, so trust it only if you set it up.` : null);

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
