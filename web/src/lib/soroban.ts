import {
  Account,
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';

// ───────────── ScVal helpers ─────────────

export const sv = {
  addr: (a: string) => Address.fromString(a).toScVal(),
  i128: (v: bigint) => nativeToScVal(v, { type: 'i128' }),
  u64: (v: bigint | number) => nativeToScVal(BigInt(v), { type: 'u64' }),
  u32: (v: number) => nativeToScVal(v, { type: 'u32' }),
  sym: (s: string) => xdr.ScVal.scvSymbol(s),
  vec: (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items),
  /** A contracttype struct: a map with symbol keys in sorted order. */
  struct: (fields: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
    ),
  /** SEP-40 Asset::Stellar(address) */
  stellarAsset: (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), Address.fromString(a).toScVal()]),
  /** SEP-40 Asset::Other(symbol) */
  otherAsset: (s: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(s)]),
};

// ───────────── reads ─────────────

/** A throwaway source account: simulation needs one but never checks it exists. */
const READER = new Account(Keypair.random().publicKey(), '0');

export class Chain {
  servers: rpc.Server[];
  private turn = 0;
  private restUntil = new Map<rpc.Server, number>();
  /** The ledger our last transaction went into. A server that is not there yet would show things as they were. */
  private atLeast = 0;
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(
    urls: string[],
    public passphrase: string,
    private maxParallel = 4,
  ) {
    this.servers = urls.map((u) => new rpc.Server(u));
  }

  get server() {
    return this.servers[0];
  }

  /** Public RPCs rate-limit bursts: keep only a few requests in flight. */
  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxParallel) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }

  /** Simulates a call and returns the decoded result. Throws ContractError only when the contract itself refused. */
  read<T = unknown>(contractId: string, method: string, args: xdr.ScVal[] = [], source?: string): Promise<T> {
    return this.slot(() => this.readNow<T>(contractId, method, args, source));
  }

  /** Any other RPC method, with the same care for the servers. */
  call<T>(method: string, params?: object): Promise<T> {
    return this.slot(() =>
      this.somewhere(async (server) => {
        const r = await fetch(server.serverURL.toString(), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(20_000),
        });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
        this.upToDate(j.result?.latestLedger);
        return j.result as T;
      }),
    );
  }

  private readNow<T>(contractId: string, method: string, args: xdr.ScVal[], source?: string): Promise<T> {
    return this.somewhere(async (server) => {
      const acct = source ? new Account(source, '0') : READER;
      const tx = new TransactionBuilder(acct, { fee: '100', networkPassphrase: this.passphrase })
        .addOperation(new Contract(contractId).call(method, ...args))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      this.upToDate(sim.latestLedger);
      if (rpc.Api.isSimulationError(sim)) throw new ContractError(sim.error);
      if (!sim.result) throw new Error('empty simulation result');
      return scValToNative(sim.result.retval) as T;
    });
  }

  wrote(ledger: number) {
    this.atLeast = Math.max(this.atLeast, ledger);
  }
  private upToDate(ledger?: number) {
    if (ledger !== undefined && ledger < this.atLeast) throw new Error('This server is behind.');
  }

  /** Servers in the order to ask them: they take turns, and one that turned us away rests a while. */
  private inTurn() {
    const at = this.turn++ % this.servers.length;
    const order = [...this.servers.slice(at), ...this.servers.slice(0, at)];
    const resting = (s: rpc.Server) => (this.restUntil.get(s) ?? 0) > Date.now();
    return [...order.filter((s) => !resting(s)), ...order.filter(resting)];
  }

  /**
   * Tries every server, up to three times round with a wait in between. A contract that says no is an
   * answer, so that one is not asked again.
   */
  async somewhere<T>(ask: (server: rpc.Server) => Promise<T>, order = () => this.inTurn()): Promise<T> {
    let last: unknown;
    for (let round = 0; round < 3; round++) {
      if (round) await new Promise((r) => setTimeout(r, 600 * round));
      for (const server of order()) {
        try {
          return await ask(server);
        } catch (e) {
          if (e instanceof ContractError || e instanceof CantPay) throw e;
          last = e;
          this.restUntil.set(server, Date.now() + 20_000);
        }
      }
    }
    throw last;
  }
}

