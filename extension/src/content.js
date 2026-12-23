// Optional results filter. Only runs on sites the user switches on in Settings.
(function () {
  "use strict";
  if (globalThis.__realrole) return;
  globalThis.__realrole = true;
  const site = RR.siteOf(location.hostname);
  const selector = RR.CARDS[site];
  if (!selector) return;
  const COLORS = { bad: "#b3261e", warn: "#8a5a00", good: "#1b6b3a", ok: "#4a6572", flat: "#5f6368" };
  let reveal = false, lastDetail = "", bar = null, timer = null, stopped = false;

  async function send(msg) {
    try { const r = await chrome.runtime.sendMessage(msg); return r && r.ok ? r.value : null; }
    catch (e) { stopped = true; observer.disconnect(); return null; } // extension reloaded
  }

  function reset(el) { el.style.removeProperty("display"); el.style.removeProperty("opacity"); const t = el.querySelector(":scope > .realrole-tag"); if (t) t.remove(); }

  function paint(el, r, cfg) {
    reset(el);
    el.dataset.realrole = r.id;
    const filtered = cfg.hide.includes(r.verdict);
    el.dataset.realroleHidden = filtered && cfg.mode === "hide" ? "1" : "";
    if (filtered && cfg.mode === "hide" && !reveal) el.style.setProperty("display", "none", "important");
    if (filtered && cfg.mode === "dim") el.style.setProperty("opacity", "0.4", "important");
    if (r.verdict === "plain" || r.verdict === "clear") return; // no news, no clutter
    const tag = document.createElement("div");
    tag.className = "realrole-tag";
    tag.textContent = r.label + (r.chance != null && r.tone !== "good" && r.verdict !== "closed" && r.verdict !== "blocked" ? " (" + r.chance + "% risk)" : "") + (r.why && r.why !== r.label ? " · " + r.why : "");
    tag.style.cssText = "all:initial;display:block;box-sizing:border-box;margin:4px 12px 8px;padding:3px 8px;border-radius:4px;font:600 12px/1.4 system-ui,sans-serif;color:#fff;background:" + COLORS[r.tone];
    el.appendChild(tag);
  }

  function updateBar() {
    const n = document.querySelectorAll('[data-realrole-hidden="1"]').length;
    if (!n) { if (bar) bar.remove(); bar = null; return; }
    if (!bar) {
      bar = document.createElement("button");
      bar.type = "button";
      bar.style.cssText = "all:initial;position:fixed;left:16px;bottom:16px;z-index:2147483000;padding:8px 14px;border-radius:6px;background:#1d2b33;color:#fff;font:600 13px/1.4 system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)";
      bar.addEventListener("click", () => {
        reveal = !reveal;
        document.querySelectorAll('[data-realrole-hidden="1"]').forEach((el) => reveal ? el.style.removeProperty("display") : el.style.setProperty("display", "none", "important"));
        updateBar();
      });
      document.body.appendChild(bar);
    }
    const jobs = n + (n === 1 ? " job" : " jobs");
    const label = reveal ? "Showing " + jobs + " RealRole hid. Hide again" : "RealRole hid " + jobs + ". Show";
    if (bar.textContent !== label) bar.textContent = label;
  }

  async function scan() {
    if (stopped) return;
    const fresh = [];
    let facts = null;
    for (const el of document.querySelectorAll(selector)) {
      const card = RR.readCard(el, site);
      // Sites reuse card elements while scrolling, so compare IDs, not elements.
      if (card && el.dataset.realrole !== card.id) { el.dataset.realrole = card.id; reset(el); facts = facts || RR.pageFacts(document, site); RR.addFacts(card, facts.get(card.id)); fresh.push([el, card]); }
    }
    if (fresh.length) {
      const res = await send({ type: "scoreCards", cards: fresh.map((f) => f[1]) });
      if (res) fresh.forEach(([el, card], i) => { if (el.dataset.realrole === card.id) paint(el, res.results[i], res); });
    }
    updateBar();
    const job = RR.readJob(document, location.href);
    if (job.id && job.title && job.description.length > 200 && job.id !== lastDetail) {
      lastDetail = job.id;
      const done = await send({ type: "autoAnalyze", job });
      const el = done && [...document.querySelectorAll(selector)].find((c) => c.dataset.realrole === done.id);
      if (el) { const card = RR.addFacts(RR.readCard(el, site), RR.pageFacts(document, site).get(done.id)); const res = card && await send({ type: "scoreCards", cards: [card] }); if (res) paint(el, res.results[0], res); updateBar(); }
    }
  }

  const schedule = () => { if (!timer && !stopped) timer = setTimeout(async () => { try { await scan(); } finally { timer = null; } }, 500); };
  const observer = new MutationObserver((list) => {
    if (list.some((m) => !(m.target.closest && m.target.closest(".realrole-tag")) && [...m.addedNodes].some((n) => n !== bar && !(n.classList && n.classList.contains("realrole-tag"))))) schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  schedule();
})();
