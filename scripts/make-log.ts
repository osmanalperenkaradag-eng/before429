// Writes a synthetic combined log: npm run make-log -- [lines] [file]
import { once } from 'node:events';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateLog } from '../src/sample/generate-log.ts';

export async function writeLog(path: string, lineCount: number, seed = 1) {
  mkdirSync(dirname(path), { recursive: true });
  const out = createWriteStream(path);
  let block = '';
  for (const line of generateLog(lineCount, seed)) {
    block += `${line}\n`;
    if (block.length > 1_000_000) {
      if (!out.write(block)) await once(out, 'drain');
      block = '';
    }
  }
  out.end(block);
  await once(out, 'finish');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = Number(process.argv[2] ?? 1_000_000);
  const path = process.argv[3] ?? 'data/synthetic.log';
  await writeLog(path, lines);
  console.log(`Wrote ${lines.toLocaleString('en')} lines to ${path}`);
}
