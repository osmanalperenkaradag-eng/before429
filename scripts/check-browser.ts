// Tries the built app in a real browser, the way a person would. Run "npm run build" first.
// Chrome is the default. Others: npm run check:browser -- firefox (or webkit)
// Screenshots go to tmp/pictures-<browser>/ so that somebody can look at them.
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants, crc32, deflateRawSync, gzipSync } from 'node:zlib';
import type { Page } from 'playwright-core';
import { generateLog } from '../src/sample/generate-log.ts';
import { FORMAT_SAMPLES } from './format-samples.ts';
import { type BrowserName, openBuiltApp } from './browser.ts';

const browserName = (process.argv[2] ?? 'chrome') as BrowserName;
const { url, browser, close } = await openBuiltApp(browserName);
const PICTURES = `tmp/pictures-${browserName}`;
console.log(`${browser.browserType().name()} ${browser.version()}`);
mkdirSync(PICTURES, { recursive: true });

let failures = 0;
function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(detail)}`}`);
}

const outsideRequests: string[] = [];
const pageErrors: string[] = [];
async function openPage(options: Parameters<typeof browser.newPage>[0] = {}) {
  const page = await browser.newPage(options);
  page.on('request', (request) => {
    const target = request.url();
    if (!target.startsWith(url) && !/^(blob|data):/.test(target)) outsideRequests.push(target);
  });
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
  await page.goto(url);
  return page;
}

/** Not in WebKit: there Playwright adds a stylesheet for the picture, which the policy refuses with a console error. */
async function picture(page: Page, name: string) {
  if (browserName !== 'webkit') await page.screenshot({ path: `${PICTURES}/${name}.png`, fullPage: true });
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name });
const runButton = (page: Page) => page.getByRole('button', { name: 'Run', exact: true });
/** Presses Run and waits for the answer: the button is disabled until then. */
async function runAndWait(page: Page) {
  await runButton(page).click();
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#rule-form button[type=submit]')!.disabled);
}
const textFile = (name: string, text: string | Buffer) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const upload = (page: Page, name: string, text: string | Buffer) =>
  page.setInputFiles('input[type=file]', textFile(name, text));

async function mainFlow() {
  const page = await openPage({ viewport: { width: 1200, height: 900 } });
  await page.getByRole('button', { name: 'Try sample data' }).click();
  await heading(page, '2. What was read').waitFor();
  const summary = await page.locator('section[aria-labelledby=summary-title]').innerText();
  check('sample data is read, bad lines are counted', summary.includes('Bad lines: 5 of 20,000'), summary);
  await page.getByText('Show the bad lines').click();
  check('bad lines are listed with a reason', (await page.getByText('Impossible or unreadable date').count()) > 0);

  await runButton(page).click();
  await heading(page, '4. Result').waitFor();
  const result = await page.locator('section[aria-labelledby=results-title]').innerText();
  check('both timing estimates are shown', result.includes('As logged (used below)') && result.includes('Evenly spread'), result);
  check('estimates that are close give no warning', !result.includes('far apart'), result);
  check('the config has the rule', (await page.locator('section[aria-labelledby=config-title] pre').innerText()).includes('burst=20 nodelay'));
  await page.locator('svg').hover();
  await page.locator('.readout', { hasText: 'allowed' }).waitFor({ timeout: 5000 }).catch(() => {});
  check('pointing at the chart reads the numbers', /allowed \d/.test(await page.locator('.readout').innerText()));
  await picture(page, 'one-rule');

  await page.getByLabel('Burst (requests)').fill('');
  await runButton(page).click();
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-invalid'));
  check('an invalid field gets the focus and an error', focused === 'true' && (await page.locator('.field-error').count()) === 1);
  check('old results are marked out of date', await page.getByText('Out of date').isVisible());
  await page.getByLabel('Burst (requests)').fill('0');
  await runAndWait(page);
  await page.getByText('Out of date').waitFor({ state: 'detached' });
  check('burst 0 leaves burst= out of the config', !(await page.locator('section[aria-labelledby=config-title] pre').innerText()).includes('burst='));

  const noBurst = await page.locator('section[aria-labelledby=results-title]').innerText();
  check('burst 0 on whole seconds shows a range and a warning, not one number', /Clients blocked, estimated\s+\d+ to \d+ of 601/.test(noBurst) && noBurst.includes('far apart'), noBurst);
  await picture(page, 'no-burst');

  await page.getByLabel('Compare with a second rule').check();
  await runButton(page).click();
  await page.getByText('Clients blocked only by rule A').waitFor();
  check('two rules are shown side by side', (await page.locator('figure').count()) === 2);
  await picture(page, 'two-rules');

  const stored = await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, document.cookie]);
  check('nothing is stored in the browser', JSON.stringify(stored) === '[0,0,0,""]', stored);
}

