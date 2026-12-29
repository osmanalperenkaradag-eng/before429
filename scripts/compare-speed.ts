// Measures two builds of the app on the same file, in turns, so that both meet the same conditions.
// node scripts/compare-speed.ts <old dist folder> <log file> [rounds]    Run "npm run build" first.
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const [oldDist, file, rounds = '7'] = process.argv.slice(2);
const builds = [
  { name: 'old', dist: oldDist, port: 4801, read: [] as number[], run: [] as number[] },
  { name: 'new', dist: 'dist', port: 4802, read: [] as number[], run: [] as number[] },
];
const servers = await Promise.all(
  builds.map(({ dist, port }) => preview({ configFile: false, build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true }, logLevel: 'error' })),
);
const browser = await chromium.launch({ channel: 'chrome' });

for (let round = 0; round < Number(rounds); round++) {
  // Old first in one round, new first in the next.
  for (const build of round % 2 === 0 ? builds : builds.toReversed()) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${build.port}/`);
    const numberIn = async (name: string) => Number(await page.locator(`[${name}]`).first().getAttribute(name, { timeout: 120_000 }));
    await page.setInputFiles('input[type=file]', file);
    build.read.push(await numberIn('data-read-ms'));
    if (round === 0) console.log(`${build.name}: ${(await page.locator('section[aria-labelledby=summary-title]').innerText()).split('\n').filter((l) => /requests from|Bad lines/.test(l)).join(' ')}`);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    build.run.push(await numberIn('data-replay-ms'));
    await page.close();
  }
}
const version = browser.version();
await browser.close();
await Promise.all(servers.map((server) => server.close()));

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const list = (values: number[]) => values.map((value) => value.toFixed(0)).join(', ');
console.log(`Chrome ${version}, ${rounds} rounds, in milliseconds`);
for (const { name, read, run } of builds) console.log(`${name}: read ${list(read)} (median ${median(read).toFixed(0)}); run ${list(run)} (median ${median(run).toFixed(0)})`);
const change = (key: 'read' | 'run') => ((median(builds[1][key]) / median(builds[0][key]) - 1) * 100).toFixed(1);
console.log(`new against old: read ${change('read')}%, run ${change('run')}%`);
