// Playwright browser suite, run against dist/ served by serve.mjs.
//   npm run build:offline && TF_BROWSER=1 PW=/path/to/node_modules/ node test/browser.mjs
// Needs playwright-core and a Chromium (CHROMIUM=/usr/bin/chromium by default); neither is a
// dependency of the site. Under `npm test` (node --test) this file only reports itself as skipped.
// Audio: every *.mp3 request is answered with a generated 60 s WAV (the sandbox can't reach Buzzsprout),
// and Google Fonts are stubbed with an empty stylesheet, so layouts are measured in the fallback serif.
import { test } from "node:test";

if (!process.env.TF_BROWSER) {
  test("browser suite (run with TF_BROWSER=1 node test/browser.mjs)", { skip: true }, () => {});
} else {
  await main();
}

async function main() {
  const { createRequire } = await import("node:module");
  const { spawn } = await import("node:child_process");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const require = createRequire(process.env.PW || "/tmp/pw/node_modules/");
  const { chromium } = require("playwright-core");
  const REPO = path.resolve(new URL("..", import.meta.url).pathname);
  const DIST = path.join(REPO, "dist");
  const PORT = +process.env.PORT || 8091, BASE = `http://localhost:${PORT}`;
  const OUT = process.env.OUT || path.join(REPO, "test", "browser-last.txt");
  fs.writeFileSync(OUT, `browser suite · ${new Date().toISOString()}\n`);
  let pass = 0, fail = 0;
  const log = (s) => { console.log(s); fs.appendFileSync(OUT, s + "\n"); };
  const ok = (c, name, detail = "") => { c ? pass++ : fail++; log(`${c ? "PASS" : "FAIL"} ${name}${detail ? " · " + detail : ""}`); };
  const guard = async (name, fn) => { try { await fn(); } catch (e) { ok(false, `${name} crashed`, String(e.message || e).split("\n")[0]); } };

  // a 60 s quiet tone as WAV (8 kHz mono 16-bit)
  const wav = (() => {
    const sr = 8000, n = sr * 60, b = Buffer.alloc(44 + n * 2);
    b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / sr) * 2 * Math.PI * 220) * 300), 44 + i * 2);
    return b;
  })();

  const srv = spawn(process.execPath, ["serve.mjs"], { cwd: REPO, env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => srv.stdout.once("data", r));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });
  const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  async function ctxFor(opts = {}) {
    const ctx = await browser.newContext({ userAgent: UA, deviceScaleFactor: 1, viewport: { width: 1440, height: 900 }, ...opts });
    await ctx.route(/fonts\.googleapis\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await ctx.route(/fonts\.gstatic\.com/, (r) => r.fulfill({ status: 404, body: "" }));
    // with Range support, as Buzzsprout's CDN has (seeking and resume need it)
    await ctx.route(/\.mp3(\?|$)/, (r) => {
      const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers()["range"] || "");
      if (!m) return r.fulfill({ status: 200, contentType: "audio/wav", body: wav, headers: { "accept-ranges": "bytes" } });
      const a = +m[1], b = m[2] ? Math.min(+m[2], wav.length - 1) : wav.length - 1;
      return r.fulfill({ status: 206, contentType: "audio/wav", body: wav.subarray(a, b + 1), headers: { "accept-ranges": "bytes", "content-range": `bytes ${a}-${b}/${wav.length}` } });
    });
    return ctx;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const PAGES = { home: "/", start: "/where-to-start/", library: "/episodes/", ep31: "/episodes/ep-31-journey-to-gojarna-of-the-northern-islands/",
    ep5: "/episodes/ep-5-patchwork-child/", playlists: "/playlists/", genre: "/playlists/fiction/", season: "/playlists/season-1/", about: "/about/", nf: "/no-such-page/" };
  const build = (() => { const c = require("node:crypto"); const h = (f) => c.createHash("md5").update(fs.readFileSync(path.join(REPO, f))).digest("hex").slice(0, 8);
    return `${h("build.mjs")} / ${h("dist/assets/styles.css")} / ${h("dist/index.html")} / app ${h("dist/assets/app.js")} / player ${h("dist/assets/player.js")}`; })();
  log(`build ${build}`);

  // ---------- 1. every internal link in dist resolves to a file ----------
  await guard("links", async () => {
    const files = []; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".html") && files.push(path.join(d, e.name)));
    walk(DIST);
    let n = 0; const bad = new Set();
    for (const f of files) {
      const html = fs.readFileSync(f, "utf8");
      for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
        let u = m[1]; if (!u.startsWith("/") || u.startsWith("//")) continue;
        u = decodeURIComponent(u.split("#")[0].split("?")[0]); n++;
        const p = path.join(DIST, u.endsWith("/") ? u + "index.html" : u);
        if (!fs.existsSync(p)) bad.add(u);
      }
    }
    ok(n > 1000 && bad.size === 0, "every internal link in dist resolves to a file", `${n} links in ${files.length} pages; broken: ${[...bad].join(", ") || "none"}`);
  });

  // ---------- 2. console errors on every page type; no sideways scroll at five widths ----------
  await guard("console+hscroll", async () => {
    for (const w of [390, 761, 1024, 1440, 2560]) {
      const ctx = await ctxFor({ viewport: { width: w, height: w === 2560 ? 1440 : 900 } });
      const p = await ctx.newPage(); const errs = [];
      p.on("console", (m) => { if (m.type() === "error") errs.push(m.text() + " @" + (m.location().url || "")); });
      p.on("pageerror", (e) => errs.push("pageerror " + e.message));
      const wide = [];
      for (const [name, url] of Object.entries(PAGES)) {
        const before = errs.length;
        await p.goto(BASE + url, { waitUntil: "domcontentloaded", timeout: 60000 }); await sleep(400);
        const sw = await p.evaluate(() => document.documentElement.scrollWidth);
        if (sw > w) wide.push(`${name} ${sw}`);
        const mine = errs.slice(before).filter((e) => !(name === "nf" && /404/.test(e)));
        if (w === 1440) ok(mine.length === 0, `no console errors on ${name}`, mine.join(" | "));
      }
      ok(wide.length === 0, `no horizontal scroll on ${Object.keys(PAGES).length} pages @${w}`, wide.join(", ") || "scrollWidth ≤ width");
      await ctx.close();
    }
  });

  // ---------- 3. player: hidden until Play; keeps playing across a swap and back/forward; resume ----------
  await guard("player", async () => {
    const ctx = await ctxFor(); const p = await ctx.newPage(); const errs = [];
    // the 500 is the suite's own planted failure (fallback check), so it doesn't count
    p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/status of 500/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + PAGES.ep5);
    ok(await p.evaluate(() => document.getElementById("player").hidden && !document.getElementById("pl-audio").getAttribute("src")), "player hidden (and no audio loaded) until Play");
    await p.click("main .play-btn");
    await p.waitForFunction(() => { const a = document.getElementById("pl-audio"); return !a.paused && a.currentTime > 0.3; }, null, { timeout: 15000 });
    const s0 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); a.__probe = "same-node"; return { src: a.src, t: a.currentTime, hidden: document.getElementById("player").hidden }; });
    ok(!s0.hidden && /patchwork-child\.mp3$/.test(s0.src), "Play shows the player with the story's enclosure URL", s0.src.slice(-60));
    // internal link click: the library tab
    await p.click('header.nav a[href="/episodes/"]');
    await p.waitForFunction(() => location.pathname === "/episodes/" && document.querySelector("main[data-page=library]"));
    await sleep(1200);
    const s1 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { probe: a.__probe, src: a.src, t: a.currentTime, paused: a.paused, title: document.title, nav: performance.getEntriesByType("navigation").length, focus: document.activeElement.tagName }; });
    ok(s1.probe === "same-node" && s1.src === s0.src && !s1.paused && s1.t > s0.t + 0.5, "playback continues across an internal link click (same <audio> node, same src, time advancing)",
      `t ${s0.t.toFixed(2)} → ${s1.t.toFixed(2)}, title "${s1.title}"`);
    ok(s1.focus === "H1", "after a swap, focus moves to the new page's h1", s1.focus);
    // a link inside main: an episode row in the library
    await p.click('main a[href="/episodes/ep-31-journey-to-gojarna-of-the-northern-islands/"]');
    await p.waitForFunction(() => /ep-31/.test(location.pathname) && document.querySelector("main[data-page=episode]"));
    await sleep(800);
    const s2 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { probe: a.__probe, t: a.currentTime, paused: a.paused }; });
    ok(s2.probe === "same-node" && !s2.paused && s2.t > s1.t, "playback continues across a second swap (library row → EP 31)", `t ${s2.t.toFixed(2)}`);
    await p.goBack();
    await p.waitForFunction(() => location.pathname === "/episodes/" && document.querySelector("main[data-page=library]"));
    await sleep(800);
    const s3 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { probe: a.__probe, t: a.currentTime, paused: a.paused }; });
    await p.goForward();
    await p.waitForFunction(() => /ep-31/.test(location.pathname) && document.querySelector("main[data-page=episode]"));
    await sleep(800);
    const s4 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { probe: a.__probe, t: a.currentTime, paused: a.paused, h1: document.querySelector("main h1").textContent }; });
    ok(s3.probe === "same-node" && !s3.paused && s3.t > s2.t && s4.probe === "same-node" && !s4.paused && s4.t > s3.t && /Gojarna/.test(s4.h1),
      "playback continues across back and forward", `back t ${s3.t.toFixed(2)}, forward t ${s4.t.toFixed(2)}`);
    // new-tab clicks and hash-only links are left alone; a plain click is swapped (control).
    // Real mouse clicks; a swap is counted as a page-script fetch of the target page.
    {
      let swapFetches = 0;
      const onReq = (r) => { if (r.resourceType() === "fetch" && /\/playlists\/$/.test(r.url())) swapFetches++; };
      p.on("request", onReq);
      const plant = (id, href) => p.evaluate(([id, href]) => { const a = document.createElement("a"); a.id = id; a.href = href; a.textContent = id; a.style.cssText = "position:fixed;top:60px;left:10px;z-index:9999;background:#fff;padding:8px"; document.body.appendChild(a); }, [id, href]);
      const res = {};
      for (const [name, opts] of [["ctrl", { modifiers: ["Control"] }], ["shift", { modifiers: ["Shift"] }], ["middle", { button: "middle" }]]) {
        await plant("tfx-" + name, "/playlists/");
        const before = swapFetches, path0 = await p.evaluate(() => location.pathname);
        const popup = p.context().waitForEvent("page", { timeout: 2500 }).catch(() => null);
        await p.click("#tfx-" + name, opts);
        const np = await popup; if (np) await np.close();
        await sleep(400);
        res[name] = { swapped: swapFetches > before, samePath: (await p.evaluate(() => location.pathname)) === path0 };
        await p.evaluate((id) => document.getElementById(id)?.remove(), "tfx-" + name);
      }
      await p.evaluate(() => { const a = document.createElement("a"); a.id = "tfx-hash"; a.href = "#main"; a.textContent = "hash"; a.style.cssText = "position:fixed;top:60px;left:10px;z-index:9999;background:#fff;padding:8px"; document.body.appendChild(a); document.querySelector("main").id ||= "main"; window.__mainNode = document.querySelector("main"); });
      const fBefore = swapFetches;
      await p.click("#tfx-hash"); await sleep(300);
      await p.goBack(); await sleep(600);
      res.hash = { sameMain: await p.evaluate(() => document.querySelector("main") === window.__mainNode), noFetch: swapFetches === fBefore };
      await p.evaluate(() => document.getElementById("tfx-hash")?.remove());
      await plant("tfx-plain", "/playlists/");
      const cBefore = swapFetches;
      await p.click("#tfx-plain"); await sleep(1200);
      res.control = { swapped: swapFetches > cBefore, path: await p.evaluate(() => location.pathname) };
      p.off("request", onReq);
      const leftAlone = ["ctrl", "shift", "middle"].every((k) => !res[k].swapped && res[k].samePath) && res.hash.sameMain && res.hash.noFetch;
      ok(leftAlone && res.control.swapped && res.control.path === "/playlists/",
        "new-tab clicks and hash-only links are not swapped; a plain click is (control)", JSON.stringify(res));
      await p.goBack(); await sleep(800);
    }
    // fetch failure → plain navigation
    await p.route(BASE + "/about/", (r) => r.fulfill({ status: 500, contentType: "text/plain", body: "server error" }));
    await p.click('header.nav a[href="/about/"]').catch(() => {});
    await sleep(1500);
    const fb = await p.evaluate(() => ({ path: location.pathname, plain: !document.getElementById("pl-audio") }));
    await p.unroute(BASE + "/about/");
    ok(fb.path === "/about/" && fb.plain, "a failed fetch falls back to plain navigation", JSON.stringify(fb));
    await p.goto(BASE + PAGES.ep5);
    // full reload: resume paused at the saved position
    await p.click("main .play-btn"); await p.waitForFunction(() => document.getElementById("pl-audio").currentTime > 2.0, null, { timeout: 15000 });
    await p.click("#pl-rate");
    const tSaved = await p.evaluate(() => document.getElementById("pl-audio").currentTime);
    await p.reload(); await sleep(1500);
    const r = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { hidden: document.getElementById("player").hidden, paused: a.paused, t: a.currentTime,
      label: document.getElementById("pl-play").getAttribute("aria-label"), cur: document.getElementById("pl-cur").textContent, rate: document.getElementById("pl-rate").textContent, state: document.getElementById("pl-state").textContent }; });
    ok(!r.hidden && r.paused && r.label === "Resume" && Math.abs(r.t - tSaved) < 1.5 && r.rate === "1.25×", "a full reload shows a paused player at the saved position and speed, with Resume (no autoplay)",
      `saved ${tSaved.toFixed(2)} → ${r.t.toFixed(2)}, ${r.cur}, ${r.rate}, "${r.state}"`);
    await p.click("#pl-play"); await sleep(1200);
    const r2 = await p.evaluate(() => { const a = document.getElementById("pl-audio"); return { paused: a.paused, t: a.currentTime }; });
    ok(!r2.paused && r2.t > tSaved, "Resume plays on from the saved position", `t ${r2.t.toFixed(2)}`);
    ok(errs.length === 0, "no console errors through the player run", errs.join(" | "));
    await ctx.close();
  });

  // ---------- 4. constellation (board criteria 11-15) ----------
  await guard("constellation", async () => {
    const ctx = await ctxFor(); const p = await ctx.newPage();
    for (const w of [1440, 390]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.goto(BASE + "/"); await sleep(400);
      const r = await p.evaluate(() => { const sec = document.querySelector("#route");
        return { head: sec.querySelector("h2").textContent, how: sec.querySelector(".how").textContent, nums: [...sec.querySelectorAll(".cstar .num")].map((n) => n.textContent).join(""),
          titles: [...sec.querySelectorAll(".cstar .tt")].filter((t) => t.textContent.trim().length > 3).length, play: !sec.querySelector(".route-play").closest("[hidden]") }; });
      ok(r.head === "Personal Recommendations" && /Start at 1/.test(r.how) && r.nums === "12345678" && r.titles === 8 && r.play, `C11 heading, numbers 1-8, titles, instruction and Play from 1 visible at load @${w}`, JSON.stringify(r).slice(0, 140));
    }
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(BASE + "/"); await sleep(300);
    const panel = () => p.evaluate(() => document.querySelector(".cpanel h3").textContent);
    const T = await p.evaluate(() => [...document.querySelectorAll(".cstar .tt")].map((t) => t.textContent.trim()));
    ok((await panel()) === T[0], "C13 panel shows star 1 before any choice", await panel());
    await p.click(".cstar.k3 .tt");
    const p1 = await panel(); await p.mouse.move(5, 5); const p2 = await panel();
    ok(p1 === T[2] && p2 === T[2] && /^\/$/.test(new URL(p.url()).pathname), "C13 mouse: clicking star 3 selects it (no navigation); moving off leaves the panel", `${p1}`);
    const pp = await p.evaluate(() => { const c = document.querySelector(".cpanel"); return { line: c.querySelector("blockquote").textContent, meta: c.querySelector(".meta").textContent, play: !!c.querySelector(".play-btn"), open: !!c.querySelector('a[href^="/episodes/"]') }; });
    ok(pp.play && pp.open && /^“.+”$/.test(pp.line) && /min/.test(pp.meta) && /20\d\d/.test(pp.meta), "C13 panel carries Cloever's line, length, date, Play and Open story", pp.meta);
    await p.focus(".cstar.k1"); const order = [];
    for (let i = 0; i < 8; i++) { order.push(await p.evaluate(() => document.activeElement.dataset.k)); await p.keyboard.press("Tab"); }
    ok(order.join("") === "12345678", "C13 keyboard: Tab walks the stars 1 to 8", order.join(","));
    await p.focus(".cstar.k5"); await p.keyboard.press("Enter"); await sleep(100);
    const pr = await p.evaluate(() => [...document.querySelectorAll(".cstar")].map((b) => b.getAttribute("aria-pressed")).join(""));
    ok((await panel()) === T[4] && pr === "falsefalsefalsefalsetruefalsefalsefalse", "C13 keyboard: Enter selects star 5; aria-pressed marks only it", pr);
    const tie = await p.evaluate(() => { const sel = document.querySelector("#homeStrip").closest(".stripbox").querySelector(".fc.sel"); const k5 = document.querySelector('.cstar.k5').dataset.slug;
      const seg = document.querySelector(`#homeStrip .seg[data-slug="${k5}"]`).getBoundingClientRect(); const r = sel && sel.getBoundingClientRect();
      return { circled: !!r && r.left <= seg.left + 1 && r.right >= seg.right - 1, nums: [...document.querySelectorAll("#homeStrip ~ .strip-ov .pk")].map((s) => s.dataset.k).sort().join("") }; });
    ok(tie.circled && tie.nums === "12345678", "C15 selecting a star circles its segment on the strip; the strip marks the eight picks", JSON.stringify(tie));
    await p.click('#homeStrip ~ .strip-ov .pk[data-k="7"]', { force: true }); await sleep(100);
    ok((await panel()) === T[6], "C15 clicking pick 7's circle on the strip selects star 7", await panel());
    // touch at 390
    const tctx = await ctxFor({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const tp = await tctx.newPage(); await tp.goto(BASE + "/"); await sleep(300);
    const box = await tp.evaluate(() => { const r = document.querySelector(".cstar.k4 .tt").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 + scrollY }; });
    await tp.evaluate((y) => scrollTo(0, y - 300), box.y); await sleep(100);
    const b2 = await tp.evaluate(() => { const r = document.querySelector(".cstar.k4 .tt").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await tp.touchscreen.tap(b2.x, b2.y); await sleep(200);
    const t4 = await tp.evaluate(() => ({ h: document.querySelector(".cpanel h3").textContent, below: document.querySelector(".cpanel").getBoundingClientRect().top >= document.querySelector(".chart").getBoundingClientRect().bottom - 1, path: location.pathname }));
    ok(t4.h === T[3] && t4.below && t4.path === "/", "C13 touch: tapping star 4 at 390 selects it; panel sits below the chart", JSON.stringify(t4));
    await tctx.close();
    // C14: Play from 1 plays the eight in order, advancing on ended; heard survives a reload; Continue; Clear
    await p.goto(BASE + "/"); await p.evaluate(() => { localStorage.removeItem("tf-route-heard-v1"); sessionStorage.clear(); }); await p.reload(); await sleep(300);
    await p.click(".route-play");
    const seen = [];
    for (let i = 0; i < 8; i++) {
      await p.waitForFunction((n) => { const a = document.getElementById("pl-audio"); return window.TFPlayer.current && window.TFPlayer.current.pick === n && !a.paused && a.currentTime > 0.05; }, i + 1, { timeout: 15000 });
      seen.push(await p.evaluate(() => ({ k: window.TFPlayer.current.pick, route: document.getElementById("pl-route").textContent, src: document.getElementById("pl-audio").src })));
      if (i === 2) { // swap pages mid-route: the queue survives
        await p.click('header.nav a[href="/where-to-start/"]'); await p.waitForFunction(() => document.querySelector("main[data-page=start]"));
      }
      await p.evaluate(() => { const a = document.getElementById("pl-audio"); a.currentTime = Math.max(0, a.duration - 0.25); });
    }
    await p.waitForFunction(() => document.getElementById("pl-audio").ended || document.getElementById("pl-audio").paused, null, { timeout: 10000 });
    await sleep(300);
    const after = await p.evaluate(() => ({ heard: JSON.parse(localStorage.getItem("tf-route-heard-v1") || "[]").length, route: document.getElementById("pl-route").hidden, prog: document.querySelector(".prog").textContent }));
    const srcs = await p.evaluate(() => fetch("/episodes.json").then((r) => r.json()).then((d) => d.picks.map((pk) => d.episodes.find((e) => e.slug === pk.slug).audio)));
    ok(seen.map((s) => s.k).join("") === "12345678" && seen.every((s, i) => s.route === `· Route ${i + 1} of 8` && s.src === srcs[i]) && after.heard === 8 && after.route,
      "C14 Play from 1 plays the eight in order (real enclosure URLs), advancing on ended, across a page swap mid-route; Route N of 8 shown", `order ${seen.map((s) => s.k).join("")}; heard ${after.heard}; ${after.prog}`);
    // heard survives a reload: set 1,2,4 heard
    await p.evaluate((d) => { localStorage.setItem("tf-route-heard-v1", JSON.stringify(d)); sessionStorage.clear(); }, await p.evaluate(() => fetch("/episodes.json").then((r) => r.json()).then((d) => [d.picks[0].slug, d.picks[1].slug, d.picks[3].slug])));
    await p.goto(BASE + "/"); await sleep(500);
    const h = await p.evaluate(() => { const sec = document.querySelector("#route");
      return { ticks: [...sec.querySelectorAll(".cstar")].map((b) => b.querySelector(".tickmark") ? "x" : ".").join(""), solid: [...sec.querySelectorAll(".route.heard")].map((l) => l.dataset.seg).join(","),
        dotted: sec.querySelectorAll(".route.unheard").length, prog: sec.querySelector(".prog").textContent, cont: sec.querySelector(".route-cont").hidden ? "" : sec.querySelector(".route-cont").textContent,
        ring: !!sec.querySelectorAll(".bstar")[2].querySelector(".next-ring"), st3: sec.querySelector(".cstar.k3 .st").textContent }; });
    ok(h.ticks === "xx.x...." && h.solid === "1" && h.dotted === 6 && h.prog === "3 of 8 heard" && h.cont === "Continue from 3" && h.ring && /next/.test(h.st3), "C14 heard survives a reload: ticks on 1,2,4; solid line only 1→2; next = 3 (ring + Continue)", JSON.stringify(h));
    await p.click(".route-cont");
    await p.waitForFunction(() => window.TFPlayer.current && window.TFPlayer.current.pick === 3);
    const q = await p.evaluate(() => JSON.parse(sessionStorage.getItem("tf-player")).queue.map((t) => t.pick).join(""));
    ok(q === "35678", "C14 Continue queues the unheard stars in order", q);
    await p.click(".route-clear"); await sleep(200);
    const c = await p.evaluate(() => ({ ls: localStorage.getItem("tf-route-heard-v1"), ticks: document.querySelectorAll("#route .tickmark").length }));
    await p.reload(); await sleep(400);
    const c2 = await p.evaluate(() => document.querySelectorAll("#route .tickmark").length);
    ok(c.ls === "[]" && c.ticks === 0 && c2 === 0, "C14 Clear heard empties the store, and it stays clear after a reload", JSON.stringify({ ...c, afterReload: c2 }));
    // (EP 5 is pick 3, so its Play would just resume the queued route item: use a story that isn't a pick)
    await p.goto(BASE + "/episodes/"); await p.click(".lrow:not([data-pick]) .play-btn"); await sleep(400);
    const rr = await p.evaluate(() => ({ route: window.TFPlayer.route, lbl: document.getElementById("pl-route").hidden }));
    ok(rr.route === false && rr.lbl, "C14 playing a single story elsewhere leaves the route", JSON.stringify(rr));
    // C15 colours: stars, strip segments and library rows share one colour each
    await p.goto(BASE + "/episodes/"); await sleep(200);
    const lib = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".lrow[data-pick]")].map((r) => [r.dataset.pick, getComputedStyle(r.querySelector(".sw")).backgroundColor])));
    await p.goto(BASE + "/"); await sleep(200);
    const col = await p.evaluate(() => [...document.querySelectorAll(".cstar")].map((b) => { const c = b.querySelector(".glyph circle[r='7'], .glyph circle[r='8']"); const s = document.querySelector(`#homeStrip .seg[data-slug="${b.dataset.slug}"] .segr`);
      const d = document.createElement("i"); d.style.color = c.getAttribute("stroke") === "var(--ink)" ? c.getAttribute("fill") : c.getAttribute("stroke"); document.body.appendChild(d); const a = getComputedStyle(d).color; d.style.color = s.getAttribute("fill"); const bb = getComputedStyle(d).color; d.remove(); return [a, bb]; }));
    ok(col.every(([a, b], i) => a === b && lib[i + 1] === a) && Object.keys(lib).length === 8, "C15 the eight stars, their strip segments and their library rows share one temper colour each", col.map((c) => c[0].replace(/rgb|\(|\)| /g, "")).join(" "));
    await ctx.close();
  });

  // ---------- 5. library filters, Lamplight, home strip card ----------
  await guard("widgets", async () => {
    const ctx = await ctxFor(); const p = await ctx.newPage();
    await p.goto(BASE + "/episodes/"); await sleep(200);
    await p.click('#fFilter .fchip[data-k="picks"]');
    const a = await p.evaluate(() => ({ shown: document.querySelectorAll(".lrow:not([hidden])").length, count: document.getElementById("libCount").textContent }));
    await p.click('#fFilter .fchip[data-k="all"]'); await p.click('#fSort .fchip[data-k="long"]');
    const b = await p.evaluate(() => { const d = [...document.querySelectorAll(".lrow")].map((r) => +r.dataset.dur); return d.every((x, i) => !i || d[i - 1] >= x) && d.length === 42; });
    ok(a.shown === 8 && a.count === "8 of 42" && b, "library: Cloever's picks filter shows 8 of 42; Longest first sorts all 42", JSON.stringify(a));
    await p.click("#lamp");
    await p.click('header.nav a[href="/"]'); await p.waitForFunction(() => document.querySelector("main[data-page=home]"));
    const l = await p.evaluate(() => ({ theme: document.documentElement.dataset.theme, pressed: document.getElementById("lamp").getAttribute("aria-pressed") }));
    await p.reload(); const l2 = await p.evaluate(() => document.documentElement.dataset.theme);
    ok(l.theme === "lamp" && l.pressed === "true" && l2 === "lamp", "Lamplight holds across a swap and a reload", JSON.stringify({ ...l, afterReload: l2 }));
    await p.click("#lamp");
    await p.hover("#homeStrip .seg:nth-child(5) .segr", { force: true }); await sleep(300);
    const card = await p.evaluate(() => ({ shown: !document.getElementById("homeCard").hidden, h: (document.querySelector("#homeCard h3") || {}).textContent }));
    ok(card.shown && !!card.h, "home: hovering a strip segment shows its card", card.h);
    await ctx.close();
  });

  // ---------- 6. reduced motion is a true still; glare at 2560; contrast; label collisions ----------
  await guard("still+glare", async () => {
    const ctx = await ctxFor({ viewport: { width: 2560, height: 1440 }, reducedMotion: "reduce" }); const p = await ctx.newPage();
    await p.goto(BASE + "/"); await sleep(800);
    const s1 = await p.screenshot(); await sleep(1300); const s2 = await p.screenshot();
    const anims = await p.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    ok(s1.equals(s2) && anims === 0, "reduced motion: two shots 1.3 s apart are byte-identical; no running animations", `anims ${anims}`);
    const white = await p.evaluate(async (b64) => { const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d"); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255) n++; return n / (d.length / 4); }, s1.toString("base64"));
    ok(white <= 0.005, "at 2560 at most 0.5% pure-white pixels (home)", (white * 100).toFixed(3) + "%");
    await ctx.close();
  });
  await guard("contrast", async () => {
    for (const theme of ["day", "lamp"]) {
      const ctx = await ctxFor(); const p = await ctx.newPage();
      if (theme === "lamp") await p.addInitScript(() => localStorage.setItem("tf-lamp", "1"));
      const bad = []; let n = 0;
      for (const [name, url] of Object.entries(PAGES)) {
        await p.goto(BASE + url); await sleep(200);
        if (name === "ep5") { await p.click("main .play-btn"); await sleep(400); }
        const r = await p.evaluate(() => {
          const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
          const rgba = (s) => (s.match(/[\d.]+/g) || []).map(Number);
          const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.95)) return c.slice(0, 3); } return rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3); };
          const out = []; let n = 0;
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          const seen = new Set();
          while (walker.nextNode()) {
            const t = walker.currentNode; if (!t.textContent.trim()) continue; const el = t.parentElement; if (seen.has(el)) continue; seen.add(el);
            if (el.closest("[hidden],script,style,svg,[aria-hidden=true]")) continue;
            const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
            const cs = getComputedStyle(el); if (cs.visibility === "hidden" || +cs.opacity === 0) continue;
            const fg = rgba(cs.color); const bg = bgOf(el); const a = fg[3] ?? 1; const mix = fg.slice(0, 3).map((x, i) => x * a + bg[i] * (1 - a));
            const L1 = lum(mix), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); n++;
            if (ratio < 4.5) out.push(`${el.tagName.toLowerCase()}.${el.className && el.className.baseVal === undefined ? String(el.className).split(" ")[0] : ""} ${ratio.toFixed(2)}`);
          }
          return { n, out };
        });
        n += r.n; r.out.forEach((o) => bad.push(`${name}: ${o}`));
      }
      ok(bad.length === 0, `text contrast ≥ 4.5:1 on ${Object.keys(PAGES).length} pages (${theme}, player shown on EP 5)`, `${n} text elements; below: ${bad.slice(0, 8).join(" | ") || "none"}`);
      await ctx.close();
    }
  });
  await guard("labels", async () => {
    const ctx = await ctxFor(); const p = await ctx.newPage();
    const eps = JSON.parse(fs.readFileSync(path.join(DIST, "episodes.json"), "utf8")).episodes.map((e) => e.slug);
    for (const w of [390, 761, 900, 1024, 1440, 2560]) {
      await p.setViewportSize({ width: w, height: 900 });
      const bad = [];
      const probe = () => p.evaluate(() => {
        const hit = (a, c) => a.left - 1 < c.right + 1 && c.left - 1 < a.right + 1 && a.top - 1 < c.bottom + 1 && c.top - 1 < a.bottom + 1;
        const vis = (e) => { const r = e.getBoundingClientRect(); return (r.width > 0 || r.height > 0) && getComputedStyle(e).display !== "none" ? r : null; };
        const ov = [];
        document.querySelectorAll(".stripbox").forEach((box) => {
          const ax = [...box.querySelectorAll(".ax")].map((e) => [e.textContent, vis(e)]).filter((x) => x[1]);
          const pk = [...box.querySelectorAll(".pk")].map((e) => ["pick" + e.dataset.k, vis(e)]).filter((x) => x[1]);
          const all = ax.concat(pk);
          for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (hit(all[i][1], all[j][1])) ov.push(`${all[i][0]}×${all[j][0]}`);
          if (!ax.some((x) => /2018/.test(x[0])) || !ax.some((x) => /Mar 2020/.test(x[0]))) ov.push("end labels missing");
        });
        const labs = [...document.querySelectorAll(".cstar .lab")].map((e) => [e.querySelector(".num").textContent, vis(e)]).filter((x) => x[1]);
        const stars = [...document.querySelectorAll(".bstar, .cstar .glyph")].map((e) => vis(e)).filter(Boolean);
        for (let i = 0; i < labs.length; i++) { for (let j = i + 1; j < labs.length; j++) if (hit(labs[i][1], labs[j][1])) ov.push(`star${labs[i][0]}×star${labs[j][0]}`);
          for (const s of stars) { const r = labs[i][1]; if (s.left < r.right - 2 && r.left + 2 < s.right && s.top < r.bottom - 2 && r.top + 2 < s.bottom) ov.push(`label${labs[i][0]}×glyph`); } }
        return ov;
      });
      for (const url of ["/", "/where-to-start/", ...eps.map((s) => `/episodes/${s}/`)]) {
        await p.goto(BASE + url, { waitUntil: "domcontentloaded" });
        const ov = await probe(); if (ov.length) bad.push(`${url}: ${ov.slice(0, 3).join(", ")}`);
      }
      ok(bad.length === 0, `label collisions 0 @${w} (strip axis + pick circles on home, Where to start, 42 plates; constellation labels × labels × stars)`, bad.slice(0, 4).join(" | ") || "44 pages");
    }
    await ctx.close();
  });

  const line = `browser: ${pass} pass / ${fail} fail`;
  log(line);
  await Promise.race([browser.close(), sleep(10000)]);
  srv.kill();
  process.exit(fail ? 1 : 0);
}