/** A valid gz file of the given number of megabytes, all line breaks. The same packed block is repeated. */
function gzipBomb(megabytes: number): Buffer {
  const block = Buffer.alloc(1_000_000, '\n');
  const deflated = deflateRawSync(block, { finishFlush: constants.Z_FULL_FLUSH });
  let checksum = 0;
  for (let i = 0; i < megabytes; i++) checksum = crc32(block, checksum);
  const end = Buffer.alloc(8);
  end.writeUInt32LE(checksum, 0);
  end.writeUInt32LE(megabytes * 1_000_000, 4);
  return Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]), ...Array(megabytes).fill(deflated), Buffer.from([3, 0]), end]);
}

/** One good, one broken and one mixed file for each format. */
async function formats() {
  const page = await openPage({ viewport: { width: 1200, height: 900 } });
  const summary = page.locator('section[aria-labelledby=summary-title]');
  for (const { name, good, broken } of FORMAT_SAMPLES) {
    await upload(page, `${name} good`, good.join('\n'));
    await summary.getByText(`${name} good`).waitFor();
    const read = await summary.innerText();
    check(`${name}: a good file is read`, read.includes(`Format: ${name} (${good.length} requests)`) && read.includes('Bad lines: 0 of'), read);

    await upload(page, `${name} broken`, broken.map(([text]) => text).join('\n'));
    await summary.getByText(`${name} broken`).waitFor();
    await page.getByText('Show the bad lines').click();
    const reasons = await page.getByRole('region', { name: 'Bad lines' }).innerText();
    check(`${name}: broken lines are refused, each with its reason`, broken.every(([, reason]) => reasons.includes(reason)) && (await runButton(page).count()) === 0, reasons);
  }

  const mixed = FORMAT_SAMPLES.flatMap(({ good, broken }) => [...good, broken[0][0]]);
  await upload(page, 'mixed formats', mixed.join('\n'));
  await summary.getByText('mixed formats').waitFor();
  const text = await summary.innerText();
  const n = FORMAT_SAMPLES.length;
  check('a mixed file counts every format and every bad line', FORMAT_SAMPLES.every(({ name, good }) => text.includes(`${name} (${good.length} requests)`)) && text.includes(`Bad lines: ${n} of ${mixed.length}`), text);
}

async function badInput() {
  const page = await openPage();
  const packed = gzipSync([...generateLog(2000, 1)].join('\n'));
  const damaged = Buffer.from(packed);
  damaged[Math.floor(packed.length / 2)] ^= 0xff;
  const brokenGz: [string, Buffer][] = [
    ['cut off', packed.subarray(0, packed.length / 2)],
    ['damaged', damaged],
    ['made of two files', Buffer.concat([packed, packed])],
  ];
  for (const [name, bytes] of brokenGz) {
    await upload(page, `${name}.gz`, bytes);
    const message = page.locator('.message.error', { hasText: 'This gzip file is damaged' });
    await message.waitFor();
    check(`a gz file that is ${name} gives a clear message and no result`, (await runButton(page).count()) === 0);
    await upload(page, 'empty.log', '');
    await message.waitFor({ state: 'detached' });
  }
  await upload(page, 'good.gz', packed);
  await page.getByText('good.gz: 1,999 requests').waitFor();
  check('after damaged files a good gz file is read', true);

  // 2.1 GB of line breaks in about 2 MB.
  await upload(page, 'bomb.gz', gzipBomb(2100));
  await page.getByText('unpacks to more than 2 GB').first().waitFor({ timeout: 90_000 });
  check('a gz file that unpacks to too much is stopped with a message', true);
  await upload(page, 'empty.log', '');
  await page.getByText('No readable requests').waitFor();
  check('an empty file says there is nothing to read', (await runButton(page).count()) === 0);
  await upload(page, 'notes.txt', 'just\nsome\ntext');
  await page.getByText('Bad lines: 3 of 3 (100%)').waitFor();
  check('a file that is not a log shows its bad lines', true);
}

