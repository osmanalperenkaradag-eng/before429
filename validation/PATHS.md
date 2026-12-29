# The path filter against real nginx

Written by `npm run validate:paths` on 2026-12-29 15:17 UTC.

- Server: nginx version: nginx/1.30.9, image `nginx:1.30.9-alpine`, in Docker with one worker, with the location blocks that the app writes
- Rule: `rate=5r/s burst=3 nodelay`
- Traffic: 2953 synthetic requests in 20 s from 4 made-up clients per filter, sent from this machine to 127.0.0.1. Logged by nginx: 2953
- 33 different targets, among them encoded, `//`, `/../`, upper-case and query-string ones, and 3 raw requests per filter
- Seed 1. Filters and targets were fixed before the first run.

## 1. Did nginx apply the limit exactly where the filter says?

This must hold for every request. The text log and the JSON log must also give the same client, time, status and path.

**Yes, for all 2953 requests.**


## 2. Which requests were blocked?

No pass mark. Differences come from requests that arrive in the same moment.

| Only these paths | Leave out | Requests in the filter | Outside | Same block decision | nginx blocked | Before429 blocked | Blocked count per client, total error |
|---|---|---|---|---|---|---|---|
| `/api/` | (empty) | 303 | 216 | 100.00% | 6 | 6 | 0 |
| `/api` | (empty) | 328 | 163 | 100.00% | 18 | 18 | 0 |
| (empty) | `/static/` | 383 | 88 | 100.00% | 46 | 46 | 0 |
| `/api/` | `/api/health` | 229 | 267 | 100.00% | 1 | 1 | 0 |
| `/api/` `/api/v2/` `/login` | `/api/v2/internal/` `/static/` | 310 | 177 | 100.00% | 14 | 14 | 0 |
| `/api/v2/` `/login` | `/api/` | 22 | 467 | 100.00% | 0 | 0 | 0 |
