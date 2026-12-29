import { expect, test } from 'vitest';
import { nginxConfigFor } from './nginx-config.ts';

test('nginx mode is exact', () => {
  const { exact, notes, text } = nginxConfigFor({ kind: 'nginx', rate: 10, per: 'second', burst: 20, nodelay: true }, 5);
  expect({ exact, notes }).toEqual({ exact: true, notes: [] });
  expect(text).toContain('limit_req_zone $binary_remote_addr zone=before429:10m rate=10r/s;');
  expect(text).toContain('limit_req zone=before429 burst=20 nodelay;');
  expect(text).toContain('limit_req_status 429;');
  expect(text).toContain('# limit_req_dry_run on;');
});

test('burst=0 is a config error in nginx, so it is left out', () => {
  const { text } = nginxConfigFor({ kind: 'nginx', rate: 10, per: 'minute', burst: 0, nodelay: true }, 5);
  expect(text).toContain('rate=10r/m;');
  expect(text).toContain('limit_req zone=before429 nodelay;');
  expect(text).not.toContain('burst=');
});

test('the zone grows with the number of clients (about 8,000 per MB)', () => {
  const { text } = nginxConfigFor({ kind: 'nginx', rate: 1, per: 'second', burst: 0, nodelay: false }, 100_001);
  expect(text).toContain('zone=before429:13m');
});

test('a token bucket with a whole rate per second is exact', () => {
  const config = nginxConfigFor({ kind: 'token-bucket', capacity: 5, refillTokens: 20, refillSeconds: 10 }, 5);
  expect(config.exact).toBe(true);
  expect(config.text).toContain('rate=2r/s;');
  expect(config.text).toContain('burst=4 nodelay;');
});

test('a token bucket with a rounded rate is an approximation and says so', () => {
  const config = nginxConfigFor({ kind: 'token-bucket', capacity: 1, refillTokens: 1, refillSeconds: 7 }, 5);
  expect(config.exact).toBe(false);
  expect(config.text).toContain('rate=8r/m;'); // 60 / 7 = 8.57
  expect(config.notes.join(' ')).toContain('rounded down');
});

test.each(['fixed-window', 'sliding-window'] as const)('a %s is an approximation', (kind) => {
  const config = nginxConfigFor({ kind, limit: 100, windowSeconds: 60 }, 5);
  expect(config.exact).toBe(false);
  expect(config.text).toContain('rate=100r/m;');
  expect(config.text).toContain('burst=99 nodelay;');
  expect(config.notes.join(' ')).toContain('decide differently');
});

test('the lowest rate nginx accepts is 1r/m, which is faster than the rule', () => {
  const config = nginxConfigFor({ kind: 'fixed-window', limit: 1, windowSeconds: 3600 }, 5);
  expect(config.text).toContain('rate=1r/m;');
  expect(config.notes.join(' ')).toContain('faster than your rule');
});

test('a client from X-Forwarded-For needs the real-IP module, which only the user can fill in', () => {
  const rule = { kind: 'nginx', rate: 10, per: 'second', burst: 0, nodelay: false } as const;
  const { text, notes } = nginxConfigFor(rule, 5, { clientSource: { kind: 'forwarded-for', trustedProxies: 2 } });
  expect(text).toContain('# set_real_ip_from 192.0.2.1;');
  expect(text).toContain('# real_ip_header X-Forwarded-For;');
  expect(text).toContain('# real_ip_recursive on;');
  expect(notes.join(' ')).toContain('limits the proxy itself');
  expect(nginxConfigFor(rule, 5, { clientSource: { kind: 'first-field' } })).toEqual(nginxConfigFor(rule, 5));
});

test('a path filter becomes location blocks that share one zone', () => {
  const rule = { kind: 'nginx', rate: 10, per: 'second', burst: 5, nodelay: false } as const;
  const { text, exact } = nginxConfigFor(rule, 5, { locations: { limited: ['/api/', '/login'], unlimited: ['/api/health'] } });
  expect(exact).toBe(true);
  expect(text).toContain(`location /api/ {
    limit_req zone=before429 burst=5;
    limit_req_status 429;`);
  expect(text).toContain('location /login {\n    limit_req zone');
  expect(text).toMatch(/location \/api\/health \{\n    # No limit here\.[^}]*\}/);
  expect(text.match(/limit_req_zone/g)).toHaveLength(1);
  expect(text.match(/limit_req zone/g)).toHaveLength(2);
});
