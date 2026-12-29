import type { ClientSource } from '../parser/forwarded-for.ts';
import type { LocationPlan } from './locations.ts';
import type { Rule } from './limiters.ts';

export interface NginxConfig {
  text: string;
  /** False when nginx will not make the same decisions as the rule. */
  exact: boolean;
  notes: string[];
}

// nginx docs: one state takes 128 bytes on 64-bit systems, about 8,000 per megabyte.
const STATES_PER_MB = 8000;
const MIN_ZONE_MB = 10;

export interface ConfigOptions {
  clientSource?: ClientSource;
  /** For a rule on some paths only. Without it, the user chooses where the limit goes. */
  locations?: LocationPlan;
}

const REAL_IP = `
# The clients came from X-Forwarded-For. nginx must do the same, or it limits the
# proxy itself. Put in the addresses of your own proxies, one line each:
# set_real_ip_from 192.0.2.1;
# real_ip_header X-Forwarded-For;
# real_ip_recursive on;
`;
const REAL_IP_NOTE =
  'The clients were taken from X-Forwarded-For. Without the real_ip lines in the config, filled in with the addresses of your proxies, nginx limits the proxy itself.';

export function nginxConfigFor(rule: Rule, clientCount: number, { clientSource, locations }: ConfigOptions = {}): NginxConfig {
  const { rate, burst, nodelay, exact, notes } = toLimitReq(rule);
  const usesHeader = clientSource?.kind === 'forwarded-for';
  const zoneMb = Math.max(MIN_ZONE_MB, Math.ceil(clientCount / STATES_PER_MB));
  // burst=0 is a configuration error in nginx: leave it out instead.
  const options = [burst > 0 ? ` burst=${burst}` : '', nodelay ? ' nodelay' : ''].join('');

  const limit = [`limit_req zone=before429${options};`, 'limit_req_status 429;'];

  const text = `# In the http block:
limit_req_zone $binary_remote_addr zone=before429:${zoneMb}m rate=${rate};
${usesHeader ? REAL_IP : ''}
${locations ? locationBlocks(limit, locations) : `# In the server or location block you want to limit:\n${limit.join('\n')}\n`}
# Try it on live traffic first. nginx then only logs
# what it would have blocked:
# limit_req_dry_run on;
`;
  return { text, exact, notes: usesHeader ? [...notes, REAL_IP_NOTE] : notes };
}

/** All blocks use the same zone, so a client has one allowance for all of these paths together. */
function locationBlocks(limit: string[], { limited, unlimited }: LocationPlan): string {
  const block = (prefix: string, lines: string[]) =>
    `location ${prefix} {\n${[...lines, '# Your own lines, such as proxy_pass'].map((line) => `    ${line}\n`).join('')}}\n`;
  return [
    '# In the server block. If you already have one of these locations, put the lines there:\n',
    ...limited.map((prefix) => block(prefix, limit)),
    ...unlimited.map((prefix) => block(prefix, ['# No limit here.'])),
  ].join('');
}

interface LimitReq {
  rate: string;
  burst: number;
  nodelay: boolean;
  exact: boolean;
  notes: string[];
}

function toLimitReq(rule: Rule): LimitReq {
  if (rule.kind === 'nginx') {
    const rate = `${rule.rate}r/${rule.per === 'second' ? 's' : 'm'}`;
    return { rate, burst: rule.burst, nodelay: rule.nodelay, exact: true, notes: [] };
  }
  if (rule.kind === 'token-bucket') {
    // nginx lets one request through on top of the burst, so burst = capacity - 1.
    const { rate, wholePerSecond, notes } = toRate(rule.refillTokens, rule.refillSeconds);
    return { rate, burst: rule.capacity - 1, nodelay: true, exact: wholePerSecond, notes };
  }
  const { rate, notes } = toRate(rule.limit, rule.windowSeconds);
  return {
    rate,
    burst: rule.limit - 1,
    nodelay: true,
    exact: false,
    notes: [
      'nginx has no window counter. This config has the same long-run rate and largest burst, but will decide differently. Try it here in nginx mode to see the difference.',
      ...notes,
    ],
  };
}

/** Writes "count per seconds" as an nginx rate, which must be a whole number of r/s or r/m. */
function toRate(count: number, seconds: number): { rate: string; wholePerSecond: boolean; notes: string[] } {
  if (count % seconds === 0) return { rate: `${count / seconds}r/s`, wholePerSecond: true, notes: [] };

  const perMinute = (count * 60) / seconds;
  const rounded = Math.max(1, Math.floor(perMinute));
  const notes: string[] = [];
  if (perMinute < 1) notes.push('The lowest rate nginx accepts is 1r/m, which is faster than your rule.');
  else if (rounded !== perMinute) notes.push(`The rate was rounded down from ${perMinute.toFixed(2)} to ${rounded} requests per minute.`);
  notes.push('nginx stores rates in thousandths of a request per second and cuts off the rest, so an r/m rate can run slightly slower than written.');
  return { rate: `${rounded}r/m`, wholePerSecond: false, notes };
}
