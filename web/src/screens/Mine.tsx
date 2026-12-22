// Your own wallet, on testnet: see who has a key, take keys back with one signature, or lower one.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Doubts, doubtsOf, idOf, KeyWords, nameOf, Searching } from '../components/Report';
import { Ring, type RingKey } from '../components/Ring';
import { findApprovals, type Approval, type Report, type Source } from '../lib/approvals';
import { ON_TESTNET, TESTNET } from '../lib/config';
import { and, coins, day, shortAddress } from '../lib/format';
import { closeKeys, explain, fund, giveKey, isFunded, lowerKey, MOST_AT_ONCE, SpoiledBy, toUnits } from '../lib/latchkey';
import { connectWallet, disconnect, installed, pickTestWallet, resumeWallet, WalletMissing, WALLETS, type Wallet, type WalletId } from '../lib/wallet';

const DEMO_APPS = TESTNET.apps.map((a) => a.id);

export function Mine() {
  const [wallet, setWallet] = useState<Wallet | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    resumeWallet().then(
      (w) => current && setWallet(w),
      () => current && setWallet(null),
    );
    return () => {
      current = false;
    };
  }, []);
  if (wallet === undefined) return <main className="check empty" />;
  if (!wallet) return <Connect onWallet={setWallet} />;
  return (
    <Keys
      key={wallet.address}
      wallet={wallet}
      leave={() => {
        disconnect();
        setWallet(null);
      }}
    />
  );
}

// ───────────── no wallet yet ─────────────

function Connect({ onWallet }: { onWallet: (w: Wallet) => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<ReactNode>('');

  // Also loads the web wallets, so their window can open straight from the click.
  useEffect(() => {
    for (const w of WALLETS) if (w.web) installed(w.id).catch(() => {});
  }, []);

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
            </a>{' '}
            or use a test wallet.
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
        <p className="lead">This page works on testnet, with play money. The test wallet is made in this browser: nothing to install, nothing to lose.</p>
        <div className="wallets">
          <button className="btn" disabled={!!busy} onClick={() => use('test', pickTestWallet)}>
            {busy === 'test' ? 'Making your wallet' : 'Use a test wallet'}
          </button>
          {WALLETS.map((w) => (
            <button key={w.id} className="btn plain" disabled={!!busy} onClick={() => use(w.id, () => connectWallet(w.id as WalletId))}>
              {busy === w.id ? `Waiting for ${w.name}` : w.name}
            </button>
          ))}
        </div>
        {error && (
          <p className="say" role="alert">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}

// ───────────── the wallet's keys ─────────────

type Notice = { text: string; hash?: string; bad?: boolean };
const PRACTICE = 5_000;

function Keys({ wallet, leave }: { wallet: Wallet; leave: () => void }) {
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
      const has = await isFunded(wallet.address);
      setFunded(has);
      if (has) setReport(await findApprovals(wallet.address, (s) => setDone((d) => [...d, s]), ON_TESTNET));
    } catch (e) {
      setTrouble(explain(e));
    }
  }, [wallet.address]);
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
      const fresh = await findApprovals(wallet.address, () => {}, ON_TESTNET, before);
      // Keys keep their place on the page, whatever their limits are now.
      const place = new Map(before.map((a, i) => [idOf(a), i]));
      fresh.approvals.sort((a, b) => (place.get(idOf(a)) ?? before.length) - (place.get(idOf(b)) ?? before.length));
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
      <a href={`${TESTNET.explorer}/account/${wallet.address}`} target="_blank" rel="noreferrer">
        {shortAddress(wallet.address)}
      </a>
      , testnet.{' '}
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
          {notice && <Say notice={notice} />}
          {who}
        </div>
      </main>
    );
  }

  if (!report) return <Searching done={done} apps={DEMO_APPS} known="The three demo apps" />;

  const list = report.approvals;
  const chosen = list.filter((a) => !kept.has(idOf(a)));
  const now = chosen.slice(0, MOST_AT_ONCE);
  const toggle = (id: string) =>
    setKept((k) => {
      const next = new Set(k);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const takeBack = () =>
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
          {notice ? <Say notice={notice} /> : <p className="lead">No app can take testnet coins from this wallet.</p>}
          <Doubts report={report} again={search} />
          <p className="lead after">To try this page, give {missing.length} demo apps a key. Each one is a signature, because Stellar approves one app at a time.</p>
          <div className="wallets">
            <button className="btn" disabled={!!busy} onClick={practise}>
              {giving ? `Key ${giving} of ${missing.length}${wallet.kind === 'test' ? '' : `: sign it in ${wallet.name}`}` : `Give ${missing.length} demo apps a key`}
            </button>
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

  return (
    <main className="check mine">
      <Ring className="check-ring" keys={ring} ground="var(--pink)" />
      <h1>
        {list.length === 1 ? 'One key' : `${list.length} keys`}
        <br />
        out.
      </h1>
      {notice && <Say notice={notice} />}
      <p className="lead">{chosen.length ? 'The red ones go when you press the button. Untick a key to keep it.' : 'Black keys stay where they are. Tick a key below to take it back.'}</p>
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
                <KeyWords a={a} explorer={TESTNET.explorer} />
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
              {lowering !== id && a.untilLedger > 0 && (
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
        <span>{busy === 'close' ? signing : now.length === 0 ? 'Tick a key to take it back' : `Take back ${now.length === 1 ? 'one key' : `${now.length} keys`}`}</span>
        {now.length > 0 && busy !== 'close' && <small>{chosen.length > MOST_AT_ONCE ? `One signature, ${MOST_AT_ONCE} at a time` : 'One signature'}</small>}
      </button>
    </main>
  );
}

function Say({ notice }: { notice: Notice }) {
  return (
    <p className={notice.bad ? 'say' : 'lead'} role={notice.bad ? 'alert' : 'status'}>
      {notice.text}{' '}
      {notice.hash && (
        <a href={`${TESTNET.explorer}/tx/${notice.hash}`} target="_blank" rel="noreferrer">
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
