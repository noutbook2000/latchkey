// The check that stands between a rogue token and the visitor's signature.
//
// `close` calls `approve(owner, spender, 0, 0)` on every token in the list, `lower` calls one
// `approve`, and the wallet signs the whole tree of calls the simulation found. A rogue token can
// make that tree longer: its `approve` may ask for a transfer of the owner's other coins. So before
// the wallet sees the transaction, the tree must be exactly the list and nothing else.
//
// Taking another signer off the account is a plain operation with no contract in it, and has a check
// of its own at the end of this file.
import { Address, Keypair, Networks, scValToNative, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';

export type Permit = { token: string; spender: string };
/**
 * The most a wallet may be asked to pay the network, in stroops: 1 XLM. A real request costs under
 * 0.01. On testnet it is 100 XLM of play money: when testnet is full, storage there gets thousands of
 * times dearer within hours.
 */
const mostFee = (passphrase: string) => (passphrase === Networks.TESTNET ? 1_000_000_000n : 10_000_000n);

export class UnsafeRequest extends Error {
  constructor(what: string) {
    super(`Nothing was signed: ${what}`);
  }
}

type Call = { contract: string; fn: string; args: unknown[]; inner: Call[] };

const get = (o: unknown, name: string): unknown => {
  const v = (o as Record<string, unknown> | null)?.[name];
  return typeof v === 'function' ? (v as () => unknown).call(o) : v;
};

/** Reads one node of the tree. Anything that isn't a plain contract call is refused. */
function readCall(node: unknown): Call {
  const f = get(node, 'function');
  const c = get(f, 'contractFn') ?? get(f, 'value');
  const name = get(c, 'functionName');
  if (name === undefined) throw new UnsafeRequest('the request holds something other than a contract call.');
  return {
    contract: Address.fromScAddress(get(c, 'contractAddress') as never).toString(),
    fn: String(name),
    args: (get(c, 'args') as never[]).map((a) => scValToNative(a)),
    inner: ((get(node, 'subInvocations') as unknown[]) ?? []).map(readCall),
  };
}

function open(txXdr: string, passphrase: string) {
  const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
  if ('innerTransaction' in tx) throw new UnsafeRequest('the transaction is wrapped in another one.');
  if (BigInt(tx.fee) > mostFee(passphrase)) throw new UnsafeRequest('the network fee is far too high.');
  return tx;
}

/** Everything the owner would sign for in this transaction. */
export function readRequest(txXdr: string, passphrase: string): Call[] {
  const tx = open(txXdr, passphrase);
  if (tx.operations.length !== 1) throw new UnsafeRequest('the transaction does more than one thing.');
  const op = tx.operations[0];
  if (op.type !== 'invokeHostFunction') throw new UnsafeRequest('the transaction is not a contract call.');
  return (op.auth ?? []).map((a) => readCall(get(a, 'rootInvocation')));
}

/**
 * What came back from the wallet has to be the request that went in, signed for this network. Some
 * wallets sign for the network they are switched to, whatever the page asks for.
 */
export function assertSigned(askedXdr: string, signedXdr: string, passphrase: string, owner: string) {
  const [asked, signed] = [askedXdr, signedXdr].map((x) => TransactionBuilder.fromXDR(x, passphrase));
  const hash = asked.hash();
  if (!same(hash, signed.hash())) throw new UnsafeRequest('the wallet sent back a different transaction.');
  if (!signed.signatures.length) throw new UnsafeRequest('the wallet sent it back without a signature.');
  const key = Keypair.fromPublicKey(owner);
  const own = signed.signatures.filter((s) => same(bytes(get(s, 'hint')), key.signatureHint()));
  // A wallet with several signers may sign with another key: then the network is the one to judge.
  if (own.length && !own.some((s) => key.verify(hash, bytes(get(s, 'signature'))))) {
    throw new UnsafeRequest('the wallet signed for another network. Switch the network in the wallet and try again.');
  }
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
/** The SDK hands some byte strings over as they are and some inside an object. */
const bytes = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : bytes(get(v, 'value')));

/** The one call the owner would sign for. Throws when there is anything else. */
function onlyRoot(txXdr: string, passphrase: string, contract: string, owner: string, fn: string): Call {
  const roots = readRequest(txXdr, passphrase);
  if (roots.length !== 1) throw new UnsafeRequest(`it asks for ${roots.length} signatures instead of one.`);
  const [root] = roots;
  if (root.contract !== contract || root.fn !== fn || root.args[0] !== owner) {
    throw new UnsafeRequest('it calls something this page did not ask for.');
  }
  return root;
}

/** Throws unless the request is one `approve` of exactly this app, amount and end. */
export function assertOnlyApproves(txXdr: string, passphrase: string, owner: string, permit: Permit, amount: bigint, until: number) {
  const root = onlyRoot(txXdr, passphrase, permit.token, owner, 'approve');
  if (root.args[1] !== permit.spender || !isApprove(root, owner, amount, until)) {
    throw new UnsafeRequest('it is not the approval this page asked for.');
  }
}

const isApprove = (c: Call, owner: string, amount: bigint, until: number) =>
  c.fn === 'approve' && c.args.length === 4 && c.args[0] === owner && c.args[2] === amount && c.args[3] === until && c.inner.length === 0;

/** Throws unless the request is one `close` of exactly these permits. */
export function assertOnlyCloses(txXdr: string, passphrase: string, latchkey: string, owner: string, permits: Permit[]) {
  const root = onlyRoot(txXdr, passphrase, latchkey, owner, 'close');
  const allowed = new Set(permits.map((p) => `${p.token} ${p.spender}`));
  for (const c of root.inner) {
    if (!isApprove(c, owner, 0n, 0) || !allowed.has(`${c.contract} ${String(c.args[1])}`)) {
      throw new UnsafeRequest('one of the tokens asks for more than closing an approval.');
    }
  }
}

/** Throws unless the request is one `lower` of this permit to exactly this amount and end. */
export function assertOnlyLowers(txXdr: string, passphrase: string, latchkey: string, owner: string, permit: Permit, keep: bigint, until: number) {
  const root = onlyRoot(txXdr, passphrase, latchkey, owner, 'lower');
  const [c] = root.inner;
  const right = root.inner.length === 1 && c.contract === permit.token && c.args[1] === permit.spender && isApprove(c, owner, keep, until);
  if (!right) throw new UnsafeRequest('the token asks for more than a lower limit.');
}

// ───────────── signers of the account ─────────────

type Weight = { key: string; weight: number };

/** Reads a transaction that sets the weight of signers on the owner's account, and does nothing else at all. */
function readWeights(txXdr: string, passphrase: string, owner: string): Weight[] {
  const tx = open(txXdr, passphrase);
  if (tx.source !== owner) throw new UnsafeRequest('it is about another account.');
  return tx.operations.map((op) => {
    // The same operation can lock the owner out, or raise what a payment takes: only `signer` may be set.
    const set = Object.entries(op).filter(([, v]) => v !== undefined).map(([k]) => k).sort().join();
    if (op.type !== 'setOptions' || set !== 'signer,type') throw new UnsafeRequest('it does more than change a signer.');
    const s = op.signer as unknown as Record<string, unknown>;
    const key =
      s.ed25519PublicKey ? String(s.ed25519PublicKey)
      : s.preAuthTx ? StrKey.encodePreAuthTx(s.preAuthTx as never)
      : s.sha256Hash ? StrKey.encodeSha256Hash(s.sha256Hash as never)
      : String(s.ed25519SignedPayload);
    return { key, weight: Number(s.weight) };
  });
}

/** Throws unless the request takes exactly these signers off the owner's account. */
export function assertOnlyRemoves(txXdr: string, passphrase: string, owner: string, keys: string[]) {
  const asked = readWeights(txXdr, passphrase, owner);
  const right = keys.length > 0 && asked.length === keys.length && asked.every((a, i) => a.key === keys[i] && a.weight === 0);
  if (!right) throw new UnsafeRequest('it is not the removal this page asked for.');
}

/** Throws unless the request adds this one signer, on testnet. The site never adds one on mainnet. */
export function assertOnlyAddsOnTestnet(txXdr: string, passphrase: string, owner: string, key: string) {
  if (passphrase !== Networks.TESTNET) throw new UnsafeRequest('a signer is only ever added on testnet.');
  const [a, ...more] = readWeights(txXdr, passphrase, owner);
  if (more.length || a?.key !== key || a.weight !== 1) throw new UnsafeRequest('it is not the signer this page asked for.');
}
