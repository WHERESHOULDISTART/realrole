// Reads a job from the current page. Runs in the page's isolated world.
(function (root) {
  "use strict";
  const RR = (root.RR = root.RR || {});
  const clean = RR.clean;
  const txt = (el) => (el ? clean(el.innerText || el.textContent) : "");
  const pick = (scope, ...sels) => { for (const s of sels) { const el = scope.querySelector(s); if (el && txt(el)) return el; } return null; };
  const body = (el) => (el ? String(el.innerText || el.textContent || "").trim().slice(0, 30000) : "");
  const AGE_LINE = /\b(?:re)?posted\b.*|\bjust posted\b|\b\d+\+?\s*(?:minute|hour|day|week|month|year)s?\+?\s*ago\b/i;
  const CLOSED = /\b(?:no longer accepting applications|this job (?:has expired|is closed|is no longer available)|position (?:has been )?filled|job is no longer available)\b/i;

  function htmlToText(html) {
    // DOMParser documents are inert: no scripts run and no images load.
    const doc = new DOMParser().parseFromString(String(html || "").replace(/<(?:br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, "$&\n"), "text/html");
    let t = doc.body.textContent || "";
    if (/<\/?(?:p|li|div|br)\b/i.test(t)) t = new DOMParser().parseFromString(t.replace(/<(?:br|\/p|\/li|\/div)[^>]*>/gi, "$&\n"), "text/html").body.textContent || "";
    return t.trim().slice(0, 30000);
  }

  function applicantCount(s) {
    const m = String(s).match(/([\d,]+)\+?\s*(?:applicants|people clicked apply)/i);
    return m ? Number(m[1].replace(/,/g, "")) : null;
  }

  function fromJsonLd(doc) {
    const found = [];
    const walk = (n, depth) => {
      if (!n || typeof n !== "object" || depth > 5) return;
      if (Array.isArray(n)) return n.forEach((x) => walk(x, depth + 1));
      if ([].concat(n["@type"] || []).includes("JobPosting")) found.push(n);
      if (n["@graph"]) walk(n["@graph"], depth + 1);
    };
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(s.textContent), 0); } catch (e) { /* malformed markup is common */ } }
    if (found.length !== 1) return null; // several means a results page
    const j = found[0];
    const org = [].concat(j.hiringOrganization || [])[0];
    const addr = ([].concat(j.jobLocation || [])[0] || {}).address || {};
    const country = typeof addr.addressCountry === "object" && addr.addressCountry ? addr.addressCountry.name : addr.addressCountry;
    const pay = j.baseSalary && j.baseSalary.value;
    const range = pay && typeof pay === "object" ? [pay.minValue, pay.maxValue].filter(Boolean).join(" to ") || pay.value : pay;
    return {
      title: clean(j.title), company: clean(typeof org === "string" ? org : org && org.name),
      location: typeof addr === "string" ? addr : [addr.addressLocality, addr.addressRegion, country].filter(Boolean).join(", "),
      description: htmlToText(j.description), datePosted: j.datePosted || null, validThrough: j.validThrough || null,
      salary: range ? clean(((j.baseSalary && j.baseSalary.currency) || "") + " " + range) : ""
    };
  }

  function linkedin(doc, url) {
    // Newer layout: hashed classes, so rely on links, headings and component keys.
    const link = [...doc.querySelectorAll('main a[href*="/jobs/view/"], a[href*="/jobs/view/"]')].find((a) => txt(a) && !a.closest('[componentkey^="job-card-component-ref-"], .base-card, .job-card-container'));
    // Prefer the ID of the job on screen: the address bar changes before the pane does.
    const id = (link && (link.href.match(/\/jobs\/view\/(?:[^/?]*-)?(\d+)/) || [])[1]) || url.searchParams.get("currentJobId") || (url.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/) || [])[1] || null;
    const titleEl = pick(doc, ".job-details-jobs-unified-top-card__job-title", ".top-card-layout__title") || link || pick(doc, "main h1");
    let top = titleEl;
    for (let i = 0; top && i < 14 && top.parentElement; i++) { top = top.parentElement; if (AGE_LINE.test(txt(top)) && top.querySelector('a[href*="/company/"]')) break; }
    const topText = txt(top).slice(0, 600);
    const companyEl = pick(doc, ".job-details-jobs-unified-top-card__company-name", ".topcard__org-name-link") || (top && [...top.querySelectorAll('a[href*="/company/"]')].find((a) => txt(a)));
    let desc = pick(doc, "#job-details", ".show-more-less-html__markup", ".jobs-description__content");
    if (!desc) {
      const h = [...doc.querySelectorAll("h2")].find((x) => /^about the job$/i.test(txt(x)));
      for (desc = h; desc && desc.parentElement && txt(desc).length < 200; ) desc = desc.parentElement;
    }
    const locLine = String((top && top.innerText) || "").split("\n").map(clean).find((l) => /\s·\s/.test(l) && AGE_LINE.test(l));
    const ageEl = (topText.match(/\b(?:reposted\s+)?\d+\s*(?:minute|hour|day|week|month|year)s?\s*ago\b/i) || [])[0];
    return {
      id, title: txt(titleEl), company: txt(companyEl), location: txt(pick(doc, ".topcard__flavor--bullet")) || (locLine ? clean(locLine.split("·")[0]) : ""),
      description: body(desc).replace(/^about the job\s*/i, ""), postedText: ageEl || "", applicants: applicantCount(topText),
      applyLinks: [...doc.querySelectorAll('a[href*="/safety/go"]')].filter((a) => /apply/i.test(a.getAttribute("aria-label") || txt(a))).map((a) => a.href)
    };
  }

  function indeed(doc, url) {
    const t = pick(doc, '[data-testid="jobsearch-JobInfoHeader-title"]', ".jobsearch-JobInfoHeader-title", "h1");
    return {
      id: url.searchParams.get("vjk") || url.searchParams.get("jk"), title: txt(t).replace(/\s*-?\s*job post$/i, ""),
      company: txt(pick(doc, '[data-testid="inlineHeader-companyName"]', "[data-company-name]")),
      location: txt(pick(doc, '[data-testid="inlineHeader-companyLocation"]', '[data-testid="job-location"]')),
      description: body(doc.querySelector("#jobDescriptionText")), salary: txt(doc.querySelector("#salaryInfoAndJobType")).match(/[$£€₹]/) ? txt(doc.querySelector("#salaryInfoAndJobType")) : ""
    };
  }

  function glassdoor(doc, url) {
    // The address bar does not name the open job, so find its card by title.
    const open = txt(pick(doc, '[id^="jd-job-title"]'));
    const sel = open && [...doc.querySelectorAll('li[data-test="jobListing"]')].find((c) => txt(c.querySelector('[data-test="job-title"]')) === open);
    return {
      id: (sel && sel.dataset.jobid) || url.searchParams.get("jl") || (url.search.match(/jobListingId=(\d+)/) || [])[1], title: txt(pick(doc, '[id^="jd-job-title"]', '[data-test="job-details-header"] h1', "h1")),
      company: txt(pick(doc, '[data-test="job-details-header"] [class*="employerName" i]', '[class*="EmployerProfile_employerName"]')).replace(/\s*\d\.\d\s*★?$/, ""),
      location: txt(doc.querySelector('[data-test="location"]')), description: body(pick(doc, '[class*="JobDetails_jobDescription"]', ".jobDescriptionContent")),
      postedText: sel ? txt(sel.querySelector('[data-test="job-age"]')) : ""
    };
  }

  function generic(doc) {
    const main = doc.querySelector("main, [role=main], article") || doc.body;
    const og = doc.querySelector('meta[property="og:site_name"]');
    return { title: txt(pick(main, "h1") || pick(doc, "h1", "h2")), company: og ? clean(og.content) : "", location: "", description: body(main) };
  }

  const GLASSDOOR = /(^|\.)glassdoor\.(com|ca|co\.uk|co\.in|com\.au|ie|de|fr|nl|sg|co\.nz|com\.hk)$/;
  function site(host) {
    if (/(^|\.)linkedin\.com$/.test(host)) return "linkedin";
    if (/(^|\.)indeed\.com$/.test(host)) return "indeed";
    if (GLASSDOOR.test(host)) return "glassdoor";
    if (/(^|\.)ziprecruiter\.com$/.test(host)) return "ziprecruiter";
    if (/(^|\.)dice\.com$/.test(host)) return "dice";
    if (/(^|\.)simplyhired\.com$/.test(host)) return "simplyhired";
    if (/(^|\.)naukri\.com$/.test(host)) return "naukri";
    return "other";
  }

  function readJob(doc, href) {
    const url = new URL(href);
    const s = site(url.hostname);
    const own = s === "linkedin" ? linkedin(doc, url) : s === "indeed" ? indeed(doc, url) : s === "glassdoor" ? glassdoor(doc, url) : {};
    const ld = fromJsonLd(doc) || {};
    const known = s === "linkedin" || s === "indeed" || s === "glassdoor";
    const gen = known ? {} : generic(doc);
    const job = { site: s, url: url.origin + url.pathname, id: null };
    for (const k of ["id", "title", "company", "location", "description", "postedText", "datePosted", "validThrough", "salary", "applicants"]) job[k] = own[k] || ld[k] || gen[k] || (k === "applicants" ? null : "");
    job.structured = Boolean(ld.title) || known;
    const ref = RR.parseLink(href);
    const links = [];
    if (ref) links.push(href);
    for (const l of own.applyLinks || []) links.push(l);
    if (s === "other") for (const el of doc.querySelectorAll('iframe[src*="greenhouse.io"], a[href*="greenhouse.io"], a[href*="jobs.lever.co"], a[href*="jobs.ashbyhq.com"], a[href*="apply.workable.com"], a[href*="jobs.smartrecruiters.com"]')) links.push(el.src || el.href);
    // Keep only links that name one specific job, plus the apply link.
    job.links = [...new Set(links)].filter((l, i) => { const r = RR.parseLink(l); return r ? Boolean(r.id) : i === 0; }).slice(0, 4);
    job.boardLink = Boolean(ref && ref.id);
    const shown = s === "other" ? txt(doc.querySelector("main, [role=main]") || doc.body) : txt(pick(doc, "main") || doc.body);
    job.closedText = (shown.slice(0, 4000).match(CLOSED) || [""])[0];
    return job;
  }

  // --- Result cards, for the optional filter ---
  const CARDS = {
    linkedin: '[componentkey^="job-card-component-ref-"], li[data-occludable-job-id], .base-card[data-entity-urn*="jobPosting"]',
    indeed: ".job_seen_beacon",
    glassdoor: 'li[data-test="jobListing"]',
    ziprecruiter: 'article[data-testid^="job-card-"]',
    dice: '[data-testid="job-card"]',
    simplyhired: '[data-testid="searchSerpJob"]',
    naukri: ".srp-jobtuple-wrapper[data-job-id]"
  };
  function readCard(el, s) {
    const lines = String(el.innerText || el.textContent || "").split("\n").map(clean).filter(Boolean);
    const card = { site: s, reposted: lines.some((l) => /^reposted\b/i.test(l)), postedText: lines.find((l) => l.length < 60 && AGE_LINE.test(l)) || "", closedText: (lines.join(" ").match(CLOSED) || [""])[0] };
    if (s === "linkedin") {
      const key = el.getAttribute("componentkey") || el.getAttribute("data-occludable-job-id") || el.getAttribute("data-entity-urn") || "";
      card.id = (key.match(/(\d+)$/) || [])[1];
      const dismiss = el.querySelector('button[aria-label^="Dismiss "]');
      const ps = [...el.querySelectorAll("p")].map(txt).filter(Boolean);
      card.title = dismiss ? clean(dismiss.getAttribute("aria-label").replace(/^Dismiss (.*?)(?: job)?$/, "$1")) : txt(pick(el, ".base-search-card__title", 'a[href*="/jobs/view/"]'));
      card.company = txt(pick(el, ".artdeco-entity-lockup__subtitle", ".base-search-card__subtitle")) || ps[1] || "";
      card.location = txt(pick(el, ".artdeco-entity-lockup__caption", ".job-search-card__location")) || ps[2] || "";
    } else if (s === "ziprecruiter") {
      const h = el.querySelector('[data-testid="serp-job-card-title"]');
      Object.assign(card, { id: (el.dataset.testid || "").replace("job-card-", ""), title: h ? clean(h.getAttribute("aria-label")) || txt(h) : "", company: txt(el.querySelector('a[href^="/co/"]')), location: txt(el.querySelector('a[href*="location="]')) });
    } else if (s === "dice") {
      const a = el.querySelector('[data-testid="job-search-job-detail-link"]');
      const line = lines.find((l) => /\s•\s/.test(l)) || "";
      Object.assign(card, { id: el.dataset.jobGuid || el.dataset.id, title: txt(a), company: txt(el.querySelector('[data-testid="job-card-company-name"]')) || (el.querySelector("img[alt]") || { alt: "" }).alt, location: clean(line.split("•")[0]), postedText: card.postedText || clean(line.split("•")[1]) });
    } else if (s === "simplyhired") {
      Object.assign(card, { id: el.dataset.jobkey, title: txt(el.querySelector('[data-testid="searchSerpJobTitle"]')), company: txt(el.querySelector('[data-testid="companyName"]')), location: txt(el.querySelector('[data-testid="searchSerpJobLocation"]')) });
    } else if (s === "naukri") {
      Object.assign(card, { id: el.dataset.jobId, title: txt(el.querySelector("a.title")), company: txt(el.querySelector(".comp-name")), location: txt(el.querySelector(".locWdth")).replace(/^hybrid - /i, "") });
    } else if (s === "indeed") {
      const a = el.querySelector("a[data-jk]");
      Object.assign(card, { id: a && a.dataset.jk, title: txt(a || el.querySelector("h2")), company: txt(el.querySelector('[data-testid="company-name"]')), location: txt(el.querySelector('[data-testid="text-location"]')) });
    } else {
      Object.assign(card, { id: el.dataset.jobid, title: txt(el.querySelector('[data-test="job-title"]')), company: txt(el.querySelector('[class*="EmployerName" i]')).replace(/\s*\d\.\d\s*★?$/, ""), location: txt(el.querySelector('[data-test="emp-location"]')) });
      const age = txt(el.querySelector('[data-test="job-age"]')); if (age) card.postedText = age;
    }
    const link = el.querySelector('a[href*="/jobs/view/"], a[data-jk], a[data-test="job-title"], a[href*="/job-detail/"], a[href*="/job/"], a.title');
    card.url = s === "linkedin" && card.id ? "https://www.linkedin.com/jobs/view/" + card.id + "/" : link && /^https:/.test(link.href) ? link.href : "";
    return card.id && card.title ? card : null;
  }
  function readCards(doc, host) {
    const s = site(host), seen = new Set();
    if (!CARDS[s]) return [];
    return [...doc.querySelectorAll(CARDS[s])].map((el) => readCard(el, s)).filter((c) => c && !seen.has(c.id) && seen.add(c.id)).slice(0, 60);
  }

  Object.assign(RR, { readJob, readCard, readCards, siteOf: site, CARDS });
})(globalThis);
