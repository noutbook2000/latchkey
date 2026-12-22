export const whole = (n: number) => Math.round(n).toLocaleString('en-US');

/** An amount of coins, as short as it can be without lying. */
export function coins(n: number) {
  if (n === 0) return '0';
  if (n < 0.01) return 'less than 0.01';
  if (n >= 1_000) return whole(n);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export const day = (d: Date | string) =>
  new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** "a", "a and b", "a, b and c" */
export const and = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
