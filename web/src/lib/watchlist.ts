// The list of wallets to watch, without a server of ours. An entry is a small testnet transaction
// from an account made for it and never used again. What it says is sealed: only the watcher
// (web/watcher) can open it, so the list doesn't show who is watched, or where the alerts go.
//
// Alerts arrive through ntfy (https://ntfy.sh), a free push service with no sign-up. There a topic
// is open to anyone who knows its name, so the name is random and the page keeps it to itself: a
// name made from the address would let anyone send a fake "take your key back here".
import { Address, Asset, Keypair, Operation, StrKey, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import list from '../../../deployments/watchlist.json';
import { TESTNET, testnet } from './config';
import { fund } from './latchkey';
import { submit } from './soroban';

export const LIST = list;
export const NTFY = 'https://ntfy.sh';

export type Watch = { address: string; topic: string };
/** What an entry says: start watching, or stop. */
export type Entry = Watch & { on: boolean };

// ───────────── the topic ─────────────

/** No i, l, o or u: people type these names into a phone. */
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz';
const TOPIC_BYTES = 10;

function nameTopic(bytes: Uint8Array) {
  let n = bytes.reduce((a, b) => (a << 8n) | BigInt(b), 0n);
  let text = '';
  for (let i = 0; i < 16; i++, n >>= 5n) text = LETTERS[Number(n & 31n)] + text;
  return `lk-${text.match(/.{4}/g)!.join('-')}`;
}
function topicBytes(topic: string) {
  let n = [...topic.slice(3).replaceAll('-', '')].reduce((a, c) => (a << 5n) | BigInt(LETTERS.indexOf(c)), 0n);
  const out = new Uint8Array(TOPIC_BYTES);
  for (let i = TOPIC_BYTES - 1; i >= 0; i--, n >>= 8n) out[i] = Number(n & 255n);
  return out;
}
/** 80 random bits: too many names to guess. */
export const newTopic = () => nameTopic(crypto.getRandomValues(new Uint8Array(TOPIC_BYTES)));

// ───────────── the seal ─────────────

const { subtle } = globalThis.crypto;
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const POINT = 65;
const text = (s: string) => new TextEncoder().encode(s);
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A key for one entry: from the watcher's key and one made for this entry only. */
async function entryKey(mine: CryptoKey, theirs: CryptoKey, once: Uint8Array<ArrayBuffer>) {
  const shared = await subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256);
  const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: once, info: text('latchkey watchlist 1') };
  return subtle.deriveKey(how, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** The key never repeats, so the nonce can. Bound to the sender: a copied entry doesn't open. */
const box = (sender: string) => ({ name: 'AES-GCM', iv: new Uint8Array(12), additionalData: text(sender) });

export async function seal({ address, topic, on }: Entry, sender: string, watcherKey = LIST.key): Promise<Uint8Array> {
  const plain = new Uint8Array(2 + 32 + TOPIC_BYTES);
  const contract = StrKey.isValidContract(address);
  plain.set([Number(on), Number(contract)]);
  plain.set(contract ? StrKey.decodeContract(address) : StrKey.decodeEd25519PublicKey(address), 2);
  plain.set(topicBytes(topic), 34);
  const theirs = await subtle.importKey('raw', fromBase64(watcherKey), CURVE, false, []);
  const mine = await subtle.generateKey(CURVE, true, ['deriveBits']);
  const once = new Uint8Array(await subtle.exportKey('raw', mine.publicKey));
  const sealed = new Uint8Array(await subtle.encrypt(box(sender), await entryKey(mine.privateKey, theirs, once), plain));
  const out = new Uint8Array(POINT + sealed.length);
  out.set(once);
  out.set(sealed, POINT);
  return out;
}

/** Null for anything that was not sealed for this watcher by this sender. */
export async function unseal(sealed: Uint8Array, sender: string, watcherKey: CryptoKey): Promise<Entry | null> {
  try {
    const once = new Uint8Array(sealed.slice(0, POINT));
    const theirs = await subtle.importKey('raw', once, CURVE, false, []);
    const plain = new Uint8Array(await subtle.decrypt(box(sender), await entryKey(watcherKey, theirs, once), new Uint8Array(sealed.slice(POINT))));
    if (plain.length !== 34 + TOPIC_BYTES) return null;
    const id = plain.slice(2, 34);
    const address = plain[1] ? StrKey.encodeContract(id) : StrKey.encodeEd25519PublicKey(id);
    return { on: plain[0] === 1, address: Address.fromString(address).toString(), topic: nameTopic(plain.slice(34)) };
  } catch {
    return null;
  }
}

// ───────────── the transaction ─────────────

const PART = 64; // the most one data entry holds
const DATA = 'latchkey ';

/** Two pieces of data, and the smallest payment there is, so that it shows up on the list's account. */
export const entryOperations = (sealed: Uint8Array) => [
  ...Array.from({ length: Math.ceil(sealed.length / PART) }, (_, i) =>
    Operation.manageData({ name: `${DATA}${i + 1}`, value: sealed.slice(i * PART, (i + 1) * PART) }),
  ),
  Operation.payment({ destination: LIST.account, asset: Asset.native(), amount: '0.0000001' }),
];
export function sealedIn(tx: Transaction): Uint8Array {
  const parts = tx.operations.flatMap((op) => (op.type === 'manageData' && op.name.startsWith(DATA) && op.value ? [...op.value] : []));
  return Uint8Array.from(parts);
}

/** Puts an entry on the list. Returns its transaction. */
export async function putOnList(entry: Entry): Promise<string> {
  const sender = Keypair.random();
  await fund(sender.publicKey());
  const operations = entryOperations(await seal(entry, sender.publicKey()));
  const builder = new TransactionBuilder(await testnet.server.getAccount(sender.publicKey()), { fee: '10000', networkPassphrase: TESTNET.passphrase });
  for (const op of operations) builder.addOperation(op);
  const tx = builder.setTimeout(120).build();
  tx.sign(sender);
  return (await submit(testnet, tx.toXDR())).hash;
}

// ───────────── what this browser remembers ─────────────

/** `tx` is missing until the entry is on the ledger. */
export type Kept = Watch & { tx?: string };
const KEPT = 'latchkey.watches.v1';

const all = (): Record<string, Kept> => {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? '{}');
  } catch {
    return {};
  }
};
export const keptWatch = (address: string): Kept | null => all()[address] ?? null;
export const keepWatch = (w: Kept) => localStorage.setItem(KEPT, JSON.stringify({ ...all(), [w.address]: w }));
export function forgetWatch(address: string) {
  const { [address]: _, ...rest } = all();
  localStorage.setItem(KEPT, JSON.stringify(rest));
}

/** Testnet is wiped a few times a year, and the list goes with it. False only when we know it is gone. */
export async function stillListed(tx: string) {
  const r = await fetch(`${TESTNET.horizon}/transactions/${tx}`).catch(() => null);
  return r?.status !== 404;
}
