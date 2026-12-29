# Before429 against real nginx

Written by `npm run validate:nginx` on 2026-12-29 14:20 UTC.

- Server: nginx version: nginx/1.30.9, image `nginx:1.30.9-alpine`, default number of workers, in Docker
- Traffic: 6560 synthetic requests over 45 s from 7 made-up clients per scenario, sent from this machine to 127.0.0.1
- Requests that failed to send: 0. Requests in nginx's log: 6560
- Seed 1. There is no pass mark, and the scenarios were fixed before the first run.

Scenarios:
- No burst: `limit_req_zone $binary_remote_addr zone=s1:10m rate=5r/s; limit_req zone=s1;`
- Burst with nodelay: `limit_req_zone $binary_remote_addr zone=s2:10m rate=10r/s; limit_req zone=s2 burst=20 nodelay;`
- Burst with delay: `limit_req_zone $binary_remote_addr zone=s3:10m rate=5r/s; limit_req zone=s3 burst=5;`
- Rate per minute that nginx cuts off: `limit_req_zone $binary_remote_addr zone=s4:10m rate=100r/m; limit_req zone=s4 burst=3 nodelay;`

"Same block decision" counts the requests that both blocked or both let through. It looks good by itself when little is blocked, so read it with the columns beside it.

The last column was added after the first run, to explain its differences. For every client it takes how far Before429's number of blocked requests is from nginx's, and adds these up. 0 means the table of clients in the app would be right, even if other requests of the same client were blocked.

## 1. Millisecond times: is the algorithm right?

Arrival is taken as `$msec - $request_time` from a special log. Ordinary logs do not have this.

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 99.25% | 623 | 5 | 6 | 99.25% | 1 |
| Burst with nodelay | 3069 | 99.09% | 541 | 14 | 14 | 99.09% | 0 |
| Burst with delay | 1477 | 94.04% | 246 | 44 | 44 | 93.84% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.28% | 137 | 2 | 2 | 99.28% | 0 |
| **All** | 6560 | 98.00% | 1547 | 65 | 66 | 97.96% | 1 |

## 2. Ordinary combined log, "as logged": what users get from a log without milliseconds

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 53.87% | 575 | 53 | 621 | 53.87% | 568 |
| Burst with nodelay | 3069 | 85.01% | 335 | 220 | 240 | 85.01% | 20 |
| Burst with delay | 1477 | 77.93% | 106 | 184 | 142 | 60.12% | 42 |
| Rate per minute that nginx cuts off | 553 | 88.61% | 109 | 30 | 33 | 88.61% | 3 |
| **All** | 6560 | 76.78% | 1125 | 487 | 1036 | 72.77% | 633 |

## 3. Ordinary combined log, "evenly spread"

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 64.07% | 259 | 369 | 156 | 64.07% | 213 |
| Burst with nodelay | 3069 | 82.86% | 271 | 284 | 242 | 82.86% | 42 |
| Burst with delay | 1477 | 80.09% | 113 | 177 | 117 | 54.10% | 60 |
| Rate per minute that nginx cuts off | 553 | 82.46% | 85 | 54 | 43 | 82.46% | 11 |
| **All** | 6560 | 78.02% | 728 | 884 | 558 | 72.16% | 326 |

## 4. The log format that the app shows, read by the app's parser

Added in the fourth run. The times are the same as in section 1, so a difference between the two tables would be a mistake in the format or the parser, or requests with the same time in another order.

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 99.25% | 623 | 5 | 6 | 99.25% | 1 |
| Burst with nodelay | 3069 | 99.09% | 541 | 14 | 14 | 99.09% | 0 |
| Burst with delay | 1477 | 94.04% | 246 | 44 | 44 | 93.84% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.28% | 137 | 2 | 2 | 99.28% | 0 |
| **All** | 6560 | 98.00% | 1547 | 65 | 66 | 97.96% | 1 |
