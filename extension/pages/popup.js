"use strict";
const $ = (id) => document.getElementById(id);
async function send(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r || !r.ok) throw new Error((r && r.error) || "No response");
  return r.value;
}
const fail = (text) => { $("status").textContent = text; $("status").hidden = false; $("result").hidden = true; };

async function readTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const target = { tabId: tab.id };
  await chrome.scripting.executeScript({ target, files: ["src/text.js", "src/boards.js", "src/extract.js"] });
  const [out] = await chrome.scripting.executeScript({ target, func: () => ({ job: RR.readJob(document, location.href), cards: RR.readCards(document, location.hostname) }) });
  return out.result;
}

function links(job, report) {
  const q = (s) => "https://www.google.com/search?q=" + encodeURIComponent(s);
  const list = [];
  if (report.official.url && /^https:\/\//.test(report.official.url)) list.push(["Official posting", report.official.url]);
  if (job.company) {
    const c = '"' + job.company + '"';
    list.push(["Company careers page", q(c + " careers " + job.title)], ["Scam reports", q(c + " job scam OR complaint")], ["Recent layoffs", q(c + " layoffs OR \"hiring freeze\"")], ["Employee reviews", q(c + " reviews interview glassdoor")]);
  }
  if (report.scam >= 20) list.push(["Report it (US)", "https://reportfraud.ftc.gov/"], ["Report it (Canada)", "https://antifraudcentre-centreantifraude.ca/report-signalez-eng.htm"], ["Report it (India)", "https://cybercrime.gov.in/"]);
  return list;
}

const pct = (n) => (n < 5 ? "Under 5%" : n > 95 ? "Over 95%" : "About " + 5 * Math.round(n / 5) + "%");

function signalRows(rows) {
  if (!rows.length) { const li = document.createElement("li"); li.textContent = "Nothing notable either way."; return [li]; }
  return rows.map((s) => {
    const li = document.createElement("li"), b = document.createElement("b"), p = document.createElement("span");
    b.textContent = s.title;
    const strong = s.points === null || s.points >= 30;
    p.className = "points " + (s.points < 0 && s.points !== null ? "good" : s.points === 0 ? "dim" : strong ? "bad" : "warn");
    p.textContent = s.points === null ? "" : s.points === 0 ? "note" : s.points < 0 ? "lowers risk" : (s.axis === "scam" ? "scam sign" : "ghost sign");
    li.append(b, p);
    if (s.detail) { const d = document.createElement("span"); d.className = "detail"; d.textContent = s.detail; li.append(d); }
    return li;
  });
}

function jobRow(x) {
  const li = document.createElement("li"), href = x.official || x.url, t = document.createElement(/^https:\/\//.test(href) ? "a" : "b"), v = document.createElement("span");
  t.textContent = x.title;
  if (t.tagName === "A") { t.href = href; t.target = "_blank"; t.rel = "noopener noreferrer"; }
  v.className = "points " + x.tone;
  v.textContent = x.verdict === "closed" || x.verdict === "blocked" ? x.label : x.chance + "%";
  li.append(t, v);
  const line = (text) => { const d = document.createElement("span"); d.className = "detail"; d.textContent = text; li.append(d); };
  line([x.company, x.verdict === "closed" || x.verdict === "blocked" ? "" : x.label].filter(Boolean).join(" \u00b7 "));
  if (x.why.length) line(x.why.join(" \u00b7 "));
  return li;
}

function offerPageCheck(cards) {
  if (cards.length < 2) return;
  $("page").hidden = false;
  $("checkAll").textContent = "Check all " + cards.length + " jobs on this page";
  $("checkAll").onclick = async () => {
    $("checkAll").disabled = true;
    $("pageStatus").textContent = "Looking up " + cards.length + " jobs. This can take a minute.";
    try {
      const res = await send({ type: "checkCards", cards });
      const groups = [["Apply", "good", ["verified", "clear"]], ["Check first", "ok", ["plain", "caution"]], ["Skip", "bad", ["ghost", "closed", "scam", "blocked"]]]
        .map(([name, tone, v]) => ({ name, tone, jobs: res.filter((x) => v.includes(x.verdict)).sort((a, b) => a.chance - b.chance) }));
      $("pageStatus").textContent = "Lowest risk first. The percentage is the estimated chance that a job is false or a scam. Open a job and click RealRole again to check its full text.";
      $("pageList").replaceChildren(...groups.filter((g) => g.jobs.length).map((g) => {
        const box = document.createElement("section"), h = document.createElement("h2"), ul = document.createElement("ul");
        h.className = g.tone;
        h.textContent = g.name + " (" + g.jobs.length + ")";
        ul.className = "signals";
        ul.append(...g.jobs.map(jobRow));
        box.append(h, ul);
        return box;
      }));
    } catch (e) { $("pageStatus").textContent = "The check failed: " + e.message; }
    $("checkAll").disabled = false;
  };
}

$("checkMsg").onclick = async () => {
  const text = $("msg").value.trim();
  if (!text) { $("msgOut").textContent = "Paste a message first."; return; }
  try {
    const r = await send({ type: "checkMessage", text });
    const h = document.createElement("p"), a = document.createElement("p"), ul = document.createElement("ul");
    h.className = "verdict " + r.tone; h.textContent = r.label;
    a.textContent = (r.signals.length ? pct(r.scam) + " chance this is a scam. " : "") + r.advice;
    ul.className = "signals"; ul.append(...(r.signals.length ? signalRows(r.signals) : []));
    $("msgOut").replaceChildren(h, a, ul);
  } catch (e) { $("msgOut").textContent = "The check failed: " + e.message; }
};

function render(job, r) {
  $("status").hidden = true;
  job.company = job.company || r.company;
  $("result").hidden = false;
  $("title").textContent = job.title || "Untitled job";
  $("company").textContent = [job.company || "Employer not named", job.location].filter(Boolean).join(" · ");
  $("verdict").textContent = r.label;
  $("verdict").className = "verdict " + r.tone;
  $("advice").textContent = r.advice;
  $("chance").textContent = r.verdict === "closed" ? "" : pct(r.chance) + " chance this is a false or scam job";
  for (const k of ["ghost", "scam"]) { $(k).value = r[k]; $(k + "N").textContent = pct(r[k]); $(k).setAttribute("aria-label", k + " risk " + r[k] + "%"); }
  const conf = { high: "We could check most things.", medium: "We could check some things.", low: "We could check very little." }[r.confidence];
  $("confidence").textContent = conf + (r.network ? (r.official.failed ? " A job board did not answer, so try again later." : "") : " Online checks are off in Settings.") + " Percentages are estimates, not proof.";
  const rows = (r.closed ? [{ title: r.closed, points: null, detail: "" }] : []).concat(r.signals);
  $("signals").replaceChildren(...signalRows(rows));
  $("links").replaceChildren(...links(job, r).map(([t, h]) => { const a = document.createElement("a"); a.textContent = t; a.href = h; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }));

  $("track").value = r.tracked ? r.tracked.status : "";
  $("track").onchange = () => send({ type: "track", key: r.key, title: job.title, company: job.company, url: job.url, status: $("track").value }).catch((e) => fail("Could not save: " + e.message));
  let blocked = r.blockedCompany;
  $("block").hidden = !job.company;
  const label = () => { $("block").textContent = blocked ? "Unblock company" : "Block company"; };
  label();
  $("block").onclick = async () => { await send({ type: "block", company: job.company, on: !blocked }); blocked = !blocked; label(); };
  $("copy").onclick = async () => {
    const lines = [r.label + ": " + job.title + " at " + (job.company || "unnamed employer"), job.url, (pct(r.chance) + " chance of a false or scam job (ghost " + r.ghost + "%, scam " + r.scam + "%). Estimates, not proof.")].concat(rows.map((s) => "- " + s.title + (s.detail ? ": " + s.detail : "")));
    await navigator.clipboard.writeText(lines.join("\n"));
    $("copy").textContent = "Copied";
  };
}

async function check(force) {
  let job;
  try { const page = await readTab(); job = page.job; offerPageCheck(page.cards); } catch (e) { return fail("RealRole can't read this page. Open a job posting and try again."); }
  if (!job || !job.title) return fail($("page").hidden ? "No job found here. Open one job posting and try again." : "No single job is open. You can check the whole page.");
  const looksLikeJob = job.boardLink || (job.structured && (job.company || job.description)) || /\b(responsibilities|qualifications|requirements|apply now|apply for this job)\b/i.test(job.description);
  if (!looksLikeJob && !force && !$("page").hidden) return fail("No single job is open. You can check the whole page.");
  if (!looksLikeJob && !force) { $("anyway").hidden = false; $("anyway").onclick = () => { $("anyway").hidden = true; $("status").textContent = "Checking this page..."; check(true); }; return fail("This page doesn't look like a job posting."); }
  try { render(job, await send({ type: "analyze", job })); } catch (e) { fail("The check failed: " + e.message); }
}
check(false);
