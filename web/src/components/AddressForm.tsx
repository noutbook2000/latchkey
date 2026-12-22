import { useState, type FormEvent } from 'react';
import { parseAddress } from '../lib/approvals';
import { EXAMPLE } from '../lib/config';

/** Paste an address, go to its report or to its alerts. Only looks: nothing to connect or sign. */
export function AddressForm({ start = '', to = 'check' }: { start?: string; to?: 'check' | 'watch' }) {
  const [text, setText] = useState(start);
  const [wrong, setWrong] = useState(false);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const address = parseAddress(text);
    setWrong(!address);
    if (address) location.hash = `#/${to}/${address}`;
  };
  return (
    <form className="address" onSubmit={go}>
      <label htmlFor="address">Your Stellar address</label>
      <div>
        <input
          id="address"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setWrong(false);
          }}
          placeholder="Paste it here: G…"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={wrong}
          aria-describedby="address-note"
        />
        <button className="btn" type="submit">
          {to === 'check' ? 'Check' : 'Next'}
        </button>
        {to === 'check' && (
          <a className="btn plain" href={`#/check/${EXAMPLE.address}`}>
            See an example
          </a>
        )}
      </div>
      <p id="address-note" className={wrong ? 'wrong' : ''} role={wrong ? 'alert' : undefined}>
        {wrong ? 'That is not a Stellar address. It starts with G or C and has 56 characters.' : to === 'check' ? 'Only looks. Nothing to connect, nothing to sign.' : 'No email, no phone number, nothing to sign.'}
      </p>
    </form>
  );
}
