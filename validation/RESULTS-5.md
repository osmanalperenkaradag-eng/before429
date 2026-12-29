# Before429 against real nginx

Written by `npm run validate:nginx` on 2026-12-29 15:26 UTC.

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
| No burst | 1461 | 97.88% | 618 | 16 | 15 | 97.88% | 1 |
| Burst with nodelay | 3069 | 98.96% | 539 | 16 | 16 | 98.96% | 0 |
| Burst with delay | 1477 | 93.23% | 240 | 50 | 50 | 93.09% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.64% | 138 | 1 | 1 | 99.64% | 0 |
| **All** | 6560 | 97.48% | 1535 | 83 | 82 | 97.45% | 1 |

## 2. Ordinary combined log, "as logged": what users get from a log without milliseconds

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 52.91% | 573 | 61 | 627 | 52.91% | 566 |
| Burst with nodelay | 3069 | 84.13% | 321 | 234 | 253 | 84.13% | 19 |
| Burst with delay | 1477 | 77.45% | 116 | 174 | 159 | 59.99% | 15 |
| Rate per minute that nginx cuts off | 553 | 86.08% | 102 | 37 | 40 | 86.08% | 5 |
| **All** | 6560 | 75.84% | 1112 | 506 | 1079 | 71.91% | 605 |

## 3. Ordinary combined log, "evenly spread"

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 66.12% | 275 | 359 | 136 | 66.12% | 223 |
| Burst with nodelay | 3069 | 83.09% | 274 | 281 | 238 | 83.09% | 43 |
| Burst with delay | 1477 | 82.53% | 131 | 159 | 99 | 59.58% | 60 |
| Rate per minute that nginx cuts off | 553 | 83.91% | 89 | 50 | 39 | 83.91% | 11 |
| **All** | 6560 | 79.25% | 769 | 849 | 512 | 74.09% | 337 |

## 4. The log format that the app shows, read by the app's parser

Added in the fourth run. The times are the same as in section 1, so a difference between the two tables would be a mistake in the format or the parser, or requests with the same time in another order.

| Scenario | Requests | Same block decision | Both blocked | Only nginx blocked | Only Before429 blocked | Same decision, delays included | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| No burst | 1461 | 97.88% | 618 | 16 | 15 | 97.88% | 1 |
| Burst with nodelay | 3069 | 98.96% | 539 | 16 | 16 | 98.96% | 0 |
| Burst with delay | 1477 | 93.23% | 240 | 50 | 50 | 93.09% | 0 |
| Rate per minute that nginx cuts off | 553 | 99.64% | 138 | 1 | 1 | 99.64% | 0 |
| **All** | 6560 | 97.48% | 1535 | 83 | 82 | 97.45% | 1 |
