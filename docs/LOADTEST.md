# A controlled load test: plan only (13 Dec 2026, not run)

The capacity figures in `docs/LAUNCH.md` §6.3 are estimates: about 14 visitors watching all day, about 330 at once for
an hour, and about 30 pages behind one address. Only one person has ever watched the deployed site. This plan measures request sharing and latency on a separate preview.
It cannot establish sustained capacity with real aircraft from a short test with empty responses. **Nothing here has been
run or created.** Each step marked *(owner)* needs the owner's yes.

## 1. What it must answer

1. **Requests per visitor.** Does a page cost 4 Worker requests a minute (42 per ten-minute visit), under load and with
   retries?
2. **Sharing.** Do Durable Object requests stay flat as viewers grow? Measured with one viewer: about 14 a minute.
   Expected with many: the same, plus at most one Worker fetch per instance every 13 to 30 s.
3. **Speed and CPU.**
   - Latency at p50, p95 and p99 for `/api/live` (mostly answered from the Worker's memory).
   - CPU per request, which must stay under the free plan's 10 ms.
   - No 5xx.
4. **The limit.** One address is turned away above 120 requests a minute per route, and only that address.
5. **A burst.** 100 visitors arriving within a minute (map and first answer at once).

What it cannot answer:
- Many Cloudflare locations at once: the generator is one machine in one place.
- Real phones on mobile networks, and shared addresses on mobile networks (carrier NAT).

## 2. Where: `tiny-blr-preview`, never `tiny-blr`

- **Production is not loaded.** The test runs against the preview Worker. It has its own name, its own Durable Object
  and storage, and its own limit counter (a different `namespace_id`). Production's object, adsb.lol's daily count and
  its stored data are untouched.
- **No feeds are asked.** The preview runs with `FEEDS = ""` and no keys, so no position source is asked. adsb.lol's
  allowance and goodwill are not spent. The weather is still fetched, every 10 to 15 minutes. `/api/live` then answers
  with no aircraft, the same size every time.
  - Empty responses exercise routing, polling and caching. They omit model work, response sizes and browser
    rendering under real traffic. Keep those results separate. Before publishing a capacity estimate, repeat
    with recorded aircraft and a populated board isolated from production. Use a separate daily budget.
- **The same account's daily allowances are shared.** Worker requests (100,000), Durable Object requests (100,000)
  and duration (13,000 GB-s) are counted for the whole account, so the test has a budget (§4).

**The preview's configuration (*owner*: to be added to `worker/wrangler.toml` and reviewed first; nothing is created
until it is deployed):**

```toml
[env.preview]
name = "tiny-blr-preview"
vars = { FEEDS = "", UA_CONTACT = "" }
secrets = { required = [] }

[[env.preview.durable_objects.bindings]]
name = "FIELD"
class_name = "Field"

[[env.preview.ratelimits]]
name = "PER_ADDRESS"
namespace_id = "1002"          # not production's 1001: separate counters
  [env.preview.ratelimits.simple]
  limit = 120                  # phase A; raised to 100000 for phases B through D (below), then back
  period = 60
```

It is deployed with `cd worker && npx wrangler deploy --env preview`, and removed afterwards with
`npx wrangler delete --env preview` (*owner*). The preview never shares the name `tiny-blr` (CLAUDE.md, AGENTS.md).

## 3. The load

A generator that behaves as the page does (to be written as `tools/launch/loadgen.mjs`, from
`tools/launch/visitors.mjs`):
- Each simulated viewer asks `/api/airport` once, then `/api/live` every 15 s, with the page's own backoff
  (`public/shared/net.js`) and up to 2 s of chance in its start.
- A tenth have Flights open. Ask on opening and every 5 minutes with an empty hosted board, every 20 seconds with a populated one.
- Node with keep-alive connections, from the owner's Mac, which must be on a wired or steady connection.
- Alongside it, 3 real headless browsers on the page (Playwright), recording what a visitor sees: errors, the status
  line and, only with recorded aircraft, the newest report’s age.