/** Lines as nginx writes them with the log format that the page shows. */
async function milliseconds() {
  const page = await openPage({ viewport: { width: 1200, height: 900 } });
  const at = (msec: string, tail = ` msec=${msec} request_time=0.000`) =>
    `1.2.3.4 - - [10/Oct/2000:13:55:36 +0000] "GET / HTTP/1.1" 200 5 "-" "curl/8"${tail}`;
  // 10 r/s: 100 ms apart is allowed, 50 ms is not.
  const lines = [at('971186136.000'), at('971186136.100'), at('971186136.150')];
  const run = async () => {
    await page.getByLabel('Burst (requests)').fill('0');
    await runAndWait(page);
    await heading(page, '4. Result').waitFor();
    return page.locator('section[aria-labelledby=results-title]').innerText();
  };

  await upload(page, 'precise.log', lines.join('\n'));
  await page.getByText('Every request has its arrival time in milliseconds').waitFor();
  check('milliseconds: there is no timing to choose', (await page.locator('input[name=timing]').count()) === 0);
  const exact = await run();
  check('milliseconds: one result, no estimates', /Requests blocked\s+1 of 3/.test(exact) && !/estimate/i.test(exact), exact);
  await page.getByText('Get one result instead of two estimates').click();
  check('the log format is shown', (await page.locator('#milliseconds pre').innerText()).includes('msec=$msec request_time=$request_time'));
  await picture(page, 'milliseconds');

  await page.getByRole('button', { name: 'Try sample with milliseconds' }).click();
  await page.getByText('Synthetic sample with milliseconds').first().waitFor();
  await page.getByText('Every request has its arrival time in milliseconds').waitFor();
  const sample = await run();
  check('the sample with milliseconds gives one result', /Clients blocked\s+\d+ of/.test(sample) && !/estimate/i.test(sample), sample);

  await upload(page, 'mixed.log', [...lines, at('', '')].join('\n'));
  await page.getByText('Only 3 of 4 requests have milliseconds').waitFor();
  const mixed = await run();
  check('a log with some milliseconds falls back to two estimates', mixed.includes('Requests blocked, estimated'), mixed);
}

/** Apache's vhost_combined, and a log written behind a proxy. */
async function clientAddress() {
  const page = await openPage();
  const line = (client: string, tail = '') => `${client} - - [10/Oct/2000:13:55:36 +0000] "GET / HTTP/1.1" 200 5 "-" "curl/8"${tail}`;
  const resultTable = () => page.getByRole('region', { name: 'Most affected clients' }).innerText();
  const runWithoutBurst = async () => {
    await page.getByLabel('Burst (requests)').fill('0');
    await runAndWait(page);
    await heading(page, '4. Result').waitFor();
  };

  await upload(page, 'vhost.log', Array(3).fill(line('shop.example.com:443 203.0.113.9')).join('\n'));
  await page.getByText('Apache vhost_combined (3 requests)').waitFor();
  await runWithoutBurst();
  const vhost = await resultTable();
  check('vhost_combined: the client is the address, not the site', vhost.includes('203.0.113.9') && !vhost.includes('shop'), vhost);
  await upload(page, 'site.log', [line('shop.example.com 203.0.113.9:5000'), line('shop.example.com 203.0.113.9:5001'), line('10.0.0.1 203.0.113.9')].join('\n'));
  await page.getByText('2 requests from 1 client,').waitFor();
  await runWithoutBurst();
  const site = await resultTable();
  check('site name without a port, and clients with ports: one client', site.includes('203.0.113.9') && !/shop|:500/.test(site), site);
  await page.getByText('Show the bad lines').click();
  check('two addresses in front are a bad line with a reason', await page.getByText('Two addresses before the time').isVisible());
  check('without X-Forwarded-For there is no address to choose', (await page.getByText('Trusted proxies').count()) === 0);

  const proxied = [...Array(120).keys()].map((i) => line('10.0.0.1', ` "9.9.9.${i}, 203.0.113.${i % 2}"`));
  await upload(page, 'proxied.log', proxied.join('\n'));
  await page.getByText('120 of 120 requests come from 10.0.0.1. That may be a proxy').waitFor();
  check('one client with most requests: a hint about a proxy', true);
  await page.getByLabel('X-Forwarded-For at the end').check();
  await page.getByLabel('Trusted proxies').fill('0');
  await page.getByRole('button', { name: 'Read again' }).click();
  check('an invalid number of proxies is refused', await page.getByText('Error: Enter a whole number from 1 to 10.').isVisible());
  await page.getByLabel('Trusted proxies').fill('1');
  await page.getByRole('button', { name: 'Read again' }).click();
  await page.getByText('120 requests from 2 clients').waitFor();
  check('after reading again the focus is on the new summary', (await page.evaluate(() => document.activeElement?.id)) === 'summary-title');
  await runWithoutBurst();
  const chosen = await resultTable();
  check('X-Forwarded-For: the address added by the proxy counts, not the invented one', chosen.includes('203.0.113.1') && !chosen.includes('9.9.9'), chosen);
  check('X-Forwarded-For: the config names the real-IP module', (await page.getByLabel('nginx config, Rule').innerText()).includes('# real_ip_header X-Forwarded-For;'));
}

