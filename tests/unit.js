// Runs in Node (node tests/unit.js) or inside Chrome through tests/e2e.py.
"use strict";
const isNode = typeof process !== "undefined" && process.versions && process.versions.node;
const files = ["text.js", "sites.js", "boards.js", "model.js", "rules.js"];
if (isNode) { const fs = require("fs"), path = require("path"); for (const f of files) (0, eval)(fs.readFileSync(path.join(__dirname, "../extension/src", f), "utf8")); }
const lines = [];
const log = (s) => { lines.push(s); if (isNode) console.log(s); };

let pass = 0, failed = 0;
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { failed++; log("FAIL " + name + "\n  got  " + JSON.stringify(got) + "\n  want " + JSON.stringify(want)); } };
const NOW = Date.parse("2026-12-22T12:00:00Z");
const ago = (d) => new Date(NOW - d * RR.DAY).toISOString();
const LONG = "You will design, build and run the payment services our customers rely on every day. " .repeat(8) + "Salary: $120,000 to $150,000.";
const job = (o) => Object.assign({ site: "other", title: "Backend Engineer", company: "Acme Inc", location: "Austin, TX", description: LONG, postedText: "", datePosted: ago(5) }, o);
const ids = (r, axis) => r.signals.filter((s) => s.axis === axis && s.points > 0).map((s) => s.id);
const run = (o, ev) => RR.evaluate(job(o), ev || {}, NOW);

// Text
eq("company suffixes", RR.companyKey("Acme, Inc."), "acme");
eq("company ampersand", RR.companyKey("Smith & Sons LLC"), RR.companyKey("Smith and Sons"));
eq("company only suffix", RR.companyKey("Company Co"), "company co");
eq("title synonyms", RR.titleSimilarity("Sr. Software Engineer (Remote)", "Senior Software Engineer"), 1);
eq("seniority differs", RR.titleSimilarity("Software Engineer", "Senior Software Engineer") < 0.8, true);
eq("level differs", RR.titleSimilarity("Software Engineer II", "Software Engineer III") < 0.8, true);
eq("c++ differs from c", RR.titleSimilarity("C++ Developer", "C Developer") < 0.8, true);
eq("age repost", RR.parseAge("Reposted 3 weeks ago"), { days: 21, atLeast: false, reposted: true });
eq("age plus", RR.parseAge("Posted 30+ days ago"), { days: 30, atLeast: true, reposted: false });
eq("age short", RR.parseAge("30d+"), { days: 30, atLeast: true, reposted: false });
eq("age hours", RR.parseAge("5 hours ago").days, 0);
eq("age none", RR.parseAge("Austin, TX"), null);
eq("loc same", RR.compareLocation("Austin, TX", "Austin, Texas, United States"), "same");
eq("loc different", RR.compareLocation("Austin, TX", "Paris, France"), "different");
eq("loc remote", RR.compareLocation("Remote", "Paris, France"), "unknown");
eq("epoch ms", RR.daysSince(NOW - 3 * RR.DAY, NOW), 3);
eq("bad date", RR.daysSince("soon", NOW), null);

// Links
const uuid = "6ed76ce8-4156-4b60-b120-403538bd66cd";
eq("greenhouse", RR.parseLink("https://job-boards.greenhouse.io/acme/jobs/123?x=1"), { provider: "greenhouse", token: "acme", id: "123", eu: false });
eq("greenhouse embed", RR.parseLink("https://boards.greenhouse.io/embed/job_app?for=acme&token=9").id, "9");
eq("gh_jid", RR.parseLink("https://stripe.com/jobs/search?gh_jid=8332467"), { provider: "greenhouse", token: null, id: "8332467" });
eq("lever", RR.parseLink("https://jobs.lever.co/acme/" + uuid + "/apply").id, uuid);
eq("linkedin wrapper", RR.parseLink("https://www.linkedin.com/safety/go/?url=" + encodeURIComponent("https://jobs.ashbyhq.com/ramp/" + uuid)).provider, "ashby");
eq("lookalike host", RR.parseLink("https://jobs.lever.co.evil.com/acme/" + uuid), null);
eq("script link", RR.parseLink("javascript:alert(1)"), null);
eq("no short guesses", RR.guessTokens("X Inc"), []);

