// Synthetic traffic for the two sample buttons and the benchmark.
// Every address is from a range reserved for documentation, so none belongs to anybody.

const START_MS = Date.UTC(2026, 2, 10, 5, 0, 0); // 08:00 at +03:00
const OFFSET_MS = 3 * 3_600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const CLIENTS = {
  poller: '198.51.100.7',
  integration: '198.51.100.20',
  crawler: '198.51.100.99',
  office: '203.0.113.10',
  script: '203.0.113.50',
  scanner: '203.0.113.77',
};

const BROWSERS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
];

/** A small seeded random number generator (mulberry32): the same seed always gives the same log. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface SampleRequest {
  /** The whole second in which the request arrived. */
  secondMs: number;
  client: string;
  path: string;
  status: number;
  userAgent: string;
}

/** Yields combined log lines in time order. Every 4,000th line is damaged on purpose. */
export function* generateLog(lineCount: number, seed: number): Generator<string> {
  let written = 0;
  for (const request of traffic(seed)) {
    if (written === lineCount) return;
    yield damageSome(line(request, request.secondMs), ++written);
  }
}

/**
 * The same requests in the format of NGINX_LOG_FORMAT, each at a random millisecond of its second.
 * nginx writes a line when the request ends, so the lines are sorted by that time.
 */
export function generatePreciseLog(lineCount: number, seed: number): string[] {
  const random = seededRandom(seed + 1000);
  const requests: { request: SampleRequest; durationMs: number; endMs: number }[] = [];
  for (const request of traffic(seed)) {
    if (requests.length === lineCount) break;
    const durationMs = 5 + Math.floor(random() * 120);
    requests.push({ request, durationMs, endMs: request.secondMs + Math.floor(random() * 1000) + durationMs });
  }
  requests.sort((a, b) => a.endMs - b.endMs);
  return requests.map(({ request, durationMs, endMs }, i) => {
    const timing = `msec=${(endMs / 1000).toFixed(3)} request_time=${(durationMs / 1000).toFixed(3)}`;
    return damageSome(`${line(request, endMs)} ${timing}`, i + 1);
  });
}

function* traffic(seed: number): Generator<SampleRequest> {
  const random = seededRandom(seed);
  const pick = (count: number) => Math.floor(random() * count);
  let visitors = 0;

  for (let second = 0; ; second++) {
    const secondMs = START_MS + second * 1000;
    const minute = Math.floor(second / 60);
    const request = (client: string, path: string, status: number, userAgent: string) => ({ secondMs, client, path, status, userAgent });

    // A visitor opens a page with its images and scripts, all within one second.
    if (random() < 0.35) {
      const isNew = random() < 0.5 || visitors === 0;
      const visitor = isNew ? visitors++ : visitors - 1 - pick(Math.min(visitors, 200));
      const browser = BROWSERS[visitor % BROWSERS.length];
      yield request(visitorAddress(visitor), '/products', 200, browser);
      for (let i = 4 + pick(6); i > 0; i--) yield request(visitorAddress(visitor), `/assets/${i}.js`, 200, browser);
    }

    // A health check, exactly one request per second.
    yield request(CLIENTS.poller, '/health', 200, 'uptime-check/2.1');

    // A partner integration: a steady 12 requests per second for five minutes each hour.
    if (minute % 60 >= 20 && minute % 60 < 25) {
      for (let i = 0; i < 12; i++) yield request(CLIENTS.integration, `/api/orders?page=${second + i}`, 200, 'axios/1.7.2');
    }

    // An office where many people share one address, busy every quarter of an hour.
    const officeRequests = second % 900 === 60 ? 45 : random() < 0.3 ? 1 + pick(3) : 0;
    for (let i = 0; i < officeRequests; i++) {
      yield request(CLIENTS.office, '/dashboard', 200, `${BROWSERS[pick(4)]} Profile/${pick(12)}`);
    }

    if (second % 5 === 0) {
      yield request(CLIENTS.crawler, `/products/${pick(5000)}`, 200, 'ExampleCrawler/1.0 (+https://example.com/crawler)');
    }

    // An export script: 40 requests per second for five seconds, every ten minutes.
    if (second % 600 >= 120 && second % 600 < 125) {
      for (let i = 0; i < 40; i++) yield request(CLIENTS.script, `/api/export/${i}`, 200, 'python-requests/2.32.3');
    }

    // Somebody asking for pages that do not exist.
    if (second % 1200 >= 400 && second % 1200 < 403) {
      for (let i = 0; i < 60; i++) yield request(CLIENTS.scanner, `/backup-${i}.zip`, 404, BROWSERS[1]);
    }
  }
}

function visitorAddress(index: number): string {
  return index < 254 ? `192.0.2.${index + 1}` : `2001:db8::${index.toString(16)}`;
}

function line({ client, path, status, userAgent }: SampleRequest, loggedMs: number): string {
  return `${client} - - [${formatTime(loggedMs)}] "GET ${path} HTTP/1.1" ${status} ${500 + path.length * 37} "-" "${userAgent}"`;
}

function formatTime(utcMs: number): string {
  const [date, clock] = new Date(utcMs + OFFSET_MS).toISOString().slice(0, 19).split('T');
  const [year, month, day] = date.split('-');
  return `${day}/${MONTHS[Number(month) - 1]}/${year}:${clock} +0300`;
}

/** Damages every 4,000th line: in turn one is cut short and one gets an impossible date. */
function damageSome(line: string, position: number): string {
  if (position % 4000 !== 1500) return line;
  return position % 8000 === 1500 ? line.slice(0, 40) : line.replace(/\[\d{2}\/[A-Z][a-z]{2}/, '[31/Feb');
}
