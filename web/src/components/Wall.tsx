// Every open USDC approval on the network, one small key each. The pointer runs through them like a
// hand along a rack.
import { useEffect, useRef } from 'react';

/** How long the rack takes to fill, on any screen and at any frame rate. */
const FILL_MS = 1_200;

type Props = { total: number; oneApp: number };

/** A small key drawn once and stamped thousands of times. */
function stamp(color: string, w: number, h: number, dpr: number) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * dpr);
  c.height = Math.ceil(h * dpr);
  const g = c.getContext('2d')!;
  g.scale((w * dpr) / 10, (h * dpr) / 24);
  g.fillStyle = color;
  g.beginPath();
  g.arc(5, 5, 4.6, 0, 7);
  g.moveTo(6.4, 4);
  g.arc(5, 4, 1.4, 0, 7, true);
  g.fill('evenodd');
  g.fillRect(3.6, 9, 2.8, 14.4);
  g.fillRect(6, 15, 2.2, 2);
  g.fillRect(6, 19, 2.8, 2);
  return c;
}

/** Close to the wanted number of columns, but with the last row as full as it gets. */
function columns(want: number, total: number) {
  const full = (c: number) => (total % c || c) / c;
  let best = Math.ceil(want);
  for (let c = Math.ceil(want * 0.92); c <= want * 1.08; c++) if (full(c) > full(best)) best = c;
  return best;
}

export function Wall({ total, oneApp }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const css = getComputedStyle(document.documentElement);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0, H = 0, dpr = 1, cols = 1, cw = 1, ch = 1;
    let ink: HTMLCanvasElement, red: HTMLCanvasElement;
    let px = -9_999, py = 0, power = 0, shown = calm ? 1 : 0, frame = 0, startedAt = 0;
    // The other apps' keys are scattered through the rack, the same way every time.
    const others = new Set<number>();
    for (let n = 1; others.size < total - oneApp; ) {
      n = Math.imul(n ^ (n >>> 15), 2246822519) + 374761393;
      others.add((n >>> 0) % total);
    }

    const draw = () => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const n = Math.floor(total * shown);
      for (let i = 0; i < n; i++) {
        const x = (i % cols) * cw + cw / 2;
        const y = (Math.floor(i / cols) + 0.06) * ch;
        const d = Math.hypot(x - px, y - py);
        const turn = d < 150 ? power * (1 - d / 150) * (x < px ? 1 : -1) : 0;
        const c = dpr * Math.cos(turn);
        const s = dpr * Math.sin(turn);
        g.setTransform(c, s, -s, c, x * dpr, y * dpr);
        g.drawImage(others.has(i) ? red : ink, -cw * 0.42, 0, cw * 0.84, ch * 0.88);
      }
    };
    const tick = (now: number) => {
      if (startedAt && shown < 1) shown = Math.min(1, (now - startedAt) / FILL_MS);
      power *= 0.94;
      draw();
      frame = shown < 1 || power > 0.01 ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const size = () => {
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      cols = columns(Math.sqrt((total * W * 2.1) / H), total);
      cw = W / cols;
      ch = H / Math.ceil(total / cols);
      ink = stamp(css.getPropertyValue('--ink'), cw * 0.84, ch * 0.88, dpr);
      red = stamp(css.getPropertyValue('--red'), cw * 0.84, ch * 0.88, dpr);
      draw();
    };
    const onMove = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      px = e.clientX - box.left;
      py = e.clientY - box.top;
      if (!calm) {
        power = 0.9;
        wake();
      }
    };
    const resize = new ResizeObserver(size);
    resize.observe(canvas);
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      startedAt ||= performance.now();
      wake();
    }, { threshold: 0.25 });
    seen.observe(canvas);
    canvas.addEventListener('pointermove', onMove);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      canvas.removeEventListener('pointermove', onMove);
    };
  }, [total, oneApp]);

  return <canvas ref={ref} className="wall" role="img" aria-label={`${total} small keys, ${oneApp} of them belong to one app`} />;
}