async function pathFilter() {
  const page = await openPage({ viewport: { width: 1200, height: 900 } });
  await page.getByRole('button', { name: 'Try sample data' }).click();
  await heading(page, '3. Rule').waitFor();
  // From here on the file must not be read again: a second read would replace this mark.
  await page.locator('[data-read-ms]').evaluate((element) => element.setAttribute('data-mark', 'first read'));
  const results = page.locator('section[aria-labelledby=results-title]');
  const config = page.locator('section[aria-labelledby=config-title]');
  const run = async (include: string, exclude: string) => {
    await page.getByLabel('Only these paths').fill(include);
    await page.getByLabel('Leave out these paths').fill(exclude);
    await runAndWait(page);
  };

  await run('/api/', '/api/export');
  await results.getByText('are in the filter').waitFor();
  const text = await results.innerText();
  const kept = Number(/Paths: ([\d,]+) of 19,995 requests/.exec(text)?.[1].replace(',', ''));
  const wanted = [...generateLog(20_000, 1)].filter((line) => line.includes('] "GET /api/orders') && !line.includes('[31/Feb')).length;
  check('the number of requests in the path filter is shown', kept === wanted && kept > 0, { kept, wanted, text });
  const blocks = await config.innerText();
  check('the filter becomes location blocks', blocks.includes('location /api/ {') && blocks.includes('location /api/export {'), blocks);
  check('the file was not read again', (await page.locator('[data-mark="first read"]').count()) === 1);
  await picture(page, 'path-filter');

  await run('/a b', '');
  check('no location is guessed for a prefix with a space', (await config.innerText()).includes('There is no config for this filter'));
  check('a filter that keeps nothing says so', (await results.innerText()).includes('No request is in the filter'));

  await page.getByLabel('Only these paths').fill('api');
  await runButton(page).click();
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  check('an invalid prefix gets the focus and an error', focused === 'TEXTAREA' && (await page.getByText('must start with /').isVisible()), focused);
}

