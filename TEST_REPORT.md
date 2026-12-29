# Test report

Date: 2026-12-29. Machine: AMD Ryzen 7 7840HS, 31 GB memory, Windows 11 (10.0.26300), Node 26.15.1, Docker 29.10.1.

**Result:** All five items are finished. In the final round, starting with `npm ci`, every test passed at the first attempt. There is a price: **reading a log is about 36% slower than in the version before**, while running a rule is as fast. Failures during development are in section 4.

## 1. State before any code was written

| Command | Result |
|---|---|
| `npm ci` | 48 packages, 0 vulnerabilities |
| `npm test` | 16 files, 123 tests passed |
| `npm run build` | passed |
| `npm run check:browser` | Chrome 159, all 34 checks passed |

## 2. Final test (clean install)

`node_modules` and `dist` were deleted, then in order:

| Command | Result |
|---|---|
| `npm ci` | 48 packages, 0 vulnerabilities |
| `npm test` | 23 files, **283 tests passed** |
| `npm run typecheck` | no errors |
| `npm run build` | passed |
| `npm audit` | 0 vulnerabilities |
| `npm run check:browser` | Chrome 159.0.8154.113: **79/79** |
| `npm run check:browser -- firefox` | Firefox 162.0.1: **79/79** |
| `npm run check:browser -- webkit` | WebKit 27.2: **79/79** |
| `npm run validate:configs` | **360/360** configs passed `nginx -t`, a config broken on purpose was rejected |
| `npm run validate:paths` | for **all** 2,953 requests nginx applied the limit as the filter says |
| `npm run validate:nginx` | 6,560 requests, see below |
| `npm run bench` | see below, `BENCHMARK-2.md` |

Firefox and WebKit are Playwright's own builds. WebKit is close to Safari, but it is not Safari.

### Comparison with real nginx 1.30.9

The four old scenarios ran unchanged (`validation/RESULTS-5.md`). There is no pass mark.

| Time given | Same block decision | The four runs before | Difference in the count per client, total |
|---|---|---|---|
| With milliseconds | 97.48% | 97.77% to 98.03% | 1 |
| Ordinary log, as logged | 75.84% | 75.24% to 76.78% | 605 |
| Ordinary log, evenly spread | 79.25% | 78.02% to 78.55% | 337 |

The result with milliseconds is the lowest of the five runs. The algorithm did not change: on the NASA log, old and new code gave the same result for five rules. The traffic is sent live in every run, so the result moves a little, but the reason for the difference was not looked into further.

For the path filter (`validation/PATHS.md` and `PATHS-2.md`), six filters and 33 different targets were tried: paths that are encoded, with `//`, `/../`, upper case or a query, and broken requests. In both runs the block decisions were the same except for one request. The same traffic was read from nginx's text log and its JSON log, and the two were equal for every request.

### Speed

The old and the new version were measured **in turns** in Chrome on the same file of 1,000,000 lines (161 MB), 7 rounds (`scripts/compare-speed.ts`), in milliseconds:

| | Reading, rounds | Median | Rule, median |
|---|---|---|---|
| Old | 1007, 998, 965, 952, 962, 956, 957 | 962 | 64 |
| New | 1294, 1305, 1341, 1311, 1304, 1306, 1270 | 1305 | 64 |
| Difference | | **+35.6%** | 0% |

In the first measurement the difference was 42.8% (62.8% on the NASA log). It became smaller when the date reader was simplified. The NASA log was not measured in Chrome again after that. Part of the remaining difference is cleaning and storing the path. The rest was not broken down.

`npm run bench`, median of 5 rounds: reading 1351 ms, rule 67 ms, longest page pause 20 ms. The old `BENCHMARK.md` says 843 ms, but that was measured at another time. The fair comparison is the table above.

### NASA log (only read)

| Check | Result |
|---|---|
| Lines / bad lines | 1,891,715 / 15, as before |
| Old and new code, five rules | all results equal |
| `/shuttle/` included, `/shuttle/missions/` left out | 276,782 requests |
| The same with a plain text search | 276,781 |
| 1r/s, at most 10 clients | burst 2 → 10 clients, burst 1 → 187 clients (a full replay gives the same) |

The difference of one request was examined: the line says `GET http://www.ksc.nasa.gov:80/shuttle/countdown/`. The filter is right, the plain search did not consider full addresses.

2,093 requests without a readable path count as outside the filter. They were not examined one by one.

### Log formats

For each of the six formats (Common, combined, vhost_combined, nginx JSON, Caddy JSON, AWS ALB) a correct and a damaged file were tried in three browsers, and also one file with all of them mixed. Bad lines were shown with their reason. The lines are in `scripts/format-samples.ts`.

### Gzip

| File | Result (in three browsers) |
|---|---|
| Intact | same as the plain file |
| Cut, one byte damaged, two files joined | clear error, no partial result, the page keeps working |
| Small file that unpacks to 2.1 GB | stopped at the 2 GB limit |
| 6 million different clients and paths (49 MB) | stopped at 5 million, the page works. Chrome 15.9 s, WebKit 23.2 s, Firefox 30.3 s |
| 20 million requests, one client (10 MB) | read completely, 17.3 s. Tried in Chrome only |

