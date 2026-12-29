// Compares the path filter with a real nginx in Docker, on this machine only. Every filter gets a
// server with the location blocks that the app writes for it. Then:
// 1. For every request: did nginx apply the limit exactly where the filter says? This must always match.
// 2. Which requests were blocked? Written down as it is, without a pass mark.
// The logs are read by the app's own parser, from its text format and from its JSON format.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, get } from 'node:http';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Decision, Rule } from '../src/engine/limiters.ts';
import { planLocations } from '../src/engine/locations.ts';
import { nginxConfigFor } from '../src/engine/nginx-config.ts';
import { isInFilter, type PathFilter } from '../src/engine/path-filter.ts';
import { NGINX_JSON_FORMAT, NGINX_LOG_FORMAT } from '../src/parser/log-format.ts';
import { parseLine } from '../src/parser/parse-line.ts';
import { seededRandom } from '../src/sample/generate-log.ts';
import { compareWithNginx, type LoggedRequest } from './compare.ts';
import { docker, IMAGE, removeContainer } from './docker.ts';

const CONTAINER = 'before429-paths';
const WORK = 'tmp/paths';
const SECONDS = 20;
const SEED = 1;
const RULE: Rule = { kind: 'nginx', rate: 5, per: 'second', burst: 3, nodelay: true };

// Fixed before the first run.
const FILTERS: PathFilter[] = [
  { include: ['/api/'], exclude: [] },
  { include: ['/api'], exclude: [] },
  { include: [], exclude: ['/static/'] },
  { include: ['/api/'], exclude: ['/api/health'] },
  { include: ['/api/', '/api/v2/', '/login'], exclude: ['/api/v2/internal/', '/static/'] },
  { include: ['/api/v2/', '/login'], exclude: ['/api/'] },
];
const TARGETS = [
  '/', '/api', '/api/', '/api/x', '/apiary', '/API/x', '/api/x?next=/static/1', '/static/1.js?x=/api/',
  '/api/health', '/api/healthy', '/api/health/deep', '/api/v2/x', '/api/v2/internal/x', '/login', '/login/', '/static/1.js',
  '/%61pi/x', '/api%2Fx', '/api/%68ealth', '//api//x', '/static/../api/x', '/api/../static/1.js', '/api/./health', '/x/%2e%2e/api/x',
  '/api/caf%C3%A9', '/api/100%25', '/api/a%3Fb', '/api/..', '/api/v2/..', '/api/x#part',
  '/../api/x', '/api/%zz', '/api/%00',
];
// Sent as raw bytes, because Node's HTTP client refuses to send them.
const RAW = ['GET /api/a b HTTP/1.1\r\nHost: x\r\n\r\n', 'GET http://example.com/api/x HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', '\x16\x03\x01\x02\x00\x01\r\n\r\n'];

