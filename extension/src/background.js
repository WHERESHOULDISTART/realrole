// Service worker: looks up evidence, keeps local history, runs the scoring.
"use strict";
// Chrome runs this as a service worker. Firefox loads the same files from the manifest.
if (typeof importScripts === "function") importScripts("text.js", "sites.js", "boards.js", "model.js", "rules.js");

const DEFAULTS = { network: true, mode: "label", hide: ["scam", "closed", "ghost", "blocked"], blocked: [], sites: {} };
const HOUR = 3600000;
const MAX_HISTORY = 3000;

const get = async (k, fallback) => { const v = (await chrome.storage.local.get(k))[k]; return v === undefined ? fallback : v; };
const set = (k, v) => chrome.storage.local.set({ [k]: v });
const settings = async () => Object.assign({}, DEFAULTS, await get("settings", {}));

// Serialise read-modify-write so parallel checks cannot drop each other's data.
let queue = Promise.resolve();
const locked = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

// ---------- network ----------
const paused = new Map(); // hosts that asked us to slow down
async function fetchJson(url) {
  if ((paused.get(new URL(url).hostname) || 0) > Date.now()) return { error: 429 };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: ctl.signal });
    if (r.status === 404) return { missing: true };
    if (r.status === 429) paused.set(new URL(url).hostname, Date.now() + 60000);
    return r.ok ? { data: await r.json() } : { error: r.status };
  } catch (e) { return { error: "network" }; } finally { clearTimeout(timer); }
}

const inflight = new Map();
async function cached(key, ttl, load) {
  const hit = (await chrome.storage.session.get(key))[key];
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  if (inflight.has(key)) return inflight.get(key);
  const p = load().finally(() => inflight.delete(key));
  inflight.set(key, p);
  const value = await p;
  if (!value.error) {
    const entry = { [key]: { at: Date.now(), value } };
    try { await chrome.storage.session.set(entry); }
    catch (e) { await chrome.storage.session.clear(); await chrome.storage.session.set(entry).catch(() => {}); }
  }
  return value;
}

const loadBoard = (provider, token, title) => cached("board:" + provider + ":" + token + (RR.PROVIDERS[provider].partial ? ":" + RR.fold(title) : ""), 2 * HOUR, async () => {
  const r = await fetchJson(RR.PROVIDERS[provider].api(token, title));
  if (r.missing) return { missing: true };
  if (!r.data) return { error: r.error };
  return { provider, jobs: RR.PROVIDERS[provider].list(r.data) };
});

async function officialStatus(job) {
  const refs = (job.links || []).map(RR.parseLink).filter(Boolean);
  for (const ref of refs.filter((r) => r.token)) {
    const board = await loadBoard(ref.provider, ref.token, job.title);
    if (board.jobs) return RR.matchBoard(job, board, ref);
    if (board.missing) return { status: "unknown" };
    return { status: "unknown", failed: true };
  }
  const idOnly = refs.find((r) => !r.token);
  if (!job.company) return { status: "unknown" };
  let weaker = null, failed = false;
  for (const token of RR.guessTokens(job.company)) {
    // Workable limits requests tightly, so try only the likeliest name there.
    const providers = idOnly ? ["greenhouse"] : Object.keys(RR.PROVIDERS).filter((p) => p !== "workable" || token === RR.guessTokens(job.company)[0]);
    const boards = await Promise.all(providers.map((p) => loadBoard(p, token, job.title)));
    for (const b of boards) {
      if (b.error) failed = true;
      if (!b.jobs) continue;
      const m = RR.matchBoard(job, b, idOnly || null);
      if (m.status === "listed") return m;
      if (m.status === "other-location" || (m.status === "absent" && !weaker)) weaker = m;
    }
  }
  return weaker || { status: "unknown", failed };
}

