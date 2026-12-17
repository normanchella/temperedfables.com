/* ============================================================
   Tempered Fables: the persistent player
   - Hidden until the first Play on any page.
   - Lives outside <main>; app.js swaps only <main> on internal
     links, so the same <audio> keeps playing while you browse.
   - On a full reload it restores the episode, position and speed
     from sessionStorage as a PAUSED player with a Resume control
     (no autoplay on load).
   - Queues: a single story, a genre ("Play all"), or the route
     through Cloever's eight picks. Picks heard to the end (or past
     90 %) are kept in localStorage "tf-route-heard-v1".
   Exposes window.TFPlayer for app.js; fires "tf:state" on document.
   ============================================================ */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const KEY = "tf-player", HKEY = "tf-route-heard-v1";
  const el = {
    bar: $("player"), audio: $("pl-audio"), title: $("pl-title"), play: $("pl-play"), prev: $("pl-prev"),
    next: $("pl-next"), seek: $("pl-seek"), cur: $("pl-cur"), dur: $("pl-dur"), rate: $("pl-rate"),
    state: $("pl-state"), route: $("pl-route"), sw: $("pl-sw"),
  };
  if (!el.bar || !el.audio) return;
  const A = el.audio;
  const RATES = [1, 1.25, 1.5, 2, 0.75];
  const ICON = {
    play: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1 L11 6 L2.5 11 Z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.2" width="2.8" height="9.6" fill="currentColor"/><rect x="7.2" y="1.2" width="2.8" height="9.6" fill="currentColor"/></svg>',
  };
  // queue items: {slug, title, audio, image, colour, duration, pick}
  let S = { queue: [], index: 0, rate: 1, route: false, resume: false };
  let picks = null; // [{k, slug}] once episodes.json has loaded

  const fmt = (sec) => {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = String(sec % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  };
  const cur = () => S.queue[S.index] || null;
  const emit = () => document.dispatchEvent(new CustomEvent("tf:state"));

  /* ---- heard store (route) ---- */
  let heard = new Set();
  try { const a = JSON.parse(localStorage.getItem(HKEY) || "[]"); if (Array.isArray(a)) heard = new Set(a.filter((s) => typeof s === "string")); } catch (e) {}
  const saveHeard = () => { try { localStorage.setItem(HKEY, JSON.stringify([...heard])); } catch (e) {} };
  function markHeard(slug) {
    if (!slug || heard.has(slug)) return;
    const t = S.queue.find((q) => q.slug === slug);
    if (!(t && t.pick) && !(picks && picks.some((p) => p.slug === slug))) return;
    heard.add(slug); saveHeard(); emit();
  }
  function clearHeard() { heard.clear(); saveHeard(); emit(); }

  /* ---- episodes.json (one fetch, cached) ---- */
  let epsP = null;
  function episodes() {
    if (!epsP) epsP = fetch("/episodes.json").then((r) => r.json()).then((d) => { picks = d.picks || []; return d; });
    return epsP;
  }
  const item = (e) => ({ slug: e.slug, title: e.title, audio: e.audio, image: e.image, colour: e.colour, duration: e.duration, pick: e.pick || null });

  /* ---- persistence ---- */
  function save() {
    if (!S.queue.length) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ queue: S.queue, index: S.index, position: A.currentTime || 0, rate: S.rate, route: S.route }));
    } catch (e) {}
  }

  /* ---- rendering ---- */
  function render() {
    const t = cur();
    const playing = !!t && !A.paused;
    el.play.innerHTML = playing ? ICON.pause : ICON.play;
    const lbl = playing ? "Pause" : S.resume ? "Resume" : "Play";
    el.play.setAttribute("aria-label", lbl); el.play.title = lbl;
    el.state.textContent = playing ? "Now playing" : S.resume ? "Paused · Resume where you left off" : "Paused";
    if (t) {
      el.title.textContent = t.title || "";
      if (el.sw) el.sw.style.background = t.colour || "";
      el.bar.style.borderTopColor = t.colour || "";
    }
    el.prev.disabled = !(S.index > 0);
    el.next.disabled = !(S.index < S.queue.length - 1);
    if (S.route && t && t.pick) { el.route.hidden = false; el.route.textContent = `· Route ${t.pick} of ${picks ? picks.length : 8}`; }
    else el.route.hidden = true;
    el.rate.textContent = S.rate + "×";
    syncButtons();
  }
  /** Page Play buttons show Pause while their story plays (call after a page swap too). */
  function syncButtons(root) {
    const t = cur(), playing = !!t && !A.paused;
    (root || document).querySelectorAll(".play-btn[data-slug]").forEach((b) => {
      const on = playing && b.dataset.slug === t.slug;
      if (b.dataset.on === String(on) && b.querySelector("svg")) return;
      b.dataset.on = String(on);
      const span = b.querySelector("span"), txt = span ? span.textContent : "";
      if (!b.dataset.label) b.dataset.label = txt || "Play";
      b.innerHTML = (on ? ICON.pause : ICON.play) + `<span>${on ? "Pause" : b.dataset.label}</span>`;
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function show() { el.bar.hidden = false; document.body.classList.add("has-player"); }
  function load(autoplay, position) {
    const t = cur(); if (!t) return;
    S.resume = false;
    if (A.getAttribute("src") !== t.audio) { A.src = t.audio; }
    A.playbackRate = S.rate;
    el.cur.textContent = fmt(position || 0);
    el.dur.textContent = t.duration ? fmt(t.duration) : "0:00";
    el.seek.value = 0;
    show();
    if (autoplay) A.play().catch(() => {});
    render(); save(); emit();
  }
  function setQueue(list, index, opts) {
    if (!list.length) return;
    S.queue = list; S.index = index || 0; S.route = !!(opts && opts.route);
    load(true);
  }
  /** Play one story; pressing Play on the story already loaded toggles it. */
  function playTrack(t) {
    const c = cur();
    if (c && c.slug === t.slug && A.getAttribute("src")) { toggle(); return; }
    setQueue([t], 0, { route: false });
  }
  function toggle() {
    if (!cur()) return;
    if (A.paused) { S.resume = false; A.play().catch(() => {}); } else A.pause();
  }
  async function playRoute(cont) {
    const d = await episodes();
    const by = Object.fromEntries(d.episodes.map((e) => [e.slug, e]));
    const list = d.picks.filter((p) => !cont || !heard.has(p.slug)).map((p) => item(by[p.slug]));
    if (list.length) setQueue(list, 0, { route: true });
  }
  async function playGenre(key) {
    const d = await episodes();
    const slug = (s) => (s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const list = d.episodes.filter((e) => (e.genres || []).some((g) => slug(g) === key)).sort((a, b) => a.strip - b.strip).map(item);
    if (list.length) setQueue(list, 0, { route: false });
  }

  /* ---- controls ---- */
  el.play.addEventListener("click", toggle);
  el.prev.addEventListener("click", () => {
    if (A.currentTime > 3) { A.currentTime = 0; return; }
    if (S.index > 0) { S.index--; load(true); }
  });
  el.next.addEventListener("click", () => { if (S.index < S.queue.length - 1) { S.index++; load(true); } });
  el.rate.addEventListener("click", () => {
    S.rate = RATES[(RATES.indexOf(S.rate) + 1) % RATES.length];
    A.playbackRate = S.rate; render(); save();
  });
  el.seek.addEventListener("input", () => {
    const d = A.duration || (cur() && cur().duration);
    if (d && isFinite(d)) A.currentTime = (el.seek.value / 1000) * d;
  });
  A.addEventListener("play", () => { S.resume = false; render(); save(); emit(); });
  A.addEventListener("pause", () => { render(); save(); emit(); });
  A.addEventListener("timeupdate", () => {
    el.cur.textContent = fmt(A.currentTime);
    if (A.duration && isFinite(A.duration)) {
      el.seek.value = Math.round((1000 * A.currentTime) / A.duration);
      // only while it plays: restoring a saved position past 90 % must not re-mark a pick the visitor cleared
      const t = cur(); if (t && t.pick && !A.paused && A.currentTime / A.duration > 0.9) markHeard(t.slug);
    }
  });
  A.addEventListener("loadedmetadata", () => { if (isFinite(A.duration)) el.dur.textContent = fmt(A.duration); });
  A.addEventListener("ratechange", () => { if (A.playbackRate !== S.rate) A.playbackRate = S.rate; });
  A.addEventListener("ended", () => {
    const t = cur(); if (t) markHeard(t.slug);
    if (S.index < S.queue.length - 1) { S.index++; load(true); }
    else { S.route = false; render(); save(); emit(); }
  });
  setInterval(() => { if (!A.paused) save(); }, 4000);
  window.addEventListener("pagehide", save);

  /* ---- Play controls on any page (they are <a href=mp3> without JS) ---- */
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest && ev.target.closest(".play-btn");
    if (!b || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    if (b.dataset.queue) { playGenre(b.dataset.queue); return; }
    if (b.dataset.audio) playTrack({ slug: b.dataset.slug, title: b.dataset.title, audio: b.dataset.audio, image: b.dataset.image,
      colour: b.dataset.colour || "", duration: +b.dataset.duration || 0, pick: +b.dataset.pick || null });
  });

  /* ---- restore after a full reload: paused, at the saved position ---- */
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (saved && Array.isArray(saved.queue) && saved.queue.length) {
      S.queue = saved.queue; S.index = Math.min(saved.index || 0, saved.queue.length - 1);
      S.rate = RATES.includes(saved.rate) ? saved.rate : 1; S.route = !!saved.route;
      const pos = +saved.position || 0;
      A.preload = "metadata";
      A.src = cur().audio; A.playbackRate = S.rate;
      A.addEventListener("loadedmetadata", function once() {
        A.removeEventListener("loadedmetadata", once);
        if (pos && A.currentTime < 0.5) A.currentTime = pos;
      });
      el.cur.textContent = fmt(pos);
      el.dur.textContent = cur().duration ? fmt(cur().duration) : "0:00";
      if (cur().duration) el.seek.value = Math.round((1000 * pos) / cur().duration);
      S.resume = true;
      show(); render();
    }
  } catch (e) {}

  window.TFPlayer = {
    get current() { return cur(); }, get audio() { return A; }, get route() { return S.route; },
    get playing() { return !!cur() && !A.paused; }, heard, markHeard, clearHeard, playRoute, playTrack, syncButtons, episodes,
  };
})();
