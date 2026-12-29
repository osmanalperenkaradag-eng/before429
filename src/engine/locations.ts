import type { PathFilter } from './path-filter.ts';

export interface LocationPlan {
  /** Prefixes that get the limit. */
  limited: string[];
  /** Prefixes inside them that need a block of their own without it. */
  unlimited: string[];
}

/**
 * Writes a path filter as nginx prefix locations, or says why that is not possible.
 *
 * nginx uses the longest prefix that matches. An included prefix under a left-out one is
 * dropped first, because nothing of it remains. After that, when a path matches both kinds,
 * the left-out prefix is always the longer one, so nginx decides exactly like the filter.
 */
export function planLocations({ include, exclude }: PathFilter): LocationPlan | { problem: string } {
  // Quotes, spaces, ";", "{" and "$" mean something in an nginx file. Escaping them would be guessing.
  const unsafe = [...include, ...exclude].find((prefix) => !/^[A-Za-z0-9/_.~-]+$/.test(prefix));
  if (unsafe !== undefined) {
    return { problem: `There is no config for this filter: “${unsafe}” has characters other than letters, digits and / - _ . ~, which nginx may read differently.` };
  }

  const isUnder = (prefix: string, others: string[]) => others.some((other) => prefix.startsWith(other));
  const limited = (include.length > 0 ? include : ['/']).filter((prefix) => !isUnder(prefix, exclude));
  if (limited.length === 0) {
    return { problem: 'Nothing is left to limit: every included prefix lies under a left-out one. So there is no config.' };
  }
  return { limited, unlimited: exclude.filter((prefix) => isUnder(prefix, limited)) };
}
