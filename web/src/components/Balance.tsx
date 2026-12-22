// The wallet's balance in the demo. When an app takes coins, they leave one by one and fly to the
// key that let it.
import { useEffect, useRef, useState } from 'react';
import { TAKEN } from '../lib/demo';
import { whole } from '../lib/format';

const COINS = 10;
const GAP = 140;
const FLIGHT = 850;

/** `to` is the app whose key the coins fly to. */
export function Balance({ value, to }: { value: number; to: string }) {
  const [shown, setShown] = useState(value);
  const before = useRef(value);
  const number = useRef<HTMLElement>(null);
  const coins = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const was = before.current;
    before.current = value;
    const key = document.querySelector<SVGGElement>(`[data-key="${to}"]`)?.getScreenCTM();
    // Only what an app takes flies. Less is a network fee, and more coins than before means a new wallet.
    if (was - value < TAKEN / 2 || !key || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    const box = number.current!.getBoundingClientRect();
    const timers: number[] = [];
    const flights = [...coins.current!.children].map((coin, i) => {
      timers.push(window.setTimeout(() => setShown(was - ((was - value) * (i + 1)) / COINS), i * GAP));
      const x = box.width * (0.08 + (((i * 7) % COINS) / COINS) * 0.84);
      const y = box.height * (0.3 + ((i * 3) % 5) * 0.1);
      const at = (dx: number, dy: number, size: number) => `translate(${dx}px, ${dy}px) scale(${size})`;
      return coin.animate(
        [
          { opacity: 1, transform: at(x, y, 0) },
          { opacity: 1, transform: at(x, y - 26, 1), offset: 0.22, easing: 'cubic-bezier(.6, 0, .8, .6)' },
          { opacity: 1, transform: at(key.e - box.left, key.f - box.top, 0.4) },
        ],
        { duration: FLIGHT, delay: i * GAP },
      );
    });
    return () => {
      timers.forEach(clearTimeout);
      flights.forEach((f) => f.cancel());
    };
  }, [value, to]);

  return (
    <>
      <b ref={number}>{whole(shown)}</b> XLM in your wallet
      <span ref={coins} className="coins" aria-hidden="true">
        {Array.from({ length: COINS }, (_, i) => (
          <i key={i} />
        ))}
      </span>
    </>
  );
}
