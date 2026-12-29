import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { GzipError, MAX_LINE_CHARS, readLog } from './read-log.ts';

const line = (client: number, second = 1) =>
  `10.0.${client >> 8}.${client & 255} - - [10/Oct/2000:13:55:0${second} +0000] "GET /p${client} HTTP/1.1" 200 5 "-" "curl/8"`;
const TEXT = Array.from({ length: 5000 }, (_, i) => line(i % 700, i % 9)).join('\n');
const packed = gzipSync(TEXT);
const blob = (...parts: (string | Uint8Array<ArrayBuffer>)[]) => new Blob(parts);

test('a gz file gives the same result as the plain one', async () => {
  const progress: number[] = [];
  const unpacked = await readLog(blob(Uint8Array.from(packed)), { onProgress: (bytes) => progress.push(bytes) });
  expect(unpacked).toEqual(await readLog(blob(TEXT)));
  expect(progress.at(-1)).toBe(packed.length);
});

const damaged = Uint8Array.from(packed);
damaged[Math.floor(packed.length / 2)] ^= 0xff;

test.each([
  ['cut off', Uint8Array.from(packed.subarray(0, packed.length / 2))],
  ['cut in the checksum', Uint8Array.from(packed.subarray(0, -3))],
  ['one byte changed', damaged],
  ['only the signature', Uint8Array.of(0x1f, 0x8b)],
  ['two files joined', Uint8Array.from(Buffer.concat([packed, packed]))],
])('a gz file that is %s gives an error, not part of a result', async (_name, bytes) => {
  await expect(readLog(blob(bytes))).rejects.toThrow(GzipError);
});

test('stops when a small file unpacks to too much', async () => {
  const bomb = Uint8Array.from(gzipSync(Buffer.alloc(5_000_000, '\n')));
  expect(bomb.length).toBeLessThan(10_000);
  await expect(readLog(blob(bomb), { maxUnpackedBytes: 1_000_000 })).rejects.toThrow(/unpacks to more than/);
});

test('stops at too many requests, plain or gz', async () => {
  await expect(readLog(blob(TEXT), { maxRequests: 4999 })).rejects.toThrow(/more than 4,999 requests/);
  await expect(readLog(blob(Uint8Array.from(packed)), { maxRequests: 4999 })).rejects.toThrow(/more than 4,999 requests/);
  expect((await readLog(blob(TEXT), { maxRequests: 5000 })).summary.requests).toBe(5000);
});

test('stops at too many different clients or paths, which cost the most memory', async () => {
  await expect(readLog(blob(TEXT), { maxDifferent: 699 })).rejects.toThrow(/more than 699 different clients/);
  const onePerson = TEXT.replaceAll(/^\S+/gm, 'a');
  await expect(readLog(blob(onePerson), { maxDifferent: 699 })).rejects.toThrow(/more than 699 different paths/);
  expect((await readLog(blob(TEXT), { maxDifferent: 700 })).clients).toHaveLength(700);
});

test('an endless line is one bad line and is not kept in memory', async () => {
  const text = `${line(1)}\n${'x'.repeat(3_000_000)}\n${line(2)}`;
  for (const file of [blob(text), blob(Uint8Array.from(gzipSync(text)))]) {
    const { summary } = await readLog(file, { sliceSize: 10_000 });
    expect(summary).toMatchObject({ totalLines: 3, requests: 2, badLines: 1 });
    expect(summary.badSamples[0]).toMatchObject({ lineNumber: 2, reason: expect.stringContaining('65,536') });
  }
});

test('the longest allowed line is still read', async () => {
  const fill = (length: number) => line(1).replace('curl/8', 'x'.repeat(length - line(1).length + 6));
  expect((await readLog(blob(`${fill(MAX_LINE_CHARS)}\r\n`))).summary.requests).toBe(1);
  expect((await readLog(blob(`${fill(MAX_LINE_CHARS + 1)}\r\n`))).summary.requests).toBe(0);
});
