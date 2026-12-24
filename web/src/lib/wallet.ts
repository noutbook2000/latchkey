// Ways to sign: a wallet the visitor already has (Varial through its own API; xBull, Albedo, Hana,
// Rabet and LOBSTR through Stellar Wallets Kit modules), or, on testnet only, a throwaway test wallet
// kept in this browser (nothing to install, funded by Friendbot, signs without prompts).
import { Keypair, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { getAddress, getNetworkDetails, isAllowed, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import type { ModuleInterface } from '@creit.tech/stellar-wallets-kit/types';
import type { Signer } from './soroban';
import { ON_TESTNET, type Place } from './config';
import { fund } from './latchkey';

export type WalletId = 'varial' | 'xbull' | 'albedo' | 'hana' | 'rabet' | 'lobstr';
export type Wallet = Signer & { kind: 'test' | WalletId; name: string };
export type WalletOption = {
  id: WalletId;
  name: string;
  url: string;
  /** Works in its own window, so there is nothing to install. */
  web: boolean;
  /** Can't be told which network to sign for: it always signs for mainnet. */
  mainnetOnly?: boolean;
};

export const WALLETS: WalletOption[] = [
  { id: 'varial', name: 'Varial', url: 'https://varialwallet.com', web: false }, // called Freighter until 2026
  { id: 'xbull', name: 'xBull', url: 'https://xbull.app', web: true },
  { id: 'albedo', name: 'Albedo', url: 'https://albedo.link', web: true },
  { id: 'hana', name: 'Hana', url: 'https://hanawallet.io', web: false },
  { id: 'rabet', name: 'Rabet', url: 'https://rabet.io', web: false },
  { id: 'lobstr', name: 'LOBSTR', url: 'https://lobstr.co', web: false, mainnetOnly: true },
];
export const walletsOn = (place: Place) => WALLETS.filter((w) => !w.mainnetOnly || place.id === 'mainnet');

const KEY = 'latchkey.testnet.wallet.v1';
// Kept apart by network: a wallet connected for practice must not turn up next to real coins.
const slot = (what: string, place: Place) => `latchkey.wallet.${what}.v1${place.id === 'mainnet' ? '.mainnet' : ''}`;

/** Which wallet the site uses next time; a kit wallet's address is kept too (they share it only when asked). */
function remember(place: Place, choice: 'test' | WalletId, address?: string) {
  localStorage.setItem(slot('choice', place), choice);
  if (address) localStorage.setItem(slot('address', place), address);
  else localStorage.removeItem(slot('address', place));
}

const WAIT_MS = 2500;
/** Extensions answer by message; when one isn't installed some calls never answer. */
const soon = <T,>(p: Promise<T>, fallback: T) =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), WAIT_MS))]);

// ───────────── the test wallet ─────────────

