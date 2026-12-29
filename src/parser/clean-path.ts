/**
 * nginx compares a `location` with a cleaned path, but logs the raw one. These are the same steps:
 * cut off host and query, decode %XX once, resolve "." and "..", merge repeated slashes.
 * Null means that nginx answers 400 before it looks for a location.
 */
export function cleanPath(target: string): string | null {
  let path = target;
  if (!path.startsWith('/')) {
    // Some clients send the whole address: "GET http://example.com/api".
    const absolute = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*(.*)$/i.exec(path);
    if (!absolute) return null;
    path = absolute[1].startsWith('/') ? absolute[1] : `/${absolute[1]}`;
  }
  const end = path.search(/[?#]/);
  if (end >= 0) path = path.slice(0, end);

  if (path.includes('%')) {
    if (/%(?![\da-f]{2})|%00/i.test(path)) return null;
    path = decodeBytes(path, /(?:%[\da-f]{2})+/gi, '%');
  }
  // Most paths have nothing to resolve.
  return path.includes('//') || path.includes('/.') ? resolve(path) : path;
}

/** The cleaned path of a request line such as "GET /api?x=1 HTTP/1.1". */
export function pathFromRequest(request: string): string | null {
  const target = /^[A-Z_-]+ (\S+)(?: HTTP\/\d\.\d)?$/.exec(request)?.[1];
  return target === undefined ? null : cleanPath(target);
}

/** Text logs write quotes, backslashes and bytes outside ASCII as \", \\ and \xC3\xA9. */
export function unescapeLogText(text: string): string {
  if (!text.includes('\\')) return text;
  return decodeBytes(text, /(?:\\x[\da-f]{2})+/gi, '\\x').replace(/\\(["\\])/g, '$1');
}

/** Turns runs such as %C3%A9 into characters. Several bytes can make one character. */
function decodeBytes(text: string, runs: RegExp, marker: string): string {
  return text.replace(runs, (run) => {
    const bytes = run.split(marker).slice(1).map((hex) => parseInt(hex, 16));
    return new TextDecoder().decode(Uint8Array.from(bytes));
  });
}

function resolve(path: string): string | null {
  const parts = path.split('/');
  const last = parts.at(-1)!;
  const kept: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part !== '..') kept.push(part);
    else if (kept.pop() === undefined) return null; // Above the root.
  }
  const isFolder = last === '' || last === '.' || last === '..';
  return `/${kept.join('/')}${isFolder && kept.length > 0 ? '/' : ''}`;
}