The last two rows (`npm run check:limits`) ran before the final round, before the date reader was simplified.

### Burst finder

On 400 random logs, every burst from 0 to the peak was tried with a full replay. The burst found and the numbers of blocked clients were always the same. No example was seen where a larger burst blocked more **requests** (0 steps). This is not a proof, and the page does not claim it.

### Keyboard, narrow screen, privacy

- At 360 pixels nothing overflows, with results, burst finder, path filter and every expandable text open.
- The file button, path filter, burst finder and client address choice were used with the keyboard only.
- The Content-Security-Policy did not change (`vite.config.ts` is the same as before). The page and the worker could not send data out in any of the three browsers.

### GitHub workflows

They were **not run** on GitHub, because nothing was pushed. `actionlint` found no errors in the two files. `npm ci`, `npm test` and `npm run build` passed on Linux (Docker, `node:26-slim`): 283 tests. The Chrome check was not tried on Linux.

## 3. Old tests that changed

Four checks that contradicted the requested behaviour:

| Old | New | Reason |
|---|---|---|
| `read-log.test.ts`: gzip is refused | damaged gzip is refused | gzip is read now |
| `check-browser.ts`: gzip is refused | three damaged gz files are refused, an intact one is read | the same |
| `parse-line.test.ts`: general reason for `{"ip":...}` | "JSON line without the field remote_addr" | a clearer reason |
| `parse-line.test.ts`: comparison of the whole object | `format`, `path`, `forwardedFor` added | new fields |

Fixed in the browser check itself:

- **The Tab key helper could pass by mistake.** When focus leaves the page, `body` becomes active, and its text contains every label. This no longer counts. The most presses went from 40 to 60, because the page has more fields.
- Waits after "Run" now wait for the result. In WebKit the check read the page before the result was there.
- In WebKit the policy tag is taken out of the page for the comparison without a policy, because Playwright's `bypassCSP` setting has no effect there.
- No screenshots are taken in WebKit: Playwright adds a style to the page for them, and the policy refuses it.

In the other old tests only import lines changed. The old nginx scenarios are the same.

## 4. What failed during development

| What happened | What was done |
|---|---|
| Type check: `Iterator.take` does not exist in this setup | A plain loop was written |
| 21 million different lines: "Map maximum size exceeded" | A limit of 5 million different clients or paths, with a clear message |
| WebKit: 8 checks failed | The reasons are in section 3, none was a bug in the app |
| Chrome: the new comparison without a policy did not work | Chrome and Firefox went back to the old way |
| WebKit: focus sometimes came late after reading again | Focus is now set before the screen is drawn |
| The keyboard check pressed Enter in the wrong place | The helper was fixed (section 3) |
| Firefox: the "Cancel" click came too late while three browsers ran at once | Browsers are run one after another. **It may happen again on a slow or busy machine** |
| Path comparison: Docker could not copy the log folder to Windows | Logs are written to a separate folder |
| Reading became 42.8% slower | The date reader was simplified, which brought it down to 35.6% |

## 5. What was not touched

Checked with SHA-256: `BENCHMARK.md`, `RESULTS.md` to `RESULTS-4.md`, the original project folder (without `node_modules`, `data`, `tmp`) and the NASA log did not change. `package-lock.json` is the same too, there is no new package. No Docker container of this project was left.

## 6. Two reading bugs fixed after the report

The numbers above belong to the version before this fix.

| Bug | Before | Now |
|---|---|---|
| Site name without a port: `example.com 1.2.3.4 - - [` | client `example.com` | client `1.2.3.4` |
| Client with a port: `1.2.3.4:5000` and `1.2.3.4:5001` | two clients | one client, `1.2.3.4` |

If a line starts with two IP addresses, nobody can know which one is the client. Such lines now count as bad lines, with the reason.

- Three old tests expected the address with its port as the client, so they treated the bug as correct. Their expectation is now `1.2.3.4`.
- After the fix: 300 unit tests, the type check and the build passed. 81/81 checks passed in Chrome, Firefox and WebKit.
- Reading speed, measured in turns against the version before the fix: 4.9% slower on 1 million lines (5 rounds), 3.1% slower on the NASA log (3 rounds).

## 7. Renamed to Before429 and translated (2026-12-30)

The project had another name before. The name was changed in the page, the code, the generated nginx config and the documents. This report and `HOW_IT_WORKS.md` were translated from Turkish. In the old measurement files only the name changed, not a single number.

| Check | Result |
|---|---|
| `npm ci`, `npm audit` | 48 packages, 0 vulnerabilities |
| `npm run build`, `npm test` | passed, 300 tests |
| `npm run check:browser` | Chrome and Firefox 81/81 |
| `npm run check:browser -- webkit` | **80/81 in the first run**, then 81/81 in nine runs, six of them under load |
| `npm run validate:configs` | 360/360 |
| `npm run validate:paths` | all 2,953 requests as the filter says |
| `npm run validate:nginx` | 97.64% with milliseconds, 75.43% as logged, 78.09% evenly spread |

The first WebKit run went on while two other browsers and Docker were starting. The name of the failed check was not recorded and the failure did not come back, so its cause is not known. The nginx comparisons ran in a copy of the project, so their reports are not in `validation/`.
