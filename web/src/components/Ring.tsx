// The key ring. Each key is a small pendulum: it swings when the pointer brushes past, when the page
// scrolls, and when it is hung up. A key in use turns. A closed approval falls off.
import { useLayoutEffect, useRef } from 'react';
import { KEY_LENGTH, KeyArt } from './Key';

export type RingKey = {
  id: string;
  tone: 'ink' | 'paper' | 'red';
  gone?: boolean;
  label?: string;
  /** Being used right now. */
  turning?: boolean;
  /** The address it is cut from, when that is not its id. */
  cut?: string;
  /** It opens everything: another signer of the wallet. */
  crown?: boolean;
};

const MOST = 9;
/** The keys of one wallet, as many as fit. Those with a crown hang in the middle, where the eye goes. */
export function hang(signers: RingKey[], apps: RingKey[]): RingKey[] {
  const crowns = signers.slice(0, MOST).map((k) => ({ ...k, crown: true }));
  const rest = apps.slice(0, MOST - crowns.length);
  const half = Math.floor(rest.length / 2);
  return [...rest.slice(0, half), ...crowns, ...rest.slice(half)];
}

const R = 118;
const CY = 30;
const TOP = -1_400; // the cord goes up past the edge of the screen
const FALL = 1_500;
const FULL_TURN = 2 * Math.PI;
const BETWEEN = 7; // frames from one key to the next when several are hung up at once
const COLOR = { ink: 'var(--ink)', paper: 'var(--paper)', red: 'var(--red)' };

type Body = { rest: number; a: number; v: number; y: number; vy: number; spin: number; turn: number; wait: number };