// Registries answer directly, which avoids rdap.org's rate limit on a full page.
const RDAP = { com: "https://rdap.verisign.com/com/v1/domain/", net: "https://rdap.verisign.com/net/v1/domain/", ca: "https://rdap.ca.fury.ca/rdap/domain/", org: "https://rdap.publicinterestregistry.org/rdap/domain/" };
async function domainAge(domain) {
  const r = await cached("rdap:" + domain, 24 * HOUR, async () => {
    const x = await fetchJson((RDAP[domain.split(".").pop()] || "https://rdap.org/domain/") + encodeURIComponent(domain));
    if (x.error) return x;
    const e = x.data && (x.data.events || []).find((v) => v.eventAction === "registration");
    return { registered: e ? e.eventDate : null };
  });
  return r.registered ? RR.daysSince(r.registered, Date.now()) : null;
}

// Finds the employer's own website and how long it has existed.
async function companyFacts(name) {
  const key = RR.companyKey(name);
  if (key.length < 3) return {};
  const r = await cached("company:" + key, 24 * HOUR, async () => {
    const x = await fetchJson("https://autocomplete.clearbit.com/v1/companies/suggest?query=" + encodeURIComponent(key));
    if (x.error) return x;
    const same = (Array.isArray(x.data) ? x.data : []).filter((c) => c.domain && [key, key + " group"].includes(RR.companyKey(c.name))).map((c) => c.domain);
    return { domains: same.slice(0, 3) };
  });
  if (!r.domains) return {};
  if (!r.domains.length) return { checked: true };
  // Several companies can share a name. Take the longest-established match.
  const ages = await Promise.all(r.domains.map(async (domain) => ({ domain, ageDays: await domainAge(domain) })));
  ages.sort((a, b) => (b.ageDays || 0) - (a.ageDays || 0));
  return Object.assign({ checked: true, sole: ages.length === 1 }, ages[0]);
}

async function domainAges(text) {
  const own = RR.emailDomains(text).filter((d) => !RR.FREE_MAIL.test(d)).slice(0, 2);
  return Promise.all(own.map(async (d) => {
    // Registration data exists for the registrable domain, so drop subdomains.
    const parts = d.split(".");
    const n = parts.length > 2 && parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3 ? 3 : 2;
    const domain = parts.slice(-n).join(".");
    return { domain, ageDays: await domainAge(domain) };
  }));
}

// ---------- local history ----------
const roleKey = (job) => [RR.companyKey(job.company), [...RR.titleTokens(job.title)].sort().join(" "), RR.fold(job.location).split(",")[0]].join("|");

const remember = (jobs) => locked(async () => {
  const seen = await get("seen", {});
  const now = Date.now();
  for (const job of jobs) {
    if (!job.id || !job.company || !job.title) continue;
    const k = roleKey(job);
    const e = seen[k] || (seen[k] = { ids: {}, last: now });
    const id = job.site + ":" + job.id;
    if (!e.ids[id]) e.ids[id] = now;
    e.last = now;
  }
  const keys = Object.keys(seen);
  if (keys.length > MAX_HISTORY) keys.sort((a, b) => seen[a].last - seen[b].last).slice(0, keys.length - MAX_HISTORY).forEach((k) => delete seen[k]);
  await set("seen", seen);
  return seen;
});

function historyOf(seen, job) {
  const e = seen[roleKey(job)];
  if (!e) return null;
  // Compare within one site: the same job on two sites is not a repost.
  const times = Object.entries(e.ids).filter(([id]) => id.startsWith(job.site + ":")).map(([, t]) => t);
  return times.length ? { otherIds: times.length - 1, spanDays: Math.floor((Math.max(...times) - Math.min(...times)) / RR.DAY) } : null;
}

