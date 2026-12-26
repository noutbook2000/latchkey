import onMainnet from '../../../deployments/mainnet.json';
import deployment from '../../../deployments/testnet.json';
import network from '../data/network.json';
import { Chain } from './soroban';

/** The testnet demo, as written by scripts/deploy-testnet.sh. */
export const TESTNET = {
  ...deployment,
  passphrase: 'Test SDF Network ; September 2015',
  rpc: 'https://soroban-testnet.stellar.org',
  friendbot: 'https://friendbot.stellar.org',
  horizon: 'https://horizon-testnet.stellar.org',
  explorer: 'https://stellar.expert/explorer/testnet',
};

/** Real coins. The site asks a wallet to sign two things here: an approval of zero, and taking a signer off. */
export const MAINNET = {
  passphrase: 'Public Global Stellar Network ; September 2015',
  /** Public RPCs that allow browser requests; tried in order. */
  rpcs: ['https://mainnet.sorobanrpc.com', 'https://rpc.lightsail.network/', 'https://soroban-rpc.mainnet.stellar.gateway.fm'],
  horizon: 'https://horizon.stellar.org',
  explorer: 'https://stellar.expert/explorer/public',
};

export type KnownApp = { spender: string; name?: string; open: number; usd: number; tokens: string[] };

/** Something to look at without an address of your own. A protocol's contract, not a person's wallet. */
export const EXAMPLE = { address: 'CAHCUKBPTW5DR5RNXOHCTJD5U76A6EEZXYZAQFRQEEQRXQ3CRUZ6Z3MO', name: 'BLNT V3 Backstop' };

export const SITE = 'https://latchkey-plum.vercel.app';
const REPO = 'https://github.com/noutbook2000/latchkey';
export const INSIDE = {
  code: REPO,
  threats: `${REPO}/blob/main/docs/threat-model.md`,
  contract: `${TESTNET.explorer}/contract/${TESTNET.latchkey}`,
};

/** What scripts/scan-network.mjs saw on mainnet. */
export const NETWORK = network as {
  asOf: string;
  days: number;
  open: number;
  wallets: number;
  usd: number;
  apps: KnownApp[];
};

/**
 * Apps with no published name, told by what their code does. The card one is the biggest on mainnet:
 * its factory CAYEDQP7… has the functions of the card contract Stripe runs on Base (create an issuer,
 * fixed destinations, spending limits, transfer to destination). Stripe does not list Stellar in its
 * docs, so this stays a guess and the site says so.
 */
export const LOOKS_LIKE: Record<string, { name: string; like: string; so: string; url: string }> = {
  CCZD3AOPOWAABLQCNAUXSDOBAQODUIUEGX36SGQPK6YQD3CQGTYVN6QT: {
    name: 'A payment card',
    like: 'Stripe’s card contracts',
    so: 'If you pay with a card from this wallet, the card stops when this key is gone.',
    url: 'https://docs.stripe.com/issuing/bridge-stablecoin-cards/contract-security',
  },
};

export const testnet = new Chain([TESTNET.rpc], TESTNET.passphrase);
export const mainnet = new Chain(MAINNET.rpcs, MAINNET.passphrase, 8);

/** Coins worth one dollar each, so amounts can be added up. By contract, so a look-alike never counts. */
export const DOLLARS = new Set([
  'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75', // USDC, Circle
  'CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2', // PYUSD, Paxos
  'CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF', // USDT0
]);

/** A ledger closes about every five seconds. */
export const LEDGER_SECONDS = 5;

export type Pair = { token: string; spender: string };
/** A network to look for approvals in, with the apps already known there. */
export type Place = {
  id: 'mainnet' | 'testnet';
  chain: Chain;
  /** The Latchkey contract, where there is one. Without it every key takes a signature of its own. */
  latchkey?: string;
  passphrase: string;
  horizon: string;
  explorer: string;
  known: Pair[];
  names: Map<string, string | undefined>;
};
export const ON_MAINNET: Place = {
  ...MAINNET,
  id: 'mainnet',
  latchkey: (onMainnet.latchkey as string | null) ?? undefined,
  chain: mainnet,
  known: NETWORK.apps.flatMap((a) => a.tokens.map((token) => ({ token, spender: a.spender }))),
  names: new Map(NETWORK.apps.map((a) => [a.spender, a.name ?? LOOKS_LIKE[a.spender]?.name])),
};
export const ON_TESTNET: Place = {
  ...TESTNET,
  id: 'testnet',
  chain: testnet,
  known: TESTNET.apps.map((a) => ({ token: TESTNET.token, spender: a.id })),
  names: new Map(TESTNET.apps.map((a) => [a.id, a.name])),
};
