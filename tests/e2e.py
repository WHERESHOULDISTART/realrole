#!/usr/bin/env python3
"""End-to-end test: loads the extension in headless Chrome with a throwaway profile.

Needs only Python 3 and Chrome (macOS or Linux). Job sites are never contacted: their pages are
served from fixtures through request interception. Only the "live" part uses the
network: it calls the public Greenhouse, Lever and Ashby APIs and rdap.org.

    python3 tests/e2e.py                 all parts, side by side
    python3 tests/e2e.py unit popup      just these parts
"""
import base64, json, os, select, shutil, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get("CHROME") or next((p for p in [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", shutil.which("google-chrome") or "",
    shutil.which("chromium") or ""] if p and os.path.exists(p)), None)
SHOTS = os.environ.get("SHOTS")


class Browser:
    """Chrome DevTools Protocol over a pipe, which is what permits Extensions.loadUnpacked."""

    def __init__(self, profile):
        r_in, self.w = os.pipe(); self.r, w_out = os.pipe()
        def fds():
            a, b = os.dup(r_in), os.dup(w_out)
            os.dup2(a, 3); os.dup2(b, 4)
        self.p = subprocess.Popen([CHROME, "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
            "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--window-size=1100,900", "about:blank"],
            preexec_fn=fds, close_fds=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(r_in); os.close(w_out)
        self.n, self.buf, self.pages = 0, b"", {}

    def read(self, timeout):
        while b"\0" not in self.buf:
            if not select.select([self.r], [], [], timeout)[0]: return None
            chunk = os.read(self.r, 1 << 20)
            if not chunk: raise RuntimeError("Chrome exited")
            self.buf += chunk
        raw, self.buf = self.buf.split(b"\0", 1)
        msg = json.loads(raw)
        if msg.get("method") == "Fetch.requestPaused": self.fulfil(msg)
        return msg

    def send(self, method, params=None, session=None):
        self.n += 1
        m = {"id": self.n, "method": method, "params": params or {}}
        if session: m["sessionId"] = session
        os.write(self.w, json.dumps(m).encode() + b"\0")
        return self.n

    def call(self, method, params=None, session=None, timeout=40):
        want, end = self.send(method, params, session), time.time() + timeout
        while time.time() < end:
            m = self.read(max(0.1, end - time.time()))
            if m and m.get("id") == want:
                if "error" in m: raise RuntimeError(method + ": " + json.dumps(m["error"]))
                return m["result"]
        raise RuntimeError(method + " timed out")

    def fulfil(self, m):
        url = m["params"]["request"]["url"]
        html = next((h for u, h in self.pages.items() if url.startswith(u)), "")
        self.send("Fetch.fulfillRequest", {"requestId": m["params"]["requestId"], "responseCode": 200 if html else 404,
            "responseHeaders": [{"name": "content-type", "value": "text/html; charset=utf-8"}],
            "body": base64.b64encode(html.encode()).decode()}, m.get("sessionId"))

    def open(self, url, html=None):
        t = self.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        s = self.call("Target.attachToTarget", {"targetId": t, "flatten": True})["sessionId"]
        if html is not None:
            self.pages[url] = html
            self.call("Fetch.enable", {"patterns": [{"urlPattern": "*"}]}, s)
        self.call("Page.enable", {}, s)
        if url == "about:blank": return t, s
        self.call("Page.navigate", {"url": url}, s)
        self.wait(s, "document.readyState === 'complete' && location.href !== 'about:blank'")
        return t, s

    def js(self, s, code):
        r = self.call("Runtime.evaluate", {"expression": code, "awaitPromise": True, "returnByValue": True}, s)
        if "exceptionDetails" in r: raise RuntimeError(json.dumps(r["exceptionDetails"])[:600])
        return r["result"].get("value")

    def wait(self, s, cond, secs=25):
        end = time.time() + secs
        while time.time() < end:
            if self.js(s, "Boolean(" + cond + ")"): return True
            time.sleep(0.15)
        return False

    def shot(self, s, name, w, h, dark=False):
        if not SHOTS: return
        os.makedirs(SHOTS, exist_ok=True)
        self.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 2, "mobile": False}, s)
        self.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "dark" if dark else "light"}]}, s)
        data = self.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True}, s)["data"]
        with open(os.path.join(SHOTS, name + ".png"), "wb") as f: f.write(base64.b64decode(data))


