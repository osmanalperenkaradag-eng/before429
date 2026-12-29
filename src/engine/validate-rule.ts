export const MAX_INPUT = 1_000_000;

/** Reads a form field. Plain digits only, so "1e3" and "1.5" are refused instead of guessed at. */
export function parseWholeNumber(text: string, min: number, max = MAX_INPUT): { value: number } | { error: string } {
  const trimmed = text.trim();
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || value < min || value > max) {
    return { error: `Enter a whole number from ${min} to ${max.toLocaleString('en-US')}.` };
  }
  return { value };
}