async function burstFinder() {
  const page = await openPage({ viewport: { width: 1200, height: 900 } });
  await page.getByRole('button', { name: 'Try sample data' }).click();
  await heading(page, 'Find a burst').waitFor();
  const section = page.locator('section[aria-labelledby=burst-title]');
  const find = page.getByRole('button', { name: 'Find burst' });

  await page.getByLabel('Clients that may be blocked').fill('x');
  await find.click();
  check('burst finder: an invalid number gets the focus', (await page.evaluate(() => document.activeElement?.getAttribute('aria-invalid'))) === 'true');
  await page.getByLabel('Clients that may be blocked').fill('0');
  await find.click();
  await heading(page, 'Smallest burst for this log').waitFor();
  const text = await section.innerText();
  check('burst finder: whole seconds give two answers', /As logged: burst \d+/.test(text) && /Evenly spread: burst \d+/.test(text), text);
  check('burst finder: it does not sound like a guarantee', text.includes('This only describes the past'));
  const announced = await page.getByRole('status').innerText();
  check('burst finder: the answers are announced', /\d+, as logged; \d+, evenly spread/.test(announced), announced);
  await section.locator('.burst-chart').hover();
  check('burst finder: pointing at the chart reads the numbers', /Burst \d+: \d+ clients? blocked/.test(await section.locator('.readout').innerText()));
  await picture(page, 'burst');

  // The full replay must agree with the finder: no client blocked with the answer, some with one less.
  const burst = Number(/As logged: burst (\d+)/.exec(text)?.[1]);
  await page.getByRole('button', { name: `Use ${burst} in the rule` }).first().click();
  check('burst finder: the answer goes into the rule, which is not run', (await page.getByLabel('Burst (requests)').inputValue()) === String(burst) && (await heading(page, '4. Result').count()) === 0);
  const blockedAsLogged = async () => {
    await runAndWait(page);
    return Number(await page.locator('section[aria-labelledby=results-title] table').first().locator('tbody tr').first().locator('td').first().innerText());
  };
  const enough = await blockedAsLogged();
  await page.getByLabel('Burst (requests)').fill(String(burst - 1));
  const tooSmall = await blockedAsLogged();
  check('burst finder: the full replay agrees', enough === 0 && tooSmall > 0, { burst, enough, tooSmall });
  await page.getByLabel('Only these paths').fill('/api/');
  check('burst finder: a changed path filter marks the answer as out of date', await section.getByText('Out of date').isVisible());
}

async function dropAndTimeZone() {
  // The browser is in Tokyo, the log in New York. Only the log may matter.
  const page = await openPage({ timezoneId: 'Asia/Tokyo' });
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    const line = '1.2.3.4 - - [10/Oct/2000:13:55:36 -0400] "GET / HTTP/1.0" 200 1';
    transfer.items.add(new File([line], 'dropped.log'));
    document.querySelector('h1')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  await page.getByText('dropped.log').first().waitFor();
  const text = await page.locator('section[aria-labelledby=summary-title]').innerText();
  check('dropping a file works', text.includes('1 request from 1 client,'), text);
  check('times use the offset of the log, not of the browser', text.includes('2000-10-10 13:55:36') && text.includes('UTC-04:00'), text);
  check('a log without user agents says so', text.includes('This log has no user agents'), text);
}

async function replacingAndCancelling() {
  const page = await openPage();
  const big = [...generateLog(250_000, 1)].join('\n'); // Under 50 MB, the limit for files sent this way.
  await upload(page, 'big.log', big);
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('reading can be cancelled', (await page.locator('progress').count()) === 0);
  await upload(page, 'big.log', big);
  await page.locator('progress').waitFor();
  await page.getByRole('button', { name: 'Try sample data' }).click();
  await heading(page, '2. What was read').waitFor();
  await page.waitForTimeout(1500); // Time for a late answer about big.log to arrive, if it could.
  const text = await page.locator('section[aria-labelledby=summary-title]').innerText();
  check('a second file replaces the first one midway', text.includes('Synthetic sample data'), text);
}

