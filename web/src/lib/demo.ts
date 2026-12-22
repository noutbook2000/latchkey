// The live demo on testnet: a throwaway wallet, three apps that get an approval, and a stranger who
// makes one of them use it. Every step is a real transaction. Testnet only, the coins are play money.
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET, testnet } from './config';
import { closeKeys, fund, giveKey } from './latchkey';
import { ContractError, invoke, sv, type Signer } from './soroban';

export const APPS = TESTNET.apps;
export const APPROVED = 5_000;
export const TAKEN = 1_000;
/** Stellar's own asset contract answers with this code when an app wants more than it may take. */
const NO_ALLOWANCE = 9;
const UNIT = 10_000_000n;
const units = (xlm: number) => BigInt(xlm) * UNIT;
const xlm = (v: bigint) => Number(v) / Number(UNIT);

const signer = (kp: Keypair): Signer => ({
  address: kp.publicKey(),
  sign: async (txXdr, passphrase) => {
    const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
    tx.sign(kp);
    return tx.toXDR();
  },
});

async function newWallet(): Promise<Signer> {
  const kp = Keypair.random();
  await fund(kp.publicKey());
  return signer(kp);
}

/** One run of the demo. The keys live in this object only and are gone when the page closes. */
export class DemoRun {
  private constructor(
    readonly owner: Signer,
    private readonly stranger: Signer,
  ) {}

  static async start() {
    return new DemoRun(...(await Promise.all([newWallet(), newWallet()])));
  }

  async balance() {
    return xlm(await testnet.read<bigint>(TESTNET.token, 'balance', [sv.addr(this.owner.address)]));
  }

  /** The owner lets app `i` take up to 5,000 XLM for the next 24 hours. */
  approve(i: number) {
    return giveKey(this.owner, APPS[i].id, units(APPROVED));
  }

  /** The stranger triggers the app. The owner's key is not used here at all. */
  take(i: number) {
    return invoke(testnet, this.stranger, APPS[i].id, 'take', [sv.addr(this.owner.address), sv.i128(units(TAKEN))]);
  }

  /** Tries again after closing. True only when the token itself says this app has no approval left. */
  async isRefused(i: number) {
    try {
      await this.take(i);
      return false;
    } catch (e) {
      if (e instanceof ContractError && e.code === NO_ALLOWANCE) return true;
      throw e;
    }
  }

  /** Closes all three with one signature, once the request has been checked. */
  async closeAll() {
    const sent = await closeKeys(this.owner, APPS.map((a) => ({ token: TESTNET.token, spender: a.id })));
    if (sent.left.length > 0) throw new Error('Not every approval was closed. Run it again.');
    return sent;
  }
}
