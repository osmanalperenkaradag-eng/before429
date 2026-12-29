import { useId } from 'react';
import type { Rule } from '../engine/limiters.ts';
import type { DraftErrors, NumberField, RuleDraft } from './rule-draft.ts';

const ALGORITHMS: Record<Rule['kind'], { name: string; help: string }> = {
  nginx: { name: 'nginx limit_req', help: 'Follows the steps in nginx’s source code.' },
  'fixed-window': {
    name: 'Fixed window',
    help: 'Counts requests per window. Windows start at multiples of their length since 1970, UTC.',
  },
  'sliding-window': { name: 'Sliding window', help: 'Counts the accepted requests in the window that ends now.' },
  'token-bucket': { name: 'Token bucket', help: 'Starts full. Each request takes one token.' },
};

interface Props {
  title: string;
  draft: RuleDraft;
  errors: DraftErrors;
  onChange: (draft: RuleDraft) => void;
}

export function RuleForm({ title, draft, errors, onChange }: Props) {
  const id = useId();

  const numberInput = (field: NumberField, label: string, help: string) => (
    <div className="field">
      <label htmlFor={`${id}-${field}`}>{label}</label>
      <input
        id={`${id}-${field}`}
        inputMode="numeric"
        autoComplete="off"
        value={draft[field]}
        aria-invalid={errors[field] !== undefined}
        aria-describedby={`${id}-${field}-help`}
        onChange={(event) => onChange({ ...draft, [field]: event.target.value })}
      />
      <p id={`${id}-${field}-help`} className={errors[field] ? 'help field-error' : 'help'}>
        {errors[field] ? `Error: ${errors[field]}` : help}
      </p>
    </div>
  );

  return (
    <fieldset>
      <legend>{title}</legend>
      <div className="field">
        <label htmlFor={`${id}-kind`}>Algorithm</label>
        <select
          id={`${id}-kind`}
          value={draft.kind}
          aria-describedby={`${id}-kind-help`}
          onChange={(event) => onChange({ ...draft, kind: event.target.value as Rule['kind'] })}
        >
          {Object.entries(ALGORITHMS).map(([kind, { name }]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
        <p id={`${id}-kind-help`} className="help">
          {ALGORITHMS[draft.kind].help}
        </p>
      </div>

      {(draft.kind === 'fixed-window' || draft.kind === 'sliding-window') && (
        <>
          {numberInput('limit', 'Limit (requests)', 'Requests allowed per window.')}
          {numberInput('windowSeconds', 'Window (seconds)', 'Length of the window.')}
        </>
      )}

      {draft.kind === 'token-bucket' && (
        <>
          {numberInput('capacity', 'Capacity (tokens)', 'The most requests that can pass at once.')}
          {numberInput('refillTokens', 'Refill (tokens)', 'Tokens added per period.')}
          {numberInput('refillSeconds', 'Refill period (seconds)', 'Tokens arrive evenly over this time.')}
        </>
      )}

      {draft.kind === 'nginx' && (
        <>
          {numberInput('rate', 'Rate (requests)', 'nginx spaces these evenly: 10 per second is one every 100 ms.')}
          <div className="field">
            <label htmlFor={`${id}-per`}>Rate is per</label>
            <select
              id={`${id}-per`}
              value={draft.per}
              onChange={(event) => onChange({ ...draft, per: event.target.value as RuleDraft['per'] })}
            >
              <option value="second">second (r/s)</option>
              <option value="minute">minute (r/m)</option>
            </select>
          </div>
          {numberInput('burst', 'Burst (requests)', 'How far a client may run ahead of the rate. 0 for none.')}
          <label className="choice">
            <input
              type="checkbox"
              checked={draft.nodelay}
              onChange={(event) => onChange({ ...draft, nodelay: event.target.checked })}
            />
            nodelay: serve burst requests at once instead of holding them back
          </label>
        </>
      )}
    </fieldset>
  );
}
