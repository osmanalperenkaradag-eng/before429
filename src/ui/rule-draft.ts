import type { Rule } from '../engine/limiters.ts';
import { parseWholeNumber } from '../engine/validate-rule.ts';

export type NumberField = 'limit' | 'windowSeconds' | 'capacity' | 'refillTokens' | 'refillSeconds' | 'rate' | 'burst';

/** What is typed in the form. It remembers the fields of every algorithm, so switching back loses nothing. */
export type RuleDraft = Record<NumberField, string> & {
  kind: Rule['kind'];
  per: 'second' | 'minute';
  nodelay: boolean;
};

export type DraftErrors = Partial<Record<NumberField, string>>;

/** 10r/s burst=20 nodelay is the example in nginx's own article about rate limiting. */
export const DEFAULT_DRAFT: RuleDraft = {
  kind: 'nginx',
  rate: '10',
  per: 'second',
  burst: '20',
  nodelay: true,
  limit: '100',
  windowSeconds: '60',
  capacity: '20',
  refillTokens: '10',
  refillSeconds: '1',
};

export function draftToRule(draft: RuleDraft): { rule: Rule; errors: DraftErrors } | { rule: null; errors: DraftErrors } {
  const errors: DraftErrors = {};
  const read = (field: NumberField) => {
    const parsed = parseWholeNumber(draft[field], field === 'burst' ? 0 : 1);
    if ('value' in parsed) return parsed.value;
    errors[field] = parsed.error;
    return NaN;
  };

  const rule = readRule(draft, read);
  return Object.keys(errors).length > 0 ? { rule: null, errors } : { rule, errors };
}

function readRule(draft: RuleDraft, read: (field: NumberField) => number): Rule {
  switch (draft.kind) {
    case 'nginx':
      return { kind: 'nginx', rate: read('rate'), per: draft.per, burst: read('burst'), nodelay: draft.nodelay };
    case 'token-bucket':
      return {
        kind: 'token-bucket',
        capacity: read('capacity'),
        refillTokens: read('refillTokens'),
        refillSeconds: read('refillSeconds'),
      };
    case 'fixed-window':
    case 'sliding-window':
      return { kind: draft.kind, limit: read('limit'), windowSeconds: read('windowSeconds') };
  }
}
