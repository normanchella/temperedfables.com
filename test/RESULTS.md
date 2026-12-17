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

## Part 2: unit tests after the player/app changes
| When (UTC) | Commit | Build (build.mjs / styles.css / index.html / app.js / player.js) | Result |
|---|---|---|---|
| 2026-12-17 07:41 | 481a82b | 55d106e6 / 0ea36ba5 / 1f22eda9 / — / — | 29 pass / 0 fail |
| 2026-12-17 07:52 | 2e71aac | 55d106e6 / 0ea36ba5 / 1f22eda9 / d6f68e60 / 367808fa | **29 pass / 0 fail** |

## Part 2: Playwright browser suite (`TF_BROWSER=1 node test/browser.mjs`)
Run one at a time, against `dist/` from an offline build served by `serve.mjs` on :8091. Every `.mp3` is
answered with a generated 60 s WAV; Google Fonts are stubbed (fallback serif), so these runs didn't
measure real-font wrapping. The shots (`../shots/`) were taken with the real fonts.
| When (UTC) | Build (build.mjs / styles.css / index.html / app.js / player.js) | Result |
|---|---|---|
| ~07:46 | 55d106e6 / 0ea36ba5 / 1f22eda9 / 484761f1 / c2aafb00 | 27 pass / **11 fail**: Lamplight button never unhidden (real bug: `#lamp` has no `data-needs-js`); the suite's WAV stub refused Range requests, so seeking and resume failed (stub bug); the suite read star titles from aria-labels wrongly (`"EP 11: …"` split on `": "`); one `goto` timeout waiting for `load` at 1024; the suite's own planted 500 counted as a console error |
| ~07:50 | 55d106e6 / 0ea36ba5 / 1f22eda9 / d6f68e60 / c2aafb00 | 53 pass / **3 fail**: a pick restored at a saved position past 90 % was marked heard again on load, even after Clear (real bug: fixed in 2e71aac, so heard past 90 % now counts only while playing); the knock-on Continue queue lacked 8; the "single story leaves the route" check pressed EP 5, which is pick 3 and was the queued route item, so Play resumed it (test bug: now uses a non-pick story) |
| ~07:58 | 55d106e6 / 0ea36ba5 / 1f22eda9 / d6f68e60 / 367808fa (commit 2e71aac) | **56 pass / 0 fail** |

Shots of that same build (`../shots/SHOTS.md`, 08:00): 15 shots, no duplicate md5s, real Google Fonts loaded.
