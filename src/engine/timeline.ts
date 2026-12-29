export const MAX_BUCKETS = 120;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ROUND_SIZES = [
  SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND,
  MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY,
];

export interface BucketPlan {
  startMs: number;
  bucketMs: number;
  count: number;
}

export interface Timeline {
  startMs: number;
  bucketMs: number;
  allowed: number[];
  delayed: number[];
  blocked: number[];
}

/** Picks the smallest round bucket size that covers the log with at most MAX_BUCKETS bars. */
export function planBuckets(firstMs: number, lastMs: number, offsetMinutes: number): BucketPlan {
  const plan = (bucketMs: number): BucketPlan => {
    // Align to the log's own clock, so that a day bucket starts at local midnight.
    const offsetMs = offsetMinutes * MINUTE;
    const startMs = Math.floor((firstMs + offsetMs) / bucketMs) * bucketMs - offsetMs;
    return { startMs, bucketMs, count: Math.floor((lastMs - startMs) / bucketMs) + 1 };
  };

  for (const size of ROUND_SIZES) {
    const candidate = plan(size);
    if (candidate.count <= MAX_BUCKETS) return candidate;
  }
  // Very long logs: whole days, as many as needed.
  return plan(Math.ceil((lastMs - firstMs) / DAY / (MAX_BUCKETS - 1)) * DAY);
}
