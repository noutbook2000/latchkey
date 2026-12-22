import {
  Account,
  Address,
  Contract,
  Keypair,
  nativeToScVal,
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
      if (rpc.Api.isSimulationError(sim)) throw new ContractError(sim.error);
      if (!sim.result) throw new Error('empty simulation result');
      return scValToNative(sim.result.retval) as T;
    });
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
  private async somewhere<T>(ask: (server: rpc.Server) => Promise<T>): Promise<T> {
    let last: unknown;
    for (let round = 0; round < 3; round++) {
      if (round) await new Promise((r) => setTimeout(r, 600 * round));
      for (const server of this.inTurn()) {
        try {
          return await ask(server);
        } catch (e) {
          if (e instanceof ContractError) throw e;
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

// ───────────── writes ─────────────

export type Signer = {
  address: string;
  sign: (txXdr: string, passphrase: string) => Promise<string>;
};

export type Sent = { hash: string; result: unknown };

/** Builds a call and lets the network run it once for nothing: the request a wallet would be asked to sign. */
export async function prepare(chain: Chain, from: string, contractId: string, method: string, args: xdr.ScVal[]): Promise<string> {
  const server = chain.server;
  const account = await server.getAccount(from);
  const raw = new TransactionBuilder(account, { fee: '10000', networkPassphrase: chain.passphrase })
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

/** Sends a signed transaction and waits until it is on the ledger. */
export async function submit(chain: Chain, signedXdr: string): Promise<Sent> {
  const server = chain.server;
  const signed = TransactionBuilder.fromXDR(signedXdr, chain.passphrase);
  const sent = await server.sendTransaction(signed);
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
  const ret = 'returnValue' in done && done.returnValue ? scValToNative(done.returnValue) : undefined;
  return { hash: sent.hash, result: ret };
}
