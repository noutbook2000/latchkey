// Your own wallet. On mainnet: see who has a key and take keys back, one signature each. On testnet,
// for practice: the same with one signature for the whole list, and a lower limit for a key you keep.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Doubts, doubtsOf, idOf, KeyWords, nameOf, Searching } from '../components/Report';
import { Ring, type RingKey } from '../components/Ring';
import { findApprovals, type Approval, type Report, type Source } from '../lib/approvals';
import { ON_MAINNET, ON_TESTNET, TESTNET, type Place } from '../lib/config';
import { and, coins, day, shortAddress } from '../lib/format';
import { closeKey, closeKeys, explain, fund, giveKey, isFunded, lowerKey, MOST_AT_ONCE, SpoiledBy, toUnits } from '../lib/latchkey';
import { connectWallet, disconnect, installed, pickTestWallet, resumeWallet, WalletMissing, walletsOn, type Wallet } from '../lib/wallet';

const appsOn = (place: Place) => [...new Set(place.known.map((k) => k.spender))];

export function Mine({ real }: { real: boolean }) {
  const place = real ? ON_MAINNET : ON_TESTNET;
  return <Wallets key={place.id} place={place} />;
}

function Wallets({ place }: { place: Place }) {
  const [wallet, setWallet] = useState<Wallet | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    resumeWallet(place).then(
      (w) => current && setWallet(w),
      () => current && setWallet(null),
    );
    return () => {
      current = false;
    };
  }, [place]);
  if (wallet === undefined) return <main className="check empty" />;
  if (!wallet) return <Connect place={place} onWallet={setWallet} />;
  return (
    <Keys
      key={wallet.address}
      place={place}
      wallet={wallet}
      leave={() => {
        disconnect(place);
        setWallet(null);
      }}
    />
  );
}

// ───────────── no wallet yet ─────────────

function Connect({ place, onWallet }: { place: Place; onWallet: (w: Wallet) => void }) {
  const real = place.id === 'mainnet';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<ReactNode>('');

  // Also loads the web wallets, so their window can open straight from the click.
  useEffect(() => {
    for (const w of walletsOn(place)) if (w.web) installed(w.id).catch(() => {});
  }, [place]);

  async function use(name: string, get: () => Promise<Wallet>) {
    setBusy(name);
    setError('');
    try {
      onWallet(await get());
    } catch (e) {
      setBusy('');
      setError(
        e instanceof WalletMissing ? (
          <>
            {e.wallet.name} is not in this browser.{' '}
            <a href={e.wallet.url} target="_blank" rel="noreferrer">
              Get {e.wallet.name}
            </a>
            {!real && ' or use a test wallet'}.
          </>
        ) : (
          explain(e)
        ),
      );
    }
  }

  return (
    <main className="check mine-connect">
      <Ring className="check-ring" keys={[]} ground="var(--pink)" />
      <h1>
        Take back
        <br />
        your keys.
      </h1>
      <div>
        <p className="lead">
          {real
            ? 'This page works on mainnet, with your real wallet. It only ever asks you to sign one thing: “this app may take zero”.'
            : 'This page works on testnet, with play money. The test wallet is made in this browser: nothing to install, nothing to lose.'}
        </p>
        <div className="wallets">
          {!real && (
            <button className="btn" disabled={!!busy} onClick={() => use('test', pickTestWallet)}>
              {busy === 'test' ? 'Making your wallet' : 'Use a test wallet'}
            </button>
          )}
          {walletsOn(place).map((w) => (
            <button key={w.id} className="btn plain" disabled={!!busy} onClick={() => use(w.id, () => connectWallet(w.id, place))}>
              {busy === w.id ? `Waiting for ${w.name}` : w.name}
            </button>
          ))}
        </div>
        {error && (
          <p className="say" role="alert">
            {error}
          </p>
        )}
        <p className="who">
          <a href={real ? '#/mine' : '#/mine/mainnet'}>{real ? 'Practise on testnet first' : 'Use your real wallet on mainnet'}</a>
        </p>
      </div>
    </main>
  );
}

// ───────────── the wallet's keys ─────────────

type Notice = { text: string; hash?: string; bad?: boolean };
const PRACTICE = 5_000;

