# RealRole

A free browser extension that estimates the chance a job posting is false or a scam, and shows you why.

**[Download RealRole](https://github.com/WHERESHOULDISTART/realrole/releases/latest/download/realrole.zip)**

## Install (Chrome, Edge, Brave, Opera, Vivaldi, Arc)

1. Download the ZIP above and unzip it. Keep the folder, because the browser runs the extension from it.
2. Open `chrome://extensions` (in Edge, `edge://extensions`).
3. Switch on **Developer mode**.
4. Click **Load unpacked** and pick the unzipped `realrole` folder.
5. Pin RealRole from the puzzle-piece menu.

There is no account and nothing to build. To update, replace the folder's contents and press the reload arrow.

**Firefox (experimental, not yet tested):** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `manifest.json`. Firefox removes it when you quit, until a signed version exists. **Safari** is not supported.

## Use it

- **One job:** open a posting on any job site and click the icon. You get a percentage, a verdict and the evidence.
- **A page of results:** click **Check all jobs on this page**. Every job gets a percentage and its reasons, sorted into **Apply**, **Check first** and **Skip**.
- **A message:** paste a text, email or WhatsApp message to check it for scam patterns.
- **Automatic filter:** in Settings, label, fade or hide flagged jobs as you browse. Off by default.

| | Check one job | Check whole page and filter |
|---|---|---|
| LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, SimplyHired, Naukri | Yes | Yes |
| Company career pages and other job sites | Usually | No |

**LinkedIn:** its rules [do not allow extensions](https://www.linkedin.com/help/linkedin/answer/a1341387) that change its pages or copy data from them, and it may restrict accounts. Decide for yourself before using RealRole there.

## How the percentage works

It starts from how common the problem is, then moves the odds with each piece of evidence.

- **False (ghost) job:** starts at 20%. Moved by the posting's true age on the employer's own board, refreshed dates, reposts, "no current vacancy" or talent-pool wording, and whether the job is still listed.
- **Scam:** starts at 5%. Moved by requests for money, checks, crypto or ID, chat-app hiring, pay that is too good, personal email addresses, newly registered domains, and wording that resembles known scam ads. An established company website or many employer reviews lower it a little, but never when there is a strong scam sign.

A scam warning needs at least one strong sign. Weak hints alone never trigger it. An official listing never lowers the scam figure, because scammers copy real jobs.

The employer check looks up the company's website and how old its web address is. Small local businesses are sometimes not found, which does not count against them.

Official boards checked: Greenhouse, Lever, Ashby, Workable, Recruitee, SmartRecruiters.

## How accurate is it?

**It cannot be certain.** Only the employer knows whether it will hire.

- **Honest postings:** 0 of 1,563 live postings from 16 known employers were flagged as scams.
- **Scam wording:** tested on scam groups the model had never seen, it raised a concern on 47% of them, and on about 1% of honest ads from the same period. So it **misses many scams**. No warning does not mean safe.
- **Ghost jobs:** no public list of confirmed ghost jobs was found, so that percentage is reasoned, not measured.

Details are in [docs/RESEARCH.md](docs/RESEARCH.md).

## Limits

- Checking a whole page uses only what the results page contains: date, pay, reviews and a short extract. The full ad is read when you open the job.
- Workday and many smaller job systems have no official lookup yet.
- Scam checks read English only.
- Job sites change their pages, which can break reading until it is fixed.

## Privacy

No account, server or analytics. See [PRIVACY.md](PRIVACY.md).

## Help improve it

Wrong verdict? [Open an issue](https://github.com/WHERESHOULDISTART/realrole/issues) with the text from **Copy report**. Ideas are in [docs/ROADMAP.md](docs/ROADMAP.md).

```bash
node tests/unit.js         # scoring rules
python3 tests/e2e.py       # whole extension in headless Chrome
python3 tools/calibrate.py # false alarms on live postings
```

MIT licensed. Not affiliated with any job site.
