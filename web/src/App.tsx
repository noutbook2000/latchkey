import { useEffect, useState } from 'react';
import { Check } from './screens/Check';
import { Demo } from './screens/Demo';
import { Home } from './screens/Home';
import { Mine } from './screens/Mine';
import { Watch } from './screens/Watch';

const TITLES: Record<string, string> = {
  '': 'Latchkey: who still has a key to your wallet?',
  demo: 'Demo · Latchkey',
  check: 'Check a wallet · Latchkey',
  mine: 'Your keys · Latchkey',
  watch: 'Alerts · Latchkey',
};

export function App() {
  const [hash, setHash] = useState(location.hash);
  const [, page = '', arg = ''] = hash.split('/');
  useEffect(() => {
    const on = () => {
      setHash(location.hash);
      scrollTo(0, 0);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.title = TITLES[page] ?? TITLES[''];
  }, [page]);
  return (
    <>
      <nav className="top">
        <a href="#/" className="mark">
          Latchkey
        </a>
        <a href="#/check" aria-current={page === 'check' ? 'page' : undefined}>
          Check<span> a wallet</span>
        </a>
        <a href="#/mine" aria-current={page === 'mine' ? 'page' : undefined}>
          <span>Your </span>keys
        </a>
        <a href="#/demo" aria-current={page === 'demo' ? 'page' : undefined}>
          Demo
        </a>
      </nav>
      {page === 'demo' ? <Demo /> : page === 'mine' ? <Mine real={arg === 'mainnet'} /> : page === 'check' ? <Check address={arg} /> : page === 'watch' ? <Watch address={arg} /> : <Home />}
    </>
  );
}
