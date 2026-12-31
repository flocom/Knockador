# Notes for the next session

## Emails of businesses known only by a Facebook page: measured on 2026-12-31

Population: map businesses with no email and no website, but a Facebook page, in two French towns (Périgueux 300 m, Colmar 250 m, version 1.17.1). 165 businesses out of 944 without an email; 43 of the 165 have no phone either.

| Source | Status | Result |
|---|---|---|
| Facebook's official `oembed_page` | called once, no token | HTTP 200, but only returns the code of an embedded frame: no email, no phone |
| `html.duckduckgo.com`, `site:facebook.com` + name + town | 40 businesses drawn at random, one request every 4 to 5 s, honest user agent | 3 answers, then an anti-robot check on the 4th request; run stopped. 30 snippets read: page URL matched for 1 business, 0 phone numbers, 0 emails |
| `www.facebook.com/<page>/about` | not run | `robots.txt` closes everything to robots and forbids automated collection without written permission |
| `mbasic.facebook.com` | not run | same `robots.txt` |
| `r.jina.ai` in front of Facebook | not run | would only serve to get past the login wall |

What this does and does not show:

- DuckDuckGo stopped answering after 3 requests at this pace, from one home connection. That is a result about access.
- 3 businesses are too few to say how often a snippet holds an email.
- Nothing was measured on the three sources that were not run.
