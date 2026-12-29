// Takes the pictures in README.md from the built app with its sample data. Run "npm run build" first.
import { mkdirSync } from 'node:fs';
import { openBuiltApp } from './browser.ts';

const FOLDER = 'docs/screenshots';
mkdirSync(FOLDER, { recursive: true });

const { url, browser, close } = await openBuiltApp();
const page = await browser.newPage({ viewport: { width: 960, height: 900 } });
const section = (title: string) => page.locator(`section[aria-labelledby=${title}]`);
const run = () => page.getByRole('button', { name: 'Run', exact: true }).click();
await page.goto(url);

await page.getByRole('button', { name: 'Try sample with milliseconds' }).click();
await page.getByRole('heading', { name: '3. Rule' }).waitFor();
await run();
await section('results-title').screenshot({ path: `${FOLDER}/result.png` });

await page.getByRole('button', { name: 'Try sample data' }).click();
await page.getByText('Times are whole seconds').waitFor();
await page.getByLabel('Only these paths').fill('/api/');
await page.getByLabel('Leave out these paths').fill('/api/export');
await run();
await section('config-title').screenshot({ path: `${FOLDER}/path-filter.png` });

await page.getByLabel('Only these paths').fill('');
await page.getByLabel('Leave out these paths').fill('');
await page.getByLabel('Clients that may be blocked').fill('4');
await page.getByRole('button', { name: 'Find burst' }).click();
await page.getByRole('heading', { name: 'Smallest burst for this log' }).waitFor();
await section('burst-title').screenshot({ path: `${FOLDER}/burst-finder.png` });

await close();
console.log(`Three pictures written to ${FOLDER}/`);