results = []
def check(name, ok, info=""):
    results.append(bool(ok)); print(("ok    " if ok else "FAIL  ") + name + ("" if ok else "  " + str(info)[:900]), flush=True)

DESC = "<p>" + "You will build and run the billing services our customers rely on every day. " * 10 + "</p>"

def indeed_page():
    cards = [("a1", "Backend Engineer", "Acme", "Austin, TX", "Posted 3 days ago"),
             ("a2", "Join our Talent Community", "Globex", "Remote", "Posted 30+ days ago"),
             ("a3", "Data Analyst", "Initech", "Austin, TX", "Posted 7 months ago"),
             ("a4", "Payroll Clerk", "Blocked Co", "Austin, TX", "Posted 1 day ago")]
    li = "".join(f'<li><div class="job_seen_beacon"><h2 class="jobTitle"><a data-jk="{i}" href="#">{t}</a></h2><span data-testid="company-name">{c}</span><div data-testid="text-location">{l}</div><span>{a}</span></div></li>' for i, t, c, l, a in cards)
    return f'<!doctype html><title>Jobs</title><main><ul id="list">{li}</ul><h2 data-testid="jobsearch-JobInfoHeader-title">Backend Engineer - job post</h2><div data-testid="inlineHeader-companyName">Acme</div><div id="jobDescriptionText">{DESC}<p>To apply, message our manager on Telegram. You must pay a $40 training fee.</p></div></main>'

def indeed_new_page(view):
    """Indeed's December 2026 layout: no dates on cards, exact ones in a script."""
    now = int(time.time() * 1000); day = 86400000
    rows = [("n1", "User Support Technician", "TransCold Distribution Ltd.", 62, 0, 0), ("n2", "Systems Specialist", "T&T Supermarket", 9, 3.4, 504), ("n3", "Help Desk {Tier 1}", "Quiet Local Shop", 12, 0, 0)]
    pane = f'<div data-testid="desktop-job-header"><div data-testid="company-info-title-row"><h5 data-testid="vj-job-title">User Support Technician</h5></div><div data-testid="company-info-metadata"><div><div><a href="/cmp/x">TransCold Distribution Ltd.</a></div><div>Surrey, BC V3V 4G8</div></div></div><p>$70,000 a year</p></div><div><h4 data-testid="vj-job-description-heading">Full job description</h4><div>{DESC}</div></div>'
    if view: return '<!doctype html><title>x</title><script>window.x={"hiringInsightsModel":{"age":"30+ days ago","n":1}}</script><main>' + pane + "</main>"
    cards = "".join(f'<div class="job_seen_beacon"><h2><a data-jk="{i}" href="/pagead/clk?x">{t}</a></h2><span data-testid="company-name">{c.replace("&", "&amp;")}</span><div data-testid="text-location">Vancouver, BC</div></div>' for i, t, c, *_ in rows + [("n1b",) + rows[0][1:]])
    data = {"metaData": {"mosaicProviderJobCardsModel": {"results": [{"jobkey": i, "createDate": now - d * day, "pubDate": now - d * day + 5, "companyRating": r, "companyReviewCount": n, "snippet": "<li>Braces } and \"quotes\" here</li>", "salarySnippet": {"text": "$30 an hour"}, "organicApplyStartCount": 40} for i, t, c, d, r, n in rows]}}}
    return '<!doctype html><title>x</title><script id="mosaic-data">window.mosaic={providerData:{}};window.mosaic.providerData["mosaic-provider-jobcards"]=' + json.dumps(data).replace("</", "<\\/") + ";var more={};</script><main>" + cards + pane + "</main>"

