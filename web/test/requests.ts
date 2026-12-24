// Requests a wallet could be asked to sign, honest and rogue, for the unit tests.
import { Account, Address, Keypair, nativeToScVal, Networks, Operation, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { sv } from '../src/lib/soroban';

export const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
export const LATCHKEY = contract(1);
export const USDC = contract(2);
export const ROGUE = contract(3);
export const APP = contract(4);
export const ownerKey = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9));
export const owner = ownerKey.publicKey();
export const thief = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 8)).publicKey();
export const permits = [
  { token: USDC, spender: APP },
  { token: ROGUE, spender: APP },
];

/** One call in the tree the owner signs. */
export type Node = { c: string; fn: string; args: xdr.ScVal[]; inner?: Node[] };
const call = (n: Node) =>
  new xdr.InvokeContractArgs({ contractAddress: new Address(n.c).toScAddress(), functionName: n.fn, args: n.args });
const tree = (n: Node): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call(n)),
    subInvocations: (n.inner ?? []).map(tree),
  });

export const approve = (token: string, amount = 0n, until = 0, spender = APP, inner: Node[] = []): Node => ({
  c: token,
  fn: 'approve',
  args: [sv.addr(owner), sv.addr(spender), sv.i128(amount), sv.u32(until)],
  inner,
});
export const steal: Node = { c: USDC, fn: 'transfer', args: [sv.addr(owner), sv.addr(thief), sv.i128(500n)] };
export const close = (inner: Node[], c = LATCHKEY, fn = 'close'): Node => ({ c, fn, args: [sv.addr(owner), nativeToScVal([])], inner });

/** What a wallet would be asked to sign, for these calls. */
export const request = (...roots: Node[]) => requestFor('100', ...roots);
export function requestFor(fee: string, ...roots: Node[]) {
  const auth = roots.map(
    (r) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: tree(r),
      }),
  );
  const op = Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call(roots[0] ?? close([]))), auth });
  return new TransactionBuilder(new Account(owner, '1'), { fee, networkPassphrase: Networks.TESTNET })
    .addOperation(op)
    .setTimeout(30)
    .build()
    .toXDR();
}
