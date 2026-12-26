import { useEffect, useRef, useState } from 'react';
import { AddressForm } from '../components/AddressForm';
import { Bell } from '../components/Bell';
import { KeyArt } from '../components/Key';
import { Ring, type RingKey } from '../components/Ring';
import { Wall } from '../components/Wall';
import { INSIDE, LOOKS_LIKE, NETWORK, ON_MAINNET } from '../lib/config';
import { day, whole } from '../lib/format';

/** Real apps that hold approvals on mainnet right now, cut into keys. */
const TONES: RingKey['tone'][] = ['ink', 'red', 'ink', 'paper', 'ink'];
const HERO: RingKey[] = NETWORK.apps.slice(0, 5).map((a, i) => ({ id: a.spender, tone: TONES[i] }));
const LAST: RingKey[] = NETWORK.apps.slice(5, 10).map((a) => ({ id: a.spender, tone: 'ink' }));

export function Home() {
  return (
    <main>
      <section className="hero">
        <Ring className="hero-ring" keys={HERO} ground="var(--pink)" />
        <h1>
          Who still
          <br />
          has a key
          <br />
          to your
          <br />
          wallet?
        </h1>
        <div className="hero-foot">
          <p>Every app and AI agent you approved can keep taking your coins until you take its key back.</p>
          <AddressForm />
        </div>
      </section>
      <Story />
      <Network />
      <Crown />
      <Alerts />
      <Inside />
      <Close />
    </main>
  );
}

/** Scroll progress of a tall section, 0 when it reaches the top and 1 when it leaves. */
function useProgress<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [p, setP] = useState(0);
  useEffect(() => {
    const read = () => {
      const box = ref.current!.getBoundingClientRect();
      setP(Math.max(0, Math.min(1, -box.top / Math.max(1, box.height - innerHeight))));
    };
    read();
    addEventListener('scroll', read, { passive: true });
    addEventListener('resize', read);
    return () => {
      removeEventListener('scroll', read);
      removeEventListener('resize', read);
    };
  }, []);
  return [ref, p] as const;
}

const part = (p: number, from: number, to: number) => Math.max(0, Math.min(1, (p - from) / (to - from)));
const ease = (t: number) => t * t * (3 - 2 * t);

/** One key, one door, told by scrolling: it goes in, the tab closes, it turns, the door opens. */
function Story() {
  const [ref, p] = useProgress<HTMLElement>();
  const slide = ease(part(p, 0, 0.24));
  const shut = ease(part(p, 0.34, 0.46));
  const turn = part(p, 0.5, 0.72);
  const open = ease(part(p, 0.74, 0.94));
  const days = Math.round(180 * ease(part(p, 0.8, 0.98)));
  const line = p < 0.48 ? 0 : p < 0.76 ? 1 : 2;
  return (
    <section className="story" ref={ref}>
      <div className="story-stage">
        <div className="story-door" style={{ width: `${24 + 76 * open}%` }}>
          <svg viewBox="0 0 100 180" className="story-hole" style={{ opacity: 1 - part(open, 0, 0.25) }} aria-hidden="true">
            <path d="M50 8a42 42 0 0 1 21 78l13 86H16l13-86A42 42 0 0 1 50 8Z" fill="var(--ink)" />
          </svg>
        </div>
        <div className="story-slot" style={{ opacity: 1 - part(open, 0, 0.2) }}>
          <svg
            className="story-key"
            viewBox="-20 -70 270 140"
            style={{ transform: `translateX(${-120 + 144 * slide}%) scaleY(${Math.cos(turn * Math.PI * 4).toFixed(3)})` }}
            aria-hidden="true"
          >
            <g transform="rotate(-90)" color="var(--red)">
              <KeyArt seed={HERO[0].id} ground="var(--ink)" alone />
            </g>
          </svg>
        </div>
        <div className="story-words">
          <h2 className={line === 0 ? 'on' : ''}>You give an app a key.</h2>
          <h2 className={line === 1 ? 'on' : ''}>The key still works.</h2>
        </div>
        <p className="story-tab" style={{ clipPath: `inset(${50 * shut}% 0 ${50 * shut}% 0)`, opacity: part(p, 0.24, 0.28) }}>
          Then you close the tab.
        </p>
        <h2 className="story-days" style={{ opacity: part(open, 0.2, 0.35) }}>
          <b data-widest="180">{days}</b>
          <span>days. That is how long one key can last.</span>
        </h2>
      </div>
    </section>
  );
}

function Network() {
  const top = NETWORK.apps[0];
  return (
    <section className="network">
      <h2 className="money">${whole(NETWORK.usd)}</h2>
      <p className="lead">
        That much USDC could be taken from {whole(NETWORK.wallets)} Stellar wallets on {day(NETWORK.asOf)}, with no new signature. Each key below is one open
        approval from the last {NETWORK.days} days. The {whole(top.open)} black ones all belong to one app
        {LOOKS_LIKE[top.spender] ? `, and it works like ${LOOKS_LIKE[top.spender].like}: people seem to pay by card straight from their wallet.` : '.'}
      </p>
      <Wall total={NETWORK.open} oneApp={top.open} />
      <p className="lead">Most of these keys are normal: apps need them to work. You should still know who has yours.</p>
    </section>
  );
}