// Matching
const B = (provider, jobs) => ({ provider, jobs: jobs.map((j) => Object.assign({ id: "1", title: "Backend Engineer", location: "Austin, TX", postedAt: ago(5), company: provider === "greenhouse" ? "Acme" : "" }, j)) });
const ref = { provider: "greenhouse", token: "acme", id: "1" };
eq("match id", RR.matchBoard(job(), B("greenhouse", [{}]), ref).via, "link");
eq("gone", RR.matchBoard(job(), B("greenhouse", [{ id: "2" }]), ref).status, "gone");
eq("id-only link never proves gone", RR.matchBoard(job(), B("greenhouse", [{ id: "2", title: "Chef" }]), { provider: "greenhouse", token: null, id: "1" }).status !== "gone", true);
eq("guess title", RR.matchBoard(job(), B("greenhouse", [{}]), null).status, "listed");
eq("wrong company on guessed board", RR.matchBoard(job(), B("greenhouse", [{ company: "Acme Dental" }]), null).status, "unknown");
eq("unnamed board needs location", RR.matchBoard(job({ location: "" }), B("lever", [{}]), null).status, "unknown");
eq("unnamed board absent stays unknown", RR.matchBoard(job(), B("lever", [{ title: "Chef" }]), null).status, "unknown");
eq("other location", RR.matchBoard(job(), B("greenhouse", [{ location: "Paris, France" }]), null).status, "other-location");
eq("empty board", RR.matchBoard(job(), B("greenhouse", []), null).status, "unknown");

// Verdicts
const listed = { status: "listed", via: "link", provider: "Greenhouse", postedAt: ago(5) };
eq("fresh and listed", run({}, { official: listed }).verdict, "verified");
eq("fresh, employer not identified", run({}).verdict, "plain");
eq("bare card still gets an answer", run({ description: "", datePosted: null }).verdict, "plain");
eq("gone", run({}, { official: { status: "gone", provider: "Lever" } }).verdict, "closed");
eq("expired", run({ validThrough: ago(10) }).verdict, "closed");
eq("old repost", run({ datePosted: null, postedText: "Reposted 4 months ago" }).verdict, "caution");
eq("200 days, reposted", run({ datePosted: ago(200), reposted: true }).verdict, "ghost");
eq("listed for 3 years is not verified", run({ datePosted: null }, { official: Object.assign({}, listed, { postedAt: ago(1147) }) }).verdict, "ghost");
eq("listed for 100 days", run({ datePosted: null }, { official: Object.assign({}, listed, { postedAt: ago(100) }) }).verdict, "caution");
eq("listed, unnamed employer", ids(run({ company: "" }, { official: listed }), "scam"), []);
eq("refreshed date is caught", ids(run({ datePosted: ago(2) }, { official: Object.assign({}, listed, { postedAt: ago(120) }) }), "ghost").includes("date-refreshed"), true);
eq("30+ days is not a refreshed date", ids(run({ datePosted: null, postedText: "30+ days ago" }, { official: Object.assign({}, listed, { postedAt: ago(120) }) }), "ghost").includes("date-refreshed"), false);
eq("no vacancy statement", run({ description: LONG + " This posting is not for an existing vacancy." }).verdict, "ghost");
eq("vacancy statement", ids(run({ description: LONG + " This posting is for an existing vacancy." }), "ghost"), []);
eq("pipeline title", ids(run({ title: "Join our Talent Community" }), "ghost"), ["pipeline"]);
eq("manager of a talent community is a job", ids(run({ title: "Talent Community Manager" }), "ghost"), []);
eq("may not be available", run({ description: LONG + " This is a future opportunity that may not be immediately available." }).verdict, "ghost");
eq("pipeline text", ids(run({ description: LONG + " Join our talent community to hear about roles." }), "ghost"), ["pipeline"]);
for (const t of ["You are always looking to improve upon the status quo.", "We are committed to working with the broadest talent pool possible.", "Experience with talent pipeline management."]) eq("not pipeline: " + t, ids(run({ description: LONG + " " + t }), "ghost"), []);
eq("no pay alone is harmless", run({ description: LONG.replace(/Salary.*/, "") }).verdict, "plain");
eq("two reposts", ids(run({}, { history: { otherIds: 2, spanDays: 60 } }), "ghost"), ["seen-before"]);
eq("blocked", run({}, { blocked: true }).verdict, "blocked");

// Scams that must be caught
const scam = (t) => run({ description: LONG + " " + t });
for (const [name, t] of Object.entries({
  "pay-upfront": "You must pay a $50 registration fee before your first day.",
  "fake-check": "We will mail you a check to buy your home office equipment from our vendor.",
  "gift-crypto": "Top up your USDT wallet to unlock the next set.",
  "task-scam": "Get paid to like videos and complete daily tasks to earn commission.",
  "reshipping": "Receive packages at your home and reship them the same day.",
  "chat-app": "To apply, contact our hiring manager on Telegram.",
  "sensitive-id": "Please send your bank account details and a photo with your application.",
  "easy-money": "Earn $500 per day, no experience needed, work from home."
})) eq("scam " + name, ids(scam(t), "scam").includes(name), true);
eq("scam verdict", scam("You must pay a $50 registration fee. Contact us on WhatsApp.").verdict, "scam");
eq("scam beats official listing", RR.evaluate(job({ description: LONG + " Pay a $50 training fee to start." }), { official: listed }, NOW).verdict, "scam");
eq("new domain", run({}, { domains: [{ domain: "acme-careers.co", ageDays: 12 }] }).verdict, "scam");

