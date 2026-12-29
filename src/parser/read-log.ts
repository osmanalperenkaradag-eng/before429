import { type GroupedRequests, groupByClient } from './group-by-client.ts';
import { type ClientSource, clientFromHeader, isAddressList } from './forwarded-for.ts';
import { parseLine } from './parse-line.ts';
import type { LogFormat } from './parsed-line.ts';

const DEFAULT_SLICE_BYTES = 4 * 1024 * 1024;
const MAX_BAD_SAMPLES = 20;
const MAX_SAMPLE_CHARS = 300;
export const MAX_USER_AGENTS = 10;

// A gz file of a few megabytes can unpack to many gigabytes. These limits stop the reading
// before the browser tab runs out of memory. Longer lines are bad lines, the others are errors.
// Different clients and paths cost the most, because their text is kept. See scripts/check-limits.ts.
export const MAX_LINE_CHARS = 65_536;
const MAX_UNPACKED_BYTES = 2_000_000_000;
const MAX_REQUESTS = 20_000_000;
const MAX_DIFFERENT = 5_000_000;

export interface BadLine {
  lineNumber: number;
  text: string;
  reason: string;
}

export interface ReadSummary {
  totalLines: number;
  requests: number;
  blankLines: number;
  badLines: number;
  badSamples: BadLine[];
  /** Requests per format. Only formats that occur are listed. */
  formats: Partial<Record<LogFormat, number>>;
  /** Lines that end in a quoted list of IP addresses, and the first such list. */
  forwardedForLines: number;
  forwardedForExample: string | null;
  /** Requests where X-Forwarded-For was asked for but had no usable address, so the first field was taken. */
  clientFallbacks: number;
  /** Requests without a readable path. */
  withoutPath: number;
  /** Lines whose time is earlier than the valid line before them. */
  backwardsLines: number;
  /** Requests with their arrival in milliseconds. These are used only if every request has them. */
  millisecondLines: number;
  /** UTC offset of the first valid line. Times are shown in it. */
  offsetMinutes: number;
  firstMs: number;
  lastMs: number;
  /** False when no line has one, as in Common Log Format. */
  hasUserAgents: boolean;
}

/** True when every request has its arrival in milliseconds, so nothing has to be estimated. */
export function hasMilliseconds({ requests, millisecondLines }: ReadSummary): boolean {
  return requests > 0 && millisecondLines === requests;
}

export interface ClientInfo {
  name: string;
  requests: number;
  errors4xx: number;
  /** The first distinct user agents, at most MAX_USER_AGENTS. */
  userAgents: string[];
}

export interface ParsedLog {
  requests: GroupedRequests;
  /** The path of the request at requests.times[i] is paths[pathIds[i]]. */
  pathIds: Uint32Array;
  /** Each distinct path once. The first entry stands for requests without a readable path. */
  paths: (string | null)[];
  clients: ClientInfo[];
  summary: ReadSummary;
}

export class GzipError extends Error {
  constructor() {
    super(
      'This gzip file is damaged, cut off, or made of several gz files joined together, which browsers do not unpack. ' +
        'Nothing is shown, because part of a log would look like all of it. Try: gzip -dc file.gz > file.log',
    );
  }
}

interface ReadOptions {
  sliceSize?: number;
  clientSource?: ClientSource;
  onProgress?: (bytesRead: number) => void;
  maxUnpackedBytes?: number;
  maxRequests?: number;
  /** Different clients, and different paths. */
  maxDifferent?: number;
}

/** Reads a log piece by piece, so the whole text is never in memory at once. */
export async function readLog(file: Blob, options: ReadOptions = {}): Promise<ParsedLog> {
  const { clientSource = { kind: 'first-field' }, maxRequests = MAX_REQUESTS, maxDifferent = MAX_DIFFERENT } = options;
  const collector = new LogCollector(clientSource, maxRequests, maxDifferent);
  // In streaming mode the decoder keeps a character that is cut in half until the next piece.
  const decoder = new TextDecoder();
  let unfinishedLine = '';

  for await (const bytes of (await isGzip(file)) ? unpackedPieces(file, options) : plainPieces(file, options)) {
    const lines = (unfinishedLine + decoder.decode(bytes, { stream: true })).split('\n');
    // An endless line must not grow for ever. Two characters over the limit are enough to
    // recognise it as too long later, even if one of them is the "\r" before the line end.
    unfinishedLine = lines.pop()!.slice(0, MAX_LINE_CHARS + 2);
    for (const line of lines) collector.addLine(line);
  }
  unfinishedLine += decoder.decode();
  if (unfinishedLine !== '') collector.addLine(unfinishedLine);
  return collector.finish();
}

