import { useId, useState } from 'react';
import { parseWholeNumber } from '../engine/validate-rule.ts';
import { type ClientSource, clientFromHeader, MAX_TRUSTED_PROXIES } from '../parser/forwarded-for.ts';
import { formatNoun } from './format.ts';

interface Props {
  /** The first X-Forwarded-For value in the file. */
  example: string;
  lines: number;
  current: ClientSource;
  onChoose: (source: ClientSource) => void;
}

/** Lets the user take the client address from X-Forwarded-For. The app never switches by itself. */
export function ClientChoice({ example, lines, current, onChoose }: Props) {
  const id = useId();
  const [kind, setKind] = useState(current.kind);
  const [proxies, setProxies] = useState(current.kind === 'forwarded-for' ? String(current.trustedProxies) : '1');
  const parsed = parseWholeNumber(proxies, 1, MAX_TRUSTED_PROXIES);
  const error = kind === 'forwarded-for' && 'error' in parsed ? parsed.error : null;
  const exampleClient = 'value' in parsed ? clientFromHeader(example, parsed.value) : null;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (kind === 'first-field') onChoose({ kind });
        else if ('value' in parsed) onChoose({ kind, trustedProxies: parsed.value });
        else document.getElementById(`${id}-proxies`)?.focus();
      }}
    >
      <fieldset>
        <legend>Client address</legend>
        <p className="help">
          {formatNoun(lines, 'line')} {lines === 1 ? 'ends' : 'end'} in a list of addresses, which looks like X-Forwarded-For. The first one is <code>{example}</code>
        </p>
        <label className="choice">
          <input type="radio" name="client-source" checked={kind === 'first-field'} onChange={() => setKind('first-field')} />
          The first field of the line
        </label>
        <label className="choice">
          <input type="radio" name="client-source" checked={kind === 'forwarded-for'} onChange={() => setKind('forwarded-for')} />
          X-Forwarded-For at the end of the line
        </label>
        {kind === 'forwarded-for' && (
          <div className="field">
            <label htmlFor={`${id}-proxies`}>Trusted proxies</label>
            <input
              id={`${id}-proxies`}
              inputMode="numeric"
              autoComplete="off"
              value={proxies}
              aria-invalid={error !== null}
              aria-describedby={`${id}-proxies-help`}
              onChange={(event) => setProxies(event.target.value)}
            />
            <p id={`${id}-proxies-help`} className={error ? 'help field-error' : 'help'}>
              {error
                ? `Error: ${error}`
                : `How many proxies of your own add an address. The client is that many places from the right: ${exampleClient ?? 'no address there'} in the example.`}
            </p>
            <p className="help">
              Anybody can send this header with invented addresses. Only the ones added by your own proxies, at the right
              end, can be trusted. A number that is too high picks an address the client can invent, and if clients can
              reach the server without your proxy, no part of the header can be trusted.
            </p>
          </div>
        )}
        <button type="submit" className="button secondary">
          Read again with this address
        </button>
      </fieldset>
    </form>
  );
}
