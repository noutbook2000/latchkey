// npm run watch:new. Starts an empty list: a testnet account to send entries to, and the key that
// opens them. The account's own key is thrown away here, so nobody can ever move or close it.
import fs from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { fund } from '../src/lib/latchkey';

const secret = '../.keys/watcher.jwk';
if (fs.existsSync(secret)) throw new Error(`${secret} is already there. A new list means everyone has to sign up again: move it away first.`);
const account = Keypair.random().publicKey();
await fund(account);
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
fs.mkdirSync('../.keys', { recursive: true, mode: 0o700 });
fs.writeFileSync(secret, JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey)), { mode: 0o600 });
const key = Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64');
fs.writeFileSync('../deployments/watchlist.json', `${JSON.stringify({ account, key }, null, 2)}\n`);
console.log(`The list is at ${account}. The watcher's key is in .keys/watcher.jwk: keep it out of git.`);