const firstPort = 8001;
const servers = FILTERS.map((filter, i) => {
  const locations = planLocations(filter);
  if ('problem' in locations) throw new Error(locations.problem);
  const text = nginxConfigFor(RULE, 1, { locations }).text.replaceAll('zone=before429', `zone=z${i}`);
  const serverPart = text.search(/^# In the server/m);
  return {
    zone: text.slice(0, serverPart),
    // The user's own line in each block: a real file. "return 200" would answer before limit_req runs.
    server: `server {
listen ${firstPort + i};
root /usr/share/nginx/html;
access_log /logs/${i}.limit.log limit;
access_log /logs/${i}.text.log before429;
access_log /logs/${i}.json.log before429_json;
${text.slice(serverPart).replaceAll('# Your own lines, such as proxy_pass', 'try_files /index.html =404;')}
}`,
  };
});

rmSync(WORK, { recursive: true, force: true });
mkdirSync(`${WORK}/logs`, { recursive: true });
writeFileSync(`${WORK}/nginx.conf`, `worker_processes 1;
events { worker_connections 1024; }
http {
set_real_ip_from 0.0.0.0/0;
real_ip_header X-Test-Client;
log_format limit '$limit_req_status';
${NGINX_LOG_FORMAT}
${NGINX_JSON_FORMAT}
${servers.map(({ zone, server }) => `${zone}\n${server}`).join('\n')}
}
`);

async function sendTraffic(ports: string[]): Promise<number> {
  const random = seededRandom(SEED);
  const agent = new Agent({ keepAlive: true });
  const pending: Promise<void>[] = [];
  let sent = 0;
  const startedAt = performance.now();
  // Four clients per server, together about 24 requests per second there.
  for (let atMs = 0; atMs < SECONDS * 1000; atMs += -Math.log(1 - random()) * (1000 / (24 * ports.length))) {
    const wait = atMs - (performance.now() - startedAt);
    if (wait > 1) await sleep(wait);
    const port = ports[Math.floor(random() * ports.length)];
    const path = TARGETS[Math.floor(random() * TARGETS.length)];
    const client = `198.51.100.${1 + Math.floor(random() * 4)}`;
    sent++;
    pending.push(new Promise((resolve, reject) => {
      get({ host: '127.0.0.1', port, path, agent, headers: { 'X-Test-Client': client } }, (response) => response.resume().on('end', resolve)).on('error', reject);
    }));
  }
  for (const port of ports) {
    for (const bytes of RAW) {
      sent++;
      pending.push(new Promise((resolve, reject) => {
        const socket = connect(Number(port), '127.0.0.1', () => socket.write(bytes, 'latin1'));
        socket.on('close', () => resolve()).on('error', reject).resume();
      }));
    }
  }
  await Promise.all(pending);
  agent.destroy();
  return sent;
}

let sent = 0;
let version = '';
try {
  docker('create', '--name', CONTAINER, ...FILTERS.flatMap((_, i) => ['-p', `127.0.0.1::${firstPort + i}`]), IMAGE);
  docker('cp', `${WORK}/nginx.conf`, `${CONTAINER}:/etc/nginx/nginx.conf`);
  docker('cp', `${WORK}/logs`, `${CONTAINER}:/logs`);
  docker('start', CONTAINER);
  await sleep(1500);
  version = docker('exec', CONTAINER, 'sh', '-c', 'nginx -v 2>&1');
  const ports = FILTERS.map((_, i) => docker('port', CONTAINER, String(firstPort + i)).split(':').at(-1)!);
  sent = await sendTraffic(ports);
  await sleep(500);
  docker('cp', `${CONTAINER}:/logs/.`, `${WORK}/logs`);
} finally {
  removeContainer(CONTAINER);
}

const DECISIONS: Record<string, Decision> = { PASSED: 'allowed', DELAYED: 'delayed', REJECTED: 'blocked' };
const readLines = (file: string) => readFileSync(`${WORK}/logs/${file}`, 'utf8').trimEnd().split('\n');
const mistakes: string[] = [];
let logged = 0;

const rows = FILTERS.map((filter, i) => {
  // With one worker process, line n of all three logs is the same request.
  const limits = readLines(`${i}.limit.log`);
  const texts = readLines(`${i}.text.log`);
  const jsons = readLines(`${i}.json.log`);
  if (limits.length !== texts.length || limits.length !== jsons.length) throw new Error('The logs have different lengths');
  logged += limits.length;

  const inFilter: LoggedRequest[] = [];
  let outside = 0;
  limits.forEach((status, n) => {
    const fromText = parseLine(texts[n]);
    const fromJson = parseLine(jsons[n]);
    if (!fromText.ok || !fromJson.ok) {
      mistakes.push(`Not readable: ${texts[n]} / ${jsons[n]}`);
      return;
    }
    const isSame = (['client', 'timeMs', 'status', 'path', 'hasMilliseconds'] as const).every((key) => fromText[key] === fromJson[key]);
    if (!isSame) mistakes.push(`Text and JSON differ: ${texts[n]} / ${jsons[n]}`);

    const nginxApplied = status in DECISIONS;
    const weApply = fromText.path !== null && isInFilter(fromText.path, filter);
    if (nginxApplied !== weApply) mistakes.push(`Filter ${JSON.stringify(filter)}: nginx ${nginxApplied ? 'applied' : 'did not apply'} the limit: ${texts[n]}`);
    if (nginxApplied) inFilter.push({ client: fromText.client, timeMs: fromText.timeMs, nginx: DECISIONS[status] });
    else outside++;
  });
  const result = compareWithNginx(inFilter, RULE, 'as-logged');
  return { filter, outside, result };
});

const list = (prefixes: string[]) => prefixes.map((prefix) => `\`${prefix}\``).join(' ') || '(empty)';
const report = `# The path filter against real nginx

Written by \`npm run validate:paths\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.

- Server: ${version}, image \`${IMAGE}\`, in Docker with one worker, with the location blocks that the app writes
- Rule: \`rate=5r/s burst=3 nodelay\`
- Traffic: ${sent} synthetic requests in ${SECONDS} s from 4 made-up clients per filter, sent from this machine to 127.0.0.1. Logged by nginx: ${logged}
- ${TARGETS.length} different targets, among them encoded, \`//\`, \`/../\`, upper-case and query-string ones, and ${RAW.length} raw requests per filter
- Seed ${SEED}. Filters and targets were fixed before the first run.

## 1. Did nginx apply the limit exactly where the filter says?

This must hold for every request. The text log and the JSON log must also give the same client, time, status and path.

**${mistakes.length === 0 ? `Yes, for all ${logged} requests.` : `NO: ${mistakes.length} mistakes.`}**
${mistakes.slice(0, 20).map((mistake) => `\n- ${mistake}`).join('')}

## 2. Which requests were blocked?

No pass mark. Differences come from requests that arrive in the same moment.

| Only these paths | Leave out | Requests in the filter | Outside | Same block decision | nginx blocked | Before429 blocked | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
${rows.map(({ filter, outside, result: r }) => `| ${list(filter.include)} | ${list(filter.exclude)} | ${r.total} | ${outside} | ${(((r.bothAllowed + r.bothBlocked) / r.total) * 100).toFixed(2)}% | ${r.bothBlocked + r.onlyNginx} | ${r.bothBlocked + r.onlyBefore429} | ${r.clientCountError} |`).join('\n')}
`;
let output = 'validation/PATHS.md';
for (let run = 2; existsSync(output); run++) output = `validation/PATHS-${run}.md`;
writeFileSync(output, report);
console.log(`${report}\nWritten to ${output}`);
process.exit(mistakes.length === 0 && logged === sent ? 0 : 1);
