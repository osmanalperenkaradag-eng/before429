# How does Before429 work?

Before429 answers a single question: "If this rule had been live while this log was written, whom would it have blocked?" It replays the past. It does not predict the future.

## The path of the data

1. **Reading** (`src/parser/read-log.ts`). The file is read inside a Web Worker in slices of 4 MB. A line that is cut at the end of a slice is put in front of the next slice. `TextDecoder` holds back a cut character (for example an "ü" split in two) in the same way. Tests read a file in slices of 1 byte and show that the result does not change.
2. **Keeping.** The text of the log is not kept in memory. Only three numbers stay for each request: time, client number and path number. Each different path is stored once, without its query (the part after `?`). A small summary is kept for each client.
3. **Grouping** (`group-by-client.ts`). Requests are grouped by client and sorted by time, and the path numbers are moved in the same order. Clients do not affect each other, so each group can be processed alone.
4. **Path filter** (`src/engine/path-filter.ts`). If there is a filter, the groups are walked once from start to end and only matching requests are taken. The order is kept, so nothing has to be read or sorted again.
5. **Replay** (`src/engine/replay.ts`). A new limiter is made for each client and is asked about the requests in order: `decide(time)` → `allowed`, `delayed` or `blocked`.
6. **Showing** (`src/ui`). The worker sends only a summary to the page. When the rule or the filter changes, the file is not read again. Only steps 4 and 5 are repeated.

Time zone: each line is converted to UTC with its own offset (such as `+0300`). Logs with a daylight saving change are therefore read correctly too. The browser's time zone is never used.

## Log formats (`src/parser/parse-line.ts`)

Each line is looked at on its own, so mixed files can be read as well:

- Starts with `{`: JSON (`json-line.ts`). If `request` is an object it is Caddy, if it is plain text it is nginx.
- Starts like `https 2026-...T`: AWS ALB (`alb-line.ts`).
- Everything else is a text format (`text-line.ts`): Common, combined or vhost_combined.

A line that is not recognised is never guessed. It counts as a bad line, with a reason. For example, if Caddy writes the duration in nanoseconds, the number is above one day and the line is refused. If it writes milliseconds, this cannot be noticed, and the README says so.

**Why is the port dropped?** (`address.ts`) `1.2.3.4:5000` and `1.2.3.4:5001` are two connections of the same client. If the port stayed, one client would look like many, and too few requests would be blocked. nginx looks only at the address too.

**A site name without a port.** Some logs start with `example.com 1.2.3.4 - - [`. If the second word is an IP address, or an extra `-` follows it, the first word is the site name and is skipped. If the first two words are both IP addresses, nobody can know which one is the client. The line is not guessed. It is shown as a bad line, with a reason.

**How is vhost_combined told apart?** The line starts with `site:port`, the second word is not `-`, and there is one word more before the square bracket. An IPv6 address has more than one colon, so it is not mixed up with this.

**Is the logged time the arrival or the end?** A limiter decides when the request arrives.

| Server | Time in the log | Arrival |
|---|---|---|
| nginx | end | `msec − request_time` |
| Caddy | end | `ts − duration` |
| AWS ALB | both | `request_creation_time` |
| Apache | arrival, whole seconds | `%t` |

The links to the sources are in the README.

## Why does X-Forwarded-For need care?

Each proxy adds the address that called it to the **right** end of the list. A client can send the header with an invented list, so the left side cannot be trusted.

```
9.9.9.9, 203.0.113.5     trusted proxies: 1 → 203.0.113.5
^ may be invented
```

The user enters the number of their own proxies, and the address that many places from the right is the client (`forwarded-for.ts`). The app never switches to this by itself. If there is no address at that place, the first field of the line is used, and the page says how often that happened. This choice reads the file again, because keeping both addresses for every request would take too much memory for a rare action.

## The most important definition: what does a blocked request cost?

**Nothing.** A blocked request uses no quota, spends no token and does not change the state. nginx works this way too: when it rejects a request, it does not save the new state. The same definition holds for all four algorithms, otherwise comparing two rules would make no sense.

Some systems count rejected requests as well. For a fixed window the result is the same, because a full window stays full until it is reset. For a sliding window, a client that keeps trying stays blocked for longer.

## Algorithms (`src/engine/limiters.ts`)

A = allowed, B = blocked, D = delayed.

### Fixed window
Time is divided into equal parts, and the accepted requests in each part are counted. Windows start at multiples of the window length since 1970 (UTC).

