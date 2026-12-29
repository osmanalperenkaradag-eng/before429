# Before429 against real nginx

Written by `npm run validate:nginx` on 2026-12-29 08:20 UTC.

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

## 1. Millisecond times: is the algorithm right?

Arrival is taken as `$msec - $request_time` from a special log. Ordinary logs do not have this.

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included |
|---|---|---|---|---|---|---|
| No burst | 1461 | 99.04% | 626 | 7 | 7 | 99.04% |
| Burst with nodelay | 3069 | 99.22% | 543 | 12 | 12 | 99.22% |
| Burst with delay | 1477 | 93.23% | 240 | 50 | 50 | 93.23% |
| Rate per minute that nginx cuts off | 553 | 98.55% | 135 | 4 | 4 | 98.55% |
| **All** | 6560 | 97.77% | 1544 | 73 | 73 | 97.77% |

## 2. Ordinary combined log, "as logged": what users get by default

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included |
|---|---|---|---|---|---|---|
| No burst | 1461 | 53.25% | 574 | 59 | 624 | 53.25% |
| Burst with nodelay | 3069 | 83.94% | 317 | 238 | 255 | 83.94% |
| Burst with delay | 1477 | 76.98% | 108 | 182 | 158 | 59.78% |
| Rate per minute that nginx cuts off | 553 | 84.81% | 99 | 40 | 44 | 84.81% |
| **All** | 6560 | 75.61% | 1098 | 519 | 1081 | 71.74% |

## 3. Ordinary combined log, "evenly spread"

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included |
|---|---|---|---|---|---|---|
| No burst | 1461 | 65.09% | 276 | 357 | 153 | 65.09% |
| Burst with nodelay | 3069 | 83.81% | 284 | 271 | 226 | 83.81% |
| Burst with delay | 1477 | 79.28% | 107 | 183 | 123 | 56.06% |
| Rate per minute that nginx cuts off | 553 | 81.01% | 82 | 57 | 48 | 81.01% |
| **All** | 6560 | 78.38% | 749 | 868 | 550 | 73.16% |
