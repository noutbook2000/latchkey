import { KeyArt } from './Key';

/** The bell over the shop door, with a key for a clapper. Every new `ring` swings it once. */
export function Bell({ seed, ring = 0, className = '', ground = 'var(--pink)' }: { seed: string; ring?: number; className?: string; ground?: string }) {
  return (
    <svg className={`bell-art ${className}`} viewBox="-330 -110 660 560" overflow="visible" aria-hidden="true">
      <path d="M0-28V-1400" stroke="var(--ink)" strokeWidth="12" />
      {/* a new key starts the swing again */}
      <g key={ring} className={ring ? 'ringing' : ''}>
        <g className="clapper" color="var(--red)">
          <g transform="translate(0 178) scale(1.32)">
            <KeyArt seed={seed} ground={ground} />
          </g>
        </g>
        <circle cy="0" r="24" fill="none" stroke="var(--ink)" strokeWidth="12" />
        <path d="M0 22C-92 22-128 88-132 164-137 236-166 268-196 290V318H196V290C166 268 137 236 132 164 128 88 92 22 0 22Z" fill="var(--ink)" />
      </g>
    </svg>
  );
}
