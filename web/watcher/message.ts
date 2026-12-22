// What an alert says. Plain words, and never more than we know.
import type { Approval } from '../src/lib/approvals';
import { SITE } from '../src/lib/config';
import { coins, day, shortAddress } from '../src/lib/format';

export type Post = {
  topic: string;
  title: string;
  message: string;
  /** 5 rings through a silenced phone, 3 is a normal message. */
  priority: 3 | 5;
  click: string;
  actions?: { action: 'view'; label: string; url: string }[];
};
/** Where it happened. */
export type Scene = { address: string; test: boolean; explorer: string; tx: string };

/** Play money must never look like the real thing, or the other way round. */
const where = (s: Scene) => (s.test ? 'Testnet: ' : '');
const page = (s: Scene) => (s.test ? `${SITE}/#/mine` : `${SITE}/#/check/${s.address}`);
const see = (s: Scene): Post['actions'] => [{ action: 'view', label: 'See the transaction', url: `${s.explorer}/tx/${s.tx}` }];
const what = (s: Scene) =>
  s.test ? 'If you did not mean this, take the key back in Latchkey.' : 'If you did not mean this, cancel the approval or move your coins now.';

/**
 * A coin picks its own name, and a rogue one could pick a sentence with a link in it. The codes of
 * Stellar's own assets are letters and digits, 12 at most. Nothing else gets into a message.
 */
const symbol = (a: Approval) => (/^[A-Za-z0-9]{1,12}$/.test(a.symbol) ? a.symbol : '');

/** `ownAsset`: the coin is run by Stellar's own asset contract, so the approval can't be made up. */
export function hasKey(a: Approval, s: Scene, ownAsset: boolean): Omit<Post, 'topic'> {
  const who = a.app ?? (a.spender[0] === 'C' ? 'An app without a known name' : 'Another wallet');
  const name = symbol(a);
  const sum = coins(a.allowance);
  const most = a.unlimited ? 'any amount of' : sum.startsWith('less') ? sum : `up to ${sum}`;
  const amount = `${most} ${name || 'a coin'}`;
  const until = a.until ? ` until ${day(a.until)}` : '';
  const holder = a.app ? '' : ` It is ${shortAddress(a.spender)}.`;
  const doubt = ownAsset ? '' : ' This coin is a contract of its own: its name and amounts are only what it says about itself.';
  return {
    title: `${where(s)}${who} has a key to your wallet`,
    message: `It can take ${amount} from ${shortAddress(s.address)}${until}.${holder}${doubt} ${what(s)}`,
    priority: ownAsset ? 5 : 3,
    click: page(s),
    actions: see(s),
  };
}

/** Something was approved, and three times the network would not say what. */
export const unreadKey = (s: Scene, ownAsset: boolean): Omit<Post, 'topic'> => ({
  title: `${where(s)}Someone has a key to your wallet`,
  message: `${shortAddress(s.address)} gave out an approval, but we could not read how much it allows. Look at the transaction. ${what(s)}`,
  priority: ownAsset ? 5 : 3,
  click: page(s),
  actions: see(s),
});

export const tooMany = (s: Scene): Omit<Post, 'topic'> => ({
  title: 'More new keys than we can list',
  message: `${shortAddress(s.address)} keeps giving out keys, so we stop sending them one by one for up to an hour. Open Latchkey to see them all.`,
  priority: 3,
  click: page(s),
});

export const welcome = (address: string): Omit<Post, 'topic'> => ({
  title: 'Latchkey is watching',
  message: `When an app gets a key to ${shortAddress(address)}, you get a message here, usually within a minute. Keep the name of this topic to yourself.`,
  priority: 3,
  click: `${SITE}/#/watch/${address}`,
});
