# Before429

Drop an access log on the page, write a rate limit rule, and see which clients it would have blocked, before the rule goes live.

For backend, DevOps and security engineers. The log is read inside the browser tab. There is no server.

**[Live demo](https://osmanalperenkaradag-eng.github.io/before429/)**: press **Try sample with milliseconds**, then **Run**.

## Run it yourself

Needs Node 24 or newer (built and tested with Node 26).

```
npm install
npm run dev
```

Open the address it prints, press **Try sample with milliseconds**, then **Run**. **Try sample data** has the same traffic in whole seconds, so it shows two estimates.

`npm run build` makes the production version in `dist/`, and `npm run preview` serves it on this machine.

![Result for the sample with milliseconds: 4 of 601 clients blocked, a chart over time and a table of the most affected clients](docs/screenshots/result.png)

## What it does

- Reads logs from nginx, Apache, Caddy and AWS ALB, plain or `.gz` (see below). Bad lines are counted and the first 20 are shown with a reason.
- Limits the rule to some paths, without reading the file again.
- Finds the smallest nginx burst that blocks at most as many clients as you allow.
- Uses milliseconds if the log has them (see below).
- Uses each line's own UTC offset. The browser's time zone never matters.
- Replays four kinds of rule: fixed window, sliding window, token bucket, and nginx `limit_req` (rate, burst, nodelay).
- Shows blocked clients and requests, the 20 most affected clients, a chart, and two rules side by side.
- Writes an nginx config, marked as exact or as an approximation, with `location` blocks for a path filter.

**A blocked request costs the client nothing.** In every mode it uses no quota and no token, and the state stays as it was. nginx works this way. Some other limiters count rejected requests too, and a sliding window of that kind keeps a persistent client blocked for longer than shown here.

After Before429, try the rule on live traffic with nginx's own `limit_req_dry_run on;`. The generated config has that line, commented out.

## Which logs it reads

The format is found line by line, and the page says how many lines it found of each. A line that fits no format is a bad line with a reason, never a guess.

| Format | Client | Time used | Milliseconds |
|---|---|---|---|
| Common Log Format, `combined` | first field | time in the brackets | only with the two fields below |
| Apache `vhost_combined` | the field after the site name, with or without `:port` | time in the brackets | no |
| nginx JSON | `remote_addr` | `msec` - `request_time`, else `time_iso8601` or `time_local` | with `msec` and `request_time` |
| Caddy JSON | `request.client_ip`, else `request.remote_ip` | `ts` - `duration` | yes |
| AWS ALB | `client`, without its port | `request_creation_time` | yes |

**nginx JSON** has no standard, so the fields must have the names of nginx's own variables. Needed: `remote_addr`, `status` and one of the times. Used if present: `request` or `request_uri`, `http_user_agent`, `http_x_forwarded_for`. Other names are not guessed. The page shows a `log_format` that has them all.

**Caddy JSON** also uses `status`, `request.uri` and `request.headers["User-Agent"]`. Only the default `time_format` and `duration_format` are read. Text, a year outside 1990 to 2100, or a duration above a day is refused. A duration in *milliseconds* looks just like seconds and cannot be noticed. If Caddy stands behind a proxy, set `trusted_proxies` and `trusted_proxies_strict` there.

**Gzip** is recognised by its content and unpacked by the browser (`DecompressionStream`: Chrome 80, Firefox 113, Safari 16.4 or newer). A damaged or cut file gives an error and no partial result. So do several `.gz` files joined into one, because browsers do not unpack them.

**Limits**, so that a small file cannot bring the page down: 2 GB unpacked, 20 million requests, 5 million different clients or paths, 65,536 characters per line.

### Is the logged time the arrival or the end?

A rate limit decides when a request arrives, so this matters.

| Server | Logged time | Source |
|---|---|---|
| nginx | End: `$msec` is the time of the log write. `$request_time` is subtracted | [ngx_http_log_module](https://nginx.org/en/docs/http/ngx_http_log_module.html) |
| Caddy | End: the entry is written after the request was handled. `duration` is subtracted. The documentation does not say this in words, so the source code is the evidence | [`server.go`](https://github.com/caddyserver/caddy/blob/master/modules/caddyhttp/server.go), [fields](https://caddyserver.com/docs/logging) |
| AWS ALB | Both: `time` is when the response was made, `request_creation_time` is the arrival | [access log entries](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-access-logs.html) |
| Apache | Arrival, in whole seconds: `%t` is when the request was received | [mod_log_config](https://httpd.apache.org/docs/2.4/mod/mod_log_config.html) |

## Behind a proxy

If most requests come from one address, the page hints that it may be a proxy. This is only a hint and changes nothing.

If lines end in a quoted `X-Forwarded-For`, as in nginx's example format `main`, you can choose to take the client from there. The page then reads the file again.

**Anybody can send this header with invented addresses.** Each proxy adds the address it was called from at the right end, so only the right end can be trusted. You enter how many proxies of your own add an address, and that many places from the right is the client:

| Header | Trusted proxies | Client |
|---|---|---|
| `9.9.9.9, 203.0.113.5` | 1 | `203.0.113.5`. `9.9.9.9` may be invented |
| `9.9.9.9, 203.0.113.5, 10.0.0.2` | 2 | `203.0.113.5` |

A number that is too high picks an address the client can invent. If clients can reach the server without your proxy, no part of the header can be trusted. Requests without an address at that place use the first field and are counted.

## Rules for some paths

Enter prefixes to include, to leave out, or both. Leaving out wins. Paths are cleaned as nginx does it before it looks for a `location`: the query is cut off, `%61` becomes `a`, and `//`, `/./` and `/../` are resolved. The page shows how many requests are in the filter.

![nginx config with a limited location and an unlimited one inside it](docs/screenshots/path-filter.png)

nginx uses the longest matching prefix, so a filter can be written exactly as `location` blocks. If a prefix has characters other than letters, digits and `/ - _ . ~`, or nothing is left to limit, the page gives no config and says why.

## Find a burst

Enter a rate and how many clients may be blocked. The page finds the smallest burst that is enough for this log and shows the numbers for other bursts.

![Burst finder: burst 9 as logged, burst 0 evenly spread, with a warning, a step chart and a table](docs/screenshots/burst-finder.png)

- For a log in whole seconds there are two answers. They are never merged into one.
- A larger burst never blocks more *clients*. This is proven in `src/engine/burst-finder.ts` and compared with brute force on random traffic. For blocked *requests* it is not proven, and the page says so.
- The answer describes the past. It is not a security recommendation: a larger burst also lets more unwanted requests through.

## Get one result instead of two estimates

Ordinary logs have whole seconds, but limits work in milliseconds. Before429 then gives two estimates, and a warning when one is more than twice the other. To avoid the guess, let nginx log milliseconds:

```nginx
# In the http block:
log_format before429 '$remote_addr - $remote_user [$time_local] "$request" '
                     '$status $body_bytes_sent "$http_referer" "$http_user_agent" '
                     'msec=$msec request_time=$request_time';

# In the server block you want to test:
access_log /var/log/nginx/before429.log before429;
```

`$msec` is when the request finished. Minus `$request_time` it gives the arrival. An `access_log` line in a server block replaces the ones from the http block, so repeat your old line next to it to keep both logs.

If only some lines have the two fields, the whole file is treated as whole seconds, and the page says so.

## How far to trust the numbers

nginx mode was compared with a real nginx 1.30.9 in Docker: 6,560 synthetic requests, four rules, five runs. Every run is kept in `validation/`, from `RESULTS.md` to `RESULTS-5.md`.

Same block decision as nginx:

| What Before429 was given | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 |
|---|---|---|---|---|---|
| Millisecond times | 97.77% | 97.87% | 98.03% | 98.00% | 97.48% |
| Ordinary log, "as logged" | 75.61% | 75.24% | 75.63% | 76.78% | 75.84% |
| Ordinary log, "evenly spread" | 78.38% | 78.55% | 78.14% | 78.02% | 79.25% |

Error in the number of blocked requests per client, added up over all clients. nginx blocked about 1,610 requests in each run. This was not measured in run 1.

| What Before429 was given | Run 2 | Run 3 | Run 4 | Run 5 |
|---|---|---|---|---|
| Millisecond times | 0 | 3 | 1 | 1 |
| Ordinary log, "as logged" | 624 | 611 | 633 | 605 |
| Ordinary log, "evenly spread" | 331 | 328 | 326 | 337 |

Runs 1 to 3 took the milliseconds from a log made for the test. Runs 4 and 5 also used the log format above, read by the app's own parser, and got the same table.

- **With millisecond times the counts are close to nginx, but not always equal.** The error per client added up to 0, 3, 1 and 1 requests. About 2 to 2.5% of single decisions differ. A likely reason is requests that arrive together, where the log does not say which one came first.
- **An ordinary log does not hold enough detail.** The error is largest without a burst: in run 4 nginx blocked 628 requests there, "as logged" gave 1,196 and "evenly spread" 415.
- **The true number can be outside both estimates.** For the rule with burst and delay, nginx blocked more than either estimate in all five runs. The estimates were close to each other there, so no warning does not mean that they are right.

**The path filter** was compared in the same way: six filters, 2,953 requests per run, with encoded, `//`, `/../` and upper-case paths. In both runs nginx applied the limit to exactly the requests that are in the filter (`validation/PATHS.md`, `PATHS-2.md`). Block decisions were the same for all but one request.

Caddy and AWS ALB lines were tried with examples made after their documentation, not with logs from a real server.

The test traffic was made to sit close to the limits, where mistakes are most likely. Your log can do better or worse.

## Known limits

1. Ordinary logs have whole seconds, so short bursts cannot be computed exactly. The smaller the burst, the further off the estimates can be. The log format above avoids this.
2. The log shows the past. It does not show a blocked client trying again or slowing down.
3. Many people can share one IP address, and one person can use several.
4. nginx logs a request when it finishes, so slow requests appear later than they arrived. Logs with milliseconds correct this.
5. Behind a proxy or CDN, the first field may be the proxy. Then everybody looks like one client, unless the log has X-Forwarded-For. An ALB log always has the address that called the load balancer.
6. Without a path filter, the rule covers every request in the file, images and scripts too. The hints always look at the whole file.
7. Hints are clues with a stated reason, not bot detection. Their thresholds are guesses.
8. nginx mode does not model `delay=`, several limits at once, or a full zone.

## Privacy

The built page has a Content-Security-Policy that blocks `fetch`, XHR and WebSocket connections, for the page and for its worker. `npm run check:browser` tests this by trying to send something from both. Nothing is written to browser storage. `npm run dev` runs without this policy, because hot reload needs a connection.

## Speed

A log of 1,000,000 lines (161 MB) took about 1.3 s to read and 0.07 s per run of one rule, with page pauses of about 20 ms. That is one laptop, in Chrome. See `BENCHMARK-2.md`.

Measured in turns on the same evening, reading is about 36% slower than in the version before (1,305 ms against 962 ms). That version did not keep the path of each request. Running a rule takes as long as before.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run build` | Type check and production build |
| `npm run check:browser` | Tries the built app in the installed Chrome. `-- firefox` or `-- webkit` uses another browser |
| `npm run check:limits` | Opens a gz file with 6 million different clients, the worst case for memory |
| `npm run bench` | Measures a million lines. Writes a new `BENCHMARK-<n>.md` |
| `npm run validate:nginx` | Compares with real nginx, needs Docker, about a minute. Writes a new results file |
| `npm run validate:configs` | Lets a real nginx check every kind of generated config with `nginx -t`, needs Docker |
| `npm run validate:paths` | Compares the path filter with real nginx, needs Docker. Writes a new results file |
| `npm run screenshots` | Takes the pictures in this file again |
| `npm run fetch:nasa` | Optional: downloads a public 1995 log into `data/` (21 MB) |
| `npm run make-log -- 50000 data/my.log` | Writes a synthetic log |

`check:browser`, `check:limits`, `bench` and `screenshots` need `npm run build` first.

Firefox and WebKit are Playwright's own builds. Download them once with `node node_modules/playwright-core/cli.js install firefox webkit`.

## Workflows

The [live demo](https://osmanalperenkaradag-eng.github.io/before429/) is on GitHub Pages. There are two workflows in `.github/workflows/`:

- `test.yml` runs the tests, the build and the Chrome check on every push and pull request.
- `pages.yml` publishes the page on GitHub Pages, but only when it is started by hand: *Actions > Publish to GitHub Pages > Run workflow*. In a fork, first set *Settings > Pages > Source* to "GitHub Actions".

## Code

| Folder | Content |
|---|---|
| `src/parser` | One file per log format, dates, paths, X-Forwarded-For, reading in slices, gzip, grouping by client |
| `src/engine` | The four algorithms, replay, report, path filter, burst finder, hints, nginx config. Knows nothing about the page |
| `src/worker` | The Web Worker and its messages |
| `src/ui` | React components |
| `src/sample` | Synthetic log generator |
| `validation` | Comparison with real nginx |

`HOW_IT_WORKS.md` explains the algorithms and decisions. `TEST_REPORT.md` has the test results.

## License

[MIT](LICENSE)
