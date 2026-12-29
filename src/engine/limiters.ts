export type Rule =
  | { kind: 'fixed-window'; limit: number; windowSeconds: number }
  | { kind: 'sliding-window'; limit: number; windowSeconds: number }
  | { kind: 'token-bucket'; capacity: number; refillTokens: number; refillSeconds: number }
  | { kind: 'nginx'; rate: number; per: 'second' | 'minute'; burst: number; nodelay: boolean };

/** Delayed requests are served, only later. They are not blocked. */
export type Decision = 'allowed' | 'delayed' | 'blocked';

/**
 * The limit state of one client. Times are in milliseconds and never go down.
 *
 * In every algorithm a blocked request costs nothing: it uses no quota and no
 * token, and leaves the state exactly as it was. nginx works this way.
 */
export interface Limiter {
  decide(timeMs: number): Decision;
}

export function createLimiter(rule: Rule): Limiter {
  switch (rule.kind) {
    case 'fixed-window':
      return new FixedWindow(rule.limit, rule.windowSeconds);
    case 'sliding-window':
      return new SlidingWindow(rule.limit, rule.windowSeconds);
    case 'token-bucket':
      return new TokenBucket(rule.capacity, rule.refillTokens, rule.refillSeconds);
    case 'nginx':
      return new NginxLimitReq(rule.rate, rule.per, rule.burst, rule.nodelay);
  }
}

/** Counts accepted requests per window. Windows start at multiples of their length since 1970, UTC. */
class FixedWindow implements Limiter {
  private window = -Infinity;
  private accepted = 0;
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowSeconds: number) {
    this.limit = limit;
    this.windowMs = windowSeconds * 1000;
  }

  decide(timeMs: number): Decision {
    const window = Math.floor(timeMs / this.windowMs);
    if (window !== this.window) {
      this.window = window;
      this.accepted = 0;
    }
    if (this.accepted >= this.limit) return 'blocked';
    this.accepted++;
    return 'allowed';
  }
}

/** Allows a request if fewer than `limit` were accepted in the window that ends now. */
class SlidingWindow implements Limiter {
  private readonly acceptedTimes: number[] = [];
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowSeconds: number) {
    this.limit = limit;
    this.windowMs = windowSeconds * 1000;
  }

  decide(timeMs: number): Decision {
    // Times are in order, so only the request accepted `limit` places ago matters:
    // if that one has expired, fewer than `limit` are left in the window.
    const oldest = this.acceptedTimes[this.acceptedTimes.length - this.limit];
    if (oldest !== undefined && oldest > timeMs - this.windowMs) return 'blocked';
    this.acceptedTimes.push(timeMs);
    return 'allowed';
  }
}

/**
 * Starts full. A request costs one token.
 *
 * To avoid rounding, the level is kept in whole units instead of fractions of a
 * token: one token is `refillSeconds * 1000` units, so each millisecond adds
 * exactly `refillTokens` units.
 */
class TokenBucket implements Limiter {
  private level: number;
  private lastMs = 0;
  private readonly full: number;
  private readonly token: number;
  private readonly unitsPerMs: number;

  constructor(capacity: number, refillTokens: number, refillSeconds: number) {
    this.token = refillSeconds * 1000;
    this.unitsPerMs = refillTokens;
    this.full = capacity * this.token;
    this.level = this.full;
  }

  decide(timeMs: number): Decision {
    this.level = Math.min(this.full, this.level + (timeMs - this.lastMs) * this.unitsPerMs);
    this.lastMs = timeMs;
    if (this.level < this.token) return 'blocked';
    this.level -= this.token;
    return 'allowed';
  }
}

/**
 * The same whole-number steps as ngx_http_limit_req_module.c, in thousandths of a request.
 * `excess` is how far the client is ahead of the allowed rate.
 */
class NginxLimitReq implements Limiter {
  excess = 0;
  private lastMs: number | null = null;
  private readonly rate: number;
  private readonly maxExcess: number;
  private readonly nodelay: boolean;

  constructor(rate: number, per: 'second' | 'minute', burst: number, nodelay: boolean) {
    this.rate = Math.trunc((rate * 1000) / (per === 'minute' ? 60 : 1));
    this.maxExcess = burst * 1000;
    this.nodelay = nodelay;
  }

  decide(timeMs: number): Decision {
    if (this.lastMs === null) {
      this.lastMs = timeMs;
      return 'allowed';
    }
    const drained = Math.trunc((this.rate * (timeMs - this.lastMs)) / 1000);
    const excess = Math.max(0, this.excess - drained + 1000);
    if (excess > this.maxExcess) return 'blocked';

    this.excess = excess;
    this.lastMs = timeMs;
    const delayMs = this.nodelay ? 0 : Math.trunc((excess * 1000) / this.rate);
    return delayMs > 0 ? 'delayed' : 'allowed';
  }
}

/** The highest `excess` of one client when nothing is ever blocked. */
export function peakExcess(rate: number, per: 'second' | 'minute', times: Iterable<number>): number {
  const limiter = new NginxLimitReq(rate, per, Infinity, true);
  let peak = 0;
  for (const time of times) {
    limiter.decide(time);
    peak = Math.max(peak, limiter.excess);
  }
  return peak;
}