// Percentages
function scamAt(ev) { return run({ description: LONG + " You must pay a $50 registration fee to start." }, ev).scam; }
const P = (o, ev) => run(o, ev);
eq("every job gets a percentage", P({ description: "", datePosted: null }).chance > 0, true);
const site15 = { company: { checked: true, domain: "acme.com", ageDays: 5500, sole: true } };
eq("fresh job, known employer", P({}, site15).verdict, "clear");
eq("card with known employer", P({ description: "", snippet: "Help our customers.", salary: "$25 an hour" }, site15).verdict, "clear");
eq("known employer lowers scam chance", P({}, site15).scam < P({}).scam, true);
eq("known employer never excuses a scam", scamAt(site15), scamAt({}));
eq("old job at a known employer is not cleared", P({ datePosted: ago(120) }, site15).verdict, "caution");
eq("label agrees with percentage", [5, 20, 40, 62, 80, 100, 150, 400].every((d) => { const r = P({ datePosted: ago(d) }); return (r.chance >= 35) === !["plain", "clear"].includes(r.verdict); }), true);
eq("exact date beats 30+", P({ datePosted: ago(62), postedText: "30+ days ago" }).signals.some((s) => s.title === "Open for 62 days"), true);
eq("reviews count as known", P({ reviews: 811, rating: 3.2 }).verdict, "clear");
eq("unidentified employer is a note, not a mark against", P({}, { company: { checked: true } }).chance, P({}).chance);
eq("scam text in a card extract", P({ description: "", snippet: "Pay a $50 registration fee to start." }).verdict, "scam");
eq("fresh official job is low risk", P({}, { official: listed }).chance < 20, true);
eq("scam text is high risk", scam("You must pay a $50 registration fee. Contact us on WhatsApp.").scam > 85, true);
eq("older means higher", P({ datePosted: ago(200) }).ghost > P({ datePosted: ago(70) }).ghost, true);
eq("combined is at least each part", (() => { const r = P({ datePosted: ago(200) }); return r.chance >= r.ghost && r.chance >= r.scam; })(), true);
eq("weak hints never accuse", run({ company: "", description: LONG + " Write to acme.jobs@gmail.com." }).verdict, "caution");
eq("model skips short text", RR.textModel("Clerk", "Short text."), null);
eq("model skips other languages", RR.textModel("Koch", "Wir suchen einen Koch mit Erfahrung in der gehobenen Gastronomie zur Verstaerkung unseres Teams. ".repeat(6)), null);

// Messages
const msg = (t) => RR.checkMessage(t, []);
eq("task scam text", msg("Hi, I'm Anna from Indeed. Your resume has been recommended by several online recruitment agencies. Work 60-90 minutes a day and earn $100 to $500 per day.").label, "Scam warning");
eq("rupee scam text", msg("Part time job! Earn Rs 5000 per day, only 30 minutes work. Pay Rs 500 registration fee to start.").label, "Scam warning");
eq("telegram offer", msg("We liked your profile. Please message our hiring manager on Telegram to start today.").tone !== "flat", true);
eq("honest recruiter message", msg("Hi Sam, thanks for applying to Acme. Are you free on Tuesday at 10am for a 30 minute call with the hiring manager?").label, "No known scam patterns");

// More boards
eq("workable link", RR.parseLink("https://apply.workable.com/huggingface/j/81B46579FE/apply"), { provider: "workable", token: "huggingface", id: "81B46579FE" });
eq("smartrecruiters link", RR.parseLink("https://jobs.smartrecruiters.com/BoschGroup/744000168800359-technician").id, "744000168800359");
eq("partial board never proves gone", RR.matchBoard(job(), B("smartrecruiters", [{ id: "2", title: "Chef" }]), { provider: "smartrecruiters", token: "acme", id: "1" }).status, "unknown");

// Honest postings that must not be flagged
for (const t of [
  "Acme will never ask you to pay a registration fee or send you a check.",
  "Beware of scams: we do not interview over Telegram or WhatsApp.",
  "Fraud notice: recruiters who ask you to buy gift cards are not Acme employees.",
  "You will build messaging features for WhatsApp Business and Signal processing pipelines.",
  "Experience with crypto wallets, bitcoin and stablecoin deposits is a plus.",
  "You will own product optimization and app performance.",
  "Benefits include equipment, training and paid security clearance processing.",
  "Employment is subject to a background check. We cover the cost.",
  "You will process bank account applications for our customers.",
  "Warehouse staff receive packages and inspect parcels at our Austin site.",
  "Earn up to $25 per hour plus tips."
]) eq("honest: " + t.slice(0, 50), ids(scam(t), "scam"), []);

log(pass + " passed, " + failed + " failed");
if (failed && isNode) process.exit(1);
globalThis.__unit = { failed, text: lines.join("\n") };
