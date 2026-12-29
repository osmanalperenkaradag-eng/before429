# Before429 against real nginx

Written by `npm run validate:nginx` on 2026-12-29 08:24 UTC.

- Server: nginx version: nginx/1.30.9, image `nginx:1.30.9-alpine`, default number of workers, in Docker
- Traffic: 6560 synthetic requests over 45 s from 7 made-up clients per scenario, sent from this machine to 127.0.0.1
- Requests that failed to send: 0. Requests in nginx's log: 6560
- Seed 1. There is no pass mark, and the scenarios were fixed before the first run.

Scenarios:
- No burst: `limit_req_zone $binary_remote_addr zone=s1:10m rate=5r/s; limit_req zone=s1;`
- Burst with nodelay: `limit_req_zone $binary_remote_addr zone=s2:10m rate=10r/s; limit_req zone=s2 burst=20 nodelay;`
- Burst with delay: `limit_req_zone $binary_remote_addr zone=s3:10m rate=5r/s; limit_req zone=s3 burst=5;`
- Rate per minute that nginx cuts off: `limit_req_zone $binary_remote_addr zone=s4:10m rate=100r/m; limit_req zone=s4 burst=3 nodelay;`

"Same block decision" counts the requests that both blocked or both let through. It looks good by itself when little is blocked, so read it with the columns beside it.

The last column was added after the first run, to explain its differences. For every client it takes how far Before429's number of blocked requests is from nginx's, and adds these up. 0 means the table of clients in the app would be right, even if other requests of the same client were blocked.

## 1. Millisecond times: is the algorithm right?

Arrival is taken as `$msec - $request_time` from a special log. Ordinary logs do not have this.

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 99.52% | 630 | 2 | 5 | 99.52% | 3 |
| Burst with nodelay | 3069 | 98.89% | 538 | 17 | 17 | 98.89% | 0 |
| Burst with delay | 1477 | 94.18% | 247 | 43 | 43 | 94.18% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.64% | 138 | 1 | 1 | 99.64% | 0 |
| **All** | 6560 | 98.03% | 1553 | 63 | 66 | 98.03% | 3 |

## 2. Ordinary combined log, "as logged": what users get by default

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 52.70% | 569 | 63 | 628 | 52.70% | 565 |
| Burst with nodelay | 3069 | 84.46% | 329 | 226 | 251 | 84.46% | 25 |
| Burst with delay | 1477 | 75.69% | 103 | 187 | 172 | 58.36% | 15 |
| Rate per minute that nginx cuts off | 553 | 86.98% | 106 | 33 | 39 | 86.98% | 6 |
| **All** | 6560 | 75.63% | 1107 | 509 | 1090 | 71.72% | 611 |

## 3. Ordinary combined log, "evenly spread"

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 65.43% | 269 | 363 | 142 | 65.43% | 221 |
| Burst with nodelay | 3069 | 83.12% | 277 | 278 | 240 | 83.12% | 38 |
| Burst with delay | 1477 | 78.61% | 102 | 188 | 128 | 55.99% | 60 |
| Rate per minute that nginx cuts off | 553 | 82.82% | 87 | 52 | 43 | 82.82% | 9 |
| **All** | 6560 | 78.14% | 735 | 881 | 553 | 73.05% | 328 |
