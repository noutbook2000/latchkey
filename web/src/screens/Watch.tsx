// Alerts: put a wallet on the watch list, then point a phone at its topic. The page listens to the
// topic too, so it can say when the first message is out, and ring for every one after it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AddressForm } from '../components/AddressForm';
import { Bell } from '../components/Bell';
import { parseAddress } from '../lib/approvals';
import { shortAddress } from '../lib/format';
import { explain } from '../lib/latchkey';
import { isMyTestWallet } from '../lib/wallet';
import { forgetWatch, keepWatch, keptWatch, newTopic, NTFY, putOnList, stillListed, type Kept } from '../lib/watchlist';

const APPS = { iPhone: 'https://apps.apple.com/us/app/ntfy/id1625396347', Android: 'https://play.google.com/store/apps/details?id=io.heckel.ntfy' };
const ON_ANDROID = /Android/.test(navigator.userAgent);
const PATIENCE = 90_000;

export function Watch({ address }: { address: string }) {
  if (!parseAddress(address)) {
    return (
      <main className="check empty watch-pick">
        <Bell className="check-ring" seed="latchkey" />
        <h1>
          Which wallet
          <br />
          should we
          <br />
          watch?
        </h1>
        <AddressForm start={address} to="watch" />
      </main>
    );
  }
  return <Setup key={address} address={address} />;
}

type Message = { id: string; title: string; message: string };

function Setup({ address }: { address: string }) {
  const [kept, setKept] = useState<Kept | null>(() => keptWatch(address));
  const [trouble, setTrouble] = useState('');
  const [notice, setNotice] = useState('');
  const [stopping, setStopping] = useState(false);
  const [last, setLast] = useState<Message | null>(null);
  const [rings, setRings] = useState(0);
  const [late, setLate] = useState(false);
  const sending = useRef(false);

  const list = useCallback(async (w: Kept) => {
    if (sending.current) return;
    sending.current = true;
    setTrouble('');
    keepWatch(w); // before it is sent: if the page closes now, the next visit finishes the same entry
    setKept(w);
    try {
      const done = { ...w, tx: await putOnList({ ...w, on: true }) };
      keepWatch(done);
      setKept(done);
    } catch (e) {
      setTrouble(explain(e));
    }
    sending.current = false;
  }, []);

  // Coming back: finish what was not sent, and make sure the list is still there.
  useEffect(() => {
    const w = keptWatch(address);
    if (!w) return;
    if (!w.tx) return void list(w);
    let current = true;
    stillListed(w.tx).then((there) => {
      if (there || !current) return;
      forgetWatch(address);
      setKept(null);
      setNotice('The test network was wiped, and the watch list was on it. Start again to keep getting messages.');
    });
    return () => {
      current = false;
    };
  }, [address, list]);

  const topic = kept?.topic;
  useEffect(() => {
    if (!topic) return;
    const inbox = new EventSource(`${NTFY}/${topic}/sse?since=all`);
    inbox.onmessage = (e) => {
      const m = JSON.parse(e.data) as Message & { event: string };
      if (m.event !== 'message') return;
      setLast(m);
      setRings((n) => n + 1);
    };
    return () => inbox.close();
  }, [topic]);

  const waiting = !!kept?.tx && !last;
  useEffect(() => {
    setLate(false);
    if (!waiting) return;
    const t = setTimeout(() => setLate(true), PATIENCE);
    return () => clearTimeout(t);
  }, [waiting]);

  async function stop(w: Kept) {
    setStopping(true);
    setTrouble('');
    try {
      await putOnList({ ...w, on: false });
      forgetWatch(address);
      setKept(null);
      setLast(null);
      setRings(0);
      setNotice('Stopped. Nothing more will come.');
    } catch (e) {
      setTrouble(explain(e));
    }
    setStopping(false);
  }

  if (!kept) {
    return (
      <main className="check mine-connect watch-start">
        <Bell className="check-ring" seed={address} />
        <h1>
          New key?
          <br />
          We ring.
        </h1>
        <div>
          {notice && (
            <p className="say" role="status">
              {notice}
            </p>
          )}
          <p className="lead after">
            When an app gets a key to {shortAddress(address)}, or somebody new can sign for it, your phone gets a message, usually within a minute. On mainnet and on testnet. Free, with no email and no phone
            number.
          </p>
          <button className="btn after" onClick={() => list({ address, topic: newTopic() })}>
            Start watching
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="check watching">
      <Bell className="check-ring" seed={address} ring={rings} />
      <h1>
        {last ? 'The bell' : 'Now your'}
        <br />
        {last ? 'works.' : 'phone.'}
      </h1>
      <div className="heard" role="status">
        {last ? (
          <>
            <blockquote key={last.id}>
              <b>{last.title}</b>
              {last.message}
            </blockquote>
            <p>If your phone got this too, you are done. If not, two steps are left.</p>
          </>
        ) : trouble ? null : (
          <p className="lead">
            {!kept.tx
              ? `Putting ${shortAddress(address)} on the list. You can set up your phone meanwhile.`
              : late
                ? `${shortAddress(address)} is on the list, but the watcher is on a break. It runs on free machines and can be away for up to an hour. The first message comes when it is back.`
                : `${shortAddress(address)} is on the list. The first message comes within a minute.`}
          </p>
        )}
      </div>
      {trouble && (
        <p className="say" role="alert">
          {trouble}{' '}
          {!kept.tx && (
            <button className="link" onClick={() => list(kept)}>
              Try again
            </button>
          )}
        </p>
      )}
      <ol className="steps">
        <li>
          <h2>1. Get ntfy</h2>
          <p>A free app that shows these messages. No sign-up.</p>
          <div className="wallets">
            {Object.entries(APPS).map(([name, url]) => (
              <a key={name} className="btn plain" href={url} target="_blank" rel="noreferrer">
                {name}
              </a>
            ))}
          </div>
        </li>
        <li>
          <h2>2. Press plus, enter this name</h2>
          <p className="topic">{kept.topic}</p>
          <div className="wallets">
            {ON_ANDROID && (
              <a className="btn" href={`ntfy://${new URL(NTFY).host}/${kept.topic}?display=Latchkey`}>
                Open it in ntfy
              </a>
            )}
            <Copy text={kept.topic} plain={ON_ANDROID} />
            <a className="btn plain" href={`${NTFY}/${kept.topic}`} target="_blank" rel="noreferrer">
              Use a browser instead
            </a>
          </div>
          <p>Keep the name to yourself: whoever knows it can read your messages and send you fake ones.</p>
        </li>
      </ol>
      <div className="next">
        <p>
          {isMyTestWallet(address) && (
            <>
              This is your test wallet. <a href="#/mine">Give a demo app a key</a> and hear it ring.{' '}
            </>
          )}
          Silence is not proof: if the watcher or ntfy is down, a message can be late. You can always{' '}
          <a href={isMyTestWallet(address) ? '#/mine' : `#/check/${address}`}>look for yourself</a>.
        </p>
        <button className="btn plain" disabled={stopping || !kept.tx} onClick={() => stop(kept)}>
          {stopping ? 'Stopping' : 'Stop watching'}
        </button>
      </div>
    </main>
  );
}

function Copy({ text, plain }: { text: string; plain: boolean }) {
  const [said, setSaid] = useState('Copy the name');
  return (
    <button
      className={`btn ${plain ? 'plain' : ''}`}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setSaid('Copied'),
          () => setSaid('Select it and copy'),
        )
      }
    >
      {said}
    </button>
  );
}