function fromKeypair(kp: Keypair): Wallet {
  return {
    kind: 'test',
    name: 'Test wallet',
    address: kp.publicKey(),
    sign: async (txXdr, passphrase) => {
      const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

/** The test wallet saved in this browser, if any. Testnet only. */
function savedTestWallet(): Wallet | null {
  try {
    const s = localStorage.getItem(KEY);
    return s ? fromKeypair(Keypair.fromSecret(s)) : null;
  } catch {
    return null;
  }
}

export const isMyTestWallet = (address: string) => savedTestWallet()?.address === address;

async function createTestWallet(): Promise<Wallet> {
  const kp = Keypair.random();
  await fund(kp.publicKey());
  localStorage.setItem(KEY, kp.secret());
  return fromKeypair(kp);
}

/** Uses the test wallet of this browser, or makes one. */
export async function pickTestWallet(): Promise<Wallet> {
  const w = savedTestWallet() ?? (await createTestWallet());
  remember(ON_TESTNET, 'test');
  return w;
}

// ───────────── Varial ─────────────

function varialWallet(address: string): Wallet {
  return {
    kind: 'varial',
    name: 'Varial',
    address,
    sign: async (txXdr, passphrase) => {
      const r = await signTransaction(txXdr, { networkPassphrase: passphrase, address });
      if (r.error) throw new Error(String(r.error.message ?? r.error));
      return r.signedTxXdr;
    },
  };
}

async function varialIsOn(place: Place) {
  const net = await soon(getNetworkDetails(), null);
  if (!net || net.networkPassphrase !== place.passphrase) {
    throw new Error(`Varial is on another network. Switch it to ${place.id === 'mainnet' ? 'Mainnet' : 'Testnet'}, then connect again.`);
  }
}

async function connectVarial(place: Place): Promise<Wallet> {
  const c = await soon(isConnected(), { isConnected: false });
  if (!c.isConnected) throw new WalletMissing(option('varial'));
  const acc = await requestAccess();
  if (acc.error || !acc.address) throw new Error(acc.error ? String(acc.error.message ?? acc.error) : 'Varial did not share an address.');
  await varialIsOn(place);
  return varialWallet(acc.address);
}

/** Varial can tell, without a prompt, whether this site may still read the address. */
async function resumeVarial(place: Place): Promise<Wallet | null> {
  try {
    if (!(await soon(isConnected(), { isConnected: false })).isConnected) return null;
    if (!(await soon(isAllowed(), { isAllowed: false })).isAllowed) return null;
    const a = await soon(getAddress(), { address: '' });
    if (!a.address) return null;
    await varialIsOn(place);
    return varialWallet(a.address);
  } catch {
    return null;
  }
}

// ───────────── the other wallets, through Stellar Wallets Kit ─────────────

type KitId = Exclude<WalletId, 'varial'>;

// One module per wallet, loaded the first time it is needed, so the page carries none of them.
const MODULES: Record<KitId, () => Promise<ModuleInterface>> = {
  xbull: () => import('@creit.tech/stellar-wallets-kit/modules/xbull').then((m) => new m.xBullModule()),
  albedo: () => import('@creit.tech/stellar-wallets-kit/modules/albedo').then((m) => new m.AlbedoModule()),
  hana: () => import('@creit.tech/stellar-wallets-kit/modules/hana').then((m) => new m.HanaModule()),
  rabet: () => import('@creit.tech/stellar-wallets-kit/modules/rabet').then((m) => new m.RabetModule()),
  lobstr: () => import('@creit.tech/stellar-wallets-kit/modules/lobstr').then((m) => new m.LobstrModule()),
};
const loaded = new Map<KitId, Promise<ModuleInterface>>();

function kit(id: KitId) {
  let m = loaded.get(id);
  if (!m) {
    m = MODULES[id]();
    loaded.set(id, m);
    m.catch(() => loaded.delete(id)); // a failed download is tried again next time
  }
  return m;
}

/** The kit passes on what the wallet threw, often a plain { code, message }: make it an Error. */
const asError = (e: unknown) => (e instanceof Error ? e : new Error(String((e as { message?: unknown })?.message ?? e)));

/**
 * xBull and Albedo work in a window of their own, and they wait for ever when the browser blocks
 * that window (Albedo also when the visitor closes it). Watch the window they open, so the page
 * can say what happened instead of waiting for ever.
 */
async function watchWindow<T>(work: () => Promise<T>): Promise<T> {
  const open = window.open;
  let opened = false;
  let popup: Window | null = null;
  window.open = (...args: Parameters<typeof open>) => {
    opened = true;
    popup = open.apply(window, args);
    return popup;
  };
  let timer = 0;
  const watch = new Promise<never>((_, fail) => {
    let shutAt = 0;
    timer = window.setInterval(() => {
      if (!opened) return;
      if (!popup) return fail(new Error('Pop-up blocked: the browser did not open the wallet’s window.'));
      if (!popup.closed) return;
      // the wallets close their own window once they have answered: give that answer a moment to land
      shutAt ||= Date.now();
      if (Date.now() - shutAt > 1500) fail(new Error('The wallet’s window was closed before it answered.'));
    }, 300);
  });
  try {
    return await Promise.race([work(), watch]);
  } finally {
    clearInterval(timer);
    window.open = open;
  }
}

/** Asks a kit wallet for something, watching its window when it has one. */
async function ask<T>(o: WalletOption, work: () => Promise<T>): Promise<T> {
  try {
    return await (o.web ? watchWindow(work) : work());
  } catch (e) {
    throw asError(e);
  }
}

function kitWallet(o: WalletOption & { id: KitId }, address: string): Wallet {
  return {
    kind: o.id,
    name: o.name,
    address,
    sign: async (txXdr, passphrase) => {
      const m = await kit(o.id);
      const r = await ask(o, () => m.signTransaction(txXdr, { networkPassphrase: passphrase, address }));
      if (!r?.signedTxXdr) throw new Error(`${o.name} sent back no signed transaction.`);
      return r.signedTxXdr;
    },
  };
}

async function connectKit(o: WalletOption & { id: KitId }): Promise<Wallet> {
  const m = await kit(o.id);
  if (!(await soon(m.isAvailable(), false))) throw new WalletMissing(o);
  const { address } = await ask(o, () => m.getAddress());
  if (!StrKey.isValidEd25519PublicKey(address ?? '')) throw new Error(`${o.name} did not share an address.`);
  return kitWallet(o, address);
}

// ───────────── one way in for the page ─────────────

const option = (id: WalletId) => WALLETS.find((w) => w.id === id)!;
const isKit = (o: WalletOption): o is WalletOption & { id: KitId } => o.id !== 'varial';

/**
 * Whether a wallet is here to use: an extension in this browser, or a web wallet (always). Asking
 * also loads its module, so a web wallet's window can open straight from the click that picks it
 * (browsers block windows opened long after a click).
 */
export async function installed(id: WalletId): Promise<boolean> {
  const o = option(id);
  if (!isKit(o)) return (await soon(isConnected(), { isConnected: false })).isConnected;
  const m = kit(o.id);
  if (o.web) return true;
  return soon(
    m.then((x) => x.isAvailable()),
    false,
  );
}

/** Asks the wallet for its address (it shows its own prompt) and remembers the choice. */
export async function connectWallet(id: WalletId, place = ON_TESTNET): Promise<Wallet> {
  const o = option(id);
  const w = isKit(o) ? await connectKit(o) : await connectVarial(place);
  remember(place, id, isKit(o) ? w.address : undefined);
  return w;
}

/** Reconnects without a prompt to the wallet this site used last, if it is still there. */
export async function resumeWallet(place = ON_TESTNET): Promise<Wallet | null> {
  const choice = localStorage.getItem(slot('choice', place));
  if (choice === 'test') return place.id === 'testnet' ? savedTestWallet() : null;
  const o = walletsOn(place).find((w) => w.id === choice);
  if (!o) return null;
  if (!isKit(o)) return resumeVarial(place);
  // the kit wallets only share an address when asked, so the page keeps the one they gave
  const address = localStorage.getItem(slot('address', place)) ?? '';
  if (!StrKey.isValidEd25519PublicKey(address)) return null;
  if (!(await installed(o.id))) return null;
  return kitWallet(o, address);
}

/** Forgets which wallet this site uses. The test wallet stays in this browser for next time. */
export function disconnect(place = ON_TESTNET) {
  localStorage.removeItem(slot('choice', place));
  localStorage.removeItem(slot('address', place));
}

export class WalletMissing extends Error {
  constructor(readonly wallet: WalletOption) {
    super(`${wallet.name} is not in this browser.`);
  }
}
