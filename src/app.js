/* ============================================================
   Tempered Fables: page enhancements
   - Page swap: internal links fetch the next page and swap <main>
     (plus title, head tags and nav), pushState, popstate for
     back/forward; the player outside <main> keeps playing.
   - Temper strip (hover card, genre arcs, focus scroll), the
     constellation route (select a star, heard state, Play from 1 /
     Continue / Clear), library order and filters, Lamplight.
   Every page already reads without JavaScript; elements that need
   JS carry `data-needs-js hidden` and are unhidden here.
   ============================================================ */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dateLabel = (iso) => { const [y, m, d] = (iso || "").split("-").map(Number); return y ? `${d} ${MONTHS[m - 1]} ${y}` : ""; };
  const mins = (s) => Math.round(s / 60) + " min";
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const P = () => window.TFPlayer;
  const ICON_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1 L11 6 L2 11 Z" fill="currentColor"/></svg>';

  let DATA = null, BY = {}, PICKS = [];
  const dataP = (P() ? P().episodes() : fetch("/episodes.json").then((r) => r.json())).then((d) => {
    DATA = d; BY = Object.fromEntries(d.episodes.map((e) => [e.slug, e])); PICKS = d.picks.map((p) => ({ ...p, ep: BY[p.slug] }));
    return d;
  });

  /* ---------------- Lamplight ---------------- */
  const LKEY = "tf-lamp";
  function setLamp(on, store) {
    document.documentElement.dataset.theme = on ? "lamp" : "day";
    const b = $("#lamp"); if (b) { b.hidden = false; b.setAttribute("aria-pressed", String(on)); }
    if (store) try { localStorage.setItem(LKEY, on ? "1" : "0"); } catch (e) {}
  }
  let lamp0 = false;
  try { lamp0 = localStorage.getItem(LKEY) === "1"; } catch (e) {}
  setLamp(lamp0);
  document.addEventListener("click", (ev) => {
    if (ev.target.closest && ev.target.closest("#lamp")) setLamp(document.documentElement.dataset.theme !== "lamp", true);
  });

  /* ---------------- the temper strip ---------------- */
  function ring(cls, leftPct, top, h, wPct) {
    const s = document.createElement("span");
    s.className = "fc " + cls;
    s.style.cssText = `left:${leftPct}%;top:${top}px;height:${h}px;--w:${wPct}%`;
    s.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="pen focus" vector-effect="non-scaling-stroke" d="M50 4 C78 3 97 22 96 50 C95 79 74 97 48 96 C22 95 4 76 5 48 C6 24 26 6 56 5"/></svg>';
    return s;
  }
  /** Circle one story's segment on every strip in root (the constellation's tie to the strip). */
  function markSeg(root, slug) {
    $$(".stripbox", root).forEach((box) => {
      $$(".fc.sel", box).forEach((n) => n.remove());
      const seg = slug && $(`.seg[data-slug="${CSS.escape(slug)}"] .segr`, box);
      if (!seg || $(".fc:not(.sel)", box)) return; // an episode plate already circles its own story
      const x = +seg.getAttribute("x"), w = +seg.getAttribute("width"), y = +seg.getAttribute("y"), h = +seg.getAttribute("height");
      const ov = $(".strip-ov", box); if (!ov) return;
      ov.appendChild(ring("sel", (((x + w / 2) / 1200) * 100).toFixed(3), y - 11, h + 22, ((w / 1200) * 100).toFixed(3)));
    });
  }
  function arcsOn(svg, test) { $$(".arc", svg).forEach((a) => a.classList.toggle("on", !!test(a))); }

  function initStrip(root) {
    const svg = $("#homeStrip", root), card = $("#homeCard", root);
    if (svg && card) {
      let shown = null;
      const show = (slug) => {
        const e = BY[slug]; if (!e) return;
        shown = slug;
        arcsOn(svg, (a) => a.dataset.a === slug || a.dataset.b === slug);
        card.hidden = false;
        card.innerHTML = `<h3>${esc(e.title)}</h3><p class="meta"><span><span class="sw-dot" style="background:${e.colour}"></span> ${esc(e.temper)}</span><span>${mins(e.duration)}</span><span>${dateLabel(e.dateKL)}</span>${e.pick ? `<span>Pick ${e.pick}</span>` : ""}</p>${e.logline ? `<p class="log">${esc(e.logline)}</p>` : ""}<div class="row"><a class="btn play-btn" href="${esc(e.audio)}" data-audio="${esc(e.audio)}" data-title="${esc(e.title)}" data-image="${esc(e.image)}" data-slug="${e.slug}" data-colour="${e.colour}" data-duration="${e.duration}"${e.pick ? ` data-pick="${e.pick}"` : ""}>${ICON_PLAY}<span>Play</span></a><a class="btn ghost" href="/episodes/${e.slug}/">Open story</a></div>`;
        const hint = $("#homeHint", root); if (hint) hint.hidden = true;
        if (P()) P().syncButtons(card);
      };
      $$(".seg", svg).forEach((a) => {
        a.addEventListener("mouseenter", () => dataP.then(() => show(a.dataset.slug)));
        a.addEventListener("focus", () => dataP.then(() => show(a.dataset.slug)));
        // a finger's first tap shows the card; a second tap on the same story opens it
        a.addEventListener("pointerdown", (ev) => { a._touch = ev.pointerType === "touch"; });
        a.addEventListener("click", (ev) => {
          if (a._touch && shown !== a.dataset.slug) { ev.preventDefault(); ev.stopPropagation(); dataP.then(() => show(a.dataset.slug)); }
        }, true);
      });
      $$("#genreKey .gchip", root).forEach((c) => {
        const on = () => arcsOn(svg, (a) => a.dataset.g === c.dataset.g);
        c.addEventListener("mouseenter", on); c.addEventListener("focus", on);
        c.addEventListener("mouseleave", () => arcsOn(svg, (a) => shown && (a.dataset.a === shown || a.dataset.b === shown)));
      });
    }
    // the episode plate's strip: scroll its story to the middle on phones
    const ep = $("#epStrip", root);
    if (ep) {
      const sc = ep.closest(".scroller"), fc = $(".fc", sc);
      if (sc && fc && sc.scrollWidth > sc.clientWidth) {
        const r = fc.getBoundingClientRect(), sr = sc.getBoundingClientRect();
        sc.scrollLeft = Math.max(0, r.left - sr.left + sc.scrollLeft + r.width / 2 - sc.clientWidth / 2);
      }
    }
  }

  /* ---------------- the constellation ---------------- */
  let selK = 0; // the visitor's chosen star (0: the panel shows the next unheard one); kept across swaps
  const heard = () => (P() ? P().heard : new Set());
  const nextK = () => { const p = PICKS.find((p) => !heard().has(p.slug)); return p ? p.k : 0; };
  function glyph(pk) {
    const c = pk.ep.colour, h = heard().has(pk.slug);
    const rays = [0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => {
      const r = i % 2 ? 12 : 16, t = (a * Math.PI) / 180;
      return `<line x1="${(Math.cos(t) * 9).toFixed(1)}" y1="${(Math.sin(t) * 9).toFixed(1)}" x2="${(Math.cos(t) * r).toFixed(1)}" y2="${(Math.sin(t) * r).toFixed(1)}"/>`;
    }).join("");
    return `<g stroke="var(--ink)" stroke-width="1" stroke-linecap="round">${rays}</g>` + (h
      ? `<circle r="8" fill="${c}" stroke="var(--ink)" stroke-width="1.2"/><path class="tickmark" d="M4 -8 L7.5 -4 L16 -15" fill="none" stroke="var(--bronzeInk)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<circle r="7" fill="var(--paper2)" stroke="${c}" stroke-width="3.2"/><circle r="8.6" fill="none" stroke="var(--ink)" stroke-width=".8"/>`);
  }
  function stateLine(pk) {
    const cur = P() && P().current, s = pk.slug, bits = [mins(pk.ep.duration)];
    if (cur && cur.slug === s && P().playing) bits.push("<b>playing</b>");
    else if (heard().has(s)) bits.push("heard");
    else if (pk.k === nextK()) bits.push(heard().size ? "<b>next</b>" : "<b>start here</b>");
    return bits.join(" · ");
  }
  function refreshCons(root) {
    const sec = $(".conssec", root); if (!sec || !PICKS.length) return;
    const nk = nextK(), H = heard(), n = PICKS.length;
    $$(".cstar", sec).forEach((b) => {
      const pk = PICKS[+b.dataset.k - 1]; if (!pk) return;
      b.setAttribute("aria-pressed", String(pk.k === selK));
      const g = $(".glyph", b); if (g) g.innerHTML = glyph(pk);
      const st = $(".st", b); if (st) st.innerHTML = stateLine(pk);
      b.setAttribute("aria-label", `${pk.k} of ${n}: ${pk.ep.title}, ${mins(pk.ep.duration)}${H.has(pk.slug) ? ", heard" : pk.k === nk ? (H.size ? ", next" : ", start here") : ""}`);
    });
    $$(".band .bstar", sec).forEach((s, i) => {
      const pk = PICKS[i]; if (!pk) return;
      s.innerHTML = `<circle class="mask" r="21"/>${glyph(pk)}${pk.k === nk ? '<path class="pen next-ring" d="M0 -23 C14 -23 23 -13 23 1 C22 15 12 24 -2 23 C-15 22 -23 12 -23 -1 C-22 -14 -12 -22 3 -24"/>' : ""}`;
    });
    $$(".band .route", sec).forEach((l) => {
      const i = +l.dataset.seg, both = H.has(PICKS[i - 1].slug) && H.has(PICKS[i].slug);
      l.setAttribute("class", "route " + (both ? "heard" : "unheard"));
    });
    const prog = $(".prog", sec); if (prog) prog.textContent = `${PICKS.filter((p) => H.has(p.slug)).length} of ${n} heard`;
    const clr = $(".route-clear", sec); if (clr) clr.hidden = !H.size;
    const c = $(".route-cont", sec);
    if (c) { c.hidden = !(H.size && nk); if (nk) c.innerHTML = ICON_PLAY + `<span>Continue from ${nk}</span>`; }
    renderPanel(sec);
  }
  function renderPanel(sec) {
    const panel = $(".cpanel", sec); if (!panel) return;
    const nk = nextK(), k = selK || nk || 1, pk = PICKS[k - 1], e = pk.ep, h = heard().has(e.slug);
    const status = selK ? (h ? "heard" : k === nk ? "next on the route" : "not yet heard") : (!nk ? "heard · route complete" : heard().size ? "next on the route" : "start here");
    if (!panel.dataset.cite) panel.dataset.cite = ($("cite", panel) || {}).textContent || "";
    const ctl = $$("a,button", panel), fi = ctl.indexOf(document.activeElement);
    panel.innerHTML = `<p class="kick">Star ${k} of ${PICKS.length} · ${status}</p>
      <h3>${esc(e.title)}</h3>
      <blockquote>“${esc(pk.line)}”</blockquote><cite>${esc(panel.dataset.cite)}</cite>
      <p class="meta"><span><span class="sw-dot" style="background:${e.colour}"></span> ${esc(e.temper)}</span><span>${mins(e.duration)}</span><span>${dateLabel(e.dateKL)}</span></p>
      <div class="row"><a class="btn play-btn" href="${esc(e.audio)}" data-audio="${esc(e.audio)}" data-title="${esc(e.title)}" data-image="${esc(e.image)}" data-slug="${e.slug}" data-colour="${e.colour}" data-duration="${e.duration}" data-pick="${pk.k}">${ICON_PLAY}<span>Play</span></a><a class="btn ghost" href="/episodes/${e.slug}/">Open story</a></div>`;
    if (fi >= 0) { const b = $$("a,button", panel)[fi]; if (b) b.focus({ preventScroll: true }); }
    if (P()) P().syncButtons(panel);
  }
  function selectStar(root, k, fromClick) {
    selK = k;
    refreshCons(root);
    markSeg(root, PICKS[k - 1] && PICKS[k - 1].slug);
    $$(".pick", root).forEach((li) => li.classList.toggle("on", +li.dataset.k === k));
    const panel = $(".cpanel", root);
    if (fromClick && panel && innerWidth < 1024) {
      const r = panel.getBoundingClientRect();
      if (r.top > innerHeight - 120 || r.bottom < 0) panel.scrollIntoView({ block: "nearest", behavior: RM.matches ? "auto" : "smooth" });
    }
  }
  function initCons(root) {
    const sec = $(".conssec", root); if (!sec) return;
    $$(".cstar", sec).forEach((b) => b.addEventListener("click", (ev) => {
      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault(); ev.stopPropagation(); dataP.then(() => selectStar(root, +b.dataset.k, true));
    }));
    $$(".strip-ov .pk", root).forEach((s) => { s.style.cursor = "pointer"; s.style.pointerEvents = "auto";
      s.addEventListener("click", () => dataP.then(() => selectStar(root, +s.dataset.k, true))); });
    const play = $(".route-play", sec), cont = $(".route-cont", sec), clr = $(".route-clear", sec);
    if (play) play.addEventListener("click", () => P() && P().playRoute(false));
    if (cont) cont.addEventListener("click", () => P() && P().playRoute(true));
    if (clr) clr.addEventListener("click", () => P() && P().clearHeard());
    dataP.then(() => { refreshCons(root); if (selK) selectStar(root, selK, false); });
  }

  /* ---------------- the library: order and filters ---------------- */
  function initLibrary(root) {
    const lib = $("#lib", root), tools = $(".libtools", root);
    if (!lib || !tools) return;
    const rows = $$(".lrow", lib), count = $("#libCount", root);
    let sort = "chron", filt = "all";
    const KEYS = {
      chron: (r) => +r.dataset.i, recent: (r) => -r.dataset.i, short: (r) => +r.dataset.dur, long: (r) => -r.dataset.dur,
      picks: (r) => (r.dataset.pick ? +r.dataset.pick : 100 + +r.dataset.i),
    };
    const SHOW = {
      all: () => true, y2018: (r) => r.dataset.year === "2018", y2019: (r) => r.dataset.year === "2019", y2020: (r) => r.dataset.year === "2020",
      lt15: (r) => +r.dataset.dur < 900, m15: (r) => +r.dataset.dur >= 900 && +r.dataset.dur <= 1500, gt25: (r) => +r.dataset.dur > 1500,
      picks: (r) => !!r.dataset.pick, other: (r) => r.dataset.kind !== "story",
    };
    const apply = () => {
      rows.slice().sort((a, b) => KEYS[sort](a) - KEYS[sort](b)).forEach((r) => lib.appendChild(r));
      let n = 0; rows.forEach((r) => { const on = SHOW[filt](r); r.hidden = !on; if (on) n++; });
      if (count) count.textContent = `${n} of ${rows.length}`;
      $$("#fSort .fchip", tools).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === sort)));
      $$("#fFilter .fchip", tools).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === filt)));
    };
    tools.addEventListener("click", (ev) => {
      const b = ev.target.closest(".fchip"); if (!b) return;
      if (b.closest("#fSort")) sort = b.dataset.k; else filt = b.dataset.k;
      apply();
    });
    // years shown as chips only when the feed has them
    const years = new Set(rows.map((r) => r.dataset.year));
    $$("#fFilter .fchip", tools).forEach((b) => { if (/^y\d{4}$/.test(b.dataset.k) && !years.has(b.dataset.k.slice(1))) b.hidden = true; });
  }

  /* ---------------- per-page start-up (first load and after every swap) ---------------- */
  function initPage(root) {
    $$("[data-needs-js][hidden]", document).forEach((n) => (n.hidden = false));
    initStrip(root);
    initCons(root);
    initLibrary(root);
    if (P()) P().syncButtons(root);
  }
  document.addEventListener("tf:state", () => { const m = $("main"); if (m) dataP.then(() => refreshCons(m)); });

  /* ---------------- page swap ---------------- */
  const SKIP_EXT = /\.(mp3|m4a|wav|xml|json|jpg|jpeg|png|svg|txt|pdf|rss)$/i;
  function internal(a) {
    if (!a || !a.href || a.hasAttribute("download")) return null;
    if (a.target && a.target !== "_self") return null;
    if (a.closest(".play-btn")) return null;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || !/^https?:$/.test(u.protocol)) return null;
    if (SKIP_EXT.test(u.pathname)) return null;
    // hash-only links on the same page behave normally
    if (u.pathname === location.pathname && u.search === location.search && (u.hash || a.getAttribute("href").startsWith("#"))) return null;
    return u;
  }
  let swapping = 0;
  let shown = location.pathname + location.search;   // the page whose <main> is on screen
  async function swap(url, push) {
    const my = ++swapping;
    let doc;
    try {
      const res = await fetch(url.href, { headers: { accept: "text/html" } });
      if (!res.ok || !/html/.test(res.headers.get("content-type") || "")) throw new Error("HTTP " + res.status);
      doc = new DOMParser().parseFromString(await res.text(), "text/html");
      if (!$("main", doc)) throw new Error("no main");
    } catch (e) {
      if (push) location.assign(url.href); else location.reload();
      return;
    }
    if (my !== swapping) return;
    shown = url.pathname + url.search;
    if (push) {
      history.replaceState({ ...(history.state || {}), y: scrollY }, "");
      history.pushState({ tf: 1, y: 0 }, "", url.href);
    }
    document.title = doc.title;
    for (const sel of ['meta[name="description"]', 'link[rel="canonical"]', 'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[property="og:url"]', 'meta[property="og:type"]', 'meta[name="twitter:title"]', 'meta[name="twitter:description"]', 'meta[name="robots"]']) {
      const a = $(sel, document.head), b = $(sel, doc.head);
      if (a && b) a.replaceWith(b.cloneNode(true)); else if (a) a.remove(); else if (b) document.head.appendChild(b.cloneNode(true));
    }
    document.body.dataset.page = doc.body.dataset.page || "";
    const nav = $("header.nav"), nnav = $("header.nav", doc);
    if (nav && nnav) nav.replaceWith(document.importNode(nnav, true));
    setLamp(document.documentElement.dataset.theme === "lamp");
    const skip = $(".skip"), nskip = $(".skip", doc);
    if (skip) skip.remove();
    if (nskip) document.body.insertBefore(document.importNode(nskip, true), document.body.firstChild);
    const main = document.importNode($("main", doc), true);
    $("main").replaceWith(main);
    initPage(main);
    // scroll: back/forward to where the visitor was; a #hash to its target; otherwise the top
    const st = history.state || {};
    const target = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (!push && typeof st.y === "number") scrollTo(0, st.y);
    else if (target) target.scrollIntoView({ block: "start" });
    else scrollTo(0, 0);
    const h1 = $("h1", main);
    if (h1) { if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1"); h1.focus({ preventScroll: true }); }
    if (target && target.matches(".pick")) { const k = +target.dataset.k; if (k) dataP.then(() => selectStar(main, k, false)); }
  }
  document.addEventListener("click", (ev) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target.closest && ev.target.closest("a[href]");
    const u = internal(a); if (!u) return;
    ev.preventDefault();
    swap(u, true);
  });
  // a hash-only move (same page) also fires popstate: let the browser scroll to the anchor, don't refetch
  window.addEventListener("popstate", () => { if (location.pathname + location.search === shown) return; swap(new URL(location.href), false); });
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  history.replaceState({ ...(history.state || {}), tf: 1 }, "");

  // the skip link (home): straight to the route's heading
  document.addEventListener("click", (ev) => {
    const s = ev.target.closest && ev.target.closest("#skipRoute"); if (!s) return;
    const h = $("#routeH"); if (!h) return;
    ev.preventDefault(); h.scrollIntoView({ block: "start", behavior: RM.matches ? "auto" : "smooth" }); h.focus({ preventScroll: true });
  });

  const main0 = $("main");
  initPage(main0);
  // arriving on Where to start with #pick-k selects that star
  const h0 = location.hash.match(/^#pick-(\d)$/);
  if (h0) dataP.then(() => selectStar(main0, +h0[1], false));
  window.__tf = { swap: (p) => swap(new URL(p, location.href), true), selectStar: (k) => selectStar($("main"), k, true), get selK() { return selK; } };
})();