const outcomesOf = (tracked, company) => {
  const k = RR.companyKey(company);
  const mine = Object.values(tracked).filter((t) => k && RR.companyKey(t.company) === k);
  return { ghosted: mine.filter((t) => t.status === "ghosted").length, replied: mine.filter((t) => t.status === "replied").length };
};
const isBlocked = (cfg, company) => Boolean(company) && cfg.blocked.some((b) => RR.companyKey(b) === RR.companyKey(company));
const jobKey = (job) => job.site + ":" + (job.id || job.url);

// Result pages often hold exact dates and ratings that the job's own page lacks.
const KEEP = ["datePosted", "salary", "rating", "reviews", "applicants"];
const saveFacts = (cards) => locked(async () => {
  const facts = await get("facts", {});
  for (const c of cards) if (c.id && c.datePosted) facts[jobKey(c)] = Object.assign({ at: Date.now() }, Object.fromEntries(KEEP.filter((k) => c[k]).map((k) => [k, c[k]])));
  const keys = Object.keys(facts);
  if (keys.length > 1500) keys.sort((a, b) => facts[a].at - facts[b].at).slice(0, keys.length - 1500).forEach((k) => delete facts[k]);
  await set("facts", facts);
});

// ---------- actions ----------
async function analyze(job) {
  const saved = (await get("facts", {}))[jobKey(job)] || {};
  for (const k of KEEP) if (saved[k] && !job[k]) job[k] = saved[k];
  const cfg = await settings();
  const [official, domains, company, seen, tracked] = await Promise.all([
    cfg.network ? officialStatus(job) : { status: "unknown" },
    cfg.network ? domainAges(job.description) : [],
    cfg.network ? companyFacts(job.company) : {},
    remember([job]), get("tracked", {})
  ]);
  if (!job.company && official.status === "listed" && official.company) job.company = official.company;
  const report = RR.evaluate(job, { official, domains, company, history: historyOf(seen, job), outcomes: outcomesOf(tracked, job.company), blocked: isBlocked(cfg, job.company) }, Date.now());
  Object.assign(report, { company: job.company, official: { status: official.status, url: official.url || null, provider: official.provider || null, failed: Boolean(official.failed) }, network: cfg.network, key: jobKey(job), tracked: tracked[jobKey(job)] || null, blockedCompany: isBlocked(cfg, job.company) });
  await locked(async () => {
    const reports = await get("reports", {});
    reports[report.key] = { verdict: report.verdict, chance: report.chance, at: Date.now() };
    const keys = Object.keys(reports);
    if (keys.length > 1000) keys.sort((a, b) => reports[a].at - reports[b].at).slice(0, keys.length - 1000).forEach((k) => delete reports[k]);
    await set("reports", reports);
  });
  return report;
}

// Cards carry little text, so they use local data and earlier full checks only.
async function scoreCards(cards) {
  await saveFacts(cards);
  const [cfg, seen, tracked, reports] = [await settings(), await remember(cards), await get("tracked", {}), await get("reports", {})];
  const results = cards.map((c) => {
    const blocked = isBlocked(cfg, c.company);
    const full = reports[jobKey(c)];
    if (full && !blocked && full.verdict !== "blocked" && Date.now() - full.at < 3 * RR.DAY) return { id: c.id, verdict: full.verdict, chance: full.chance, label: RR.LABELS[full.verdict].label, tone: RR.LABELS[full.verdict].tone, why: "From your full check" };
    const r = RR.evaluate(c, { history: historyOf(seen, c), outcomes: outcomesOf(tracked, c.company), blocked }, Date.now());
    const top = r.signals.find((s) => s.points > 0);
    return { id: c.id, verdict: r.verdict, chance: r.chance, label: r.label, tone: r.tone, why: r.closed || (top ? top.title : "") };
  });
  return { results, mode: cfg.mode, hide: cfg.hide };
}

