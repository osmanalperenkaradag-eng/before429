/** All request times, one client after another. Client i owns times[starts[i]] up to times[starts[i + 1]]. */
export interface GroupedRequests {
  times: Float64Array;
  starts: Uint32Array;
}

/**
 * Groups the log's columns by client and puts each client's requests in time order.
 * pathIds[i] is the path of the request at times[i].
 */
export function groupByClient(
  times: Float64Array,
  clientIds: Uint32Array,
  clientCount: number,
  pathIds = new Uint32Array(times.length),
): GroupedRequests & { pathIds: Uint32Array } {
  // Count each client's requests, then add the counts up to find where each group starts.
  const starts = new Uint32Array(clientCount + 1);
  for (const id of clientIds) starts[id + 1]++;
  for (let i = 0; i < clientCount; i++) starts[i + 1] += starts[i];

  const grouped = { times: new Float64Array(times.length), pathIds: new Uint32Array(times.length), starts };
  const nextSlot = starts.slice();
  for (let i = 0; i < times.length; i++) {
    const slot = nextSlot[clientIds[i]]++;
    grouped.times[slot] = times[i];
    grouped.pathIds[slot] = pathIds[i];
  }
  for (let i = 0; i < clientCount; i++) {
    sortByTime(grouped.times.subarray(starts[i], starts[i + 1]), grouped.pathIds.subarray(starts[i], starts[i + 1]));
  }
  return grouped;
}

/** Sorts one client's two columns together. */
function sortByTime(times: Float64Array, pathIds: Uint32Array) {
  // Most clients are in order already.
  if (times.every((time, i) => i === 0 || times[i - 1] <= time)) return;
  const order = Uint32Array.from(times, (_, i) => i).sort((a, b) => times[a] - times[b]);
  times.set(Float64Array.from(order, (i) => times[i]));
  pathIds.set(Uint32Array.from(order, (i) => pathIds[i]));
}
