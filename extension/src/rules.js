// Scoring. Pure functions: a job plus gathered evidence in, a report out.
// Weights are informed judgement, not measured probabilities. See docs/RESEARCH.md.
(function (root) {
  "use strict";
  const RR = (root.RR = root.RR || {});

  // --- Percentages ---
  // Start from how common the problem is, then move the odds with each finding.
  const GHOST_PRIOR = 0.2; // Greenhouse, 2024: 18 to 22% of postings on its platform
  const SCAM_PRIOR = 0.05; // Share of fraudulent ads in the EMSCAD research data
  const logit = (p) => Math.log(p / (1 - p));
  const sigmoid = (x) => 1 / (1 + Math.exp(-x));
  const clampPct = (p) => Math.round(100 * Math.min(0.97, Math.max(0.01, p)));

  // Compares wording with known scam ads. Returns a log likelihood ratio, or null
  // when the text is too short or not in English.
  function textModel(title, text) {
    const M = RR.MODEL;
    if (!M) return null;
    const words = (t) => String(t || "").slice(0, 30000).normalize("NFKD").toLowerCase().replace(/['\u2019\u0300-\u036f]/g, "").match(/[a-z]{2,}/g) || [];
    const b = words(text);
    if (b.length < 40) return null;
    const f = new Set(b);
    if (f.size < 40) return null; // too few distinct words to judge style
    for (let i = 1; i < b.length; i++) f.add(b[i - 1] + " " + b[i]);
    for (const w of words(title)) f.add("t:" + w);
    f.add("len:" + (b.length < 100 ? 1 : b.length < 200 ? 2 : b.length < 400 ? 3 : 4));
    let z = M.bias;
    const hits = [];
    for (const k of f) if (Object.hasOwn(M.weights, k)) { z += M.weights[k]; hits.push([k, M.weights[k]]); }
    if (hits.length < 8) return null;
    hits.sort((x, y) => y[1] - x[1]);
    return { llr: M.scale * z + M.shift, raw: z, top: hits.filter((h) => h[1] > 0 && !h[0].includes(":")).slice(0, 5).map((h) => h[0]) };
  }

  // A sentence that warns about scams, or denies the practice, must not count
  // as the scam itself. Many honest employers publish such notices.
  const DISCLAIMER = /\b(never|not|don't|doesn't|won't|cannot|can't|no (?:fee|payment|cost)|beware|scam\w*|fraud\w*|phishing|impersonat\w*|legitimate)\b/i;

  const SCAM_TEXT = [
    { id: "pay-upfront", points: 45, title: "Asks you to pay",
      why: "The FTC says honest employers never ask you to pay to get a job.",
      re: /\b(?:pay|send|submit|transfer|deposit|remit)\b[^.]{0,45}\b(?:registration|training|application|processing|onboarding|starter[- ]kit|background[- ]check|equipment|security)\b[^.]{0,15}\b(?:fees?|deposit|cost|payment)\b|\b(?:refundable|registration|joining) (?:fee|deposit)\b[^.]{0,40}\b(?:required|must|payable|before)\b/i },
    { id: "fake-check", points: 50, title: "Mentions depositing a check or buying equipment with one",
      why: "This matches the fake-check scam: the check bounces after you have sent money on.",
      re: /\b(?:deposit|cash)\b[^.]{0,25}\b(?:check|cheque)\b[^.]{0,80}\b(?:equipment|vendor|supplies|remainder|gift cards?|send)\b|\b(?:mail|send) you a (?:check|cheque)\b/i },
    { id: "gift-crypto", points: 45, title: "Involves gift cards or crypto top-ups",
      why: "Gift cards and crypto deposits are hard to recover and common in job scams.",
      re: /\b(?:buy|purchase|send)\b[^.]{0,25}\bgift cards?\b|\b(?:top[- ]?up|recharge|deposit)\b[^.]{0,30}\b(?:usdt|crypto\w*|bitcoin|btc|wallet)\b/i },
    { id: "task-scam", points: 40, title: "Reads like a paid-task scam",
      why: "The FTC lists 'app optimization' and 'product boosting' tasks as signs of task scams.",
      re: /\b(?:product boosting|app optimi[sz]ation tasks?|optimi[sz]ation tasks|boost(?:ing)? (?:product|app) (?:ratings?|rankings?)|(?:get )?paid (?:to|for) (?:like|liking|rate|rating) (?:videos?|products?|posts?|hotels?)|complete (?:simple |daily )*(?:online )?tasks (?:and|to) earn)\b/i },
    { id: "reshipping", points: 45, title: "Describes receiving and reshipping packages at home",
      why: "The FTC describes home reshipping jobs as scams that move stolen goods.",
      re: /\b(?:receive|inspect)\b[^.]{0,30}\b(?:packages|parcels)\b[^.]{0,50}\b(?:at (?:your )?home|home address|re-?ship|repackage)\b/i },
    { id: "chat-app", points: 30, title: "Moves hiring to a chat app",
      why: "Scammers move people to private chat apps, away from the job site's protections.",
      re: /\b(?:contact|message|text|reach|write|add|interviews?|apply|chat)\b[^.]{0,45}\b(?:on|via|through|over|using|by)\s+(?:telegram|whats ?app|signal|wechat|google (?:chat|hangouts))\b|\bt\.me\/|\bwa\.me\//i },
    { id: "sensitive-id", points: 40, title: "Asks for ID or bank details to apply",
      why: "Employers need these after an offer, not in an application.",
      re: /\b(?:send|provide|submit|email|include|text)\b[^.]{0,40}\b(?:social security number|ssn|bank (?:account|details|login)|passport (?:copy|number|photo)|driver'?s licen[cs]e (?:photo|copy|number)|credit card)\b/i },
    { id: "cold-recruit", points: 35, title: "Reads like a mass recruiting scam message",
      why: "Unexpected offers saying your resume was 'recommended' are a common opening for task scams.",
      re: /\b(?:resume|cv|profile|background)\b[^.]{0,30}\b(?:was|were|has been|have been|is)\b[^.]{0,20}\b(?:recommended|noticed|selected|shortlisted) by\b[^.]{0,40}\b(?:agenc\w+|recruit\w+|platforms?|compan\w+)\b/i },
    { id: "minutes-pay", points: 35, title: "Daily pay for minutes of work",
      why: "The FTC calls big money for little work in a short time almost certainly a scam.",
      re: /(?:[$£€₹]|\brs\.?|\binr)\s?\d[\d,]*[^.]{0,60}\b(?:per|a|each|every)\s*day\b[^.]{0,120}\b\d+\s*(?:-|to)?\s*\d*\s*min(?:ute)?s?\b|\b\d+\s*(?:-|to)?\s*\d*\s*min(?:ute)?s?\b[^.]{0,60}\b(?:per|a|each|every)\s*day\b[^.]{0,120}(?:[$£€₹]|\brs\.?|\binr)\s?\d/i },
    { id: "no-interview", points: 20, title: "Promises a job without a real interview",
      why: "Instant offers are a common hook.",
      re: /\b(?:no interview (?:required|needed|necessary)|hired (?:immediately|on the spot) without|instant(?:ly)? hired?|text[- ]only interview)\b/i },
    { id: "easy-money", points: 25, title: "Promises high pay for little work or no experience",
      why: "The FTC calls big money for little work in a short time almost certainly a scam.",
      re: /\b(?:earn|make|up to)\s+(?:up to\s+)?[$£€]\s?\d[\d,]*\s*(?:-\s*[$£€]?\s?\d[\d,]*\s*)?(?:\+\s*)?(?:per|a|\/|every)\s*(?:day|week)\b[^.]{0,90}\b(?:no experience|from home|part[- ]time|minutes|hours? a day)\b|\bno experience\b[^.]{0,60}\bearn\b[^.]{0,20}[$£€]\s?\d/i }
  ];

  const FREE_MAIL = /^(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|aol|proton|protonmail|icloud|mail|gmx|zoho|yandex)\./i;
  const PIPELINE = /\b(?:(?:join|joining|added to|part of|enter) (?:our|the|a) (?:\w+ ){0,2}talent (?:pool|pipeline|community|network)|how the talent (?:pool|community|network) works|consider(?:ed)? (?:you )?for (?:any )?future (?:openings?|opportunit\w+|roles?|positions?)|we(?:'re| are) (?:\w+ )?building (?:a|our) (?:\w+ )?pipeline|evergreen (?:role|posting|requisition|position)|(?:general|speculative) application|always accepting applications)\b/i;
  const PIPELINE_TITLE = /\b(?:talent (?:pool|pipeline|community|network)|future (?:openings?|opportunit\w+|roles?)|evergreen|(?:general|speculative|open) application|general interest|expression of interest)\b/i;
  const STAFF_TITLE = /\b(?:manager|lead|specialist|director|recruiter|coordinator|partner|head)\b/i; // people who run talent pools
  const NO_VACANCY = /\b(?:not (?:for )?an? (?:existing|current|active) (?:vacancy|opening)|no (?:existing|current) vacancy|does not (?:represent|reflect) an? (?:existing|current|open) (?:vacancy|position)|(?:role|position|opportunity) (?:that |which )?(?:may|is) not (?:be )?(?:immediately|currently) (?:available|open))\b/i;
  const HAS_VACANCY = /\b(?:is|for) (?:an?|this) (?:existing|current) vacancy\b/i;
  const PAY = /(?:[$£€₹]|\b(?:rs\.?|usd|cad|gbp|eur|inr|aud)\b)\s?\d[\d,.]*\s?[kK]?/;

  function findText(text, re, skipDisclaimer) {
    for (const s of RR.sentences(text)) {
      if (!re.test(s)) continue;
      if (skipDisclaimer && DISCLAIMER.test(s)) continue;
      return s.length > 180 ? s.slice(0, 177) + "..." : s;
    }
    return null;
  }

  function emailDomains(text) {
    const out = new Set();
    for (const m of String(text || "").matchAll(/[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) out.add(m[1].toLowerCase());
    return [...out];
  }

  // evidence: { official, domains, history, outcomes, blocked, networkOn }
  function evaluate(job, evidence, now) {
    const ev = evidence || {};
    const full = job.description || "";
    const text = full || job.snippet || ""; // result cards carry only a short extract
    const words = full ? full.split(/\s+/).length : 0;
    const signals = [];
    const add = (axis, id, points, title, detail) => signals.push({ axis, id, points, title, detail: detail || "" });
    const off = ev.official || {};
    const age = RR.parseAge(job.postedText);
    const siteDays = job.datePosted ? RR.daysSince(job.datePosted, now) : age ? age.days : null;
    const exact = off.status === "listed";
    const officialDays = exact ? RR.daysSince(off.postedAt, now) : null;

    // --- Ghost risk ---
    let closed = null;
    if (off.status === "gone") closed = "The job ID is no longer on the employer's official job board.";
    else if (job.validThrough && Date.parse(job.validThrough) < now - RR.DAY) closed = "The posting's own expiry date has passed.";
    else if (job.closedText) closed = "The page says it is closed: \"" + job.closedText + "\"";

    // Being listed shows the posting exists, not that anyone is filling it, so it
    // only counts in the job's favour while the posting is reasonably young.
    if (exact) add("ghost", "official-listed", officialDays != null && officialDays < 60 ? -15 : 0, "Listed on the employer's official job board",
      off.via === "link" ? "Matched by job ID on " + off.provider + "." : "Matched by company, title and location on " + off.provider + ".");
    else if (off.status === "other-location") add("info", "official-other-location", 0, "Same title is on the official board, in another location", off.location || "");
    else if (off.status === "absent") add("ghost", "official-absent", 15, "Not found on the employer's " + off.provider + " board",
      "The board belongs to a company with this name, but has no matching title. It may use more than one board.");

    const days = officialDays != null ? officialDays : siteDays;
    if (days != null) {
      const src = officialDays != null ? "According to the employer's own board." : "According to the job site, which may reset dates when a job is reposted.";
      const n = days + (officialDays == null && !job.datePosted && age && age.atLeast ? "+" : "");
      if (days >= 365) add("ghost", "age-365", 60, "Open for " + n + " days", src);
      else if (days >= 180) add("ghost", "age-180", 45, "Open for " + n + " days", src);
      else if (days >= 90) add("ghost", "age-90", 35, "Open for " + n + " days", src);
      else if (days >= 60) add("ghost", "age-60", 22, "Open for " + n + " days", src);
      else if (days >= 30) add("ghost", "age-30", 10, "Open for " + n + " days", src);
      else if (days <= 14) add("ghost", "age-new", officialDays != null ? -15 : -8, days === 0 ? "Posted today" : "Posted " + days + (days === 1 ? " day ago" : " days ago"), src);
      else add("info", "age", 0, "Posted " + days + " days ago", src);
    }
    if (officialDays != null && siteDays != null && officialDays - siteDays >= 30 && !(age && age.atLeast))
      add("ghost", "date-refreshed", 20, "Looks newer here than it is",
        "This site suggests " + siteDays + " days. The employer first published it " + officialDays + " days ago.");

    if (job.reposted || (age && age.reposted)) add("ghost", "reposted", 12, "Marked as reposted", "Reposting can mean a hard-to-fill role or one nobody is filling.");
    const h = ev.history;
    if (h && h.otherIds >= 1 && h.spanDays >= 14)
      add("ghost", "seen-before", Math.min(30, 12 + 6 * h.otherIds), "You have seen this role posted before",
        h.otherIds + 1 + " separate postings over " + h.spanDays + " days, from your own browsing history in RealRole.");

    const noVac = findText(text, NO_VACANCY);
    if (noVac) add("ghost", "no-vacancy", 80, "States there is no current vacancy", "\"" + noVac + "\"");
    else {
      const inTitle = PIPELINE_TITLE.test(job.title || "") && !STAFF_TITLE.test(job.title);
      const pipe = inTitle ? job.title : findText(text, PIPELINE);
      // "Join our talent community" boilerplate in a footer is weaker than a title that says so.
      if (pipe) {
        add("ghost", "pipeline", inTitle ? 50 : 18, inTitle ? "This is a talent pool, not an opening" : "Mentions a talent pool or future roles", "\"" + pipe + "\"");
      }
      const vac = findText(text, HAS_VACANCY, true);
      if (vac) add("ghost", "vacancy", -10, "States it is for an existing vacancy", "\"" + vac + "\"");
    }
    if (job.salary && !full) add("ghost", "pay-shown", -5, "Shows pay", job.salary);
    if (full) {
      if (words < 80) add("ghost", "thin", 10, "Very short description", words + " words. Real openings usually say what the job involves.");
      if (job.salary || PAY.test(text)) add("ghost", "pay-shown", -5, "Shows pay", job.salary || "");
      else add("ghost", "pay-hidden", 5, "No pay shown", "Weak signal by itself. Many real jobs omit it where the law allows.");
    }
    if (job.applicants >= 200 && days >= 30) add("ghost", "crowded", 8, job.applicants + "+ people have applied or started to, still open after " + days + " days", "");
    const o = ev.outcomes;
    if (o && o.ghosted > 0) add("ghost", "your-history", Math.min(20, 8 * o.ghosted), "This company did not reply to you before", o.ghosted + " earlier application" + (o.ghosted > 1 ? "s" : "") + " you marked as no reply.");
    if (o && o.replied > 0) add("ghost", "your-history-good", -8, "This company has replied to you before", "");

    // --- Scam risk. An official listing never lowers this: scammers copy real jobs. ---
    for (const r of SCAM_TEXT) {
      const hit = findText(text, r.re, true);
      if (hit) add("scam", r.id, r.points, r.title, "\"" + hit + "\" " + r.why);
    }
    const domains = emailDomains(text);
    const free = domains.find((d) => FREE_MAIL.test(d));
    if (free) add("scam", "free-email", 25, "Uses a personal email address", "Contact is at " + free + ". Most employers use their own domain, though very small ones may not.");
    for (const d of ev.domains || []) {
      if (d.ageDays == null) continue;
      if (d.ageDays < 90) add("scam", "new-domain", 40, "Contact domain is " + d.ageDays + " days old", d.domain + " was registered very recently.");
      else if (d.ageDays < 365) add("scam", "young-domain", 15, "Contact domain is under a year old", d.domain);
    }
    if ((!job.company && !exact) || /^(confidential|undisclosed|private (?:employer|company)|hiring company)$/i.test(job.company))
      add("scam", "no-company", 12, "Employer is not named", "You cannot check who is hiring.");

    // --- Is the employer a real, established business? ---
    const co = ev.company || {};
    const siteYears = co.ageDays != null ? Math.floor(co.ageDays / 365) : null;
    const risky = signals.some((s) => s.axis === "scam" && s.points >= 30);
    let known = exact;
    const vouch = (id, points, title, detail) => { known = true; add("scam", id, risky ? 0 : points, title, detail); };
    if (siteYears != null && siteYears >= 2) vouch("company-site", siteYears >= 5 ? -12 : -7, "Employer's web address is " + siteYears + " years old", co.domain + ". Scammers do copy real companies, so check that any contact comes from this address.");
    else if (co.ageDays != null && co.ageDays < 180 && co.sole) add("scam", "company-site-new", 15, "Employer's web address is only " + co.ageDays + " days old", co.domain);
    else if (co.domain) add("info", "company-site-found", 0, "Employer has a website", co.domain);
    else if (co.checked && !(job.reviews >= 5) && !exact) add("info", "company-not-found", 0, "Could not identify the employer automatically", "Common for small local businesses. Look them up before sending personal details.");
    if (job.reviews >= 5) vouch("company-reviews", job.reviews >= 50 ? -12 : -7, "Reviewed by " + job.reviews + " people here", "Rated " + job.rating + " out of 5.");
    else if (job.rating > 0) vouch("company-rated", -5, "Has an employer rating here", "Rated " + job.rating + " out of 5.");
    if (job.rating > 0 && job.rating < 2.5 && job.reviews >= 20) add("info", "low-rating", 0, "Poor reviews from staff", job.rating + " out of 5. Read them before you apply.");

    const tm = textModel(job.title, text);
    // Wording alone is weak evidence, so its influence is capped both ways.
    const wording = tm ? Math.max(-1.5, Math.min(2.5, tm.llr)) : 0;
    if (wording >= 1) add("scam", "wording", Math.round(wording * 11), "Wording resembles past scam ads", "Similar phrases: " + tm.top.join(", ") + ". Honest ads can sound like this too.");

    const sum = (axis) => Math.max(0, Math.min(100, signals.filter((s) => s.axis === axis).reduce((n, s) => n + s.points, 0)));
    const ghost = sum("ghost");

    const strongScam = signals.some((s) => s.axis === "scam" && s.points >= 30);
    const rulePoints = signals.filter((s) => s.axis === "scam" && s.id !== "wording").reduce((n, s) => n + s.points, 0);
    let scamP = sigmoid(logit(SCAM_PRIOR) + wording + rulePoints / 11);
    if (!strongScam) scamP = Math.min(scamP, 0.45); // weak hints never add up to an accusation
    const ghostRaw = signals.filter((s) => s.axis === "ghost").reduce((n, s) => n + s.points, 0);
    const ghostP = closed ? 0.97 : sigmoid(logit(GHOST_PRIOR) + ghostRaw / 20);

    // How much did we actually get to check?
    let checked = 0;
    if (words >= 80) checked += 1;
    if (days != null) checked += 1;
    if (exact || off.status === "gone" || off.status === "absent") checked += 2;
    const confidence = checked >= 3 ? "high" : checked === 2 ? "medium" : "low";

    const chance = 1 - (1 - ghostP) * (1 - scamP);
    let verdict;
    if (strongScam && scamP >= 0.5) verdict = "scam";
    else if (closed) verdict = "closed";
    else if (ghost >= 50) verdict = "ghost";
    else if (ghost >= 28 || scamP >= 0.2 || chance >= 0.35) verdict = "caution";
    else if (exact) verdict = "verified";
    else if (days != null && days < 30 && known) verdict = "clear";
    else verdict = "plain";
    if (ev.blocked) verdict = "blocked";

    signals.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    return { verdict, ghost: clampPct(ghostP), scam: clampPct(scamP), chance: clampPct(chance), confidence, closed, signals, label: LABELS[verdict].label, advice: LABELS[verdict].advice, tone: LABELS[verdict].tone };
  }

  // For a pasted text, email or chat message: scam rules only.
  function checkMessage(text, domains) {
    const r = evaluate({ site: "message", title: "", company: "-", description: String(text || "").slice(0, 30000) }, { domains }, Date.now());
    const signals = r.signals.filter((s) => s.axis === "scam" && s.points > 0);
    const bad = r.verdict === "scam", some = r.scam >= 20;
    return { scam: r.scam, signals, tone: bad ? "bad" : some ? "warn" : "flat", label: bad ? "Scam warning" : some ? "Some concerns" : "No known scam patterns",
      advice: bad ? LABELS.scam.advice : "This does not prove it is safe. Contact the company through its own website before you reply." };
  }

  const LABELS = {
    scam: { label: "Scam warning", tone: "bad", advice: "Do not send money, ID or bank details. Contact the company through its own website before doing anything else." },
    closed: { label: "Closed", tone: "bad", advice: "Skip it, or check the employer's site for a newer version." },
    ghost: { label: "Likely ghost job", tone: "bad", advice: "Put little time in unless someone at the company confirms it is open." },
    caution: { label: "Some concerns", tone: "warn", advice: "Check the reasons below before you tailor an application." },
    plain: { label: "No warning signs", tone: "ok", advice: "Nothing suspicious so far. Read the full ad and look the company up before you share personal details." },
    clear: { label: "Good signs", tone: "good", advice: "Recently posted by an employer we could identify. Worth applying." },
    verified: { label: "Confirmed by the employer", tone: "good", advice: "It is on the employer's own job board right now. Apply there to be safe." },
    blocked: { label: "Company you blocked", tone: "flat", advice: "You can unblock it in Settings." }
  };

  Object.assign(RR, { evaluate, checkMessage, textModel, emailDomains, FREE_MAIL, LABELS });
})(globalThis);
