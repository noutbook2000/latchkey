// One app, one key. The head and the teeth are cut from the app's address, so every app has its own
// key and the same app always gets the same one. A key with a crown opens everything: it is a signer.

import type { ReactNode } from 'react';

/** Seven bytes out of an address. */
function bytes(seed: string) {
  const out: number[] = [];
  for (let i = 0; i < 7; i++) {
    let h = 2166136261 ^ (i * 7919);
    for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    out.push((h >>> 11) & 255);
  }
  return out;
}

export const KEY_LENGTH = 236;

/** The blade: straight on the left, cut on the right. Hangs down from the head. */
function blade(cuts: number[]) {
  const right = 14;
  const end = KEY_LENGTH;
  let d = `M-14 70V${end - 16}L-3 ${end}H4L${right} ${end - 14}`;
  for (let i = cuts.length - 1; i >= 0; i--) {
    const y = 106 + i * 21;
    const x = right - cuts[i];
    d += `V${y + 9}L${x} ${y + 4}V${y - 4}L${right} ${y - 9}`;
  }
  return `${d}V70Z`;
}

/** Head shapes. `edge` makes a shape bigger all round: that is the gap between two overlapping keys. */
const HEADS: ((edge: number) => ReactNode)[] = [
  (e) => <circle cx="0" cy="33" r="50" strokeWidth={e} />,
  (e) => <path d="M0-12 39 10V56L0 78-39 56V10Z" strokeWidth={14 + e} />,
  (e) => <rect x="-44" y="-15" width="88" height="92" rx="20" strokeWidth={e} />,
  (e) => <path d="M0-17a27 27 0 0 1 25 38 29 29 0 1 1-13 54h-24a29 29 0 1 1-13-54A27 27 0 0 1 0-17Z" strokeWidth={e} />,
  (e) => <ellipse cx="0" cy="30" rx="62" ry="46" strokeWidth={e} />,
  (e) => <path d="M-34-6H34L48 40 14 74H-14L-48 40Z" strokeWidth={12 + e} />,
];

const CROWN = (e: number) => (
  <>
    <path d="M-46 76-60-14-29 24 0-44 29 24 60-14 46 76Z" strokeWidth={8 + e} />
    {[-60, 0, 60].map((x) => (
      <circle key={x} cx={x} cy={x ? -20 : -50} r="11" strokeWidth={e} />
    ))}
  </>
);

/** Draws around (0, 0), the middle of the hole the ring goes through. `ground` shows through it,
 * and separates the key from its neighbours unless it hangs `alone`. */
export function KeyArt({ seed, ground, alone, crown }: { seed: string; ground: string; alone?: boolean; crown?: boolean }) {
  const b = bytes(seed);
  const teeth = blade(b.slice(0, 6).map((v) => 3 + (v % 5) * 3));
  const shape = (color: string, edge: number) => (
    <g fill={color} stroke={color} strokeWidth={edge} strokeLinejoin="round">
      {(crown ? CROWN : HEADS[b[6] % HEADS.length])(edge)}
      <rect x="-21" y="70" width="42" height="15" rx="4" />
      <path d={teeth} />
    </g>
  );
  return (
    <>
      {!alone && shape(ground, 7)}
      {shape('currentColor', 0)}
      <path d={`M-5 98V${KEY_LENGTH - 26}`} stroke={ground} strokeWidth="3.5" strokeLinecap="round" />
      <circle r="11" fill={ground} />
    </>
  );
}
