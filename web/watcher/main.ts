// npm run watch -- [--for seconds] [--state file]
// Looks every 20 seconds. The key that opens the list comes from WATCHER_KEY, or from
// .keys/watcher.jwk, which npm run watch:new makes and git ignores.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { importKey, marker, NETWORKS, post, readList } from './network';
import { Watcher, type State } from './watcher';

const { values } = parseArgs({ options: { for: { type: 'string', default: '3300' }, state: { type: 'string' } } });
const end = Date.now() + Number(values.for) * 1_000;
const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${line}`);

const jwk = process.env.WATCHER_KEY || fs.readFileSync('../.keys/watcher.jwk', 'utf8');
const state: State = values.state && fs.existsSync(values.state) ? JSON.parse(fs.readFileSync(values.state, 'utf8')) : {};
const watcher = new Watcher({ networks: NETWORKS, list: readList(await importKey(jwk)), mark: await marker(jwk), post, log }, state);

log(`watching for ${values.for} s, ${Object.keys(state).length ? 'from where the last run stopped' : 'from 15 minutes ago'}`);
let rounds = 0;
let sent = 0;
do {
  const next = Date.now() + 20_000;
  sent += await watcher.pass();
  rounds++;
  if (values.state) fs.writeFileSync(values.state, JSON.stringify(watcher.state));
  if (rounds % 30 === 1) log(`round ${rounds}, ${watcher.watched.size} wallets watched, ${sent} sent so far`);
  await new Promise((r) => setTimeout(r, Math.max(0, Math.min(next, end) - Date.now())));
} while (Date.now() < end);
log(`done: ${rounds} rounds, ${sent} sent`);
