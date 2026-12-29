// Sends synthetic traffic to a real nginx in Docker, on this machine only, and
// compares nginx's decisions with Before429's nginx mode. There is no pass mark.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Agent, get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Decision, Rule } from '../src/engine/limiters.ts';
import { nginxConfigFor } from '../src/engine/nginx-config.ts';
import { NGINX_LOG_FORMAT } from '../src/parser/log-format.ts';
import { parseLine } from '../src/parser/parse-line.ts';
import { seededRandom } from '../src/sample/generate-log.ts';
import { type Agreement, compareWithNginx, type LoggedRequest } from './compare.ts';

const IMAGE = 'nginx:1.30.9-alpine';
const CONTAINER = 'before429-validation';
const SECONDS = 45;
const SEED = 1;
const WORK = 'tmp/validation';

type NginxRule = Extract<Rule, { kind: 'nginx' }>;

// Fixed before the first run. Do not adjust these to improve the result.
const SCENARIOS: { name: string; title: string; rule: NginxRule }[] = [
  { name: 's1', title: 'No burst', rule: { kind: 'nginx', rate: 5, per: 'second', burst: 0, nodelay: false } },
  { name: 's2', title: 'Burst with nodelay', rule: { kind: 'nginx', rate: 10, per: 'second', burst: 20, nodelay: true } },
  { name: 's3', title: 'Burst with delay', rule: { kind: 'nginx', rate: 5, per: 'second', burst: 5, nodelay: false } },
  { name: 's4', title: 'Rate per minute that nginx cuts off', rule: { kind: 'nginx', rate: 100, per: 'minute', burst: 3, nodelay: true } },
];

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

interface Planned {
  atMs: number;
  path: string;
  client: string;
}

/** Seven clients per scenario: steady ones around the limit, random ones, and one that sends bursts. */
function planTraffic(): Planned[] {
  const random = seededRandom(SEED);
  const plan: Planned[] = [];
  SCENARIOS.forEach(({ name, rule }, s) => {
    const perSecond = rule.per === 'second' ? rule.rate : rule.rate / 60;
    const send = (atMs: number, client: number) => plan.push({ atMs, path: `/${name}/`, client: `198.51.100.${s * 10 + client}` });

    [0.9, 1, 1.1].forEach((share, client) => {
      const gapMs = 1000 / (perSecond * share);
      for (let t = random() * gapMs; t < SECONDS * 1000; t += gapMs) send(t, client);
    });
    [0.2, 1, 2].forEach((share, i) => {
      const meanGapMs = 1000 / (perSecond * share);
      for (let t = 0; t < SECONDS * 1000; t += -Math.log(1 - random()) * meanGapMs) send(t, 3 + i);
    });
    for (let t = random() * 1000; t < SECONDS * 1000; t += 5000) {
      for (let i = 0; i < rule.burst + 5; i++) send(t, 6);
    }
  });
  return plan.sort((a, b) => a.atMs - b.atMs);
}

function writeConfig() {
  // Uses the config that the app shows to its users, so that is tested as well.
  const zones: string[] = [];
  const locations: string[] = [];
  for (const { name, rule } of SCENARIOS) {
    const lines = nginxConfigFor(rule, 1).text.replaceAll('before429', name).split('\n').filter((l) => l && !l.startsWith('#'));
    zones.push(...lines.filter((l) => l.startsWith('limit_req_zone')));
    locations.push(
      `location /${name}/ {`,
      ...lines.filter((l) => !l.startsWith('limit_req_zone')),
      `access_log /var/log/nginx/${name}.combined.log combined;`,
      `access_log /var/log/nginx/${name}.detail.log detail;`,
      `access_log /var/log/nginx/${name}.before429.log before429;`,
      'try_files /index.html =404;',
      '}',
    );
  }
  const template = readFileSync('validation/nginx.conf.template', 'utf8');
  writeFileSync(`${WORK}/nginx.conf`, template.replace('__APP_LOG_FORMAT__', () => NGINX_LOG_FORMAT).replace('__ZONES__', zones.join('\n')).replace('__LOCATIONS__', locations.join('\n')));
}

async function sendTraffic(port: string, plan: Planned[]): Promise<number> {
  const agent = new Agent({ keepAlive: true });
  let failed = 0;
  const pending: Promise<void>[] = [];
  const startedAt = performance.now();
  for (const [id, { atMs, path, client }] of plan.entries()) {
    const wait = atMs - (performance.now() - startedAt);
    if (wait > 1) await sleep(wait);
    pending.push(
      new Promise((resolve) => {
        get({ host: '127.0.0.1', port, path: `${path}?id=${id}`, agent, headers: { 'X-Test-Client': client } }, (response) => {
          response.resume().on('end', resolve);
        }).on('error', () => {
          failed++;
          resolve();
        });
      }),
    );
  }
  await Promise.all(pending);
  agent.destroy();
  return failed;
}

const DECISIONS: Record<string, Decision> = { PASSED: 'allowed', DELAYED: 'delayed', REJECTED: 'blocked' };
const readLines = (file: string) => readFileSync(`${WORK}/logs/${file}`, 'utf8').trim().split('\n');

