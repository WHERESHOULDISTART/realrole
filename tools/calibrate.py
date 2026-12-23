#!/usr/bin/env python3
"""Scores real postings from known employers' own boards and reports what gets flagged.

Every one comes from an official board, so scam flags here are false alarms.
Ghost flags are not: old postings on official boards are the thing we look for.
"""
import collections, concurrent.futures, html, json, os, re, runpy, shutil, subprocess, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOARDS = [("greenhouse", b) for b in ("stripe", "airbnb", "gitlab", "cloudflare", "figma", "coinbase", "databricks", "reddit", "instacart", "discord")] + \
         [("lever", b) for b in ("palantir", "spotify")] + [("ashby", b) for b in ("ramp", "notion", "openai", "linear")]
URL = {"greenhouse": "https://boards-api.greenhouse.io/v1/boards/%s/jobs?content=true", "lever": "https://api.lever.co/v0/postings/%s?mode=json", "ashby": "https://api.ashbyhq.com/posting-api/job-board/%s"}

def text(h):
    h = html.unescape(h or "")
    return html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"<(?:br|/p|/li|/div|/h\d)[^>]*>", "\n", h)))

def load(item):
    kind, board = item
    try:
        d = json.loads(subprocess.run(["curl", "-sfLm", "40", URL[kind] % board], capture_output=True, check=True).stdout)
    except Exception as e: return board, [], str(e)
    if kind == "greenhouse": jobs = [(j["title"], j["location"]["name"], j.get("first_published"), text(j.get("content"))) for j in d["jobs"]]
    elif kind == "lever": jobs = [(j["text"], j["categories"].get("location", ""), j["createdAt"], j["descriptionPlain"] + "\n" + "\n".join(text(l["content"]) for l in j["lists"]) + "\n" + j.get("additionalPlain", "")) for j in d]
    else: jobs = [(j["title"], j["location"], j["publishedAt"], j["descriptionPlain"]) for j in d["jobs"]]
    step = max(1, len(jobs) // 120)  # an even sample, so large boards do not dominate
    return board, jobs[::step][:120], None

def main():
    with concurrent.futures.ThreadPoolExecutor(8) as ex: loaded = list(ex.map(load, BOARDS))
    jobs = []
    for board, js, err in loaded:
        if err: print("skipped", board, err)
        jobs += [{"site": "other", "company": board, "title": t, "location": l, "at": a, "description": x[:30000]} for t, l, a, x in js]
    e2e = runpy.run_path(os.path.join(ROOT, "tests/e2e.py"), run_name="lib")
    tmp = tempfile.mkdtemp(prefix="realrole-cal-")
    b = e2e["Browser"](tmp)
    try:
        t, s = b.open("data:text/html,<p>x")
        for f in ("text", "boards", "model", "rules"): b.js(s, open(os.path.join(ROOT, "extension/src", f + ".js")).read())
        rows = []
        for i in range(0, len(jobs), 100):
            rows += b.js(s, json.dumps(jobs[i:i + 100]) + """.map((j) => { const r = RR.evaluate(j, { official: { status: "listed", via: "link", provider: "x", postedAt: j.at } }, Date.now());
              return { c: j.company, t: j.title, v: r.verdict, s: r.signals.filter((x) => x.points > 0).map((x) => [x.axis, x.id, x.detail]) }; })""")
    finally:
        b.p.terminate(); b.p.wait(10); shutil.rmtree(tmp, ignore_errors=True)
    print(len(rows), "real postings:", dict(collections.Counter(r["v"] for r in rows)))
    print("signals:", dict(collections.Counter(x[1] for r in rows for x in r["s"]).most_common()))
    flagged = [r for r in rows if any(x[0] == "scam" for x in r["s"])]
    print(f"false scam flags: {len(flagged)} ({100 * len(flagged) / max(1, len(rows)):.2f}%), full scam warnings: {sum(r['v'] == 'scam' for r in rows)}")
    seen = set()
    for r in flagged:
        for x in r["s"]:
            if x[0] == "scam" and (r["c"], x[1]) not in seen: seen.add((r["c"], x[1])); print(" ", r["c"], "|", r["t"], "|", x[1], "|", x[2][:230])
    seen = set()
    for r in rows:
        for x in r["s"]:
            if x[1] in ("pipeline", "no-vacancy") and x[2] not in seen and len(seen) < 25: seen.add(x[2]); print("  " + x[1] + ":", r["c"], "|", r["t"], "|", x[2][:200])

if __name__ == "__main__": main()
