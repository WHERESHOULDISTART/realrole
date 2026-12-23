// Sites the automatic filter can run on. Must match optional_host_permissions.
(function (root) {
  const RR = (root.RR = root.RR || {});
  RR.SITES = {
    "linkedin": [
      "https://*.linkedin.com/*"
    ],
    "indeed": [
      "https://*.indeed.com/*"
    ],
    "glassdoor": [
      "https://*.glassdoor.com/*",
      "https://*.glassdoor.ca/*",
      "https://*.glassdoor.co.uk/*",
      "https://*.glassdoor.co.in/*",
      "https://*.glassdoor.com.au/*",
      "https://*.glassdoor.ie/*",
      "https://*.glassdoor.de/*",
      "https://*.glassdoor.fr/*",
      "https://*.glassdoor.nl/*",
      "https://*.glassdoor.sg/*",
      "https://*.glassdoor.co.nz/*",
      "https://*.glassdoor.com.hk/*"
    ],
    "ziprecruiter": [
      "https://*.ziprecruiter.com/*"
    ],
    "dice": [
      "https://*.dice.com/*"
    ],
    "simplyhired": [
      "https://*.simplyhired.com/*"
    ],
    "naukri": [
      "https://*.naukri.com/*"
    ]
  };
})(globalThis);
