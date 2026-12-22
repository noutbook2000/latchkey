// Copies the ledger entries that closing one wallet's approvals touches, from mainnet to a local
// file. Read-only. The file holds a stranger's public address, so it stays out of the repository.
//   node scripts/mainnet-copy.mjs <folder with @stellar/stellar-sdk> <approvals.json> <out file>
import fs from 'node:fs';
import { createRequire } from 'node:module';

const [sdkDir, listFile, outFile] = process.argv.slice(2);
const { xdr, Address, Asset, Keypair } = createRequire(`${sdkDir}/package.json`)('@stellar/stellar-sdk');
const RPC = 'https://mainnet.sorobanrpc.com';
const { live } = JSON.parse(fs.readFileSync(listFile, 'utf8'));

const rpc = async (method, params) => {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json();
  if (!j.result) throw new Error(JSON.stringify(j.error));
  return j.result;
};
const { temporary, persistent } = xdr.ContractDataDurability;
const sym = (s) => xdr.ScVal.scvSymbol(s);
const addr = (a) => new Address(a).toScVal();
const field = (k, v) => new xdr.ScMapEntry({ key: sym(k), val: v });
const data = (contract, key, durability) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability }),
  );
const allowance = (p) =>
  data(p.token, xdr.ScVal.scvVec([sym('Allowance'), xdr.ScVal.scvMap([field('from', addr(p.own)), field('spender', addr(p.sp))])]), temporary);
const account = (id) =>
  xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() }));
const instance = (c) =>
  data(c, typeof xdr.ScVal.scvLedgerKeyContractInstance === 'function' ? xdr.ScVal.scvLedgerKeyContractInstance() : xdr.ScVal.scvLedgerKeyContractInstance, persistent);

// The wallet with the most approvals still in the ledger, among classic assets.
const by = Map.groupBy(live.filter((p) => p.own[0] === 'G' && p.asset !== '?'), (p) => p.own);
const [owner, permits] = [...by].sort((a, b) => b[1].length - a[1].length)[0];

const keys = [account(owner), ...permits.map(allowance)];
for (const [token, asset] of new Map(permits.map((p) => [p.token, p.asset]))) {
  keys.push(instance(token));
  if (asset === 'native') continue;
  const found = await rpc('getLedgerEntries', { keys: [instance(token).toXDR('base64')] });
  const issuer = findIssuer(found.entries[0].xdr);
  keys.push(account(issuer));
  keys.push(xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
    accountId: Keypair.fromPublicKey(owner).xdrAccountId(),
    asset: new Asset(asset, issuer).toTrustLineXDRObject(),
  })));
}

/** The SAC keeps "CODE:ISSUER" as its token name in the contract instance. */
function findIssuer(b64) {
  const m = Buffer.from(b64, 'base64').toString('latin1').match(/:(G[A-Z2-7]{55})/);
  if (!m) throw new Error('no issuer in the token instance');
  return m[1];
}

const { latestLedger, entries } = await rpc('getLedgerEntries', { keys: keys.map((k) => k.toXDR('base64')) });
const hex = (b64) => Buffer.from(b64, 'base64').toString('hex');
const lines = [
  `ledger ${latestLedger} ${Math.floor(Date.now() / 1000)}`,
  `owner ${owner}`,
  ...permits.map((p) => `permit ${p.token} ${p.sp}`),
  ...entries.map((e) => `entry ${hex(e.key)} ${hex(e.xdr)} ${e.liveUntilLedgerSeq ?? 0}`),
];
fs.writeFileSync(outFile, lines.join('\n') + '\n');
console.log(`ledger ${latestLedger}: ${permits.length} approvals, ${entries.length} of ${keys.length} entries found`);