/** Reads the logs of a scenario. The id in the query string links a line to nginx's decision. */
function readLogs(name: string) {
  const decisions = new Map<string, Decision>();
  const precise: LoggedRequest[] = readLines(`${name}.detail.log`).map((line) => {
    const [id, client, msec, requestTime, status] = line.split(' ');
    const nginx = DECISIONS[status];
    if (!nginx) throw new Error(`Unexpected line in the detail log: ${line}`);
    decisions.set(id, nginx);
    // $msec is when the line was written. Minus $request_time gives the arrival.
    return { client, nginx, timeMs: Math.round(Number(msec) * 1000) - Math.round(Number(requestTime) * 1000) };
  });
  // These two go through the app's own parser.
  const readWithApp = (file: string, hasMilliseconds: boolean): LoggedRequest[] =>
    readLines(file).map((line) => {
      const parsed = parseLine(line);
      const nginx = decisions.get(/\?id=(\d+) /.exec(line)?.[1] ?? '');
      if (!parsed.ok || !nginx || parsed.hasMilliseconds !== hasMilliseconds) throw new Error(`Unexpected line in ${file}: ${line}`);
      return { client: parsed.client, nginx, timeMs: parsed.timeMs };
    });
  return {
    precise,
    combined: readWithApp(`${name}.combined.log`, false),
    appFormat: readWithApp(`${name}.before429.log`, true),
  };
}

function add(a: Agreement, b: Agreement): Agreement {
  return Object.fromEntries(Object.entries(a).map(([key, value]) => [key, value + b[key as keyof Agreement]])) as unknown as Agreement;
}

function table(rows: [string, Agreement][]): string {
  const percent = (part: number, whole: number) => (whole === 0 ? '-' : `${((part / whole) * 100).toFixed(2)}%`);
  const total: [string, Agreement] = ['**All**', rows.map(([, a]) => a).reduce(add)];
  return [
    '| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |',
    '|---|---|---|---|---|---|---|---|',
    ...[...rows, total].map(
      ([title, a]) =>
        `| ${title} | ${a.total} | ${percent(a.bothAllowed + a.bothBlocked, a.total)} | ${a.bothBlocked} | ${a.onlyNginx} | ${a.onlyBefore429} | ${percent(a.sameDecision, a.total)} | ${a.clientCountError} |`,
    ),
  ].join('\n');
}

mkdirSync(`${WORK}/logs`, { recursive: true });
writeConfig();
const plan = planTraffic();
let version = '';
let failed = 0;
try {
  docker('create', '--name', CONTAINER, '-p', '127.0.0.1::80', IMAGE);
  docker('cp', `${WORK}/nginx.conf`, `${CONTAINER}:/etc/nginx/nginx.conf`);
  docker('start', CONTAINER);
  await sleep(1500);
  version = execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', 'nginx -v 2>&1'], { encoding: 'utf8' }).trim();
  const port = docker('port', CONTAINER, '80').split(':').at(-1)!;
  console.log(`${version} on 127.0.0.1:${port}. Sending ${plan.length} requests over ${SECONDS} s.`);
  failed = await sendTraffic(port, plan);
  await sleep(500);
  for (const { name } of SCENARIOS) {
    for (const file of [`${name}.detail.log`, `${name}.combined.log`, `${name}.before429.log`]) {
      docker('cp', `${CONTAINER}:/var/log/nginx/${file}`, `${WORK}/logs/${file}`);
    }
  }
} finally {
  try {
    docker('rm', '-f', CONTAINER);
  } catch {
    // It was never created.
  }
}

const logs = SCENARIOS.map((scenario) => ({ scenario, ...readLogs(scenario.name) }));
const loggedCount = logs.reduce((sum, { precise }) => sum + precise.length, 0);
const compareAll = (source: 'precise' | 'combined' | 'appFormat', timing: 'as-logged' | 'evenly-spread') =>
  table(logs.map((log) => [log.scenario.title, compareWithNginx(log[source], log.scenario.rule, timing)]));

const report = `# Before429 against real nginx

Written by \`npm run validate:nginx\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.

- Server: ${version}, image \`${IMAGE}\`, default number of workers, in Docker
- Traffic: ${plan.length} synthetic requests over ${SECONDS} s from 7 made-up clients per scenario, sent from this machine to 127.0.0.1
- Requests that failed to send: ${failed}. Requests in nginx's log: ${loggedCount}
- Seed ${SEED}. There is no pass mark, and the scenarios were fixed before the first run.

Scenarios:
${SCENARIOS.map(({ title, name }) => {
  const limit = readFileSync(`${WORK}/nginx.conf`, 'utf8').split('\n').filter((l) => l.includes(`zone=${name}`));
  return `- ${title}: \`${limit.join(' ')}\``;
}).join('\n')}

"Same block decision" counts the requests that both blocked or both let through. It looks good by itself when little is blocked, so read it with the columns beside it.

The last column was added after the first run, to explain its differences. For every client it takes how far Before429's number of blocked requests is from nginx's, and adds these up. 0 means the table of clients in the app would be right, even if other requests of the same client were blocked.

## 1. Millisecond times: is the algorithm right?

Arrival is taken as \`$msec - $request_time\` from a special log. Ordinary logs do not have this.

${compareAll('precise', 'as-logged')}

## 2. Ordinary combined log, "as logged": what users get from a log without milliseconds

${compareAll('combined', 'as-logged')}

## 3. Ordinary combined log, "evenly spread"

${compareAll('combined', 'evenly-spread')}

## 4. The log format that the app shows, read by the app's parser

Added in the fourth run. The times are the same as in section 1, so a difference between the two tables would be a mistake in the format or the parser, or requests with the same time in another order.

${compareAll('appFormat', 'as-logged')}
`;

// Every run is kept in a file of its own, so no result can quietly replace another.
let output = 'validation/RESULTS.md';
for (let run = 2; existsSync(output); run++) output = `validation/RESULTS-${run}.md`;
writeFileSync(output, report);
console.log(`${report}\nWritten to ${output}`);
