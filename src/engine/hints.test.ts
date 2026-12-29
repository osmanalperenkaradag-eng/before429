import { expect, test } from 'vitest';
import { hintsFor, proxyHint } from './hints.ts';

const client = { name: 'x', requests: 100, errors4xx: 0, userAgents: ['Mozilla/5.0 (Windows NT 10.0) Firefox/140.0'] };

test('an ordinary browser gives no hint', () => {
  expect(hintsFor(client)).toEqual([]);
});

test('a user agent that names a bot is quoted, not believed', () => {
  const [hint] = hintsFor({ ...client, userAgents: ['ExampleBot/1.0 (+https://example.com/bot)'] });
  expect(hint).toBe('Calls itself “ExampleBot/1.0 (+https://example.com/bot)”. Anyone can send this text.');
});

test.each(['curl/8.5.0', 'python-requests/2.32', 'Go-http-client/2.0'])('%s may be a script', (userAgent) => {
  expect(hintsFor({ ...client, userAgents: [userAgent] })[0]).toContain('may be a script');
});

test('a long user agent is shortened', () => {
  const [hint] = hintsFor({ ...client, userAgents: [`bot ${'x'.repeat(500)}`] });
  expect(hint.length).toBeLessThan(150);
});

test('10 user agents may mean a shared address, 9 give no hint', () => {
  const agents = (n: number) => Array.from({ length: n }, (_, i) => `Mozilla/5.0 (${i})`);
  expect(hintsFor({ ...client, userAgents: agents(10) })[0]).toContain('may be several people behind one address');
  expect(hintsFor({ ...client, userAgents: agents(9) })).toEqual([]);
});

test('many failed requests need at least 20 requests and half of them 4xx', () => {
  expect(hintsFor({ ...client, requests: 20, errors4xx: 10 })[0]).toContain('10 of 20 requests were answered 4xx');
  expect(hintsFor({ ...client, requests: 20, errors4xx: 9 })).toEqual([]);
  expect(hintsFor({ ...client, requests: 19, errors4xx: 19 })).toEqual([]);
});

test('a CUBOT phone is not a bot', () => {
  expect(hintsFor({ ...client, userAgents: ['Mozilla/5.0 (Linux; Android 13; CUBOT P80)'] })).toEqual([]);
});

test('one client with more than half of at least 100 requests may be a proxy', () => {
  const clients = (...counts: number[]) => counts.map((requests, i) => ({ ...client, name: `10.0.0.${i}`, requests }));
  expect(proxyHint(clients(30, 51, 19))).toBe(
    '51 of 100 requests come from 10.0.0.1. That may be a proxy or load balancer, or just one busy client.',
  );
  expect(proxyHint(clients(50, 50))).toBeNull();
  expect(proxyHint(clients(99))).toBeNull();
  expect(proxyHint([])).toBeNull();
});