async function keyboardAndNarrowScreen() {
  const page = await openPage({ viewport: { width: 360, height: 740 } });
  const tabTo = async (matches: string, key = 'Tab') => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press(key);
      const label = await page.evaluate(() => {
        const element = document.activeElement as HTMLInputElement | null;
        // After the last element Tab leaves the page. Then the body is active, which contains every text.
        if (element === null || (element as HTMLElement) === document.body) return '';
        return element.labels?.[0]?.innerText ?? element.innerText;
      });
      if (label.includes(matches)) return true;
    }
    return false;
  };
  check('the file button can be reached with Tab', await tabTo('Choose a file'));
  await tabTo('Try sample data');
  await page.keyboard.press('Enter');
  await heading(page, '3. Rule').waitFor();
  check('the compare checkbox can be reached with Tab', await tabTo('Compare with a second rule'));
  await page.keyboard.press('Space');
  await tabTo('Run');
  await page.keyboard.press('Enter');
  await heading(page, '4. Result').waitFor();
  const announced = await page.getByRole('status').innerText();
  check('results are announced to screen readers', /Rule A: .* blocked\. Rule B/.test(announced), announced);
  check('the burst finder can be reached with Tab', await tabTo('Find burst'));
  await page.keyboard.press('Enter');
  await heading(page, 'Smallest burst for this log').waitFor();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  check('nothing sticks out at 360 px', width === 360, width);
  await picture(page, 'narrow');

  // The path filter, by keyboard alone.
  check('the path filter can be reached with Shift+Tab', await tabTo('Only these paths', 'Shift+Tab'));
  await page.keyboard.type('/api/');
  await tabTo('Run');
  await page.keyboard.press('Enter');
  await page.getByText('are in the filter').first().waitFor();
  const filteredWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  check('nothing sticks out at 360 px with a path filter and location blocks', filteredWidth === 360, filteredWidth);

  // The choice of the client address, by keyboard, with every folded text open.
  await page.goto(url);
  const forwarded = '10.0.0.1 - - [10/Oct/2000:13:55:36 +0000] "GET / HTTP/1.1" 200 5 "-" "curl/8" "2001:db8:1111:2222:3333:4444:5555:6666, 203.0.113.5, 203.0.113.6"';
  await upload(page, 'proxied.log', Array(100).fill(forwarded).join('\n'));
  await page.getByText('Client address', { exact: true }).waitFor();
  await page.evaluate(() => document.querySelectorAll('details').forEach((element) => (element.open = true)));
  check('the client address choice can be reached with Tab', await tabTo('The first field of the line'));
  await page.keyboard.press('ArrowDown');
  await tabTo('Read again');
  const openWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  check('nothing sticks out at 360 px with everything open', openWidth === 360, openWidth);
  await picture(page, 'narrow-client');
  await page.keyboard.press('Enter');
  await page.getByText('Clients are taken from X-Forwarded-For').waitFor();
  check('the client address can be chosen by keyboard alone', true);
}

/** Tries to send something to a local listener from the page and from the app's own worker. */
async function privacyProof() {
  const received: string[] = [];
  const listener = createServer((request, response) => {
    received.push(request.url ?? '');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.end();
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const target = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;

  // Runs in the page or worker. Every attempt is allowed to fail.
  const tryToSend = async (base: string) => {
    const attempts = [
      () => fetch(`${base}/fetch`, { mode: 'no-cors' }),
      () => new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.onloadend = resolve;
        xhr.open('GET', `${base}/xhr`);
        xhr.send();
      }),
      () => new Promise((resolve) => {
        const socket = new WebSocket(`${base.replace('http', 'ws')}/websocket`);
        socket.onclose = socket.onerror = resolve;
      }),
    ];
    for (const attempt of attempts) await attempt().catch(() => {});
  };

  // Not openPage: this page causes policy errors on purpose.
  const page = await browser.newPage();
  await page.goto(url);
  await page.getByRole('button', { name: 'Try sample data' }).click();
  await heading(page, '2. What was read').waitFor();
  const [worker] = page.workers();
  check('the worker is a blob', worker?.url().startsWith('blob:'), worker?.url());
  await page.evaluate(tryToSend, target);
  check('the page cannot send anything', received.length === 0, received);
  await worker.evaluate(tryToSend, target);
  check('the app’s own worker cannot send anything', received.length === 0, received);

  // The same attempts without the policy must arrive, or the two checks above prove nothing.
  const context = await browser.newContext({ bypassCSP: true });
  const unprotected = await context.newPage();
  if (browserName === 'webkit') {
    // bypassCSP does not lift a policy from a meta tag there, so the tag is taken out.
    await unprotected.route(url, async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      await route.fulfill({ response, body: html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') });
    });
  }
  await unprotected.goto(url);
  await unprotected.evaluate(tryToSend, target);
  check('control: without the policy the same attempts arrive', received.length >= 2, received);
  listener.closeAllConnections();
  listener.close();
}

const flows = [mainFlow, badInput, formats, milliseconds, clientAddress, pathFilter, burstFinder, dropAndTimeZone, replacingAndCancelling, keyboardAndNarrowScreen, privacyProof];
await Promise.all(
  flows.map((flow) => flow().catch((error) => check(`${flow.name} finished`, false, String(error).slice(0, 600)))),
);
check('no request left for another address', outsideRequests.length === 0, outsideRequests);
check('no errors in the console', pageErrors.length === 0, pageErrors);

await close();
console.log(failures === 0 ? '\nAll browser checks passed.' : `\n${failures} browser check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
