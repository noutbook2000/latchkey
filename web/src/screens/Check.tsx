import { useEffect, useState } from 'react';
import { AddressForm } from '../components/AddressForm';
import { hang, Ring } from '../components/Ring';
import { Doubts, doubtsOf, idOf, KeyWords, markOf, powerOf, Searching, sharedBy, SignerWords } from '../components/Report';
import { findApprovals, parseAddress, totalReach, type Report, type Source } from '../lib/approvals';
import { EXAMPLE, MAINNET, NETWORK } from '../lib/config';
import { and, coins, shortAddress } from '../lib/format';

const APPS = NETWORK.apps.map((a) => a.spender);

export function Check({ address }: { address: string }) {
  if (!parseAddress(address)) {
    return (
      <main className="check empty">
        <h1>
          Whose keys
          <br />
          should we
          <br />
          look for?
        </h1>
        <AddressForm start={address} />
      </main>
    );
  }
  return <Search key={address} address={address} />;
}

function Search({ address }: { address: string }) {
  const [done, setDone] = useState<Source[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    setDone([]);
    setReport(null);
    setError('');
    findApprovals(address, (s) => current && setDone((d) => [...d, s])).then(
      (r) => current && setReport(r),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [address, round]);

  if (error) {
    return (
      <main className="check empty">
        <h1>No answer.</h1>
        <p className="lead" role="alert">
          {error}
        </p>
        <button className="btn" onClick={() => setRound(round + 1)}>
          Try again
        </button>
      </main>
    );
  }
  if (!report) {
    return <Searching done={done} apps={APPS} />;
  }
  return <Result report={report} again={() => setRound(round + 1)} />;
}

function Result({ report, again }: { report: Report; again: () => void }) {
  const [active, setActive] = useState<string | null>(null);
  const list = report.approvals;
  const whoseWallet = (
    <>
      {report.address === EXAMPLE.address && `An everyday example: ${EXAMPLE.name}, a protocol’s contract. Its own pools hold the keys. `}
      Wallet{' '}
      <a href={`${MAINNET.explorer}/${report.address[0] === 'C' ? 'contract' : 'account'}/${report.address}`} target="_blank" rel="noreferrer">
        {shortAddress(report.address)}
      </a>
      , live from Stellar mainnet.
    </>
  );
  const unsure = doubtsOf(report).length > 0;

  const { signers } = report;
  const others = signers?.others ?? [];
  const owners = others.filter((s) => s.alone).length;
  const found = list.length + others.length > 0;
  const mine = found && report.address[0] === 'G';
  const ring = hang(
    others.map((s) => ({ id: s.key, tone: s.alone ? 'red' : 'paper' })),
    list.map((a) => ({ id: idOf(a), tone: a.reach > 0 ? 'ink' : 'paper' })),
  );
  const total = totalReach(list).filter((t) => t.amount > 0);
  const dollars = total.filter((t) => t.isDollar).reduce((s, t) => s + t.amount, 0);
  const amounts = [...(dollars > 0 ? [`$${coins(dollars)}`] : []), ...total.filter((t) => !t.isDollar).map((t) => `${coins(t.amount)} ${t.symbol}`)];

  return (
    <main className={`check result ${found ? 'found' : 'empty'}`}>
      {(found || !unsure) && <Ring className="check-ring" keys={ring} ground="var(--pink)" active={active} onHover={setActive} />}
      <h1>
        {owners ? 'Not only' : list.length === 0 ? (others.length ? 'Shared' : 'No keys') : list.length === 1 ? 'One key' : `${list.length} keys`}
        <br />
        {owners ? 'yours.' : list.length === 0 && others.length ? 'wallet.' : list.length === 0 && unsure ? 'found.' : 'out.'}
      </h1>
      <p className="lead">
        {owners > 0 && `${owners === 1 ? 'Someone else is an owner' : `${owners} others are owners`} of this wallet too, and can take everything in it. `}
        {!owners && others.length > 0 && `${sharedBy(signers!)} `}
        {list.length === 0
          ? `We found no app that can take coins from it${signers && !others.length ? ', and nobody else can sign for it' : ''}. `
          : amounts.length
            ? `${and(amounts)} can be taken right now, with no new signature. `
            : 'There is nothing to take right now, but these keys will work on the next coins that arrive. '}
        {whoseWallet}
      </p>
      {[signers && powerOf(signers), markOf(signers)].map(
        (note) =>
          note && (
            <p key={note} className="lead after">
              {note}
            </p>
          ),
      )}
      <Doubts report={report} again={again} />
      {found && (
        <ul className="keys">
          {others.map((s) => (
            <li key={s.key} onPointerEnter={() => setActive(s.key)} onPointerLeave={() => setActive(null)} className={active === s.key ? 'on' : ''}>
              <SignerWords s={s} all={signers!} explorer={MAINNET.explorer} />
            </li>
          ))}
          {list.map((a) => (
            <li key={idOf(a)} onPointerEnter={() => setActive(idOf(a))} onPointerLeave={() => setActive(null)} className={active === idOf(a) ? 'on' : ''}>
              <KeyWords a={a} explorer={MAINNET.explorer} />
            </li>
          ))}
        </ul>
      )}
      <div className="next">
        <p>
          {others.length > 0 && 'Another signer is not proof of a thief: a backup key or a wallet shared on purpose looks the same. If you don’t know it, act now. '}
          {list.length > 0 && 'An open approval is not proof of anything bad: apps need one to work. '}
          One kind of key can escape us: older than 7 days, sent by an app for you, to an app nobody else used this week.
        </p>
        {mine && (
          <a className="btn" href="#/mine/mainnet">
            It’s my wallet: take keys back
          </a>
        )}
        <a className={`btn ${mine ? 'plain' : ''}`} href={`#/watch/${report.address}`}>
          Tell me about new keys
        </a>
        <a className="btn plain" href="#/demo">
          See how closing works
        </a>
        <a className="btn plain" href="#/check">
          Check another wallet
        </a>
      </div>
    </main>
  );
}
