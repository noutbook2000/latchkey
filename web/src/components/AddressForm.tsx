import { useState, type FormEvent } from 'react';
import { parseAddress } from '../lib/approvals';
import { EXAMPLE } from '../lib/config';

/** Paste a mainnet address, go to its report. Only looks: nothing to connect or sign. */
export function AddressForm({ start = '' }: { start?: string }) {
  const [text, setText] = useState(start);
  const [wrong, setWrong] = useState(false);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const address = parseAddress(text);
    setWrong(!address);
    if (address) location.hash = `#/check/${address}`;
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
          Check
        </button>
        <a className="btn plain" href={`#/check/${EXAMPLE.address}`}>
          See an example
        </a>
      </div>
      <p id="address-note" className={wrong ? 'wrong' : ''} role={wrong ? 'alert' : undefined}>
        {wrong ? 'That is not a Stellar address. It starts with G or C and has 56 characters.' : 'Only looks. Nothing to connect, nothing to sign.'}
      </p>
    </form>
  );
}
