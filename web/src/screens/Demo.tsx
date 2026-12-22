// The live demo: one screen, one button. Every press is a real testnet transaction.
import { useEffect, useRef, useState } from 'react';
import { Balance } from '../components/Balance';
import { Ring, type RingKey } from '../components/Ring';
import { APPROVED, APPS, DemoRun, TAKEN } from '../lib/demo';
import { TESTNET } from '../lib/config';
import { whole } from '../lib/format';

type Step = 'start' | 'approved' | 'taken' | 'closed' | 'refused';
const AGENT = 0;

const TEXT: Record<Step, { title: string; text: string; button: string }> = {
  start: {
    title: 'Give three apps a key.',
    text: 'You get a throwaway wallet with 10,000 XLM of play money on testnet. Nothing to install.',
    button: 'Start',
  },
  approved: {
    title: 'Three apps can take your coins.',
    text: `Each may take up to ${whole(APPROVED)} XLM in the next 24 hours. You can close their sites. The keys stay.`,
    button: 'Let one use its key',
  },
  taken: {
    title: `${whole(TAKEN)} XLM gone.`,
    text: `You signed nothing. A stranger’s wallet told the ${APPS[AGENT].name} to take your coins, and the key you gave it was enough.`,
    button: 'Take all keys back',
  },
  closed: {
    title: 'One signature. No keys left.',
    text: 'Three approvals closed in one transaction. Before signing, the site checked that the request closes them and does nothing else.',
    button: 'Let it try again',
  },
  refused: {
    title: 'Refused.',
    text: 'The same app, the same request. It has no key now, so the network said no and your coins stayed where they are.',
    button: 'Play again',
  },
};

export function Demo() {
  const [step, setStep] = useState<Step>('start');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [hung, setHung] = useState(0);
  const [balance, setBalance] = useState<number | null>(null);
  const [txs, setTxs] = useState<{ label: string; hash: string }[]>([]);
  const run = useRef<DemoRun | null>(null);
  const wallet = useRef<Promise<DemoRun> | null>(null);
  const [round, setRound] = useState(0);

  const log = (label: string, hash: string) => setTxs((t) => [...t, { label, hash }]);
  const see = async () => setBalance(await run.current!.balance());

  /** The faucet is slow, so the wallet is ordered while the first screen is being read. */
  const order = () =>
    (wallet.current ??= DemoRun.start().catch((e) => {
      wallet.current = null;
      throw e;
    }));
  useEffect(() => {
    order().catch(() => {}); // pressing Start asks again and shows the reason
  }, [round]);

  async function start() {
    if (!run.current) {
      setBusy('Making you a wallet');
      run.current = await order();
      await see();
    }
    // Picks up where it stopped if the network dropped one of the three.
    for (let i = hung; i < APPS.length; i++) {
      setBusy(`${APPS[i].name} asks for a key`);
      const { hash } = await run.current.approve(i);
      log(`${APPS[i].name} approved`, hash);
      setHung(i + 1);
    }
    await see();
    setStep('approved');
  }
  async function take() {
    setBusy(`${APPS[AGENT].name} is using its key`);
    const { hash } = await run.current!.take(AGENT);
    log('Coins taken', hash);
    await see();
    setStep('taken');
  }
  async function close() {
    setBusy('Closing all three');
    const { hash } = await run.current!.closeAll();
    log('All closed', hash);
    setStep('closed');
    await see();
  }
  async function retry() {
    setBusy(`${APPS[AGENT].name} is trying again`);
    if (!(await run.current!.isRefused(AGENT))) throw new Error('The app could still take coins. That should not happen: please tell us.');
    setStep('refused');
  }
  function reset() {
    run.current = null;
    wallet.current = null;
    setHung(0);
    setBalance(null);
    setTxs([]);
    setStep('start');
    setRound(round + 1);
  }
  const ACTION: Record<Step, () => Promise<void> | void> = { start, approved: take, taken: close, closed: retry, refused: reset };

  async function press() {
    setError('');
    try {
      await ACTION[step]();
    } catch (e) {
      setError(e instanceof Error && e.message.length < 200 ? e.message : 'The network did not take that one. Try again.');
    } finally {
      setBusy('');
    }
  }

  const gone = step === 'closed' || step === 'refused';
  const keys: RingKey[] = APPS.slice(0, hung).map((a, i) => ({
    id: a.id,
    label: a.name,
    gone,
    turning: i === AGENT && step === 'approved' && !!busy,
    // The key that was used has to stand out, on pink and on red.
    tone: i !== AGENT ? 'ink' : step === 'taken' ? 'paper' : 'red',
  }));
  const t = TEXT[step];
  return (
    <main className={`demo ${step}`}>
      <Ring key={round} className="demo-ring" keys={keys} ground="var(--ground)" />
      <div className="demo-words" aria-live="polite">
        <h1>{t.title}</h1>
        <p className="lead">{t.text}</p>
        <div className="demo-act">
          <button className="btn" onClick={press} disabled={!!busy}>
            {busy || t.button}
          </button>
          {step === 'refused' && (
            <a className="btn plain" href="#/check">
              Check a real wallet
            </a>
          )}
        </div>
        {error && (
          <p className="lead" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="demo-side">
        <p className="demo-balance">
          {balance !== null && <Balance value={balance} to={APPS[AGENT].id} />}
        </p>
        {txs.length > 0 && (
          <details>
            <summary>{txs.length === 1 ? 'See the transaction' : `See all ${txs.length} transactions`}</summary>
            <ol>
              {txs.map((x) => (
                <li key={x.hash}>
                  <a href={`${TESTNET.explorer}/tx/${x.hash}`} target="_blank" rel="noreferrer">
                    {x.label}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </main>
  );
}