// "Check every job on this page": official-board lookups for each result, a few at a time.
async function checkCards(cards) {
  await saveFacts(cards);
  const cfg = await settings();
  const [seen, tracked] = [await remember(cards), await get("tracked", {})];
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < cards.length) {
      const i = next++, c = cards[i];
      const [official, company] = cfg.network ? await Promise.all([officialStatus(c), companyFacts(c.company)]) : [{ status: "unknown" }, {}];
      const r = RR.evaluate(c, { official, company, history: historyOf(seen, c), outcomes: outcomesOf(tracked, c.company), blocked: isBlocked(cfg, c.company) }, Date.now());
      // Say what was found, good and bad, worst first.
      const facts = r.signals.filter((s) => s.id !== "pay-hidden").sort((a, b) => b.points - a.points).map((s) => s.title);
      out[i] = { title: c.title, company: c.company, url: c.url, official: official.url || "", verdict: r.verdict, label: r.label, tone: r.tone, chance: r.chance, why: (r.closed ? [r.closed] : facts).slice(0, 4) };
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

async function setBadge(tabId, tone) {
  const b = { bad: ["!", "#b3261e"], warn: ["?", "#8a5a00"], good: ["\u2713", "#1b6b3a"], ok: ["\u2713", "#4a6572"] }[tone] || ["", "#666666"];
  try { await chrome.action.setBadgeBackgroundColor({ tabId, color: b[1] }); await chrome.action.setBadgeText({ tabId, text: b[0] }); } catch (e) { /* tab closed */ }
}

async function syncSites() {
  const cfg = await settings();
  await chrome.scripting.unregisterContentScripts().catch(() => {});
  for (const [id, matches] of Object.entries(RR.SITES)) {
    if (!cfg.sites[id] || !(await chrome.permissions.contains({ origins: matches }))) continue;
    await chrome.scripting.registerContentScripts([{ id, matches, js: ["src/text.js", "src/boards.js", "src/extract.js", "src/content.js"], runAt: "document_idle" }]);
  }
}

const HANDLERS = {
  checkCards: (m) => checkCards(m.cards.slice(0, 60)),
  checkMessage: async (m) => RR.checkMessage(m.text, (await settings()).network ? await domainAges(m.text) : []),
  analyze: (m) => analyze(m.job),
  autoAnalyze: async (m, sender) => { const r = await analyze(m.job); if (sender.tab) await setBadge(sender.tab.id, r.tone); return { id: m.job.id, verdict: r.verdict }; },
  scoreCards: (m) => scoreCards(m.cards),
  getSettings: () => settings(),
  saveSettings: async (m) => { await locked(async () => set("settings", Object.assign(await settings(), m.patch))); await syncSites(); return settings(); },
  track: (m) => locked(async () => {
    const tracked = await get("tracked", {});
    if (m.status) tracked[m.key] = { title: m.title, company: m.company, url: m.url, status: m.status, at: tracked[m.key] ? tracked[m.key].at : Date.now(), updated: Date.now() };
    else delete tracked[m.key];
    await set("tracked", tracked);
    return tracked[m.key] || null;
  }),
  block: (m) => locked(async () => {
    const cfg = await settings();
    cfg.blocked = cfg.blocked.filter((b) => RR.companyKey(b) !== RR.companyKey(m.company));
    if (m.on) cfg.blocked.push(RR.clean(m.company));
    await set("settings", cfg);
    return cfg.blocked;
  }),
  clearData: async () => { await locked(() => chrome.storage.local.remove(["seen", "reports", "tracked", "facts"])); await chrome.storage.session.clear(); return true; }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !msg || !Object.hasOwn(HANDLERS, msg.type)) return false;
  Promise.resolve(HANDLERS[msg.type](msg, sender)).then((value) => reply({ ok: true, value }), (e) => reply({ ok: false, error: String((e && e.message) || e) }));
  return true;
});
chrome.runtime.onInstalled.addListener((d) => { syncSites(); if (d.reason === "install") chrome.runtime.openOptionsPage(); });
chrome.runtime.onStartup.addListener(syncSites);
chrome.permissions.onRemoved.addListener(syncSites);