function Keys({ place, wallet, leave }: { place: Place; wallet: Wallet; leave: () => void }) {
  const real = place.id === 'mainnet';
  /** One signature for the whole list needs the Latchkey contract. Without it every key has its own. */
  const batch = !!place.latchkey;
  const [funded, setFunded] = useState<boolean | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [done, setDone] = useState<Source[]>([]);
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [lowering, setLowering] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [trouble, setTrouble] = useState('');

  /** The full search. */
  const search = useCallback(async () => {
    setTrouble('');
    setDone([]);
    setReport(null);
    try {
      // A real wallet can have keys out without being on the ledger itself, so there we always look.
      const has = place.id === 'mainnet' || (await isFunded(wallet.address));
      setFunded(has);
      if (!has) return;
      const found = await findApprovals(wallet.address, (s) => setDone((d) => [...d, s]), place);
      // Real apps stop working without their key, so on mainnet nothing is ticked until you tick it.
      if (place.id === 'mainnet') setKept(new Set(found.approvals.map(idOf)));
      setReport(found);
    } catch (e) {
      setTrouble(explain(e));
    }
  }, [wallet.address, place]);
  useEffect(() => {
    search();
  }, [search]);

  /** Runs one action, then reads the keys again. The page never assumes what the ledger says. */
  async function act(label: string, work: () => Promise<Notice>) {
    setBusy(label);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (e) {
      setNotice({ text: explain(e), bad: true });
    }
    try {
      const before = report?.approvals ?? [];
      const fresh = await findApprovals(wallet.address, () => {}, place, before);
      // Keys keep their place on the page, whatever their limits are now.
      const seat = new Map(before.map((a, i) => [idOf(a), i]));
      fresh.approvals.sort((a, b) => (seat.get(idOf(a)) ?? before.length) - (seat.get(idOf(b)) ?? before.length));
      setReport((r) => ({ ...fresh, failed: r?.failed ?? [], historyCut: r?.historyCut ?? false }));
    } catch (e) {
      setTrouble(explain(e));
    }
    setGone(new Set());
    setBusy('');
  }

  const alerts = (
    <a className="btn plain" href={`#/watch/${wallet.address}`}>
      Tell me about new keys
    </a>
  );
  const signing = wallet.kind === 'test' ? 'Working' : `Sign it in ${wallet.name}`;
  const who = (
    <p className="who">
      {wallet.name}{' '}
      <a href={`${place.explorer}/account/${wallet.address}`} target="_blank" rel="noreferrer">
        {shortAddress(wallet.address)}
      </a>
      , {place.id}.{' '}
      <button className="link" onClick={leave} disabled={!!busy}>
        Disconnect
      </button>
    </p>
  );

  if (trouble) {
    return (
      <main className="check empty">
        <h1>No answer.</h1>
        <div>
          <p className="lead" role="alert">
            {trouble}
          </p>
          <button className="btn after" onClick={search}>
            Try again
          </button>
          {who}
        </div>
      </main>
    );
  }

  if (funded === false) {
    return (
      <main className="check empty">
        <h1>
          Empty
          <br />
          wallet.
        </h1>
        <div>
          <p className="lead">This address has no testnet XLM yet, so it can’t have given any keys. Testnet XLM is free and worth nothing.</p>
          <button
            className="btn after"
            disabled={!!busy}
            onClick={async () => {
              setBusy('fund');
              setNotice(null);
              try {
                await fund(wallet.address);
                await search();
              } catch (e) {
                setNotice({ text: explain(e), bad: true });
              }
              setBusy('');
            }}
          >
            {busy ? 'Asking the faucet' : 'Get 10,000 free XLM'}
          </button>
          {notice && <Say notice={notice} explorer={place.explorer} />}
          {who}
        </div>
      </main>
    );
  }

  if (!report) return <Searching done={done} apps={appsOn(place)} known={real ? undefined : 'The three demo apps'} />;

  const list = report.approvals;
  const chosen = list.filter((a) => !kept.has(idOf(a)));
  const now = batch ? chosen.slice(0, MOST_AT_ONCE) : chosen;
  const toggle = (id: string) =>
    setKept((k) => {
      const next = new Set(k);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /** Without the contract: one after another, and whatever went through stays closed. */
  const takeBackOneByOne = () =>
    act('close', async () => {
      let hash = '';
      let closed = 0;
      for (const [i, a] of now.entries()) {
        setBusy(`close ${i + 1}`);
        try {
          hash = (await closeKey(wallet, a, place)).hash;
        } catch (e) {
          if (!closed) throw e;
          return { text: `${closed === 1 ? 'One key' : `${closed} keys`} taken back, ${now.length - closed} still out. ${explain(e)}`, hash, bad: true };
        }
        closed++;
        setGone((g) => new Set(g).add(idOf(a)));
      }
      await new Promise((r) => setTimeout(r, 1_300)); // let the last one fall
      return { text: `${closed === 1 ? 'One key' : `${closed} keys`} taken back.`, hash };
    });

  const takeBackTogether = () =>
    act('close', async () => {
      const sent = await closeKeys(wallet, now).catch((e) => {
        if (e instanceof SpoiledBy) return e;
        throw e;
      });
      if (sent instanceof SpoiledBy) {
        const bad = sent.permits.map((p) => p.spender + p.token);
        setKept((k) => new Set([...k, ...bad]));
        const names = and(now.filter((a) => bad.includes(idOf(a))).map((a) => `${nameOf(a)} (${a.symbol})`));
        return {
          text: `Nothing was signed. ${names} would not close safely, because of the token itself, so we unticked ${bad.length === 1 ? 'it' : 'them'}. Press again to take back the rest.`,
          bad: true,
        };
      }
      const { hash, left } = sent;
      const failed = new Set(left.map((p) => p.spender + p.token));
      const closed = now.filter((a) => !failed.has(idOf(a)));
      setGone(new Set(closed.map(idOf)));
      setLowering(null);
      await new Promise((r) => setTimeout(r, 1_300)); // let them fall
      const text = `${closed.length === 1 ? 'One key' : `${closed.length} keys`} taken back with one signature.`;
      return left.length ? { text: `${text} ${left.length} would not close: the token itself refused.`, hash, bad: true } : { text, hash };
    });

  const takeBack = batch ? takeBackTogether : takeBackOneByOne;

  const missing = TESTNET.apps.filter((a) => !list.some((k) => k.spender === a.id));
  const practise = () =>
    act('give', async () => {
      let last = '';
      for (const [i, a] of missing.entries()) {
        setBusy(`give ${i + 1}`);
        last = (await giveKey(wallet, a.id, toUnits(String(PRACTICE), 7)!)).hash;
      }
      return { text: `${missing.length} demo apps can now take up to ${coins(PRACTICE)} XLM each.`, hash: last };
    });

  if (list.length === 0) {
    const giving = busy.startsWith('give') ? Number(busy.slice(5)) || 1 : 0;
    const unsure = doubtsOf(report).length > 0;
    return (
      <main className="check mine-none">
        <Ring className="check-ring" keys={[]} ground="var(--pink)" />
        <h1>
          No keys
          <br />
          {notice && !notice.bad ? 'left.' : unsure ? 'found.' : 'out.'}
        </h1>
        <div>
          {notice ? <Say notice={notice} explorer={place.explorer} /> : <p className="lead">No app can take {real ? '' : 'testnet '}coins from this wallet.</p>}
          <Doubts report={report} again={search} />
          {!real && <p className="lead after">To try this page, give {missing.length} demo apps a key. Each one is a signature, because Stellar approves one app at a time.</p>}
          <div className="wallets">
            {!real && (
              <button className="btn" disabled={!!busy} onClick={practise}>
                {giving ? `Key ${giving} of ${missing.length}${wallet.kind === 'test' ? '' : `: sign it in ${wallet.name}`}` : `Give ${missing.length} demo apps a key`}
              </button>
            )}
            {alerts}
          </div>
          {who}
        </div>
      </main>
    );
  }

  const ring: RingKey[] = list.slice(0, 9).map((a) => ({
    id: idOf(a),
    tone: kept.has(idOf(a)) ? 'ink' : 'red',
    gone: gone.has(idOf(a)),
    label: list.length <= 3 ? nameOf(a) : undefined,
  }));

  const taking = busy.startsWith('close');
  const step = Number(busy.slice(6)) || 1;
  const howMany = taking
    ? !batch && now.length > 1 && `Key ${step} of ${now.length}`
    : now.length === 1
      ? 'One signature'
      : !batch
        ? `${now.length} signatures, one for each`
        : chosen.length > MOST_AT_ONCE
          ? `One signature, ${MOST_AT_ONCE} at a time`
          : 'One signature';

  return (
    <main className="check mine">
      <Ring className="check-ring" keys={ring} ground="var(--pink)" />
      <h1>
        {list.length === 1 ? 'One key' : `${list.length} keys`}
        <br />
        out.
      </h1>
      {notice && <Say notice={notice} explorer={place.explorer} />}
      <p className="lead">
        {chosen.length
          ? 'The red ones go when you press the button. Untick a key to keep it.'
          : `Black keys stay where they are. Tick a key below to take it back.${real ? ' An app you still use stops working without its key.' : ''}`}
      </p>
      {who}
      <Doubts report={report} again={search} />
      <ul className="keys">
        {list.map((a) => {
          const id = idOf(a);
          return (
            <li key={id}>
              <label className="tick">
                <input type="checkbox" checked={!kept.has(id)} disabled={!!busy} onChange={() => toggle(id)} aria-label={`Take back the key of ${nameOf(a)}`} />
                <svg viewBox="0 0 40 40" aria-hidden="true">
                  <path d="M9 21l8 8 14-18" fill="none" stroke="currentColor" strokeWidth="6" />
                </svg>
              </label>
              <div>
                <KeyWords a={a} explorer={place.explorer} />
                {lowering === id && (
                  <Lower
                    a={a}
                    busy={busy === `lower ${id}` ? signing : ''}
                    cancel={() => setLowering(null)}
                    lower={(keep) =>
                      act(`lower ${id}`, async () => {
                        const { hash } = await lowerKey(wallet, a, keep, a.untilLedger);
                        setLowering(null);
                        setKept((k) => new Set(k).add(id)); // lowered on purpose, so it stays
                        return { text: `${nameOf(a)} can now take ${coins(Number(keep) / 10 ** a.decimals)} ${a.symbol} at most.`, hash };
                      })
                    }
                  />
                )}
              </div>
              {batch && lowering !== id && a.untilLedger > 0 && (
                <button className="btn plain" disabled={!!busy} onClick={() => setLowering(id)}>
                  Lower the limit
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="next">{alerts}</div>
      <button className="take" disabled={!!busy || now.length === 0} onClick={takeBack}>
        <span>{taking ? signing : now.length === 0 ? 'Tick a key to take it back' : `Take back ${now.length === 1 ? 'one key' : `${now.length} keys`}`}</span>
        {now.length > 0 && <small>{howMany}</small>}
      </button>
    </main>
  );
}

function Say({ notice, explorer }: { notice: Notice; explorer: string }) {
  return (
    <p className={notice.bad ? 'say' : 'lead'} role={notice.bad ? 'alert' : 'status'}>
      {notice.text}{' '}
      {notice.hash && (
        <a href={`${explorer}/tx/${notice.hash}`} target="_blank" rel="noreferrer">
          See the transaction
        </a>
      )}
    </p>
  );
}

/** A smaller limit for one app, with the same end date. */
function Lower({ a, busy, lower, cancel }: { a: Approval; busy: string; lower: (keep: bigint) => void; cancel: () => void }) {
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState('');
  const most = `${a.unlimited ? 'the current limit' : `${coins(a.allowance)} ${a.symbol}`}`;
  const go = (e: FormEvent) => {
    e.preventDefault();
    const keep = toUnits(text, a.decimals);
    if (!keep) return setWrong('Type an amount above zero, like 100. To leave nothing, take the key back.');
    if (Number(keep) / 10 ** a.decimals >= a.allowance) return setWrong(`It has to be less than ${most}.`);
    lower(keep);
  };
  return (
    <form className="lower" onSubmit={go}>
      <label htmlFor="keep">{nameOf(a)} may take at most</label>
      <div>
        <input
          id="keep"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          value={text}
          disabled={!!busy}
          placeholder="100"
          onChange={(e) => {
            setText(e.target.value);
            setWrong('');
          }}
          aria-invalid={!!wrong}
          aria-describedby="keep-note"
        />
        <b>{a.symbol}</b>
        <button className="btn" disabled={!!busy}>
          {busy || 'Lower it'}
        </button>
        <button className="btn plain" type="button" onClick={cancel} disabled={!!busy}>
          Cancel
        </button>
      </div>
      <p id="keep-note" role={wrong ? 'alert' : undefined}>
        {wrong || `Less than ${most}.${a.until ? ` It still ends on ${day(a.until)}.` : ''}`}
      </p>
    </form>
  );
}