def linkedin_page():
    # Mirrors the class-less layout LinkedIn served in December 2026.
    def card(i, t, c, l, a): return f'<div componentkey="job-card-component-ref-{i}"><div role="button"><p><span>{t} (Verified job)</span><span>{t}</span></p><p>{c}</p><p>{l}</p><p><span>{a}</span></p></div><button aria-label="Dismiss {t} job">x</button></div>'
    return f'''<!doctype html><title>Jobs</title><main><div>{card("4492109915","Software Engineer, Tools","Apple","Vancouver, BC","Posted 1 month ago")}{card("4490181562","Ops Lead","Umbrella","Remote","Posted 8 months ago")}</div>
<div id="pane"><div><div><a href="https://www.linkedin.com/company/apple/life/" aria-label="Company, Apple."><p>Apple</p></a></div><p><a href="https://www.linkedin.com/jobs/view/4492109915/?trackingId=x">Software Engineer, Tools</a></p><p>Vancouver, BC · Reposted 1 month ago · Over 100 people clicked apply</p>
<a aria-label="Apply on company website" href="https://www.linkedin.com/safety/go/?url=https%3A%2F%2Fjobs%2Eapple%2Ecom%2Fdetails%2F1">Apply</a></div><div><h2>About the job</h2><div><span data-testid="expandable-text-box">{DESC}</span></div></div></div></main>'''


# Trimmed copies of the markup each site served in December 2026.
SITE_PAGES = {
    "glassdoor": ("https://www.glassdoor.ca/Job/jobs.htm", '<li data-test="jobListing" data-jobid="ID"><div class="EmployerProfile_employerNameContainer__x"><span class="EmployerProfile_compactEmployerName__x">Hooli</span><span>4.1</span></div><a data-test="job-title" href="#">Data Analyst</a><div data-test="emp-location">Austin, TX</div><div data-test="job-age">AGE</div></li>', ("Data Analyst", "Hooli")),
    "ziprecruiter": ("https://www.ziprecruiter.com/jobs-search?search=x", '<article data-testid="job-card-ID"><div><a href="/co/Hooli/Jobs"><p>Hooli</p></a></div><h2 data-testid="serp-job-card-title" aria-label="Data Analyst"><button>Data Analyst</button></h2><a href="/jobs-search?location=Austin%2CTX">Austin, TX</a><p>AGE</p></article>', ("Data Analyst", "Hooli")),
    "dice": ("https://www.dice.com/jobs?q=x", '<div data-id="ID" data-job-guid="ID" data-testid="job-card" role="article"><img alt="Hooli"><a data-testid="job-search-job-detail-link" href="/job-detail/ID">Data Analyst</a><p data-testid="job-card-company-name">Hooli</p><p>Austin, Texas • AGE</p></div>', ("Data Analyst", "Hooli")),
    "simplyhired": ("https://www.simplyhired.com/search?q=x", '<div data-jobkey="ID" data-testid="searchSerpJob"><h2 data-testid="searchSerpJobTitle"><a href="/job/ID">Data Analyst</a></h2><p><span data-testid="companyName">Hooli</span> — <span data-testid="searchSerpJobLocation">Austin, TX</span></p><p>AGE</p></div>', ("Data Analyst", "Hooli")),
    "naukri": ("https://www.naukri.com/data-analyst-jobs", '<div class="srp-jobtuple-wrapper" data-job-id="ID"><h2><a class="title " href="https://www.naukri.com/job-listings-ID">Data Analyst</a></h2><a class=" comp-name mw-25">Hooli</a><span class="locWdth">Hybrid - Chennai</span><div>AGE</div></div>', ("Data Analyst", "Hooli")),
}


