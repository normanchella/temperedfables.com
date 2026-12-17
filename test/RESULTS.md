# Test results

One line per run, newest last. "Build" is the md5 (first 8) of `build.mjs`, `dist/assets/styles.css`
and `dist/index.html` from an offline build of `feed-cache.rss` (42 episodes). Times are to within a few minutes
(only 06:57, 07:09, 07:16 and 07:21 were logged by `date`).

## Unit tests (`npm test`, node --test)
| When (UTC) | Commit | Build (build.mjs / styles.css / index.html) | Result |
|---|---|---|---|
| 2026-12-17 07:01 | 2990098 | first build | 29 pass / 0 fail |
| 2026-12-17 07:03 | (mutant copy of 2990098) | 4 mutants: no sanitising, UTC dates, v0's double escape, no horror merge | 22 pass / **7 fail** (the tests bite) |
| 2026-12-17 07:18 | 82679b5 (uncommitted test) | c92253ee / b8773244 / ec8dffc9 | 28 pass / 1 fail (the test's own regex matched the `notes-body` wrapper; fixed in the test) |
| 2026-12-17 07:20 | 82679b5 | c92253ee / b8773244 / ec8dffc9 | **29 pass / 0 fail** |

## Part-1 browser probes (not the Playwright suite; that's part 2)
Kept outside the repo, in `../_dev/` (`smoke.mjs`, `strip-width.mjs`), run one at a time, fonts blocked.
| When (UTC) | Build | Probe | Result |
|---|---|---|---|
| 07:05 | 72ccfc6-era build | smoke | 103 PASS / 3 FAIL (library @390 scrolled sideways, 417 px: `.tag` nowrap; two FAILs were the 404 page's own 404 status, now allowed only there) |
| 07:08 | cc404ab-era build | smoke | 106 PASS / 0 FAIL |
| 07:15 | pre-overlay stagger | strip-width | 15 PASS / **5 FAIL** (pick circles' boxes touched on the home strip at 390–1440) |
| 07:19 | c92253ee / b8773244 / ec8dffc9 | strip-width | **0 FAIL** (30 lines: home, Where to start, EP 31 at 390/761/900/1024/1440) |
| 07:19 | c92253ee / b8773244 / ec8dffc9 | smoke | **106 PASS / 0 FAIL** |
