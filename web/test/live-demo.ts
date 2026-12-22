// npm run test:demo. Walks the site's own demo code on testnet, start to finish.
import assert from 'node:assert/strict';
import { APPS, DemoRun, TAKEN } from '../src/lib/demo';

const t0 = Date.now();
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);

const run = await DemoRun.start();
const before = await run.balance();
say(`a new wallet with ${before} XLM`);
for (const i of APPS.keys()) say(`${APPS[i].name} approved, tx ${(await run.approve(i)).hash}`);
const holding = await run.balance();
say(`a stranger makes ${APPS[0].name} take ${TAKEN} XLM, tx ${(await run.take(0)).hash}`);
assert.equal(Math.round((holding - (await run.balance())) * 1e7) / 1e7, TAKEN);
say(`all closed with one signature, tx ${(await run.closeAll()).hash}`);
assert.equal(await run.isRefused(0), true);
say('the next attempt is refused');