Limit 3 in 60 seconds: seconds 0, 10, 20, 30, 60 → A A A **B** A.

Its weakness is the edge of the window: with 3 requests at second 59 and 3 at second 60, all six pass.

### Sliding window
The times of accepted requests are kept. A request passes if fewer than the limit were accepted in the last 60 seconds. The times are in order, so looking at a single entry is enough: if the request accepted `limit` places earlier is still inside the window, there is no room.

59, 59, 59, 60, 60, 60, 119 → A A A **B B B** A. At 119 the first three requests are exactly 60 seconds old and have dropped out. The ones blocked at 60 were never counted.

Many products approximate this with two counters and save memory. Memory is not a problem here, so the exact calculation was chosen.

### Token bucket
The bucket starts full, each request takes one token, and tokens come back at a steady rate.

Capacity 2, 1 token per 10 seconds: 0, 0, 0, 5, 10 → A A **B B** A. At second 5 there is half a token, which is not enough. At second 10 there is one, because the blocked requests spent nothing.

Fractions can cause rounding errors. Tokens are therefore kept in whole numbers: one token is `duration × 1000` units, and every millisecond adds as many units as the `number of tokens`.

### nginx limit_req
This follows the whole-number steps in nginx's source code. `excess` is how far the client is ahead of the allowed rate, in thousandths of a request.

```
rate   = trunc(R * 1000 / scale)          scale is 1 for r/s, 60 for r/m
excess = max(0, old - trunc(rate * elapsed_ms / 1000) + 1000)
if excess > burst * 1000, block and save nothing
```

2r/s, burst=1, nodelay:

| ms | calculation | result |
|---|---|---|
| 0 | first request, excess 0 | A |
| 0 | 0 + 1000 = 1000 | A |
| 0 | 1000 + 1000 = 2000, limit 1000 | B |
| 500 | 1000 − 1000 + 1000 = 1000 | A |
| 600 | 1000 − 200 + 1000 = 1800 | B |
| 1000 | 1000 − 1000 + 1000 = 1000 | A |

In the last row the elapsed time is 500 ms, because the request at 600 was blocked and the saved time stayed at 500.

- Without `nodelay`, a request with `excess > 0` is not blocked but held for `excess × 1000 / rate` ms. This is why "delayed" is counted separately.
- `10r/m` becomes 166 in nginx (not 166.67). Of two requests 6 seconds apart, the second one is blocked for this reason.
- A token bucket with capacity `burst + 1` and nginx with `nodelay` make the same decisions. This was tested with random traffic.

## Path filter and nginx `location`

nginx cleans a path before it compares it. `clean-path.ts` does the same: `/%61pi//x` → `/api/x`, `/static/../api/x` → `/api/x`. Otherwise the filter would miss these requests.

Why can the filter be written exactly as `location` blocks (`locations.ts`)? nginx chooses the **longest** matching prefix.

1. Included prefixes that lie under a left-out prefix are removed, because nothing of them remains.
2. After that, if a path matches both kinds, the left-out prefix is always the longer one, so nginx chooses it.

All blocks use the same `zone`, so a client has a single allowance. If a prefix has a character with a special meaning in an nginx file, no config is given and the reason is shown.

## The smallest burst (`src/engine/burst-finder.ts`)

There is no need to try burst values one by one:

1. nginx only **compares** the burst with `excess`, it does not add it. Until the first block of a client, `excess` is therefore the same for every burst.
2. The client is replayed once without a limit, and the highest `excess` (the peak) is found.
3. If the peak is not above `burst × 1000`, none of the client's requests is blocked. If it is above, the first request over the limit is blocked.
4. So the burst a client needs = `round up(peak / 1000)`.

2r/s, requests at 0, 0, 0, 500, 600, 1000 ms:

| ms | excess (if nothing is blocked) |
|---|---|
| 0, 0, 0 | 0, 1000, 2000 |
| 500 | 2000 − 1000 + 1000 = 2000 |
| 600 | 2000 − 200 + 1000 = 2800 |
| 1000 | 2800 − 800 + 1000 = 3000 → burst needed: 3 |

If at most K clients may be blocked, the needed values are sorted from large to small, and the one at place K (counting from 0) is the answer. With needs of 7, 3, 0: K=0 → 7, K=1 → 3, K=2 → 0.

This proof is about the number of **clients**. It does not hold for the number of blocked **requests**, because the histories differ after the first block. The page does not claim it either. Random tests try every burst with a full replay on 400 logs and compare the results.

## The problem with seconds

