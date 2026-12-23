# Research notes

Gathered 22 December 2026. "Read" means the source itself was opened. "Secondhand" means it came from search summaries or another site's account.

## How common are ghost jobs?

There is no official figure, and estimates depend on the definition.

| Source | Finding | Caution |
|---|---|---|
| [Greenhouse, 2024](https://www.greenhouse.com/blog/greenhouse-2024-state-of-job-hunting-report) (read) | 18 to 22% of jobs posted on its platform in any quarter | Its own customers only. It does not explain how it classifies them |
| [Clarify Capital, via Forbes, 2026](https://www.forbes.com/sites/rachelwells/2026/04/09/1-in-7-job-postings-are-ghost-jobs-new-study-reveals-here-are-3-steps-to-avoid-fake-job-ads/) (secondhand) | About 1 in 7 of 175,000+ US listings | Counts any posting open over 30 days, which includes slow but real hiring |
| [Congressional Research Service, 2025](https://www.congress.gov/crs-product/IF12977) (secondhand) | No official statistics exist | |
| [ZipRecruiter on BLS data, October 2026](https://www.ziprecruiter-research.org/economic-insights-research/october-2026-jolts) (read) | 7.7 million openings, hires rate flat at 3.4% | Openings and hires always differ. The gap is not a count of ghost jobs |

Claims of 40% or more circulate widely. Some confuse the share of *companies* that ever posted one with the share of *postings*.

**Our own sample.** `tools/calibrate.py` scored 1,563 live postings from 16 well-known employers' official boards. 37% had been up for 90 days or more and 9% for a year or more. These are mostly tech companies and not representative, and an old posting may be a standing need for many hires.

## Why companies do it

Surveys by resume companies (secondhand, so treat the percentages loosely) report: keeping a pool of candidates, looking like the company is growing, reassuring or pressuring staff, testing the market, and simply forgetting to take a filled job down. The last one is why RealRole says "likely ghost job" and not "fake".

## Job scams

- Reported US losses rose from $90M in 2020 to $286M in 2023, with $223M in the first half of 2024 alone ([FTC](https://www.ftc.gov/news-events/data-visualizations/data-spotlight/2024/12/paying-get-paid-gamified-job-scams-drive-record-losses), read).
- Paid-task scams went from 5.6% of job scam reports in 2023 to 38.8% in the first half of 2024 (same source).
- Warning signs used by the rules come from the [FTC's job scam advice](https://consumer.ftc.gov/articles/job-scams) (read): paying to get a job, checks to deposit, reshipping, and big money for little work.

## Law

From [JobShifu's tracker](https://jobshifu.com/blog/ghost-job-laws-tracker), updated 17 December 2026 (read, but not checked against official sites):

- **Ontario:** in force since 1 January 2026. Employers with 25 or more staff must say whether a public posting is for an existing vacancy. RealRole looks for that statement.
- **New York (S8877):** passed both houses, sent to the governor 8 December 2026, not yet signed or vetoed.
- **New Jersey (S2136/A1161):** in committee.
- **California (AB 1251):** ended without passing.

## Similar projects

[GhostCheck](https://github.com/HKbroTher/GhostCheck) checks LinkedIn jobs against company careers sites and covers more career sites than RealRole. [GhostGuard](https://github.com/skarazan/ghostguard) scores LinkedIn, Indeed and Glassdoor from page text. [Ghost Job Detector](https://github.com/tobiasverified/ghost-job-detector) covers LinkedIn and Workday using an invite-only server. Several more are on the Chrome Web Store. This comparison is based on their READMEs.

RealRole's emphasis: scams scored separately from ghost jobs, true posting dates from the employer's board, no site access at install, and "not enough to go on" as an honest answer.

## Scoring

Each percentage starts at a base rate and moves in log-odds with every finding.

- **Ghost:** base 20%, from Greenhouse's 18 to 22%. The weights are judgement. No labelled public dataset of ghost jobs was found, so this figure is **not measured**.
- **Scam:** base 5%, the share of fraudulent ads in the EMSCAD research data. Real rates differ by site. Rule weights are judgement. The wording model is measured below.

Wording alone can move the scam figure to about 39% at most, and without one strong sign the figure is capped at 45%.

### Employer check

The company name is matched to a website, and the domain registry says when that address was first registered. On 14 employers from a real Vancouver search, 12 were identified. An old address suggests an established business, but scammers can copy a real company's name, so this only lowers the scam figure slightly and is ignored when there is a strong scam sign.

### Scam wording model, measured

Logistic regression on words and word pairs, trained on [EMSCAD](https://huggingface.co/datasets/victor/real-or-fake-fake-jobposting-prediction) (public domain, 17,880 ads, 866 fraudulent) plus 5,781 live postings from 62 employers. Near-copies are grouped so that no scam appears in both training and test.

Test split: 272 scam ads in 84 groups, and 5,719 honest ads.

| Shown risk | Scam groups caught | Scam ads caught | Honest EMSCAD ads flagged | Live honest postings flagged |
|---|---|---|---|---|
| 10% or more | 58% | 37% | 4.2% | 0.04% |
| 20% or more ("some concerns") | 47% | 30% | 1.1% | 0.04% |
| 30% or more | 39% | 18% | 0.5% | 0.04% |

What this means:

- It misses about half of unseen scam groups, so no warning is not a clean bill of health.
- Papers report 97% or more on EMSCAD. We suspect near-copies across random splits explain part of that.
- EMSCAD ads date from about 2012 to 2014 and contain almost none of today's task, crypto or chat-app scams. The written rules cover those. They are tested on examples we wrote ourselves, not on an independent collection.
- When the model showed 25 to 50% risk, 63% of those test ads were scams, so it tends to understate there.
- The model learned partly from job type. Clerical and work-from-home ads start slightly higher than engineering ones, which is why wording alone cannot trigger a warning.
- After the first test run, one guard was added (skip text with under 40 distinct words). It was chosen because of a unit test, not the test split. The table shows the shipped version.
