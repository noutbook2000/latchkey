// What an alert says. Plain words, and never more than we know.
import type { Approval } from '../src/lib/approvals';
import { SITE } from '../src/lib/config';
import { coins, day, shortAddress } from '../src/lib/format';
import type { OtherSigner } from '../src/lib/signers';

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
export type Scene = { address: string; test: boolean; explorer: string };
type Tx = Scene & { tx: string };

/** Play money must never look like the real thing, or the other way round. */
const where = (s: Scene) => (s.test ? 'Testnet: ' : '');
const page = (s: Scene) => (s.test ? `${SITE}/#/mine` : `${SITE}/#/check/${s.address}`);
const see = (s: Tx): Post['actions'] => [{ action: 'view', label: 'See the transaction', url: `${s.explorer}/tx/${s.tx}` }];
const WHAT = 'If you did not mean this, take the key back in Latchkey now.';

/**
 * A coin picks its own name, and a rogue one could pick a sentence with a link in it. The codes of
 * Stellar's own assets are letters and digits, 12 at most. Nothing else gets into a message.
 */
const symbol = (a: Approval) => (/^[A-Za-z0-9]{1,12}$/.test(a.symbol) ? a.symbol : '');

/** `ownAsset`: the coin is run by Stellar's own asset contract, so the approval can't be made up. */
export function hasKey(a: Approval, s: Tx, ownAsset: boolean): Omit<Post, 'topic'> {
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
    message: `It can take ${amount} from ${shortAddress(s.address)}${until}.${holder}${doubt} ${WHAT}`,
    priority: ownAsset ? 5 : 3,
    click: page(s),
    actions: see(s),
  };
}

/** Something was approved, and three times the network would not say what. */
export const unreadKey = (s: Tx, ownAsset: boolean): Omit<Post, 'topic'> => ({
  title: `${where(s)}Someone has a key to your wallet`,
  message: `${shortAddress(s.address)} gave out an approval, but we could not read how much it allows. Look at the transaction. ${WHAT}`,
  priority: ownAsset ? 5 : 3,
  click: page(s),
  actions: see(s),
});

/** Somebody was added to the account itself. `stuck`: the owner's key can't undo it alone any more. */
export function newSigner(o: OtherSigner, s: Scene, stuck: boolean): Omit<Post, 'topic'> {
  const who = o.key[0] === 'G' ? shortAddress(o.key) : o.key[0] === 'T' ? 'A prepared transaction' : 'A secret key of another kind';
  const power = o.alone ? 'One signature of it can take everything, with no limit.' : 'It can’t move coins alone, only together with others.';
  return {
    title: `${where(s)}Your wallet has a new owner`,
    message: `${who} can now sign for ${shortAddress(s.address)}. ${power} ${
      stuck ? 'If you did not add it: your key can’t take it off alone any more, so send nothing more to this wallet.' : 'If you did not add it, take it off in Latchkey now.'
    }`,
    priority: 5,
    click: page(s),
    actions: [{ action: 'view', label: 'See the wallet', url: `${s.explorer}/account/${s.address}` }],
  };
}

export const tooMany = (s: Scene): Omit<Post, 'topic'> => ({
  title: 'More new keys than we can list',
  message: `${shortAddress(s.address)} keeps giving out keys, so we stop sending them one by one for up to an hour. Open Latchkey to see them all.`,
  priority: 3,
  click: page(s),
});

export const welcome = (address: string): Omit<Post, 'topic'> => ({
  title: 'Latchkey is watching',
  message: `When an app gets a key to ${shortAddress(address)}, or somebody new can sign for it, you get a message here, usually within a minute. Keep the name of this topic to yourself.`,
  priority: 3,
  click: `${SITE}/#/watch/${address}`,
});
