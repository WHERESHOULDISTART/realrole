// Official job boards (Greenhouse, Lever, Ashby and others): recognise links, build API
// URLs, normalise responses and match a job. Pure functions, no fetching here.
(function (root) {
  "use strict";
  const RR = (root.RR = root.RR || {});

  const PROVIDERS = {
    greenhouse: {
      name: "Greenhouse",
      api: (t) => "https://boards-api.greenhouse.io/v1/boards/" + encodeURIComponent(t) + "/jobs",
      list: (d) => (d.jobs || []).map((j) => ({ id: String(j.id), title: j.title, location: (j.location && j.location.name) || "", postedAt: j.first_published || null, url: j.absolute_url, company: j.company_name || "" }))
    },
    lever: {
      name: "Lever",
      api: (t) => "https://api.lever.co/v0/postings/" + encodeURIComponent(t) + "?mode=json",
      list: (d) => (Array.isArray(d) ? d : []).map((j) => ({ id: j.id, title: j.text, location: [j.categories && j.categories.location].concat((j.categories && j.categories.allLocations) || []).filter(Boolean).join("; "), postedAt: j.createdAt || null, url: j.hostedUrl, company: "" }))
    },
    ashby: {
      name: "Ashby",
      api: (t) => "https://api.ashbyhq.com/posting-api/job-board/" + encodeURIComponent(t),
      list: (d) => (d.jobs || []).filter((j) => j.isListed !== false).map((j) => ({ id: j.id, title: j.title, location: [j.location].concat((j.secondaryLocations || []).map((l) => l.location)).filter(Boolean).join("; "), postedAt: j.publishedAt || null, url: j.jobUrl, company: "" }))
    },
    workable: {
      name: "Workable",
      api: (t) => "https://apply.workable.com/api/v1/widget/accounts/" + encodeURIComponent(t),
      list: (d) => (d.jobs || []).map((j) => ({ id: j.shortcode, title: j.title, location: [j.city, j.state, j.country].filter(Boolean).join(", "), postedAt: j.published_on || null, url: j.url, company: d.name || "" }))
    },
    recruitee: {
      name: "Recruitee",
      api: (t) => "https://" + t + ".recruitee.com/api/offers/",
      list: (d) => (d.offers || []).map((j) => ({ id: String(j.id), title: j.title, location: j.location || "", postedAt: j.published_at ? j.published_at.replace(" ", "T").replace(" UTC", "Z") : null, url: j.careers_url, company: j.company_name || "" }))
    },
    // Boards here can hold thousands of jobs, so ask for matching titles only.
    // That makes the list partial: a missing job proves nothing.
    smartrecruiters: {
      name: "SmartRecruiters", partial: true,
      api: (t, title) => "https://api.smartrecruiters.com/v1/companies/" + encodeURIComponent(t) + "/postings?limit=100&q=" + encodeURIComponent(title || ""),
      list: (d) => (d.content || []).map((j) => ({ id: String(j.id), title: j.name, location: (j.location && j.location.fullLocation) || "", postedAt: j.releasedDate || null, url: "https://jobs.smartrecruiters.com/" + (j.company && j.company.identifier) + "/" + j.id, company: (j.company && j.company.name) || "" }))
    }
  };

  // Follow redirect wrappers (LinkedIn, Indeed) by reading the target from the URL itself.
  function unwrap(href) {
    let u;
    try { u = new URL(href); } catch (e) { return null; }
    for (let i = 0; i < 3; i++) {
      if (!/(^|\.)(linkedin|indeed|glassdoor|google)\.com$/.test(u.hostname)) break;
      const inner = u.searchParams.get("url") || u.searchParams.get("adurl");
      if (!inner) break;
      try { u = new URL(inner); } catch (e) { break; }
    }
    return /^https?:$/.test(u.protocol) ? u : null;
  }

  function parseLink(href) {
    const u = unwrap(href);
    if (!u) return null;
    const p = u.pathname.split("/").filter(Boolean);
    const host = u.hostname;
    if (/(^|\.)greenhouse\.io$/.test(host)) {
      const eu = /\.eu\./.test(host);
      if (p[0] === "embed") {
        const token = u.searchParams.get("for");
        return token ? { provider: "greenhouse", token, id: u.searchParams.get("token"), eu } : null;
      }
      return p[0] ? { provider: "greenhouse", token: p[0], id: p[1] === "jobs" ? p[2] || null : null, eu } : null;
    }
    if (host === "jobs.lever.co" && p[0]) return { provider: "lever", token: p[0], id: p[1] || null };
    if (host === "jobs.ashbyhq.com" && p[0]) return { provider: "ashby", token: decodeURIComponent(p[0]), id: /^[0-9a-f-]{36}$/i.test(p[1] || "") ? p[1] : null };
    if (host === "apply.workable.com" && p[1] === "j" && p[2]) return { provider: "workable", token: p[0], id: p[2] };
    if (host === "jobs.smartrecruiters.com" && p[1]) return { provider: "smartrecruiters", token: p[0], id: (p[1].match(/^\d+/) || [null])[0] };
    if (/^[a-z0-9-]+\.recruitee\.com$/.test(host) && p[0] === "o") return { provider: "recruitee", token: host.split(".")[0], id: null };
    const gh = u.searchParams.get("gh_jid");
    if (gh && /^\d+$/.test(gh)) return { provider: "greenhouse", token: null, id: gh };
    return null;
  }

  // Board names an employer probably uses. Only the full name, never the first
  // word alone, because short guesses hit unrelated companies.
  function guessTokens(company) {
    const key = RR.companyKey(company).replace(/[^a-z0-9 ]/g, "");
    if (key.replace(/ /g, "").length < 3) return [];
    return [...new Set([key.replace(/ /g, ""), key.replace(/ /g, "-")])];
  }

  // Returns { status: "listed" | "gone" | "other-location" | "absent" | "unknown", ... }
  function match(job, board, ref) {
    const base = { provider: PROVIDERS[board.provider].name };
    if (ref && ref.id) {
      const hit = board.jobs.find((j) => j.id.toLowerCase() === ref.id.toLowerCase());
      if (hit) return Object.assign(base, hit, { status: "listed", via: "link" });
      // Only a board named by the link itself can prove the job is gone.
      if (ref.token && !ref.eu && !PROVIDERS[board.provider].partial) return Object.assign(base, { status: "gone" });
    }
    const named = board.jobs.find((j) => j.company);
    const nameOk = named ? RR.companyKey(named.company) === RR.companyKey(job.company) : null;
    if (!ref && nameOk === false) return { status: "unknown" };
    const similar = board.jobs.filter((j) => RR.titleSimilarity(j.title, job.title) >= 0.8);
    const scored = similar.map((j) => ({ j, loc: RR.compareLocation(job.location, j.location), sim: RR.titleSimilarity(j.title, job.title) }))
      .sort((a, b) => (b.loc === "same") - (a.loc === "same") || b.sim - a.sim);
    const best = scored.find((s) => s.loc === "same") || scored.find((s) => s.loc === "unknown");
    // A guessed board with no company name on it needs the location to agree too.
    const trusted = Boolean(ref) || nameOk === true;
    if (best && (trusted || (best.loc === "same" && best.sim === 1))) return Object.assign(base, best.j, { status: "listed", via: "title" });
    if (!trusted) return { status: "unknown" };
    if (scored.length) return Object.assign(base, { status: "other-location", location: scored[0].j.location, url: scored[0].j.url });
    return board.jobs.length && !PROVIDERS[board.provider].partial ? Object.assign(base, { status: "absent" }) : { status: "unknown" };
  }

  Object.assign(RR, { PROVIDERS, unwrap, parseLink, guessTokens, matchBoard: match });
})(globalThis);