| Phase | What | Viewers | Length | Worker requests (about) |
|---|---|---|---|---|
| A | The limit, at 120 a minute per route: one address ramps from 2 to 6 requests a second; then 25 viewers from one address (should all fit) and 40 (some turned away) | 1 to 40 | 3 × 3 min | 1,500 |
| B | Steady viewers, limit raised | 25, then 100, then 250 | 5 min each | 500 + 2,000 + 5,000 = 7,500 |
| C | A burst: 100 arriving within 60 s, staying 5 minutes | 100 | 6 min | 2,200 |
| D | The ceiling, only if A to C pass: 400 viewers | 400 | 3 min | 4,800 |

Allow roughly **17,000–19,000 requests** including map requests, board polling and the three browsers.
Count retries and all clients against the same budget. Phase D needs the same preview limit as B and C.
Restore the original limit even on an early stop. Durable Object requests: about 14 a minute
while watched, so about 500 over the 35 minutes, plus the fetches. Duration: at most about 20 minutes of the object
active.

## 4. Budget, timing and stopping

- **When:** soon after 05:30 IST (00:00 UTC, the reset), on a quiet weekday, so that a whole day's allowance is there
  and production's visitors are few. Run the usage report first (`node tools/usage/report.mjs`); start only if the
  account is under 10% for the day.
- **Hard ceiling.** Start with 25,000 minus the account’s requests already used today. Debit all test
  requests locally before sending, including concurrent clients. Allow a margin for production and reporting
  delay. Stop if the budget runs out or account usage reaches 25%. Pause on missing or stale usage figures.
- **Stop at once if any of these happen:**
  - production's `node tools/deploy/verify.mjs` fails (run before, between phases and after);
  - 5xx answers are more than 1% in any minute;
  - CPU p99 goes over 10 ms;
  - the usage report says any daily figure is over 25%.
- **Between phases:** 2 minutes of rest, and the usage report run again (Cloudflare's figures come a few minutes
  late).

## 5. What is recorded

- **The generator, per phase:** requests by route and status, 429s by address, latency p50, p95 and p99, and requests
  per viewer a minute.
- **Cloudflare (GraphQL, read-only, the usage token), per minute for `tiny-blr-preview`:**
  - Worker requests, errors and CPU p50 and p99 (`workersInvocationsAdaptive`);
  - Durable Object requests (`durableObjectsInvocationsAdaptiveGroups`);
  - active time and rows written (`durableObjectsPeriodicGroups`).
- **The preview's `/api/health`** after each phase: `worker.limited`, `askedObject` and `timeouts`, per instance.
- **The browsers:** any page error, and the status lines seen.

## 6. Passing

| Question | Passes if |
|---|---|
| 1. Requests per visitor | 4 a minute (±10%) per viewer, retries included; 42 per ten-minute visit |
| 2. Sharing | Durable Object requests a minute at 250 viewers no more than twice those at 25 |
| 3. Speed and CPU | p95 under 300 ms and p99 under 1 s for `/api/live` from the Mac; CPU p99 under 10 ms; no 5xx |
| 4. The limit | 25 viewers from one address: no 429. 40: 429s for that address only, `Retry-After: 60`, and the page's own backoff brings it back |
| 5. The burst | Each of the 100 has the map and a first answer within 10 s of their own arrival; no 5xx |

The results go in `docs/LAUNCH.md` §6.3 as measured figures, beside the estimates they confirm or correct. Label any extrapolation as an estimate and state which traffic was simulated.

## 7. Before it can run (all *owner*)

0. Workers Builds disconnected from `tiny-blr` (CLAUDE.md), and not connected to `tiny-blr-preview` either.
1. Review and merge `[env.preview]` (§2) and `tools/launch/loadgen.mjs` (§3), once written.
2. Yes to deploy `tiny-blr-preview` (no keys, no feeds).
3. Yes to the date and time (§4).
4. Afterwards: keep `tiny-blr-preview` for future previews, or delete it.

Cost: none on the Free plan, inside the budget above. Nothing changes on production.
