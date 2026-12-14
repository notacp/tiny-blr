# Tiny BLR insights

Run `npm run insights` in this checkout. Open http://127.0.0.1:19842 in a browser on the same Mac. Keep the process running while using the dashboard. It only serves the dashboard and its data on loopback. Anyone who can access that local port can see the results. Avoid publishing or tunnelling it.

The page refreshes every five minutes while visible. Manual refresh reuses at most one minute of cached data. To save a standalone private copy, run `npm run insights -- --snapshot`. The file is `local/insights/Tiny-BLR.html`. The snapshot includes the aggregate rows used to draw the charts, even low-volume countries hidden by the display threshold. Keep it private. Snapshots remain until you remove them.

## What works before release

The overview reads the existing `local/usage.env` on the server. It queries Cloudflare for sampled hourly totals and reads the public health endpoint without waking the aircraft feed. It never asks for a visitor's live map. The two dashboard requests to the Worker per refresh (health and signed aggregate read) count toward usage. No Cloudflare credential reaches the dashboard page.

The request chart covers one Worker. Daily allowance bars cover the account and the adsb.lol feed. The daily reset is 05:30 IST (UTC midnight). The 24-hour and seven-day windows include the partial current hour. Missing hourly buckets may reflect inactivity or delayed data. Execution errors exclude client disconnects, which are shown separately. Tracked aircraft may still be on the ground or outside the map. Feed failures, an inactive feed, unavailable reports and usage above 70% are called out separately. Estimated duration uses the sum of Cloudflare active microseconds times 0.128 GB divided by one million. Use the billing page to confirm charges.

## After a guarded release

No historical audience counts can be reconstructed from Worker requests. Only the production hostname loads the optional module. The page makes two small, same-origin reports per view, one on opening a visible tab and a summary on first hide, page exit or 30 minutes, whichever comes first. A visible tab additionally checks in every 61 seconds. A ten-minute visit adds up to 11 Worker and 11 object requests, on top of the existing 42–45 Worker calls. Revisit the capacity assumptions in LAUNCH.md §6.3 before promoting at larger scale. The extra object's active time also counts against the account allowance.

The watching indicator estimates tabs that checked in during the last minute, including yours. It uses a rolling window of up to 60 per-second totals in a separate object. There is no tab ID. Multiple windows, reloads, closed tabs, network delays, blocked reports and automated clients affect the estimate. No global count appears below two, on a failed check or when stale. A lone visitor may need to wait a minute to see new arrivals. The dashboard shows the same estimate at refresh time. An alarm clears the rolling window after activity stops. Visitor-supplied measurements are approximate and unsuitable for billing.

Each browser can remember a single UTC date (`blr-day`) to estimate daily browsers. No identifier is stored. New devices, storage resets, parallel opens or disabled storage affect this figure. A multiday total adds first opens per browser per UTC date. An opt-out is available under About the data and stored in `blr-opt-out`. Do Not Track and Global Privacy Control also disable reporting. Hidden tabs stop sending check-ins. Reopening a hidden tab resumes presence without starting a new view. A report already sent cannot be withdrawn.

Counters only store hourly sums. Sources are direct or unknown, social, search or other. Country is the coarse country code supplied by Cloudflare. The page classifies screens up to 760 CSS pixels as narrow. Error reports are flags only. Summaries count selections, follow actions and time in seconds to map readiness, the first on-screen active aircraft, and the first one moving above 1 m/s, sampled by the status display. Missing close reports and early exits can bias the averages. The date and hour are those of receipt. The visitor store holds no addresses, raw URLs, browser fingerprints, error text, flight numbers, session records or per-visitor histories. Ordinary Cloudflare request processing, operational logs and rate limiting remain separate.

## Access and retention

The first dashboard start generates an Ed25519 signing key at `local/insights/owner.pem` (owner read/write only). Keep this ignored file private. The normal map build includes its public verifier only in `worker/build/owner.json`. Build and deploy from the same checkout. Without the key the build disables both reporting endpoints. A different signing key would change who can read reports on the next deploy. No new Cloudflare token, Worker secret or migration is needed.

The Worker checks origin, report shape and size and applies a per-address rate limit. Repeated reports cannot be reliably deduplicated without identifiers. Only the number watching is returned to public clients. Reading hourly counters requires a short-lived signature over HTTPS. The airport and counters have separate named Durable Object instances. The analytics object never starts the airport simulation. It excludes buckets older than 168 hours on read and schedules deletion using its own alarm. The current and previous hours count toward that window. Verify `/api/insights` rejects unsigned reads after release. Do not deploy an alternate build or push without following AGENTS.md.

## Checks

Run `node test/insights.mjs`, `node test/insights-browser.mjs` (local Chromium) and the API, lifecycle and deploy tests. Browser fixtures intercept all traffic. After release, open the dashboard and verify the Visitors tab changes from awaiting release to collecting data. If nothing appears, confirm the page is visible, browser privacy settings allow reporting and the dashboard is on the Mac used for the release.