export function Ring({ keys, ground, cord = COLOR.ink, active, onHover, className }: {
  keys: RingKey[];
  ground: string;
  cord?: string;
  active?: string | null;
  onHover?: (id: string | null) => void;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const nodes = useRef(new Map<string, SVGGElement>());
  const bodies = useRef(new Map<string, Body>());
  const wake = useRef<(push?: number) => void>(() => {});
  const list = useRef(keys);
  list.current = keys;

  // Where each key hangs: spread along the bottom of the ring, fanned outwards.
  const spread = Math.min(62, 26 * (keys.length - 1));
  const place = (i: number) => (keys.length > 1 ? (i / (keys.length - 1) - 0.5) * 2 * spread : 0);

  useLayoutEffect(() => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let before = 0;
    const draw = () => {
      for (const [id, b] of bodies.current) {
        const node = nodes.current.get(id);
        node?.setAttribute('visibility', b.wait > 0 ? 'hidden' : 'visible');
        node?.setAttribute('transform', `translate(0 ${b.y.toFixed(1)}) rotate(${b.a.toFixed(2)}) scale(${Math.cos(b.turn).toFixed(3)} 1)`);
      }
    };
    const tick = (now: number) => {
      const dt = Math.min(2, (now - before) / 16.7 || 1);
      before = now;
      let moving = false;
      for (const k of list.current) {
        const b = bodies.current.get(k.id);
        if (!b) continue;
        if (b.wait > 0) {
          b.wait -= dt;
          moving = true;
          continue;
        }
        if (k.turning || b.turn > 0) {
          const turn = b.turn + 0.1 * dt;
          // Let go, it still finishes the turn it is in.
          b.turn = k.turning || turn % FULL_TURN > b.turn % FULL_TURN ? turn : 0;
          moving = true;
        }
        if (k.gone) {
          if (b.y > FALL) continue;
          b.vy += 1.1 * dt;
          b.y += b.vy * dt;
          b.a += b.spin * dt;
          moving = true;
          continue;
        }
        b.v += (-0.012 * (b.a - b.rest) - 0.022 * b.v) * dt;
        b.a += b.v * dt;
        if (Math.abs(b.v) > 0.004 || Math.abs(b.a - b.rest) > 0.05) moving = true;
      }
      draw();
      frame = moving ? requestAnimationFrame(tick) : 0;
    };
    wake.current = (push = 0) => {
      if (calm) {
        for (const k of list.current) {
          const b = bodies.current.get(k.id);
          if (b) Object.assign(b, { a: b.rest, y: k.gone ? FALL + 1 : 0, wait: 0 });
        }
        return draw();
      }
      let i = 0;
      for (const b of bodies.current.values()) b.v += push * (0.7 + ((i++ * 37) % 10) / 16);
      if (!frame) {
        before = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    let x = 0;
    let scroll = window.scrollY;
    const onMove = (e: PointerEvent) => {
      const box = svg.current!.getBoundingClientRect();
      const near = e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom;
      if (near && x) wake.current(Math.max(-0.5, Math.min(0.5, (x - e.clientX) * 0.02)));
      x = e.clientX;
    };
    const onScroll = () => {
      wake.current(Math.max(-0.7, Math.min(0.7, (window.scrollY - scroll) * 0.008)));
      scroll = window.scrollY;
    };
    addEventListener('pointermove', onMove, { passive: true });
    addEventListener('scroll', onScroll, { passive: true });
    wake.current(0.9);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', onMove);
      removeEventListener('scroll', onScroll);
    };
  }, []);

  // New keys swing in one after another, closed ones let go.
  useLayoutEffect(() => {
    const ids = new Set(keys.map((k) => k.id));
    for (const id of bodies.current.keys()) if (!ids.has(id)) bodies.current.delete(id);
    let added = 0;
    keys.forEach((k, i) => {
      const rest = -place(i) * 0.72;
      const b = bodies.current.get(k.id);
      if (b) b.rest = rest;
      else bodies.current.set(k.id, { rest, a: rest + 34, v: 0, y: 0, vy: -7 - ((i * 5) % 4), spin: (i % 2 ? 1 : -1) * (1.2 + ((i * 3) % 4) * 0.5), turn: 0, wait: added++ * BETWEEN });
    });
    wake.current();
  });

  // The neighbours of a crown must not cover it.
  const drawn = keys.map((k, i) => ({ k, i })).sort((a, b) => Number(!!a.k.crown) - Number(!!b.k.crown));
  const labels = keys.filter((k) => k.label && !k.gone).map((k) => k.label).join(', ');
  return (
    <svg ref={svg} className={className} {...(labels ? { role: 'img', 'aria-label': `On the key ring: ${labels}` } : { 'aria-hidden': true })} viewBox="-330 -110 660 560" overflow="visible">
      <path d={`M0 ${CY - R}V${TOP}`} stroke={cord} strokeWidth="12" />
      {drawn.map(({ k, i }) => {
        const t = (place(i) * Math.PI) / 180;
        return (
          <g key={k.id} data-key={k.id} transform={`translate(${R * Math.sin(t)} ${CY + R * Math.cos(t)})`}>
            <g
              ref={(n) => {
                if (n) nodes.current.set(k.id, n);
                else nodes.current.delete(k.id);
              }}
              style={{ color: active === k.id ? COLOR.red : COLOR[k.tone], transition: 'color .15s' }}
              onPointerEnter={() => onHover?.(k.id)}
              onPointerLeave={() => onHover?.(null)}
            >
              <KeyArt seed={k.cut ?? k.id} ground={ground} crown={k.crown} />
            </g>
          </g>
        );
      })}
      <circle cy={CY} r={R} fill="none" stroke={cord} strokeWidth="11" />
      {keys.map((k, i) => {
        if (!k.label) return null;
        // Under the tip of the key when it hangs still.
        const t = (place(i) * Math.PI) / 180;
        const lean = t * 0.72;
        const room = 330 - k.label.length * 7.8; // about half of its width, so it stays inside the drawing
        const x = Math.max(-room, Math.min(room, R * Math.sin(t) + KEY_LENGTH * Math.sin(lean)));
        const y = CY + R * Math.cos(t) + KEY_LENGTH * Math.cos(lean);
        return (
          <text key={k.id} className={k.gone ? 'gone' : ''} x={x} y={y + 40} textAnchor="middle">
            {k.label}
          </text>
        );
      })}
    </svg>
  );
}
