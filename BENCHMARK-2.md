# Benchmark

Written by `npm run bench`. The built app reads a synthetic log in Chrome.

- Date: 2026-12-29
- File: 1,000,000 lines, 161 MB, combined format, seed 1
- The page reported: bench.log: 999,750 requests from 29,449 clients, read in 1.31 s.
- Machine: AMD Ryzen 7 7840HS w/ Radeon 780M Graphics, 16 threads, 31 GB memory, Windows 10.0.26300
- Chrome 159.0.8154.113, headless
- Rule: the form's starting rule (nginx 10r/s burst=20 nodelay). One run replays it twice, once per timing estimate.

All values in milliseconds.

| Round | Read the file | Run the rule | Longest page pause while reading | Longest page pause while running |
|---|---|---|---|---|
| 1 | 1348 | 67 | 19 | 18 |
| 2 | 1351 | 66 | 21 | 20 |
| 3 | 1433 | 74 | 21 | 18 |
| 4 | 1515 | 90 | 18 | 20 |
| 5 | 1306 | 65 | 20 | 17 |
| **Median** | 1351 | 67 | 20 | 18 |

"Longest page pause" is the longest time between two ticks of a 5 ms timer on the page's main thread. It shows how long a click could have waited.

These numbers are from one machine. The file was already in the disk cache, because the script had just written it. Files above a million lines were not measured.