/** Every gzip file starts with these two bytes. The file name does not matter. */
async function isGzip(file: Blob): Promise<boolean> {
  const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return signature[0] === 0x1f && signature[1] === 0x8b;
}

async function* plainPieces(file: Blob, { sliceSize = DEFAULT_SLICE_BYTES, onProgress }: ReadOptions) {
  for (let start = 0; start < file.size; start += sliceSize) {
    const end = Math.min(start + sliceSize, file.size);
    yield new Uint8Array(await file.slice(start, end).arrayBuffer());
    onProgress?.(end);
  }
}

/** Unpacks with the browser's own DecompressionStream. Progress counts the packed bytes. */
async function* unpackedPieces(file: Blob, { onProgress, maxUnpackedBytes = MAX_UNPACKED_BYTES }: ReadOptions) {
  let packedBytes = 0;
  const countPacked = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(piece, controller) {
      packedBytes += piece.length;
      onProgress?.(packedBytes);
      controller.enqueue(piece);
    },
  });
  const reader = file.stream().pipeThrough(countPacked).pipeThrough(new DecompressionStream('gzip')).getReader();
  let unpackedBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch((error) => {
        // Damaged data is a TypeError. Anything else, such as a file that has disappeared, keeps its own message.
        throw error instanceof TypeError ? new GzipError() : error;
      });
      if (done) return;
      unpackedBytes += value.length;
      if (unpackedBytes > maxUnpackedBytes) {
        throw new Error(`This gzip file unpacks to more than ${(maxUnpackedBytes / 1e9).toLocaleString('en-US')} GB, which is the limit. Split the log and try a part of it.`);
      }
      yield value;
    }
  } finally {
    // Also stops the unpacking when the reading ends early. After an error there is nothing left to stop.
    await reader.cancel().catch(() => {});
  }
}

/** Collects parsed lines into three compact columns plus a small record per client. */
class LogCollector {
  private times = new Float64Array(1024);
  private clientIds = new Uint32Array(1024);
  private pathIds = new Uint32Array(1024);
  private paths: (string | null)[] = [null];
  private idByPath = new Map<string, number>();
  private idByName = new Map<string, number>();
  private clients: ClientInfo[] = [];
  private previousMs = -Infinity;
  private readonly clientSource: ClientSource;
  private readonly maxRequests: number;
  private readonly maxDifferent: number;
  private summary: ReadSummary = {
    totalLines: 0,
    requests: 0,
    blankLines: 0,
    badLines: 0,
    badSamples: [],
    formats: {},
    forwardedForLines: 0,
    forwardedForExample: null,
    clientFallbacks: 0,
    withoutPath: 0,
    backwardsLines: 0,
    millisecondLines: 0,
    offsetMinutes: 0,
    firstMs: Infinity,
    lastMs: -Infinity,
    hasUserAgents: false,
  };

  constructor(clientSource: ClientSource, maxRequests: number, maxDifferent: number) {
    this.clientSource = clientSource;
    this.maxRequests = maxRequests;
    this.maxDifferent = maxDifferent;
  }

  addLine(rawLine: string) {
    const { summary } = this;
    summary.totalLines++;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === '') {
      summary.blankLines++;
      return;
    }

    if (line.length > MAX_LINE_CHARS) {
      this.addBadLine(line, `Longer than ${MAX_LINE_CHARS.toLocaleString('en-US')} characters`);
      return;
    }

    const parsed = parseLine(line);
    if (!parsed.ok) {
      this.addBadLine(line, parsed.reason);
      return;
    }

    if (summary.requests === this.maxRequests) {
      throw tooMany(this.maxRequests, 'requests');
    }
    if (summary.requests === 0) summary.offsetMinutes = parsed.offsetMinutes;
    if (parsed.timeMs < this.previousMs) summary.backwardsLines++;
    this.previousMs = parsed.timeMs;
    if (parsed.hasMilliseconds) summary.millisecondLines++;
    summary.firstMs = Math.min(summary.firstMs, parsed.timeMs);
    summary.lastMs = Math.max(summary.lastMs, parsed.timeMs);

    summary.formats[parsed.format] = (summary.formats[parsed.format] ?? 0) + 1;

