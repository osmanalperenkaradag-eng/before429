import { looksLikeAlb, parseAlbLine } from './alb-line.ts';
import { parseJsonLine } from './json-line.ts';
import type { ParsedLine } from './parsed-line.ts';
import { parseTextLine } from './text-line.ts';

/** Every line is looked at on its own, so a file may mix formats. */
export function parseLine(line: string): ParsedLine {
  if (line.startsWith('{')) return parseJsonLine(line);
  if (looksLikeAlb(line)) return parseAlbLine(line);
  return parseTextLine(line);
}