def popup_for(b, ext, url, html=None):
    """The popup reads the active tab, so point its tab query at the page under test."""
    t, s = b.open(url, html)
    pt, ps = b.open("about:blank")
    b.call("Page.addScriptToEvaluateOnNewDocument", {"source": "const _q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async () => (await _q({})).filter((t) => (t.url || '').startsWith(" + json.dumps(url) + "));"}, ps)
    b.call("Page.navigate", {"url": f"chrome-extension://{ext}/pages/popup.html"}, ps)
    b.wait(ps, "location.protocol === 'chrome-extension:' && document.readyState === 'complete'")
    b.wait(ps, "!document.getElementById('result').hidden || !/^Checking/.test(document.getElementById('status').textContent)")
    return s, ps


PARTS = ["unit", "popup", "filter", "sites", "live"]


def run(part):
    tmp = tempfile.mkdtemp(prefix="realrole-test-")
    ext_dir = os.path.join(tmp, "ext")
    shutil.copytree(os.path.join(ROOT, "extension"), ext_dir, ignore=shutil.ignore_patterns("._*"))
    mpath = os.path.join(ext_dir, "manifest.json")
    man = json.load(open(mpath))
    # Permission prompts cannot be answered headlessly, so the test copy starts with site access.
    man["host_permissions"] = man.pop("optional_host_permissions") + ["https://boards.greenhouse.io/*", "https://jobs.example.com/*"]
    man["permissions"].append("tabs")
    json.dump(man, open(mpath, "w"))
    b = Browser(os.path.join(tmp, "profile"))
    try:
        ext = b.call("Extensions.loadUnpacked", {"path": ext_dir})["id"]
        time.sleep(0.5)
        ot, o = b.open(f"chrome-extension://{ext}/pages/options.html")
        check("extension loads and settings page renders", b.wait(o, "document.querySelector('[name=mode][value=label]').checked"))
        send = lambda m: b.js(o, "chrome.runtime.sendMessage(" + json.dumps(m) + ")")
        if part == "unit":
            for f in ("text", "sites", "boards", "model", "rules"): b.js(o, open(os.path.join(ROOT, "extension/src", f + ".js")).read())
            b.js(o, "(() => {" + open(os.path.join(ROOT, "tests/unit.js")).read() + "})()")
            u = b.js(o, "__unit"); check("unit tests: " + u["text"].splitlines()[-1], u["failed"] == 0, u["text"])
            b.shot(o, "options", 900, 1500)

        if part == "popup":
            # Scam posting, read through the popup from JSON-LD
            ld = {"@context": "https://schema.org", "@type": "JobPosting", "title": "Data Entry Clerk <img src=x onerror=alert(1)>", "datePosted": time.strftime("%Y-%m-%d"),
                  "hiringOrganization": {"name": "Bright Path Ltd"}, "jobLocation": {"address": {"addressLocality": "Austin", "addressRegion": "TX"}},
                  "description": DESC + "<p>Earn $450 per day, no experience needed.</p><p>We will mail you a check to buy equipment from our vendor.</p><p>Contact hr.brightpath@gmail.com</p>"}
            html = '<!doctype html><title>x</title><script type="application/ld+json">' + json.dumps(ld).replace("</", "<\\/") + "</script><main><h1>Data Entry Clerk</h1></main>"
            send({"type": "saveSettings", "patch": {"network": False}})
            _, p = popup_for(b, ext, "https://jobs.example.com/scam", html)
            check("popup flags a scam", b.js(p, "document.getElementById('verdict').textContent") == "Scam warning", b.js(p, "document.body.innerText"))
            check("page HTML is shown as text, not run", b.js(p, "document.querySelectorAll('img').length") == 0)
            check("popup shows a percentage", "chance this is a false or scam job" in b.js(p, "document.getElementById('chance').textContent"))
            b.shot(p, "popup-scam", 390, 1000)
            b.js(p, "(() => { const t = document.getElementById('track'); t.value = 'ghosted'; t.dispatchEvent(new Event('change')); document.getElementById('block').click(); })()")
            time.sleep(0.6)
            st = b.js(o, "chrome.storage.local.get(null)")
            check("tracking is saved", [t["status"] for t in st["tracked"].values()] == ["ghosted"], st)
            check("blocking is saved", st["settings"]["blocked"] == ["Bright Path Ltd"], st["settings"])

            _, p = popup_for(b, ext, "https://jobs.example.com/blog", "<!doctype html><title>x</title><main><h1>My holiday</h1><p>Sun and sea.</p></main>")
            b.js(p, "(() => { document.getElementById('message').open = true; document.getElementById('msg').value = 'Your resume was recommended by several online recruitment agencies. Earn $300 per day for 60 minutes of work. Contact me on WhatsApp.'; document.getElementById('checkMsg').click(); })()")
            check("pasted message is checked", b.wait(p, "/Scam warning/.test(document.getElementById('msgOut').innerText)", 5), b.js(p, "document.getElementById('msgOut').innerText"))
            b.shot(p, "popup-message", 390, 700)
            check("a normal page is not judged", "doesn't look like" in b.js(p, "document.getElementById('status').textContent"))

        if part == "filter":
            # Results filter on Indeed
            send({"type": "saveSettings", "patch": {"sites": {"indeed": True, "linkedin": True}, "blocked": ["Blocked Co"], "mode": "hide", "network": False}})
            _, s = b.open("https://www.indeed.com/jobs?q=x&vjk=a1", indeed_page())
            check("Indeed: suspicious cards hidden", b.wait(s, "document.querySelectorAll('[data-realrole-hidden=\"1\"]').length === 3", 8), b.js(s, "document.querySelector('ul').innerText"))
            vis = "[...document.querySelectorAll('.job_seen_beacon')].map((e) => getComputedStyle(e).display !== 'none')"
            check("Indeed: open posting's scam text hides its card", b.js(s, vis) == [False, False, True, False], b.js(s, vis))
            b.js(s, "document.querySelector('body > button').click()")
            check("Indeed: Show brings them back", all(b.js(s, vis)), b.js(s, vis))
            b.shot(s, "indeed-filter", 800, 700)
            b.js(s, "document.getElementById('list').insertAdjacentHTML('beforeend', '<li><div class=\"job_seen_beacon\"><h2><a data-jk=\"a9\">Clerk</a></h2><span data-testid=\"company-name\">Blocked Co</span></div></li>')")
            check("Indeed: jobs loaded later are filtered too", b.wait(s, "document.querySelector('[data-jk=a9]').closest('.job_seen_beacon').dataset.realroleHidden === '1'", 6))
            n1 = b.js(s, "document.querySelectorAll('.realrole-tag').length"); time.sleep(1.5)
            check("filter does not loop or duplicate labels", n1 == b.js(s, "document.querySelectorAll('.realrole-tag').length") <= 5)

            # LinkedIn's newer layout
            send({"type": "saveSettings", "patch": {"mode": "label"}})
            url = "https://www.linkedin.com/jobs/search-results/?currentJobId=4492109915"
            s, p = popup_for(b, ext, url, linkedin_page())
            t = b.js(p, "document.body.innerText")
            check("LinkedIn: popup reads title, company and place", "Software Engineer, Tools" in t and "Apple · Vancouver, BC" in t, t)
            check("LinkedIn: repost is noticed", "Marked as reposted" in t, t)
            check("LinkedIn: old card is labelled", b.wait(s, "document.querySelector('[componentkey$=\"4490181562\"] .realrole-tag')", 6))

        if part == "sites":
            send({"type": "saveSettings", "patch": {"network": False, "mode": "label", "sites": {k: True for k in SITE_PAGES}}})
            s, p = popup_for(b, ext, "https://ca.indeed.com/jobs?q=it", indeed_new_page(False))
            t = b.js(p, "document.body.innerText")
            check("Indeed new layout: open job is read", all(x in t for x in ("User Support Technician", "TransCold Distribution Ltd. · Surrey", "Open for 62 days", "$70,000 a year")), t)
            b.js(p, "document.getElementById('checkAll').click()"); b.wait(p, "document.querySelectorAll('#pageList li').length", 6)
            t = b.js(p, "document.getElementById('page').innerText")
            check("Indeed new layout: repeats merged, dates and reviews used", all(x in t for x in ("Check all 3 jobs", "Apply (1)", "Posted 9 days ago", "Reviewed by 504 people")), t)
            b.shot(p, "popup-page", 390, 1150)
            check("Indeed new layout: every job has a percentage", b.js(p, "[...document.querySelectorAll('#pageList .points')].every((e) => /^\\d+%$/.test(e.textContent))"), t)
            check("Indeed new layout: links go to the job, not an advert", b.js(p, "document.querySelector('#pageList a').href").startswith("https://ca.indeed.com/viewjob?jk="))
            _, p = popup_for(b, ext, "https://ca.indeed.com/viewjob?jk=n1", indeed_new_page(True))
            t = b.js(p, "document.body.innerText")
            check("Indeed new layout: job page remembers the exact date", "Open for 62 days" in t and "Shows pay" in t, t)
            for name, (url, card, want) in SITE_PAGES.items():
                s, p = popup_for(b, ext, url, "<!doctype html><title>x</title><main>" + card.replace("AGE", "1 day ago").replace("ID", "1001") + card.replace("AGE", "8 months ago").replace("ID", "1002").replace(">Data Analyst<", ">Data Analyst II<").replace('"Data Analyst"', '"Data Analyst II"') + "</main>")
                got = b.js(p, "document.getElementById('checkAll').textContent")
                check(name + ": popup finds both jobs", got == "Check all 2 jobs on this page", b.js(p, "document.body.innerText"))
                b.js(p, "document.getElementById('checkAll').click()")
                ok = b.wait(p, "document.querySelectorAll('#pageList li').length === 2", 6)
                t = b.js(p, "document.getElementById('pageList').innerText")
                check(name + ": page check reads title and company", ok and want[0] in t and want[1] in t, t)
                check(name + ": filter labels the old job", b.wait(s, "document.querySelectorAll('.realrole-tag').length === 1", 6))

        if part == "live":
            send({"type": "saveSettings", "patch": {"network": True, "sites": {}}})
            for f in ("text", "boards"): b.js(o, open(os.path.join(ROOT, "extension/src", f + ".js")).read())
            code = """fetch("https://boards-api.greenhouse.io/v1/boards/stripe/jobs").then((r) => r.json()).then((d) => d.jobs.map((j) => ({ id: String(j.id), title: j.title, loc: j.location.name, at: j.first_published })))"""
            jobs = b.js(o, code); j = min(jobs, key=lambda x: x["at"] or "9999")
            base = {"site": "linkedin", "url": "https://www.linkedin.com/jobs/view/1", "company": "Stripe", "description": "", "postedText": "2 days ago", "links": []}
            an = lambda **k: send({"type": "analyze", "job": dict(base, **k)})["value"]
            r = an(id="1", title=j["title"], location=j["loc"], links=["https://boards.greenhouse.io/stripe/jobs/" + j["id"]])
            got = [x["id"] for x in r["signals"]]
            check("live: real job found on official board, true age used", r["official"]["status"] == "listed" and "date-refreshed" in got, r)
            r = an(id="2", title=j["title"], location=j["loc"])
            check("live: board found from company name alone", r["official"]["status"] == "listed", r)
            r = an(id="3", title="Software Engineer", location="", links=["https://boards.greenhouse.io/stripe/jobs/1"])
            check("live: removed job is reported closed", r["verdict"] == "closed", r)
            r = an(id="4", title="Astronaut", location="Moon", company="Zzqx Nonexistent Employer")
            got = b.js(o, """Promise.all([["workable", "huggingface"], ["recruitee", "bunq"], ["smartrecruiters", "BoschGroup"]].map(async ([p, t]) => { const q = await fetch(RR.PROVIDERS[p].api(t, "engineer")); if (q.status === 429) return [p, "rate limited"]; const l = RR.PROVIDERS[p].list(await q.json()); return [p, l.length, Boolean(l[0].id && l[0].title && l[0].company && l[0].url), RR.daysSince(l[0].postedAt, Date.now()) !== null]; }))""")
            for x in got:
                if x[1] == "rate limited": print("skip  live: " + x[0] + " asked us to slow down, not checked this time")
                else: check("live: " + x[0] + " board is read", x[1] and x[2] and x[3], x)
            res = send({"type": "checkCards", "cards": [dict(base, id="7", title=j["title"], location=j["loc"]), dict(base, id="8", title="Astronaut", location="Moon", company="Zzqx Nonexistent Employer")]})["value"]
            check("live: page check confirms one job and not the other", bool(res[0]["official"]) and not res[1]["official"], res)
            names = ["TransCold Distribution Ltd.", "Body Energy Club", "Atlas Alarms Ltd.", "JOTO Imaging Supplies", "The Health Employers Association of BC", "Thales", "Uniway Computers", "BFG Enterprise Services", "Zen Educate", "Bee-Clean Building Maintenance", "Foundever", "KAN Recruitment", "Encorp Pacific Canada", "Happy Planet Foods"]
            ages = [62, 9, 9, 124, 9, 5, 104, 33, 12, 50, 6, 14, 26, 8]
            res = send({"type": "checkCards", "cards": [{"site": "indeed", "id": "e%d" % i, "title": "Support Technician", "company": n, "location": "Vancouver, BC", "postedText": "%d days ago" % a} for i, (n, a) in enumerate(zip(names, ages))]})["value"]
            for x in res: print("        %-40s %-8s %3d%%  %s" % (x["company"], x["verdict"], x["chance"], " / ".join(x["why"])))
            found = sum("web address" in " ".join(x["why"]) for x in res)
            check("live: most small Vancouver employers are identified", found >= 9, found)
            check("live: they do not all get the same answer", len({x["verdict"] for x in res}) >= 2 and len({x["chance"] for x in res}) >= 4)
            check("live: unknown employer is not accused", r["verdict"] in ("clear", "plain"), r)
            r = an(id="5", title="Clerk", location="", company="Zzqx Nonexistent Employer", description="Write to jobs@mail.stripe.com. " + "Real work. " * 60)
            check("live: old contact domain raises nothing", not any("domain" in x["id"] for x in r["signals"]), r)
            _, p = popup_for(b, ext, "https://boards.greenhouse.io/stripe/jobs/" + j["id"], '<!doctype html><title>x</title><main><h1>' + j["title"] + "</h1>" + DESC + "</main>")
            b.shot(p, "popup-official", 390, 900); b.shot(p, "popup-official-dark", 390, 900, True)
            t = b.js(p, "document.body.innerText")
            check("live: employer name comes from the board", "Stripe" in t, t)
            check("live: a job open for years is not shown as fine", "Confirmed by the employer" not in t, t)
            check("live: popup shows the official posting link", "Official posting" in b.js(p, "document.getElementById('links').innerText"), b.js(p, "document.body.innerText"))
    finally:
        b.p.terminate(); b.p.wait(10); shutil.rmtree(tmp, ignore_errors=True)
    print(f"{part}: {sum(results)}/{len(results)} checks passed")
    return all(results)


def main():
    parts = [a for a in sys.argv[1:] if a in PARTS] or PARTS
    if len(parts) == 1: sys.exit(0 if run(parts[0]) else 1)
    # Each part has its own Chrome and profile, so they cannot affect each other.
    procs = [subprocess.Popen([sys.executable, os.path.abspath(__file__), p], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for p in parts]
    codes = []
    for q in procs: print(q.communicate()[0]); codes.append(q.returncode)
    sys.exit(max(codes))


if __name__ == "__main__": main()