export class ContractError extends Error {
  code?: number;
  constructor(raw: string) {
    const m = raw.match(/Error\(Contract, #(\d+)\)/);
    super(raw);
    this.code = m ? Number(m[1]) : undefined;
  }
}

/** The wallet itself can't send a transaction: it is not on the ledger, or has no XLM to spare for the fee. */
export class CantPay extends Error {
  constructor(readonly why: 'missing' | 'poor') {
    super(why === 'missing' ? 'This wallet is not on the ledger.' : 'This wallet has too little XLM.');
  }
}

/** One signature of the wallet's own key is not enough here. */
export class NeedsOthers extends Error {
  constructor() {
    super('This wallet needs more signatures than yours.');
  }
}

// ───────────── writes ─────────────

export type Signer = {
  address: string;
  sign: (txXdr: string, passphrase: string) => Promise<string>;
};

export type Sent = { hash: string; result: unknown };

/** The number of the last transaction this page got through, by wallet. A server that lags behind would give an older one. */
const lastSent = new Map<string, bigint>();
const numberKey = (chain: Chain, address: string) => `${chain.passphrase} ${address}`;

/** The wallet with the number its next transaction has to follow. */
async function sender(chain: Chain, server: rpc.Server, address: string) {
  const onLedger = await server.getAccount(address).catch((e) => {
    throw /not found/i.test(String((e as Error)?.message)) ? new CantPay('missing') : e;
  });
  const found = BigInt(onLedger.sequenceNumber());
  const sent = lastSent.get(numberKey(chain, address)) ?? 0n;
  return new Account(address, String(found > sent ? found : sent));
}

type ClassicOperation = ReturnType<typeof Operation.setOptions>;
/** A transaction with no contract in it. The network can't try it for nothing, so what it needs is checked before. */
export function prepareClassic(chain: Chain, from: string, operations: ClassicOperation[]): Promise<string> {
  return chain.somewhere(
    async (server) => {
      const tx = new TransactionBuilder(await sender(chain, server, from), { fee: '10000', networkPassphrase: chain.passphrase });
      for (const op of operations) tx.addOperation(op);
      return tx.setTimeout(120).build().toXDR();
    },
    () => chain.servers,
  );
}

/** Builds a call and lets the network run it once for nothing: the request a wallet would be asked to sign. */
export function prepare(chain: Chain, from: string, contractId: string, method: string, args: xdr.ScVal[]): Promise<string> {
  return chain.somewhere(
    async (server) => {
      const raw = new TransactionBuilder(await sender(chain, server, from), { fee: '10000', networkPassphrase: chain.passphrase })
        .addOperation(new Contract(contractId).call(method, ...args))
        .setTimeout(120)
        .build();
      try {
        return (await server.prepareTransaction(raw)).toXDR();
      } catch (e) {
        const said = String((e as Error)?.message ?? e);
        // The network running the call and getting a no is an answer. Not reaching the network isn't.
        throw /HostError/.test(said) ? new ContractError(said) : e;
      }
    },
    () => chain.servers, // always the same one first: they are not all at the same ledger
  );
}

export async function invoke(
  chain: Chain,
  signer: Signer,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Sent> {
  return submit(chain, await signer.sign(await prepare(chain, signer.address, contractId, method, args), chain.passphrase));
}

/** The name of the network's refusal, like txInsufficientBalance. */
function why(refusal: unknown): string {
  try {
    return JSON.stringify(refusal, (_, v) => (typeof v === 'bigint' ? String(v) : v)) ?? '';
  } catch {
    return '';
  }
}

/** Sends a signed transaction and waits until it is on the ledger. */
export async function submit(chain: Chain, signedXdr: string): Promise<Sent> {
  const signed = TransactionBuilder.fromXDR(signedXdr, chain.passphrase);
  // Sending the same transaction to a second server is safe: the ledger takes it once.
  const { server, sent } = await chain.somewhere(
    async (server) => ({ server, sent: await server.sendTransaction(signed) }),
    () => chain.servers,
  );
  if (sent.status === 'ERROR' && /insufficient_?balance/i.test(why(sent.errorResult))) throw new CantPay('poor');
  if (sent.status === 'ERROR' && /bad_?auth/i.test(why(sent.errorResult))) throw new NeedsOthers();
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`The network refused the transaction (${sent.status}). Try again in a few seconds.`);
  }
  const done = await server.pollTransaction(sent.hash, {
    attempts: 40,
    sleepStrategy: () => 1500,
  });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${sent.hash.slice(0, 8)}… failed on chain (${done.status}).`);
  }
  chain.wrote(done.ledger);
  if ('source' in signed) lastSent.set(numberKey(chain, signed.source), BigInt(signed.sequence));
  const ret = 'returnValue' in done && done.returnValue ? scValToNative(done.returnValue) : undefined;
  return { hash: sent.hash, result: ret };
}
