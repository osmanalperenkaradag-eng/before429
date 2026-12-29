import type { FilterCounts } from '../engine/path-filter.ts';
import { formatCount, formatNoun } from './format.ts';

/** How many requests the path filter kept. */
export function FilterCount({ counts }: { counts: FilterCounts }) {
  const { kept, total, withoutPath } = counts;
  return (
    <>
      <p>
        Paths: <strong>{formatCount(kept)}</strong> of {formatNoun(total, 'request')} are in the filter.
        {withoutPath > 0 && ` ${formatNoun(withoutPath, 'request')} without a readable path ${withoutPath === 1 ? 'is' : 'are'} not in it.`}
      </p>
      {kept === 0 && <p className="message warning">No request is in the filter, so there is nothing to show. Check the prefixes.</p>}
    </>
  );
}
