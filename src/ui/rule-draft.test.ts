import { expect, test } from 'vitest';
import { DEFAULT_DRAFT, draftToRule } from './rule-draft.ts';

test('the starting draft is the example from the nginx article', () => {
  expect(draftToRule(DEFAULT_DRAFT)).toEqual({
    rule: { kind: 'nginx', rate: 10, per: 'second', burst: 20, nodelay: true },
    errors: {},
  });
});

test('errors are given per field, and only for the chosen algorithm', () => {
  const draft = { ...DEFAULT_DRAFT, rate: '0', burst: '', limit: 'x' };
  expect(draftToRule(draft)).toEqual({
    rule: null,
    errors: {
      rate: 'Enter a whole number from 1 to 1,000,000.',
      burst: 'Enter a whole number from 0 to 1,000,000.',
    },
  });
});

test('builds each kind of rule', () => {
  const numbers = { ...DEFAULT_DRAFT, limit: '5', windowSeconds: '30', capacity: '7', refillTokens: '2', refillSeconds: '3' };
  expect(draftToRule({ ...numbers, kind: 'fixed-window' }).rule).toEqual({ kind: 'fixed-window', limit: 5, windowSeconds: 30 });
  expect(draftToRule({ ...numbers, kind: 'sliding-window' }).rule).toEqual({ kind: 'sliding-window', limit: 5, windowSeconds: 30 });
  expect(draftToRule({ ...numbers, kind: 'token-bucket' }).rule).toEqual({
    kind: 'token-bucket',
    capacity: 7,
    refillTokens: 2,
    refillSeconds: 3,
  });
});
