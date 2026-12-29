import { expect, test } from 'vitest';
import { cleanPath, pathFromRequest, unescapeLogText } from './clean-path.ts';

test.each([
  ['/api/x?y=/z', '/api/x'],
  ['/%61pi//x', '/api/x'],
  ['/static/../api/x', '/api/x'],
  ['http://www.example.com:80/api', '/api'],
  ['HTTPS://example.com', '/'],
  ['http://example.com?x=1', '/'],
  ['/api#part', '/api'],
  ['/', '/'],
  ['//', '/'],
  ['/a/./b/.', '/a/b/'],
  ['/a/b/..', '/a/'],
  ['/a//../b', '/b'],
  ['/.well-known/x', '/.well-known/x'],
  ['/a..b/...', '/a..b/...'],
  ['/a%2Fb', '/a/b'],
  ['/a/%2e%2E/b', '/b'],
  ['/a%3Fb?c', '/a?b'],
  ['/100%25', '/100%'],
  ['/%2561', '/%61'], // Decoded once, not twice.
  ['/caf%C3%A9', '/café'],
])('%s becomes %s', (target, path) => {
  expect(cleanPath(target)).toBe(path);
});

test.each(['*', '', 'example.com:443', '/%zz', '/%4', '/a%00b', '/../x', '/a/../../x'])(
  'nginx would not look for a location for %j',
  (target) => {
    expect(cleanPath(target)).toBeNull();
  },
);

test.each([
  ['GET /a HTTP/1.1', '/a'],
  ['GET /a', '/a'],
  ['', null],
  ['-', null],
  ['\\x16\\x03\\x01', null],
  ['GET /a b HTTP/1.1', null],
  ['get /a HTTP/1.1', null],
])('the path in the request line %j is %j', (request, path) => {
  expect(pathFromRequest(request)).toBe(path);
});

test('text logs write some characters as escapes', () => {
  expect(unescapeLogText('/caf\\xC3\\xA9/\\"\\\\')).toBe('/café/"\\');
  expect(unescapeLogText('/plain')).toBe('/plain');
});
