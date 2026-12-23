// Pure text helpers. No DOM, no network, so they can be unit tested.
(function (root) {
  "use strict";
  const RR = (root.RR = root.RR || {});
  const DAY = 86400000;

  const clean = (s) => String(s == null ? "" : s).replace(/[\u200b\u200e\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const fold = (s) => clean(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const LEGAL = /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|pty|pvt|private|s\.?a|ag|bv|b\.v|llp|lp|holdings?)\b\.?/g;
  function companyKey(name) {
    const base = fold(name).replace(/&/g, " and ").replace(/\(.*?\)/g, " ");
    const stripped = base.replace(LEGAL, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return stripped || base.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  const TITLE_NOISE = new Set(["remote", "hybrid", "onsite", "m", "f", "d", "w", "x", "mfd", "mwd", "the", "a", "an", "of", "and", "for", "to", "in", "at", "verified", "job"]);
  const SYN = { sr: "senior", jr: "junior", eng: "engineer", engr: "engineer", mgr: "manager", swe: "software engineer", dev: "developer", "1": "i", "2": "ii", "3": "iii" };
  function titleTokens(title) {
    const words = fold(title).replace(/\(verified job\)/g, " ").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim().split(" ");
    const out = new Set();
    for (const w of words) for (const t of (SYN[w] || w).split(" ")) if (t && !TITLE_NOISE.has(t)) out.add(t);
    return out;
  }
  function titleSimilarity(a, b) {
    const x = titleTokens(a), y = titleTokens(b);
    if (!x.size || !y.size) return 0;
    let shared = 0;
    for (const t of x) if (y.has(t)) shared++;
    return shared / (x.size + y.size - shared);
  }

  // "same" | "different" | "unknown"
  function compareLocation(a, b) {
    const x = fold(a), y = fold(b);
    if (!x || !y) return "unknown";
    const generic = /\b(remote|anywhere|multiple locations|various|worldwide|hybrid)\b/;
    if (generic.test(x) || generic.test(y)) return "unknown";
    const parts = (s) => s.split(/[,;|/·•()]| or /).map((p) => p.replace(/[^\p{L}\p{N} ]/gu, "").trim()).filter((p) => p.length > 1);
    const ya = parts(y);
    const city = parts(x)[0];
    if (!city || !ya.length) return "unknown";
    // A country- or state-only location cannot contradict a city.
    if (parts(x).length === 1 || ya.length === 1) return ya.some((p) => p === city) || parts(x).some((p) => p === ya[0]) ? "same" : "unknown";
    return ya.some((p) => p === city || p.includes(city) || city.includes(p)) ? "same" : "different";
  }

  // Reads "Reposted 3 weeks ago", "30+ days ago", "5d", "Just posted".
  function parseAge(text) {
    const s = fold(text);
    if (!s) return null;
    const reposted = /\breposted\b/.test(s);
    if (/\b(just posted|just now|posted today|moments? ago)\b/.test(s) || s === "today") return { days: 0, atLeast: false, reposted };
    if (/\byesterday\b/.test(s)) return { days: 1, atLeast: false, reposted };
    let m = s.match(/(\d+)\s*(\+)?\s*(minute|min|hour|hr|day|week|month|year)s?\s*(\+)?\s*ago/);
    if (!m) m = s.match(/^(\d+)\s*()(h|d|w|mo)\s*(\+)?$/);
    if (!m) return reposted ? { days: null, atLeast: false, reposted } : null;
    const per = { minute: 0, min: 0, hour: 0, hr: 0, h: 0, day: 1, d: 1, week: 7, w: 7, month: 30, mo: 30, year: 365 }[m[3]];
    return { days: Number(m[1]) * per, atLeast: Boolean(m[2] || m[4]), reposted };
  }

  function daysSince(value, now) {
    if (value == null || value === "") return null;
    const t = typeof value === "number" ? value : /^\d{12,}$/.test(value) ? Number(value) : Date.parse(value);
    if (!Number.isFinite(t)) return null;
    const d = Math.floor((now - t) / DAY);
    return d < -1 ? null : Math.max(0, d);
  }

  function sentences(text) {
    return String(text || "").split(/(?<=[.!?])\s+|\n+|[•●▪]/).map(clean).filter(Boolean);
  }

  Object.assign(RR, { DAY, clean, fold, companyKey, titleTokens, titleSimilarity, compareLocation, parseAge, daysSince, sentences });
})(globalThis);