The log only has whole seconds, but limits work in milliseconds. A client that sends 10 evenly spaced requests per second really passes a `10r/s` rule. In the log the 10 requests look as if they arrived together, and 9 of them are blocked. Two estimates are made, and **both are always shown**:

- **As logged:** all requests of a second arrive at its start. This usually blocks too many.
- **Evenly spread:** the client's requests are spread evenly over the second. This usually blocks too few.

They are not a lower and an upper bound. In the test with real nginx, for the rule with delay, nginx blocked more requests than either estimate.

The page therefore shows a range and not a single number. In the sample data, `10r/s` with `burst=0` gives "4 to 599" clients. If one is more than twice the other, the page warns against deciding from this log. The factor of two is a choice and was not found by measuring. No warning does not prove that the estimates are right either.

### The solution: a log with milliseconds

nginx can also write the time in milliseconds. The first `log_format` that the app offers adds two fields to the end of the ordinary combined format (`src/parser/log-format.ts`):

```
msec=1767000000.050 request_time=0.120
arrival = 1767000000.050 − 0.120 = 1766999999.930
```

- **Why subtract?** nginx writes the line when the request is finished. `limit_req` decides at its start. The request in the example arrived in the previous second.
- **Why remove the dot and convert to a whole number?** Multiplying a decimal number by 1000 can cause small rounding errors.
- **What if only some of the lines have milliseconds?** All of them are cut to whole seconds and two estimates are shown. Otherwise "evenly spread" would put a guess on top of a time that is already exact.
- If all lines have them, there is a single replay and the timing choice is hidden.

## Checked against real nginx

nginx 1.30.9 ran in Docker, 6,560 synthetic requests were sent from this machine only, and every decision was compared. This was measured five times, and all five are kept in `validation/`.

| Time given | Same decision, run 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| With milliseconds | 97.77% | 97.87% | 98.03% | 98.00% | 97.48% |
| Ordinary log, as logged | 75.61% | 75.24% | 75.63% | 76.78% | 75.84% |
| Ordinary log, evenly spread | 78.38% | 78.55% | 78.14% | 78.02% | 79.25% |

The first three runs took the milliseconds from a log made for the test. The fourth and fifth also tried the log format that the app offers, with the same result.

With milliseconds, the **number of blocked requests** per client is very close to nginx but not always equal: from run 2 to run 5 the total difference was 0, 3, 1 and 1 requests. About 2% to 2.5% of the single decisions differ. A likely reason is requests that arrive at the same time, because the log does not say which one came first. With an ordinary log the total difference is between 326 and 633 (runs 2 to 5): what is missing is information in the log, not the algorithm.

Client addresses were sent in a header, and nginx's real-IP module put them in place of the real address. The test serves a real file, because `return 200` answers before `limit_req` runs, and nothing would have been blocked.

The path filter was compared separately (`npm run validate:paths`): six filters, 2,953 requests in each run. nginx applied the limit to exactly the requests that the filter names.

## Why can a small gz file not crash the page?

A gz file of a few MB can unpack to gigabytes. `read-log.ts` has four limits: 2 GB unpacked, 20 million requests, 5 million different clients or paths, 65,536 characters per line. A line that never ends does not grow in memory, everything after the limit is thrown away. The limit for different clients was found by measuring: without it, reading stopped at about 16.7 million with the browser's own error ("Map maximum size exceeded").

For a damaged file, the lines read so far are **not shown**, because half a log would look like a whole one.

## Other decisions

- **Why a Web Worker?** JavaScript runs in a single thread on a page. One second of reading would freeze the page for one second. In the measurement the longest pause stayed around 20 ms.
- **How does cancelling work?** The worker is closed, and a new one is opened when needed. The reader has no cancel code of its own.
- **How is "the log never leaves" guaranteed?** The Content-Security-Policy in the built page turns off `fetch`, XHR and WebSocket. The worker is embedded in the page as a `blob`, because only then does it inherit the same restriction. The browser test tries to send data from both and fails. `npm run dev` runs without this policy.
- **Why are pieces of text copied?** (`detach`) The browser can keep a short text as a pointer into the large one. Without a copy, a single IP address could keep a slice of 4 MB in memory.
- **Hints.** Each hint states its evidence and says "may be". Anybody can write any user agent they like. The thresholds (10 user agents, 20 requests, half of them 4xx) are guesses.
- **nginx config.** `burst=0` is an error in nginx, so it is not written. The default rejection code is 503, so 429 is written out. Window rules have no equivalent in nginx, so they are marked as an "approximation".