    const clientId = this.findOrAddClient(this.chooseClient(parsed.client, parsed.forwardedFor));
    this.addRequest(parsed.timeMs, clientId, this.findOrAddPath(parsed.path));

    const client = this.clients[clientId];
    client.requests++;
    if (parsed.status >= 400 && parsed.status < 500) client.errors4xx++;
    if (parsed.userAgent !== null) {
      summary.hasUserAgents = true;
      if (client.userAgents.length < MAX_USER_AGENTS && !client.userAgents.includes(parsed.userAgent)) {
        client.userAgents.push(detach(parsed.userAgent));
      }
    }
  }

  private chooseClient(firstField: string, forwardedFor: string | null): string {
    const { summary, clientSource } = this;
    if (forwardedFor !== null && isAddressList(forwardedFor)) {
      summary.forwardedForLines++;
      summary.forwardedForExample ??= detach(forwardedFor);
    }
    if (clientSource.kind === 'first-field') return firstField;

    const client = clientFromHeader(forwardedFor ?? '', clientSource.trustedProxies);
    if (client === null) summary.clientFallbacks++;
    return client ?? firstField;
  }

  finish(): ParsedLog {
    const count = this.summary.requests;
    const times = this.times.subarray(0, count);
    if (this.summary.millisecondLines > 0 && !hasMilliseconds(this.summary)) this.cutToSeconds(times);
    const { pathIds, ...requests } = groupByClient(
      times,
      this.clientIds.subarray(0, count),
      this.clients.length,
      this.pathIds.subarray(0, count),
    );
    return {
      requests,
      pathIds,
      paths: this.paths,
      clients: this.clients,
      summary: this.summary,
    };
  }

  /** For a log with milliseconds in only some lines. One kind of time keeps the two estimates meaningful. */
  private cutToSeconds(times: Float64Array) {
    const cut = (ms: number) => Math.floor(ms / 1000) * 1000;
    for (let i = 0; i < times.length; i++) times[i] = cut(times[i]);
    this.summary.firstMs = cut(this.summary.firstMs);
    this.summary.lastMs = cut(this.summary.lastMs);
  }

  private addBadLine(line: string, reason: string) {
    this.summary.badLines++;
    if (this.summary.badSamples.length >= MAX_BAD_SAMPLES) return;
    const text = line.length > MAX_SAMPLE_CHARS ? `${line.slice(0, MAX_SAMPLE_CHARS)}…` : line;
    this.summary.badSamples.push({ lineNumber: this.summary.totalLines, text: detach(text), reason });
  }

  private findOrAddClient(name: string): number {
    const known = this.idByName.get(name);
    if (known !== undefined) return known;
    const id = this.clients.length;
    if (id === this.maxDifferent) throw tooMany(this.maxDifferent, 'different clients');
    const ownName = detach(name);
    this.idByName.set(ownName, id);
    this.clients.push({ name: ownName, requests: 0, errors4xx: 0, userAgents: [] });
    return id;
  }

  private findOrAddPath(path: string | null): number {
    if (path === null) {
      this.summary.withoutPath++;
      return 0;
    }
    const known = this.idByPath.get(path);
    if (known !== undefined) return known;
    if (this.idByPath.size === this.maxDifferent) throw tooMany(this.maxDifferent, 'different paths');
    const ownPath = detach(path);
    this.idByPath.set(ownPath, this.paths.length);
    return this.paths.push(ownPath) - 1;
  }

  private addRequest(timeMs: number, clientId: number, pathId: number) {
    const index = this.summary.requests++;
    if (index === this.times.length) {
      // Full: move to arrays of twice the size.
      this.times = copyInto(new Float64Array(index * 2), this.times);
      this.clientIds = copyInto(new Uint32Array(index * 2), this.clientIds);
      this.pathIds = copyInto(new Uint32Array(index * 2), this.pathIds);
    }
    this.times[index] = timeMs;
    this.clientIds[index] = clientId;
    this.pathIds[index] = pathId;
  }
}

function tooMany(limit: number, what: string): Error {
  return new Error(`This log has more than ${limit.toLocaleString('en-US')} ${what}, which is the limit. Split it and try a part of it.`);
}

function copyInto<T extends Float64Array | Uint32Array>(larger: T, column: T): T {
  larger.set(column);
  return larger;
}

/**
 * Copies a string. JavaScript engines may store a piece of a string as a pointer
 * into the original, so one kept client name could hold a whole 4 MB slice in memory.
 */
function detach(text: string): string {
  return JSON.parse(JSON.stringify(text));
}
