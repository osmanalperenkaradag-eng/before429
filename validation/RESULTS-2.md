# Before429 against real nginx

Written by `npm run validate:nginx` on 2026-12-29 08:21 UTC.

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
| No burst | 1461 | 98.63% | 616 | 10 | 10 | 98.63% | 0 |
| Burst with nodelay | 3069 | 99.09% | 541 | 14 | 14 | 99.09% | 0 |
| Burst with delay | 1477 | 93.91% | 245 | 45 | 45 | 93.77% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.64% | 138 | 1 | 1 | 99.64% | 0 |
| **All** | 6560 | 97.87% | 1540 | 70 | 70 | 97.84% | 0 |

## 2. Ordinary combined log, "as logged": what users get by default

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 51.33% | 555 | 71 | 640 | 51.33% | 569 |
| Burst with nodelay | 3069 | 83.09% | 302 | 253 | 266 | 83.09% | 17 |
| Burst with delay | 1477 | 77.73% | 109 | 181 | 148 | 59.04% | 33 |
| Rate per minute that nginx cuts off | 553 | 88.25% | 109 | 30 | 35 | 88.25% | 5 |
| **All** | 6560 | 75.24% | 1075 | 535 | 1089 | 71.04% | 624 |

## 3. Ordinary combined log, "evenly spread"

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 65.98% | 271 | 355 | 142 | 65.98% | 213 |
| Burst with nodelay | 3069 | 83.22% | 273 | 282 | 233 | 83.22% | 49 |
| Burst with delay | 1477 | 80.77% | 118 | 172 | 112 | 58.77% | 60 |
| Rate per minute that nginx cuts off | 553 | 79.93% | 79 | 60 | 51 | 79.93% | 9 |
| **All** | 6560 | 78.55% | 741 | 869 | 538 | 73.60% | 331 |
