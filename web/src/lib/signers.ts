// Who else can sign for a wallet. An approval lets an app take one coin, up to a limit. A signer is
// another owner: with enough weight, one signature of it moves everything, and it never ends.
//
// Stellar keeps this on the account itself, so it is read, not searched for. Every signer has a
// weight, and the account says how much weight a payment takes and how much a change of its signers.
import { Keypair, Operation, SignerKey, StrKey, xdr } from '@stellar/stellar-sdk';
import type { Chain } from './soroban';

export type OtherSigner = {
  /** G… is a key, X… a secret, T… one transaction agreed in advance, P… one signed message. */
  key: string;
  weight: number;
  /** It needs nobody else to move every coin. */
  alone: boolean;
};
export type Signers = {
  /** Everyone but the wallet's own key, the strongest first. */
  others: OtherSigner[];
  /** The weight of the wallet's own key, and the weight a payment takes. */
  own: number;
  pay: number;
  /** Whether the wallet's own key is enough to pay, and to take other signers off. */
  ownPays: boolean;
  ownDecides: boolean;
  /** A service whose mark is on the account. Anyone can put it there, so it proves nothing. */
  mark?: string;
};

/**
 * Two services mark the accounts they guard with an address that spells their name. Nobody can have
 * the key to such an address, so it is not one more owner.
 */
const MARKS: Record<string, string> = {
  GA2T6GR7VXXXBETTERSAFETHANSORRYXXXPROTECTEDBYLOBSTRVAULT: 'LOBSTR Vault',
  GCVHEKSRASJBD6O2Z532LWH4N2ZLCBVDLLTLKSYCSMBLOYTNMEEGUARD: 'StellarGuard',
};

const accountKey = (address: string) =>
  xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() })).toXDR('base64');

/** What the account entry says, in the ledger's own words: weights and thresholds can be 0. */
export function weigh(thresholds: ArrayLike<number>, signers: { key: string; weight: number }[]): Signers {
  // A threshold of 0 still takes a signature, and the lightest one there is weighs 1.
  const [own, low, pay, change] = Array.from(thresholds, (v, i) => (i ? Math.max(1, v) : v));
  const others = signers
    .filter((s) => !MARKS[s.key])
    .map((s) => ({ ...s, alone: s.weight >= pay }))
    .sort((a, b) => b.weight - a.weight);
  const marked = signers.find((s) => MARKS[s.key]);
  return {
    others,
    own,
    pay,
    // `low` is what sending any transaction takes. The others can send theirs from an account of their own.
    ownPays: own >= Math.max(low, pay),
    ownDecides: own >= Math.max(low, pay, change),
    ...(marked && { mark: MARKS[marked.key] }),
  };
}

/** The signers of these accounts, and the ledger they were read at. An address that is not on the ledger is left out. */
export async function readSigners(chain: Chain, addresses: string[]): Promise<{ signers: Map<string, Signers>; ledger: number }> {
  const byKey = new Map(addresses.map((a) => [accountKey(a), a]));
  const keys = [...byKey.keys()];
  const signers = new Map<string, Signers>();
  let ledger = Infinity;
  for (let i = 0; i < keys.length; i += 200) {
    const r = await chain.call<{ entries?: { key: string; xdr: string }[]; latestLedger: number }>('getLedgerEntries', { keys: keys.slice(i, i + 200) });
    ledger = Math.min(ledger, r.latestLedger);
    for (const e of r.entries ?? []) {
      const data = xdr.LedgerEntryData.fromXDR(e.xdr, 'base64');
      if (data.type !== 'account') continue;
      const { thresholds, signers: list } = data.account;
      signers.set(byKey.get(e.key)!, weigh(thresholds.value, list.map((s) => ({ key: SignerKey.encodeSignerKey(s.key), weight: Number(s.weight) }))));
    }
  }
  return { signers, ledger };
}

/** The operation that gives this signer a weight. 0 takes it off the account. */
export function weightOf(key: string, weight: number) {
  const signer =
    key[0] === 'T' ? { preAuthTx: StrKey.decodePreAuthTx(key), weight }
    : key[0] === 'X' ? { sha256Hash: StrKey.decodeSha256Hash(key), weight }
    : key[0] === 'P' ? { ed25519SignedPayload: key, weight }
    : { ed25519PublicKey: key, weight };
  return Operation.setOptions({ signer } as Parameters<typeof Operation.setOptions>[0]);
}