/** The other kind of key: a signer of the account. It hangs alone, and swings in when the section arrives. */
function Crown() {
  const [ref, on] = useOnScreen();
  return (
    <section className="crown" ref={ref}>
      <Ring key={on ? 'in' : 'out'} className="crown-ring" ground="var(--ink)" cord="var(--paper)" keys={on ? [{ id: 'crown', cut: HERO[2].id, tone: 'red', crown: true }] : []} />
      <h2>
        One key
        <br />
        opens
        <br />
        everything.
      </h2>
      <div className="crown-foot">
        <p>Another signer on your account can be a second owner: one signature takes it all. Latchkey puts a crown on that key, so you can’t miss it.</p>
        <a className="btn plain" href="#/check">
          Is it only yours?
        </a>
      </div>
    </section>
  );
}

/** True while most of a section is on the screen. */
function useOnScreen() {
  const ref = useRef<HTMLElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { threshold: 0.45 });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, []);
  return [ref, on] as const;
}

/** The bell rings when the section arrives, and the message drops in under it. */
function Alerts() {
  const [ref, on] = useOnScreen();
  return (
    <section className={`alerts ${on ? 'on' : ''}`} ref={ref}>
      <Bell className="alerts-bell" seed={HERO[1].id} ring={on ? 1 : 0} />
      <h2>
        A new key?
        <br />
        Your phone
        <br />
        rings.
      </h2>
      <div className="alerts-foot">
        <div>
          <p>Usually within a minute of the approval. Free, with no email and no phone number.</p>
          <a className="btn" href="#/watch">
            Watch a wallet
          </a>
        </div>
        <blockquote>
          <b>Swap app has a key to your wallet</b>
          It can take up to 5,000 USDC from GABC…WXYZ until January 21, 2027. If you did not mean this, take the key back in Latchkey now.
        </blockquote>
      </div>
    </section>
  );
}

/** Where to check what this site says about itself. The keyhole opens as the section arrives. */
function Inside() {
  const [ref, open] = useOnScreen();
  return (
    <section className={`inside ${open ? 'open' : ''}`} ref={ref}>
      <svg viewBox="0 0 100 180" className="inside-hole" aria-hidden="true">
        <path d="M50 8a42 42 0 0 1 21 78l13 86H16l13-86A42 42 0 0 1 50 8Z" fill="var(--pink)" />
      </svg>
      <h2>
        Don’t trust us.
        <br />
        Look inside.
      </h2>
      <ul>
        <li>
          <a href={INSIDE.code} target="_blank" rel="noreferrer">
            Read the code
          </a>
          <p>The contract, this site and the tests are all public.</p>
        </li>
        <li>
          <a href={INSIDE.contract} target="_blank" rel="noreferrer">
            Open the contract
          </a>
          <p>It holds no coins, has no owner and can never be changed.</p>
        </li>
        <li>
          <a href={INSIDE.threats} target="_blank" rel="noreferrer">
            See what could go wrong
          </a>
          <p>Every threat we know of, what stops it and what does not.</p>
        </li>
      </ul>
    </section>
  );
}

function Close() {
  const ref = useRef<HTMLElement>(null);
  const [gone, setGone] = useState(0);
  useEffect(() => {
    let timers: number[] = [];
    const seen = new IntersectionObserver(([e]) => {
      timers.forEach(clearTimeout);
      timers = [];
      if (e.isIntersecting) LAST.forEach((_, i) => timers.push(window.setTimeout(() => setGone(i + 1), 1_400 + i * 190)));
      else setGone(0);
    }, { threshold: 0.55 });
    seen.observe(ref.current!);
    return () => {
      seen.disconnect();
      timers.forEach(clearTimeout);
    };
  }, []);
  return (
    <section className="close" ref={ref}>
      {/* remounted when it leaves the screen, so the keys are back on the ring next time */}
      <Ring key={gone === 0 ? 'full' : 'falling'} className="close-ring" ground="var(--red)" keys={LAST.map((k, i) => ({ ...k, gone: i < gone }))} />
      <h2>
        One
        <br />
        signature.
        <br />
        No keys left.
      </h2>
      <div className="close-foot">
        <p>{ON_MAINNET.latchkey ? 'Latchkey closes up to 20 approvals at once.' : 'On testnet one signature closes up to 20 approvals. On mainnet each one takes its own.'}</p>
        <div className="close-act">
          <a className="btn" href="#/demo">
            Try the demo
          </a>
          <a className="btn plain" href="#/mine/mainnet">
            Use your wallet
          </a>
        </div>
      </div>
    </section>
  );
}
