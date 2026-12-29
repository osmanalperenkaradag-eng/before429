// Writes every kind of nginx config that the app can show and lets a real nginx check it with "nginx -t".
// Each one is tried as shown, and once more with its commented lines switched on.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Rule } from '../src/engine/limiters.ts';
import { planLocations } from '../src/engine/locations.ts';
import { nginxConfigFor } from '../src/engine/nginx-config.ts';
import type { PathFilter } from '../src/engine/path-filter.ts';
import type { ClientSource } from '../src/parser/forwarded-for.ts';
import { NGINX_JSON_FORMAT, NGINX_LOG_FORMAT } from '../src/parser/log-format.ts';
import { docker, IMAGE, removeContainer } from './docker.ts';

const CONTAINER = 'before429-configs';
const WORK = 'tmp/configs';

const RULES: [string, Rule][] = [
  ...(['second', 'minute'] as const).flatMap((per) =>
    [0, 1, 1_000_000].flatMap((burst) =>
      [true, false].map((nodelay): [string, Rule] => [`nginx-per-${per}-burst${burst}-${nodelay ? 'nodelay' : 'delay'}`, { kind: 'nginx', rate: 10, per, burst, nodelay }]),
    ),
  ),
  ['nginx-largest-rate', { kind: 'nginx', rate: 1_000_000, per: 'second', burst: 5, nodelay: true }],
  ['fixed-window', { kind: 'fixed-window', limit: 100, windowSeconds: 60 }],
  ['fixed-window-limit1', { kind: 'fixed-window', limit: 1, windowSeconds: 3600 }],
  ['sliding-window', { kind: 'sliding-window', limit: 7, windowSeconds: 9 }],
  ['token-bucket', { kind: 'token-bucket', capacity: 5, refillTokens: 20, refillSeconds: 10 }],
  ['token-bucket-capacity1', { kind: 'token-bucket', capacity: 1, refillTokens: 1, refillSeconds: 7 }],
];

const FILTERS: [string, PathFilter | null][] = [
  ['all-paths', null],
  ['include', { include: ['/api/', '/login'], exclude: [] }],
  ['exclude', { include: [], exclude: ['/static/', '/a-b_c.d~e'] }],
  ['nested', { include: ['/api/', '/api/v2/'], exclude: ['/api/health', '/api/v2/x/'] }],
  ['root', { include: ['/'], exclude: [] }],
];

const SOURCES: [string, ClientSource][] = [
  ['first-field', { kind: 'first-field' }],
  ['forwarded-for', { kind: 'forwarded-for', trustedProxies: 2 }],
];

/** The app's text has a part for the http block and one for the server block. */
function wholeFile(text: string): string {
  const serverPart = text.search(/^# In the server/m);
  return `events {}
http {
${NGINX_LOG_FORMAT}
${NGINX_JSON_FORMAT}
${text.slice(0, serverPart)}
server {
listen 80;
access_log /var/log/nginx/before429.log before429;
access_log /var/log/nginx/before429.json before429_json;
${text.slice(serverPart)}
}
}
`;
}

const switchOn = (text: string) => text.replace(/^# (set_real_ip_from|real_ip_header|real_ip_recursive|limit_req_dry_run) /gm, '$1 ');

rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
const names: string[] = [];
for (const [ruleName, rule] of RULES) {
  for (const [filterName, filter] of FILTERS) {
    for (const [sourceName, clientSource] of SOURCES) {
      const locations = filter ? planLocations(filter) : undefined;
      if (locations && 'problem' in locations) throw new Error(locations.problem);
      const { text } = nginxConfigFor(rule, 100_000, { locations, clientSource });
      for (const [state, version] of [['shown', text], ['switched-on', switchOn(text)]]) {
        const name = `${ruleName}.${filterName}.${sourceName}.${state}`;
        names.push(name);
        writeFileSync(`${WORK}/${name}.conf`, wholeFile(version));
      }
    }
  }
}
// If this one passed, the test would prove nothing.
writeFileSync(`${WORK}/broken.conf`, wholeFile(nginxConfigFor(RULES[0][1], 1).text.replace('rate=10r/s', 'rate=fast')));

const failed = new Map<string, string>();
let version = '';
try {
  docker('create', '--name', CONTAINER, IMAGE);
  docker('cp', WORK, `${CONTAINER}:/configs`);
  docker('start', CONTAINER);
  version = docker('exec', CONTAINER, 'sh', '-c', 'nginx -v 2>&1');
  const script = 'for f in /configs/*.conf; do out=$(nginx -t -c $f 2>&1) || echo "$(basename $f .conf) $(echo $out | tr "\\n" " ")"; done';
  for (const line of docker('exec', CONTAINER, 'sh', '-c', script).split('\n').filter(Boolean)) {
    failed.set(line.split(' ')[0], line);
  }
} finally {
  removeContainer(CONTAINER);
}

const isControlOk = failed.delete('broken');
for (const line of failed.values()) console.log(`FAIL ${line}`);
console.log(`${version}: ${names.length - failed.size} of ${names.length} configs pass nginx -t.`);
console.log(isControlOk ? 'ok   control: a config with a mistake is refused' : 'FAIL control: a config with a mistake was accepted');
process.exit(failed.size === 0 && isControlOk ? 0 : 1);
