import { readAddress, withoutPort } from './address.ts';
import { pathFromRequest, unescapeLogText } from './clean-path.ts';
import { badDate, badLine, type ParsedLine, QUOTED } from './parsed-line.ts';
import { parseTimestamp } from './timestamp.ts';

// client identity user [time] "request" status size
const COMMON = String.raw`(\S+) \S+ .+? \[([^\]]{1,40})\] ${QUOTED} (\d{3}) (?:\d+|-)`;

// Apache's vhost_combined puts "name:port " in front of the client. It is told apart from
// a client with a port by what follows: no "-", and one word more before the time.
const SITE = /^(?:[^\s:\[\]]+|\[[\da-fA-F:.]+\]):\d{1,5} (?!- )(?=(?:[^\[ ]+ ){3,}\[)/;

// Two words before the first "-", or no "-" at all. Ordinary lines have "client - user [".
const TWO_WORDS = /^([^\s,]+) (?!- )(\S+) (- (?!\[))?(?!\[)/;

/**
 * Cuts off a site name in front of the client. Null if two addresses are in front:
 * the first could be the server or the client, and guessing wrong would falsify every result.
 */
function withoutSite(line: string): string | null {
  const site = SITE.exec(line);
  if (site) return line.slice(site[0].length);

  // Logs with "$host $remote_addr - $remote_user [" have no port that gives the site away.
  const words = TWO_WORDS.exec(line);
  if (!words) return line;
  const [, first, second, dash] = words;
  const secondIsAddress = readAddress(second) !== null;
  if (readAddress(first) !== null) return secondIsAddress ? null : line;
  // Otherwise the second word is an identd name: "client ident user [".
  return secondIsAddress || dash !== undefined ? line.slice(first.length + 1) : line;
}

// The two fields that NGINX_LOG_FORMAT adds: seconds with exactly three decimals.
const TIMING = String.raw`msec=(\d{1,11}\.\d{3}) request_time=(\d{1,8}\.\d{3})`;

// Combined is Common plus "referer" "user agent". TIMING may follow, and then any other fields.
const LINE = new RegExp(`^${COMMON}(?: ${QUOTED} ${QUOTED}(?: ${TIMING}(?= |$))?(?: (.*))?)?$`);

const LAST_QUOTED_FIELD = /(?:^| )"([^"\\]*)"$/;

/** Common Log Format and combined, as nginx and Apache write them, also with a site name in front. */
export function parseTextLine(line: string): ParsedLine {
  const ownPart = withoutSite(line);
  if (ownPart === null) return badLine('Two addresses before the time, so it is not clear which one is the client');
  const match = LINE.exec(ownPart);
  if (!match) return badLine('Does not match Common Log Format or combined');
  const [, client, timeText, request, status, , userAgent, msec, requestTime, otherFields] = match;

  const time = parseTimestamp(timeText);
  if (!time) return badDate(timeText);

  const hasMilliseconds = msec !== undefined;
  return {
    ok: true,
    format: ownPart !== line ? 'vhost_combined' : userAgent !== undefined ? 'combined' : 'common',
    client: withoutPort(client),
    // The line was written when the request finished. Minus its duration gives the arrival.
    timeMs: hasMilliseconds ? toMs(msec) - toMs(requestTime) : time.utcMs,
    hasMilliseconds,
    offsetMinutes: time.offsetMinutes,
    status: Number(status),
    path: pathFromRequest(unescapeLogText(request)),
    userAgent: userAgent ?? null,
    forwardedFor: (otherFields && LAST_QUOTED_FIELD.exec(otherFields)?.[1]) ?? null,
  };
}

/** "1.050" to 1050. Removing the point avoids the rounding errors of 1.05 * 1000. */
function toMs(seconds: string): number {
  return Number(seconds.replace('.', ''));
}
