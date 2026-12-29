import { expect, test } from 'vitest';
import { clientFromHeader, isAddressList } from './forwarded-for.ts';

test.each([
  // The address on the left may have been invented by the client.
  ['9.9.9.9, 203.0.113.5', 1, '203.0.113.5'],
  ['9.9.9.9, 203.0.113.5, 10.0.0.2', 2, '203.0.113.5'],
  ['203.0.113.5', 1, '203.0.113.5'],
  ['2001:db8::1,10.0.0.2', 2, '2001:db8::1'],
  ['203.0.113.5:4711', 1, '203.0.113.5'],
  ['[2001:db8::1]:4711', 1, '2001:db8::1'],
])('%s with %i trusted proxies gives %s', (header, trustedProxies, client) => {
  expect(clientFromHeader(header, trustedProxies)).toBe(client);
});

test.each([
  ['fewer addresses than proxies', '203.0.113.5', 2],
  ['no header', '-', 1],
  ['empty', '', 1],
  ['text instead of an address', '203.0.113.5, unknown', 1],
  ['an impossible address', '999.0.113.5', 1],
])('no client: %s', (_name, header, trustedProxies) => {
  expect(clientFromHeader(header, trustedProxies)).toBeNull();
});

test('only a list of nothing but addresses looks like X-Forwarded-For', () => {
  expect(isAddressList('203.0.113.5')).toBe(true);
  expect(isAddressList('203.0.113.5, 2001:db8::1')).toBe(true);
  expect(isAddressList('unknown, 203.0.113.5')).toBe(false);
  for (const text of ['-', '', '1.2', 'cafe', '12:30', 'curl/8', '1.2.3.4.5']) expect(isAddressList(text)).toBe(false);
});
