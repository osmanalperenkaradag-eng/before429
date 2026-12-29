import { readAddress } from './address.ts';

/**
 * X-Forwarded-For is a list: every proxy adds, at the right end, the address it was called from.
 * Anybody can send the header with a made-up start, so only the right end can be trusted,
 * and only as many places as there are proxies of your own.
 */

/** Where the client address comes from. The first field is the default. */
export type ClientSource = { kind: 'first-field' } | { kind: 'forwarded-for'; trustedProxies: number };

export const MAX_TRUSTED_PROXIES = 10;

/** The address that the outermost trusted proxy saw. Null if there is none at that place. */
export function clientFromHeader(header: string, trustedProxies: number): string | null {
  const entry = header.split(',').at(-trustedProxies);
  return entry === undefined ? null : readAddress(entry);
}

/** True for text that can hardly be anything else than X-Forwarded-For. */
export function isAddressList(text: string): boolean {
  return text.split(',').every((entry) => readAddress(entry) !== null);
}
