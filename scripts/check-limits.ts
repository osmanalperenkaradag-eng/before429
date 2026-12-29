// Opens gz files that are small but unpack to a lot. The page must survive and say what happened.
// - different: every line has a new client, a new path and a new user agent, the worst case for memory
// - same: the most requests that are allowed, all from one client
// npm run check:limits -- [different|same] [chrome|firefox|webkit]    Run "npm run build" first.
import { once } from 'node:events';
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { constants, createGzip } from 'node:zlib';
import { type BrowserName, openBuiltApp } from './browser.ts';

const kind = process.argv[2] ?? 'different';
const browserName = (process.argv[3] ?? 'chrome') as BrowserName;
const lines = kind === 'same' ? 20_000_000 : 6_000_000; // 5 million different clients are allowed.
const file = `tmp/${kind}-${browserName}.gz`;
mkdirSync('tmp', { recursive: true });
if (!existsSync(file)) {
  const gzip = createGzip({ level: constants.Z_BEST_SPEED });
  const out = gzip.pipe(createWriteStream(file));
  let block = '';
  for (let i = 0; i < lines; i++) {
    const id = kind === 'same' ? 'a' : i.toString(36);
    block += `${id} - - [10/Mar/2026:08:00:00 +0000] "GET /${id} HTTP/1.1" 200 5 "-" "${id}"\n`;
    if (block.length > 1_000_000) {
      if (!gzip.write(block)) await once(gzip, 'drain');
      block = '';
    }
  }
  gzip.end(block);
  await once(out, 'finish');
}
console.log(`${lines.toLocaleString('en')} lines (${kind}), ${(statSync(file).size / 1e6).toFixed(0)} MB packed`);

const { url, browser, close } = await openBuiltApp(browserName);
const page = await browser.newPage();
let hasCrashed = false;
page.on('crash', () => (hasCrashed = true));
await page.goto(url);
const startedAt = performance.now();
await page.setInputFiles('input[type=file]', file);
let outcome = '';
while (outcome === '' && !hasCrashed && performance.now() - startedAt < 240_000) {
  await new Promise((resolve) => setTimeout(resolve, 500));
  outcome = await page
    .evaluate(() => document.querySelector<HTMLElement>('.message.error, [data-read-ms]')?.innerText ?? '')
    .catch(() => '');
}
console.log(`${browserName}, after ${((performance.now() - startedAt) / 1000).toFixed(1)} s: ${hasCrashed ? 'THE PAGE CRASHED' : outcome || 'NO ANSWER'}`);

let isUsable = false;
if (!hasCrashed) {
  await page.getByRole('button', { name: 'Try sample data' }).click();
  isUsable = await page.getByText('19,995 requests from 601 clients').waitFor({ timeout: 20_000 }).then(() => true, () => false);
}
console.log(isUsable ? 'ok   the page still works afterwards' : 'FAIL the page does not work afterwards');
await close();
process.exit(isUsable ? 0 : 1);
