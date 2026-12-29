// Measures the built app in Chrome on a synthetic log of 1,000,000 lines and writes BENCHMARK-<n>.md.
// Every run gets a file of its own, so an old measurement is never replaced.
// There is no pass mark: whatever comes out is written down. Run "npm run build" first.
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import type { Page } from 'playwright-core';
import { openBuiltApp } from './browser.ts';
import { writeLog } from './make-log.ts';

const LINES = 1_000_000;
const LOG = 'data/bench.log';
const ROUNDS = 5;

await writeLog(LOG, LINES);
const sizeMb = statSync(LOG).size / 1e6;

// Runs in the page: remembers the longest pause between two timer ticks. If the
// main thread were busy, clicks and typing would wait that long too.
function watchMainThread() {
  let last = performance.now();
  const state = { longestGapMs: 0 };
  setInterval(() => {
    const now = performance.now();
    state.longestGapMs = Math.max(state.longestGapMs, now - last);
    last = now;
  }, 5);
  Object.assign(window, { mainThread: state });
}

const resetGap = (page: Page) => page.evaluate(() => void ((window as any).mainThread.longestGapMs = 0));
const longestGap = (page: Page) => page.evaluate(() => (window as any).mainThread.longestGapMs as number);
const readNumber = async (page: Page, attribute: string) =>
  Number(await page.locator(`[${attribute}]`).first().getAttribute(attribute, { timeout: 120_000 }));

const { url, browser, close } = await openBuiltApp();
const rows: number[][] = [];
let requests = '';
for (let round = 0; round < ROUNDS; round++) {
  const page = await browser.newPage();
  await page.addInitScript(watchMainThread);
  await page.goto(url);
  await page.waitForTimeout(300);

  await resetGap(page);
  await page.setInputFiles('input[type=file]', LOG);
  const readMs = await readNumber(page, 'data-read-ms');
  const readGapMs = await longestGap(page);
  requests = await page.locator('[data-read-ms]').first().innerText();

  await resetGap(page);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const replayMs = await readNumber(page, 'data-replay-ms');
  rows.push([readMs, replayMs, readGapMs, await longestGap(page)]);
  await page.close();
}
const version = browser.version();
await close();

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const format = (values: number[]) => values.map((v) => v.toFixed(0)).join(' | ');
const medians = [0, 1, 2, 3].map((column) => median(rows.map((row) => row[column])));

const report = `# Benchmark

Written by \`npm run bench\`. The built app reads a synthetic log in Chrome.

- Date: ${new Date().toISOString().slice(0, 10)}
- File: ${LINES.toLocaleString('en')} lines, ${sizeMb.toFixed(0)} MB, combined format, seed 1
- The page reported: ${requests.replace(/\s+/g, ' ')}
- Machine: ${cpus()[0].model.trim()}, ${cpus().length} threads, ${(totalmem() / 2 ** 30).toFixed(0)} GB memory, Windows ${release()}
- Chrome ${version}, headless
- Rule: the form's starting rule (nginx 10r/s burst=20 nodelay). One run replays it twice, once per timing estimate.

All values in milliseconds.

| Round | Read the file | Run the rule | Longest page pause while reading | Longest page pause while running |
|---|---|---|---|---|
${rows.map((row, i) => `| ${i + 1} | ${format(row)} |`).join('\n')}
| **Median** | ${format(medians)} |

"Longest page pause" is the longest time between two ticks of a 5 ms timer on the page's main thread. It shows how long a click could have waited.

These numbers are from one machine. The file was already in the disk cache, because the script had just written it. Files above a million lines were not measured.
`;
let output = 'BENCHMARK-2.md';
for (let run = 3; existsSync(output); run++) output = `BENCHMARK-${run}.md`;
writeFileSync(output, report);
console.log(`${report}\nWritten to ${output}`);
