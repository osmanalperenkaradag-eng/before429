// Optional: downloads a real, public log from 1995 to try the app on (about 21 MB, 205 MB unpacked).
// It goes to data/, which git ignores. Source: https://ita.ee.lbl.gov/html/contrib/NASA-HTTP.html
import { createWriteStream, existsSync, mkdirSync, openAsBlob, renameSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { readLog } from '../src/parser/read-log.ts';

const SOURCE = 'https://ita.ee.lbl.gov/traces/NASA_access_log_Jul95.gz';
const TARGET = 'data/nasa-jul95.log';

if (!existsSync(TARGET)) {
  mkdirSync('data', { recursive: true });
  console.log(`Downloading ${SOURCE}`);
  const response = await fetch(SOURCE);
  if (!response.ok || !response.body) throw new Error(`The server answered ${response.status}.`);
  // Written under another name first, so a broken download is never taken for the real file.
  await pipeline(Readable.fromWeb(response.body as ReadableStream), createGunzip(), createWriteStream(`${TARGET}.part`));
  renameSync(`${TARGET}.part`, TARGET);
}

const { summary, clients } = await readLog(await openAsBlob(TARGET));
console.log(`${TARGET}: ${summary.totalLines} lines, ${summary.requests} requests, ${clients.length} clients, ${summary.badLines} bad lines`);
for (const bad of summary.badSamples.slice(0, 5)) console.log(`  line ${bad.lineNumber}: ${bad.text}`);
