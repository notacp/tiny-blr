# Before sharing Tiny BLR more widely (12 Dec 2026)

Three changes for public visitors, on the Cloudflare Free plan as it is: the API held to a limit per address, a usage
report with warnings for the owner, and a faster first minute. Branch `launch-prep`, from `1c30380` (the deployed
version). Nothing is committed, deployed or switched on: §8 is the order to do that in.

Planning figures, to be checked against what really happens: 1,000 visits a day of ten minutes each, and bursts of 50
to 100 people arriving within a few minutes when the link is shared.

## 1. What runs, as found

Checked in the code at `1c30380` and on the deployed site (read only: `wrangler deployments list`, one
`/api/health`).

- **Static files never run the Worker** (`wrangler.toml`: `run_worker_first = ["/api/*"]`). The page, code, tiles,
  models and ground pictures are free and unlimited on every plan
  ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)). One exception found: a path with no file
  falls through to the Worker. Every browser asks for `/favicon.ico`, which did not exist (production answers 404), so
  each page load cost one Worker request. Fixed: `index.html` names an empty icon.
- **One Durable Object, `VOBL`**, holds the airport. Its alarms ask the feeds only while someone has asked
  `/api/live` in the last 60 s. Any number of viewers share it; `test/api.mjs` checks that 100 viewers over four
  Worker instances cause exactly the same feed requests as one (adsb.lol 3, weather 1, nowcast 1 in ten minutes,
  stand-in feeds).
- **The Worker keeps the live answer** until the object's `X-Until`, at most 30 s, in each Worker instance's memory.
  It is not global: each Cloudflare location (and each instance there) asks the object on its own. The object also
  reuses its own serialised answer for 2 s. Two faults found and fixed (§2):
  - an object that never answered left every later asker in that instance waiting for ever (also if the visitor whose
    request started the ask went away, cancelling it);
  - a failure was answered with no `Cache-Control: no-store`.
- **The page** asked `/api/live` every 15 s hosted (2.5 s at home). The Flights panel asked `/api/board` on opening,
  and again every 20 s for as long as it was open. The panel is closed by default; no board request is made at load.
  Faults found and fixed (§3):
  - **A first failure fell into the home pace.** Before any good answer the page does not know it is hosted, so a
    hosted page whose first ask failed asked again every 2.5 s, indefinitely (measured: 3 asks in 7.5 s).
  - **A 429 or 5xx on the board crashed its redraw.** The error JSON was taken as the board, and the redraw (once a
    second) threw on `board.arrivals.length`.
  - **The board kept asking while the tab was hidden.**
  - **Coming back to the tab asked at once, every time.**
  - **"Waiting for the server…" covered the whole map**, and blocked it, until the first answer came.
  - **The hosted board is always empty**, because the airport's flight feed is off. The panel lists the aircraft
    followed, taken from `/api/live`. Each board request was a Durable Object request that returned nothing.
- **Production on 12 Dec, 18:40 IST:**
  - `1c30380` deployed at 12:07 UTC.
  - The object had been put away. The one `/api/health` woke it: 1 fetch, 0 alarms, 0 tracks.
  - adsb.lol had been asked 56 times of 1,000 that day.

Old figures (HOSTING.md §7, POSITIONS.md §6) were from `wrangler dev` or a one-hour test, and are not used below.

## 2. The API limit (`worker/api.mjs`, `worker/wrangler.toml`)

**What it does.** Before anything else, each `/api/` request is checked against Cloudflare's
[Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) (GA since
September 2025; needs Wrangler 4.36 or later, here 4.173.1). The key is the route and the address Cloudflare
itself puts on the request (`CF-Connecting-IP`), for example `live:198.51.100.7`. An IPv6 address counts by its first 64
bits, since one home or phone is given a whole /64. The query string is ignored. Over the limit, the answer is:

- HTTP 429;
- `Retry-After: 60`;
- `Cache-Control: no-store`;
- `{"error":"Too many requests from this address; try again in a minute."}`.

The object is never asked for a request that is turned away (tested).

**The limit: 120 requests a minute, per route, per address, per Cloudflare location.** The binding allows a period of
only 10 or 60 s. The 60 requests a minute in the old draft were tested against ordinary use first:

| Who | /api/live a minute | /api/board a minute | Fits 60 per route? | Fits 120 per route? |
|---|---|---|---|---|
| One page | 4 | 0 (closed) or 0.2 (open, hosted) | yes | yes |
| One person, 3 tabs | 12 | 0.6 | yes | yes |
| 10 visitors behind one address (home Wi-Fi, an office) | 40 | 2 | yes | yes |
| 10 behind one address, Flights open | 40 | 2 (was 30) | yes | yes |
| 20 behind one address (a meeting, a club night) | 80 | 4 | **no** | yes |
| A mobile network's shared address (carrier NAT) | many | many | **no** | up to about 30 pages |

Why 120, counted per route:

- **Shared addresses.** Mobile networks in India put many customers behind one address. A link shared in a group chat
  may well be opened by several of them at once. At 60, a sixteenth page on one address would be turned away; at
  120, a thirty-first.
- **Per route.** An open Flights panel can never use up the live answers.
- **What it still catches.** A script asking 4 times a second loses half its requests. The visitors around it lose
  none (`tools/launch/visitors.mjs`, below).

**Tuning:**
- The figure is `limit` in `worker/wrangler.toml`; redeploy to change it.
- Each route counts separately, so a page needs at most 4 a minute on the busiest route.
- `/api/health` reports `worker.limited` (counted per Worker instance). If ordinary visitors are being turned away it
  rises while the day's totals look normal: raise the limit.

**No address, no limiter, a failing limiter.**
- On Cloudflare every request carries an address. Without one (only off Cloudflare), the request goes through,
  counted as `unlimited`. Unidentified requests are never pooled under one key.
- If the binding is missing (a deployment without it), every request goes through. `/api/health` then shows
  `"limiter":"missing"`, and the log carries one line per instance. That is how a misconfiguration shows.
- If the limiter throws, the request goes through and `limiterErrors` counts it. A visitor is never turned away for
  the Worker's own fault.
- No address and no personal data is logged or kept.

**The object slow or gone.** Every request to the object is given up after 8 s. The asker gets a 503 with
`Retry-After: 5` and `no-store`, and none of the object's error text. The next asker asks afresh. A failure is shared
by those already waiting for the same answer, but is never kept for later askers. Tested with an object that hangs,
throws or answers 500. An ask shared by several askers is shared for at most 9 s, and each asker waits at most 9 s
whoever started it: if the request that started it is cancelled (its visitor gone), its I/O may never settle (found
in review; simulated in `test/api.mjs`, not reproduced on Cloudflare).

**Answers shared for longer:**
- `/api/live`: until `X-Until`, now capped at 30 s even if the object said later.
- `/api/board` and `/api/health`: 10 s, shared by everyone who asks in that time. The page asks for the board every
  20 s, so this costs nothing in freshness.
- `/api/airport`: made into text once per instance instead of at each request. It is about 0.5 MB, and turning it
  into text took 1.8 ms on a Mac, a share of the 10 ms of CPU a free request may use.

**The limitation that matters most.** A request turned away inside the Worker is still a Worker request:
- it counts against the 100,000 a day;
- the limit is per Cloudflare location and approximate (Cloudflare's own words: "eventually consistent");
- it protects the object and the feeds, and tells well-behaved pages to slow down;
- it does not cap the day's spending, and does not stop many addresses at once.

What the plan does when the day's 100,000 are used:
- `/api/*` fails with Cloudflare's own 429 or error 1027 (the docs say both, on different pages) until 05:30 IST;
- the page and map still load, because static files are not counted;
- the page now says so ("The site has used today's free allowance; positions come back by 05:30 IST").

## 3. The page's requests (`public/shared/net.js`, `public/app.js`)

One loop for `/api/live` and one for the board (`createPoller`). Each:
- **never overlaps itself**: no second request starts while one is under way;
- **pauses when the tab is hidden**;
- **asks only when due** when the tab comes back or the panel reopens, so flicking between tabs or toggling the panel
  asks no more often;
- **gives each request 15 s** (`getJson`). Anything that is not a 2xx with the expected shape counts as a failure:
  late, not JSON, an error answer, a cut-off body.

After a failure the loop waits 2 s, then 4, 8, 16, 32 and 60 s at most, each with up to 25% added at random, and
never less than `Retry-After` (5 s on the Worker's 503, 60 s on its 429). The first success returns it to every 15 s
(2.5 at home). Before, a failing hosted page asked every 2.5 s for as long as it failed. The first waits are kept
short because a visitor's first minute matters most; a first version started at 5 s, and a page whose first three
requests failed then waited 44 s for its first answer, against 15.5 s before.

**Board, hosted:**
- asked on opening if due, then every 20 s; every 5 minutes while the airport's feed has nothing, which hosted is
  always;
- a failed request keeps the last good board;
- with none yet, the panel shows the aircraft followed, as it does for an empty board.

**Errors on the panel, not over the map:**

| State | What the page says |
|---|---|
| Before the first answer | "Asking for the latest positions…" |
| The model is unreachable | "Can't reach the airport model yet. Trying again in N s." |
| A failure after answers have come | "Lost touch with the model. Trying again in N s." |
| More than a minute without an answer | "Positions last came 3 minutes ago. Trying again in N s." |
| Turned away by the limit | "Too many requests from this network just now. Trying again in N s." |
| The day's allowance used | "The site has used today's free allowance; positions come back by 05:30 IST." |
| The feeds failing (from the model) | As before: "Positions are not coming in just now; trying again." |

**Stale data:**
- Hosted lines end where each aircraft was last heard, so nothing is moved on past what is known.
- Failing for longer than the drawn delay plus 5 minutes, the aircraft are taken off the map (a tab only hidden for a
  while keeps them until its next answer).
- The answer `index.html` asked for early is used only if it came less than 5 s before the page was ready to take it
  (a tab opened hidden asks afresh), and the clock is set by when it came.
- If the page cannot start (the map fails to load), it stops asking.
- They come back with the next good answer, with "No aircraft on the map just now" and the "last came" line meanwhile.

The countdown is the time until the next request, which is real. Screen readers hear a short sentence once per change
of state, through a polite live region; not every second, and not every countdown tick. On a phone, with the panel
folded, the waiting line and the trouble line stay visible.

## 4. The first minute (`public/index.html`, `public/app.js`)

Two separate waits:
1. **The page**: the code, map, ground pictures and tiles download, and the 3D layer builds.
2. **The history**: the hosted page draws about two minutes behind, so after a model wakes, the first aircraft
   appear a delay after the first request reaches the feeds.

**Changes:**
- **`/api/live` is asked first**, by a line in `index.html` before any code loads (not with `?bake=1`). On a model
  that is asleep this is what wakes it, so on a slow phone the airport is now heard about a minute sooner.
  `app.js` takes that answer as its first: still one loop, and no second request.
- **The intro waits only for the first view's own tiles.** The two closer zoom levels load after it. On the slow
  phone they were 2.3 MB of what loaded before the map could be used.
- **Two new states on the live line**, "Gathering positions: the map catches up in about N s." (the model has only just
  started following) and the existing "Catching up…". Both are counted from the answer's own times: when the model
  started watching, and when each line begins. Neither is guessed. "No aircraft on the map just now." when there is
  truly nothing.

**Measured** (`tools/launch/hosted.mjs` and `startup.mjs`):
- The page served as the Worker serves it, with the recorded traffic, in headless Chrome with software WebGL.
- Desktop: 1400×900. Phone: 390×844 at 2x on a slow connection (1.6 Mbit/s down, 150 ms round trip).
- Times are in seconds from navigation. The same harness and cases were used before (`1c30380`) and after.
- Warm: the model has followed the airport for 10 minutes. Cold: the first request wakes it.

| Case (warm unless cold) | First /api/live | Map usable (intro gone) | First aircraft drawn | First moving |
|---|---|---|---|---|
| Desktop, warm | 7.8 → **0.0** | 21.5 → **16.4** | 8.1 → 9.2 (waits for the map) | 50.3 → 50.7 (the traffic's own) |
| Phone, slow, warm | 62.7 → **0.3** | 70.4 → **66.8** | 63.2 → 61.6 | 63.2 → 61.6 |
| Desktop, cold (two runs each) | 8.0 → **0.0** | 13.7–13.9 → 13.7 | 46.9–47.0 → **43.9** | 61.1 → **58.4–58.6** |
| Phone, slow, cold | 62.5 → **0.3** | 70.6 → **65.1** | 106.4 → **76.5** | 120.8 → **90.5** |
| First 3 requests fail (503) | 15.5 → 21.9 | 13.7 → 13.4 | 15.6 → 22.1 | 51.1 → 54.3 |
| First 2 requests throttled (429) | 13.2 → 13.9 | 13.7 → 13.8 | 13.4 → 14.1 | 50.8 → 51.0 |
| Feeds down | 8.3 → 0.0 | 14.2 → 13.4 | none (correct) | none |

What the page said while waiting, before → after:
- **Cold:** "No aircraft on the map yet." → "Gathering positions: the map catches up in about 46 s.", then the existing "Catching up…" count.
- **503 and 429:** a full-screen "Waiting for the server… (The model is not answering.)" over the map, with 3 retries
  2.5 s apart → the panel's "Can't reach the airport model yet. Trying again in 5 s." / "Too many requests from this
  network just now. Trying again in 5 s.", with the map usable.
- **On the phone, panel folded:** nothing → the waiting line.

Where these numbers come from:
- **The two first-minute gains:**
  - `/api/live` is asked before the page's 0.5 to 14 MB arrive, so a cold model starts listening up to a minute
    sooner.
  - The closer tiles are deferred: 3.4 MB on the desktop (z3 and z4) and 2.3 MB on the phone.
- **The rest of the phone's wait is ground pictures:** 8.8 MB before the map is usable. These are `sentinel.png`
  (3.7 MB) and `plots.json` and `trees.json` (5.4 MB as JSON). The stand-in server does not compress, and Cloudflare
  compresses JSON, so the phone's absolute times here are pessimistic; before and after were run alike. Deferring the
  ground pictures would change how the 3D layer builds its houses and trees, so it is left for a separate change.
- **The 503 case is about 6 s slower to recover than before.** Before, it asked every 2.5 s, without limit, for as
  long as the object failed. Now it waits 2 s, then the Worker's `Retry-After: 5`, then 8 s.
- **One noisy first run.** A first cold desktop run showed 77 s to the first aircraft. Software WebGL stalled a frame
  for over 3 s, and the drawn delay was taken afresh. Two reruns of each revision gave 47.0 and 43.9 s, as above.
- **Pictures:**
  - warm desktop, before and after: identical;
  - cold phone: an empty bar before, "Catching up…" after;
  - feeds down: the trouble line.

  They are in `local/launch/` (not committed), with each run's JSON and the test logs; §9 has the commands to take
  them again.

**The ground pictures on a slow phone (investigated 13 Dec, not changed).** On the wire, from Cloudflare (which
compresses JSON):

| File | Size sent | What it is for |
|---|---|---|
| `ground/sentinel.png` | 3.67 MB | The Sentinel-2 colours under the painted map: seen beyond the baked tiles' edge (the left strip and bottom band of the opening view on a desktop) and everywhere in the turned view (Turn) |
| `ground/plots.json` | 1.41 MB (4.8 raw) | The farm plots on the painted map, close in, and 25,526 village houses in 3D |
| `ground/trees.json` | 0.16 MB (0.57 raw) | Mapped trees in 3D |

They are fetched one after another, after the map and before the 3D layer is built. At 1.6 Mbit/s, about 26 s.
Without them, the ground beyond the tiles is flat map colour and the turned view has no houses
(`local/launch/ground-*.png`). The page also loads `plots.json` and `trees.json` only if `sentinel.png` decodes, so a
failed picture loses the houses too.

Options, none taken yet:

| Option | Saving on a slow phone | Effect on the picture | Touches |
|---|---|---|---|
| A. Ask for all three at once, alongside the map | about 1 s (round trips) | none | `app.js` start only |
| B. `sentinel.png` as lossless WebP | 2.0 MB, about 10 s (3.50 to 1.49 MB, same pixels, checked with `cwebp -lossless`) | none (every pixel the same) | the ground pipeline (`tools/ground/sentinel.py`) and `app.js`; scenery |
| C. Paint the opening view first, `sentinel.png` filled in when it comes | the rest of it, about 7 s after B | flat colour beyond the tiles' edge for those seconds; the turned view plainer until then | `app.js`, `basemap.js` repaint |
| D. Build houses and trees after the first view | 1.6 MB, about 8 s | they appear a few seconds late | `models.js`, `props.js`; scenery |
| Lossy WebP or a smaller picture | up to 3 MB | softer ground (quality 92 was 2.27 MB, larger than lossless) | scenery |

Recommendation: A and B together, which lose nothing, and save about 11 s on a slow phone. Also load `plots.json` and
`trees.json` whether or not the picture decodes. B and D are in the scenery work Codex is doing, so agree them there
first. C and D trade some seconds of a plainer picture for speed; only if slow phones turn out to matter.

**What was not changed, and why.** Nothing is invented to fill the wait: no aircraft, no movement, no replay
presented as live. The playback delay, the separation rules and the lines already drawn are all unchanged. The motion
replays are byte for byte the same before and after (`node tools/replay.mjs`, default and
`--hosted --page-every 15000 --kept 30000`).

A cold model has no history to restore safely:
- It keeps parked aircraft for up to 16 h, and tracks for 6 h only as a memory of who was where.
- While nobody watched, nothing was asked of the feeds, so there are no positions for that time.
- Drawing a line across the gap would be invented movement.
- Keeping the feeds asked while nobody watches would spend the adsb.lol allowance and add Durable Object requests all
  day.

So after a rest the wait stays about one delay (1.5 to 2 minutes). What changed is that the wait starts sooner, and
the page says honestly what it is waiting for. A rest of under 10 minutes keeps the same watch, as before.

(14 Dec: §10 found that the stored track memory did draw lines across a rest after the object was put away, and that
a carried-over delay made returns slower than a first start. Both are fixed, and a short, capped grace after the last
viewer keeps the aircraft for a viewer who comes back within 5 minutes.)

## 5. Visitors at once, simulated (`tools/launch/visitors.mjs`)

What runs:
- Each visitor is the page's own loops (`net.js`), arriving together or spread over 5 minutes and staying 10.
- They ask the Worker's own code (`api.mjs`) on a simulated clock.
- The Durable Object is a stand-in that answers in 20 ms; the limiter is a stand-in counting per whole minute.
- The figures in the table are counts from that simulation. The Worker times are real ms with no network.

Not measured here:
- Cloudflare's own limiter, which is approximate and per location;
- network time;
- production.

| visitors | arrival | addresses | Worker requests | live | board | 429 | other failures | reached the object | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | staggered | own addresses | 41 | 40 | 0 | 0 | 0 | 40 | 21.5 | 22 |
| 1 | staggered | one address | 41 | 40 | 0 | 0 | 0 | 40 | 21.6 | 21.8 |
| 1 | staggered | one address, Flights open | 43 | 40 | 2 | 0 | 0 | 42 | 21.5 | 21.7 |
| 1 | staggered | own addresses + a hammering client | 3641 | 3640 | 0 | 1800 | 0 | 55 | 0 | 0.1 |
| 1 | together | own addresses | 41 | 40 | 0 | 0 | 0 | 40 | 21.5 | 21.7 |
| 1 | together | one address | 41 | 40 | 0 | 0 | 0 | 40 | 21.4 | 21.7 |
| 1 | together | one address, Flights open | 43 | 40 | 2 | 0 | 0 | 42 | 21.5 | 21.7 |
| 1 | together | own addresses + a hammering client | 2446 | 2445 | 0 | 1200 | 0 | 41 | 0 | 0.1 |
| 10 | staggered | own addresses | 410 | 400 | 0 | 0 | 0 | 58 | 0 | 21.5 |
| 10 | staggered | one address | 410 | 400 | 0 | 0 | 0 | 58 | 0 | 21.4 |
| 10 | staggered | one address, Flights open | 430 | 400 | 20 | 0 | 0 | 78 | 0 | 21.5 |
| 10 | staggered | own addresses + a hammering client | 4010 | 4000 | 0 | 1800 | 0 | 59 | 0 | 0.1 |
| 10 | together | own addresses | 410 | 400 | 0 | 0 | 0 | 40 | 0 | 21.3 |
| 10 | together | one address | 410 | 400 | 0 | 0 | 0 | 40 | 0 | 21.3 |
| 10 | together | one address, Flights open | 430 | 400 | 20 | 0 | 0 | 42 | 0 | 21.3 |
| 10 | together | own addresses + a hammering client | 2815 | 2805 | 0 | 1200 | 0 | 41 | 0 | 0.1 |
| 50 | staggered | own addresses | 2050 | 2000 | 0 | 0 | 0 | 59 | 0 | 0.1 |
| 50 | staggered | one address | 1421 | 1371 | 0 | 193 | 0 | 51 | 0 | 0.1 |
| 50 | staggered | one address, Flights open | 1522 | 1372 | 100 | 194 | 0 | 101 | 0 | 21.1 |
| 50 | staggered | own addresses + a hammering client | 5650 | 5600 | 0 | 1800 | 0 | 65 | 0 | 0 |
| 50 | together | own addresses | 2050 | 2000 | 0 | 0 | 0 | 40 | 0 | 0.1 |
| 50 | together | one address | 1191 | 1141 | 0 | 250 | 0 | 25 | 0 | 0.1 |
| 50 | together | one address, Flights open | 1298 | 1148 | 100 | 250 | 0 | 27 | 0 | 0.1 |
| 50 | together | own addresses + a hammering client | 4455 | 4405 | 0 | 1200 | 0 | 41 | 0 | 0 |
| 100 | staggered | own addresses | 4100 | 4000 | 0 | 0 | 0 | 59 | 0 | 0.1 |
| 100 | staggered | one address | 2215 | 2115 | 0 | 569 | 0 | 46 | 0 | 0.1 |
| 100 | staggered | one address, Flights open | 2392 | 2092 | 200 | 579 | 0 | 95 | 0 | 0.1 |
| 100 | staggered | own addresses + a hammering client | 7700 | 7600 | 0 | 1800 | 0 | 65 | 0 | 0 |
| 100 | together | own addresses | 4100 | 4000 | 0 | 0 | 0 | 40 | 0 | 0 |
| 100 | together | one address | 1861 | 1761 | 0 | 700 | 0 | 17 | 0 | 0 |
| 100 | together | one address, Flights open | 2084 | 1784 | 200 | 700 | 0 | 19 | 0 | 0 |
| 100 | together | own addresses + a hammering client | 6505 | 6405 | 0 | 1200 | 0 | 41 | 0 | 0 |

Reading it:
- **Own addresses:** no visitor is ever turned away. The object is asked 40 to 60 times in 10 minutes whether 1 or
  100 watch.
- **One address:** up to 25 to 30 pages fit (`test/api.mjs` checks 25). 50 and 100 pages behind one address are
  partly turned away, and wait a minute each time.
- **A hammering client** (4 requests a second): half its requests are turned away, the visitors around it none. Every
  one of its requests is still a Worker request (§2).
- **A failing object:** a page asks about 13 times in 10 minutes instead of 40.

## 6. Usage warnings for the owner (`tools/usage/`)

### 6.1 The allowances (checked 12 Dec 2026 in Cloudflare's documentation)

| | Free plan, per day | Resets |
|---|---|---|
| Worker requests | 100,000, whole account | 00:00 UTC (05:30 IST) |
| Durable Object requests (alarms included) | 100,000 | 00:00 UTC |
| Durable Object duration | 13,000 GB-s | 00:00 UTC |
| Durable Object rows read / written | 5 million / 100,000 | 00:00 UTC |
| Stored data | 5 GB, whole account | |
| Static files | free, unlimited | |
| CPU per request | 10 ms | |

Workers Paid:
- $5 a month, with 10 million Worker requests a month, then $0.30 a million;
- Durable Objects: 1 million requests and 400,000 GB-s a month, then $0.15 a million requests and $12.50 a million
  GB-s.

Sources:
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).

**No native warning exists for this.** Cloudflare's notifications have no Workers usage alert for the Free plan. The
only usage alert is "Usage Based Billing", which needs a paid account
([list](https://developers.cloudflare.com/notifications/notification-available/)). Hence the small tool.

### 6.2 The tool

```sh
node tools/usage/report.mjs --dry-run            # the query, nothing sent
node tools/usage/report.mjs --fixture tools/usage/fixture.json --now 2026-12-12T12:20:00Z   # offline
CF_ACCOUNT_ID=… CF_API_TOKEN=… node tools/usage/report.mjs          # today's report
CF_ACCOUNT_ID=… CF_API_TOKEN=… node tools/usage/report.mjs --alert  # and the warnings, once each per day
```

It sends one read-only query to Cloudflare's
[GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/):
`workersInvocationsAdaptive` by script and hour, and `durableObjectsInvocationsAdaptiveGroups` by hour, for today in
UTC.

It reports, for each:
- the requests used, those left and the per cent;
- the time to the reset in IST;
- the last full hour's count;
- a projection to the reset, and when the allowance would run out at that rate.

Tiny BLR's own Worker requests are shown apart from the account's total. Figures are marked as what they are:
- **Measured:** the hourly counts.
- **Sampled:** the "Adaptive" datasets are sampled by Cloudflare when large, and Cloudflare says they are not its
  billing count.
- **Projected:** made only after 02:00 UTC and 2,000 requests. Before that, too few early figures would give
  alarming forecasts.
- **Unknown:** missing figures. Never read as zero; one "cannot be read" warning a day.
- **Stale:** the newest figures more than 3 hours old (a quiet site, or analytics late). Marked as stale, and still
  warned on: within a UTC day the count only grows, so a stale figure is a floor (changed 13 Dec, after review).

The tool is separate from `/api/health`. `/api/health` counts start again whenever the object restarts, and miss
every request the Worker answered from its own memory, which is most of them.

**Warnings at 70, 85 and 95%** of each daily allowance, each with what to do (`usage.mjs` `TIERS`):
- One warning per metric per step per UTC day. A jump past several steps sends only the highest; the lower ones are
  not sent after it.
- A failed delivery is not marked sent, so it is tried again at the next run.
- If the figures cannot be read at all (a token expired, revoked or rotated, a wrong account), one warning says so,
  once a day, and the run exits 1, so a broken watch is not mistaken for a quiet one.
- `--fixture` never marks warnings as sent.
- **The site itself** (since 13 Dec, with `--alert`): one `GET /api/health` a run. If it does not answer, the request
  limit is not on, or adsb.lol's key is not in use, one "site failing its health check" warning a day, saying what
  failed. While adsb.lol refuses (a 403 or a 429: `adsbLol.restUntil`, since 25 Dec), a warning of its own, once a
  day; not seen once its rest has ended and nobody is watching, as nothing asks adsb.lol then. Off with `--site none`. It adds about 48 Worker requests a day. It would have caught the outage of 13 Dec
  (§8.2) within 30 minutes.
- The state lives in `local/usage-alerts.json` (never committed). Delete it and the day's warnings may come again;
  nothing worse.
- Tested just below, at and above each step, with no figures, stale figures, a new UTC day, a failed delivery and a
  skipped step (`test/usage.mjs`).

**How it is switched on (12 Dec 2026: steps 1 to 3 done, step 4 not):**
1. **Token.** `local/usage.env` holds `CF_ACCOUNT_ID=…` and `CF_API_TOKEN=…`, readable only by the owner and never
   committed. The token goes nowhere else: not the Worker, not the page.
   - The token in use now is borrowed from another project and can do more than read analytics. Replace it with one
     that has only *Account → Account Analytics → Read*, for this one account, and edit the one line.
   - If the token stops working (expired, revoked or rotated), the report says the figures cannot be read, once a
     day, and exits 1.
2. **Check the query.** Done: the first real run was accepted (`datetimeHour` and `date_geq`). Its figures were
   140 Worker and 471 Durable Object requests on 12 Dec at 20:00 IST.
3. **A schedule: a macOS LaunchAgent**, `~/Library/LaunchAgents/com.tinyblr.usage.plist` (not in the repository).
   - It runs at :00 and :30 each hour (`StartCalendarInterval`) and once at login (`RunAtLoad`). It first used
     `StartInterval` 1800, which counts only time awake and does not catch up after sleep: it ran 3 times in the 18
     hours from 12 Dec 20:00 IST, the Mac asleep for most of them. Changed on 13 Dec.
   - Each run is `cd ~/Projects/tiny-blr`, then `set -a; . local/usage.env`, then
     `node tools/usage/report.mjs --alert`.
   - Node is named by its full path, `~/.local/share/fnm/node-versions/v25.9.0/installation/bin/node`, since a
     LaunchAgent does not get the shell's PATH. If fnm removes that version, the runs fail and say so in the log;
     change the path in the plist.
   - Output and errors are appended to `local/usage.log`: about 1 KB a run, about 60 KB a day. Each run starts with a
     `--- YYYY-MM-DD HH:MM UTC` line.
   - It runs only while the Mac is awake. A run missed while the Mac sleeps happens once on waking (launchd's rule
     for calendar times). With de-duplication, a late warning is sent once.
   - For warnings while the Mac sleeps, the same command needs an always-on machine, or a scheduled GitHub Action
     with the token as a repository secret. That is a decision for the owner.
   - Commands:

     ```sh
     launchctl print gui/$(id -u)/com.tinyblr.usage | grep -E 'state|last exit'   # is it loaded, how did it end
     launchctl kickstart gui/$(id -u)/com.tinyblr.usage                            # run it now
     launchctl bootout gui/$(id -u)/com.tinyblr.usage                              # stop it
     launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tinyblr.usage.plist  # start it again
     tail -30 local/usage.log                                                     # the latest reports
     ```

4. **Delivery (not done).** Without `USAGE_WEBHOOK` the warnings are only written to `local/usage.log`. To be told,
   set `USAGE_WEBHOOK` in `local/usage.env` to a webhook of your choosing, for example a Slack incoming webhook or
   ntfy.sh. It is POSTed `{ "text": … }`. It needs the recipient set up first. No message has been sent.

Until step 4 is done and a test warning has been seen to arrive, the warnings are kept in the log, not sent.

### 6.3 Capacity

Worker requests per ten-minute visit, after these changes:
- `/api/airport`: 1, the first visit of the hour; the browser keeps it an hour.
- `/api/live`: 41, one at once and then every 15 s for 600 s.
- Flights open throughout: `/api/board` 3 (on opening, then every 5 minutes, since the hosted board is empty).
- Before these changes: `/api/board` 31 (on opening, then every 20 s), plus a `/favicon.ico` miss on each load.
- Retries add little: a failing object gets about 13 requests in 10 minutes instead of 40.

So a visit is **42** requests normally and **45** with Flights open throughout. Before, it was 43 and 74.

Reserve: 20,000 of the 100,000 are kept for anything else on the account and for repeat visitors, leaving 80,000 for
Tiny BLR.

| Visits a day | Normal (×42) | Flights open (×45) | Before, Flights open (×74) | Within 80,000? |
|---|---|---|---|---|
| 100 | 4,200 (4%) | 4,500 (5%) | 7,400 | yes |
| 500 | 21,000 (21%) | 22,500 (23%) | 37,000 | yes |
| 1,000 | 42,000 (42%) | 45,000 (45%) | 74,000 | yes |
| 2,000 | 84,000 (84%) | 90,000 (90%) | 148,000 | **no**, the 70% and 85% warnings fire |
| 5,000 | 210,000 (210%) | 225,000 | 370,000 | **no**: `/api/*` stops for the rest of the UTC day |

The ceiling is about **1,900 ten-minute visits a day** (80,000 ÷ 42), or 2,380 with no reserve.

**The Durable Object grows with hours watched, not with visitors.** Measured on Cloudflare (GraphQL, 12 Dec, four
watched spells of 12 to 15 minutes, one viewer each; 13 Dec 08:00 UTC hour the same):

| Per watched minute (measured) | Over a day watched round the clock (projected) | Free daily allowance | Share |
|---|---|---|---|
| about 14 object requests (alarms and fetches) | about 20,000 | 100,000 | 20% |
| 16 to 20 rows written | 23,000 to 29,000 | 100,000 | 23 to 29% |
| 35 to 42 s active, at 128 MB | 6,000 to 7,500 GB-s | 13,000 GB-s | 46 to 58% |

So the free plan's tightest daily limit, if the site is watched round the clock, is the object's duration, at about
half. More viewers add only the Worker's fetches of the shared answer: at most one per Worker instance every 13 to
30 s, about 40 to 60 per 10 minutes even for 100 viewers in one instance (§5). These are one viewer's spells scaled
up; several Cloudflare locations at once would add some fetches, not alarms. The estimate before measuring (rows
about 40,000, from the code) was too high.

**Measured since the deploy of 12 Dec (14:27 UTC) to 13 Dec 09:00 UTC:** 29 Worker requests, 171 object requests,
0 errors. That is the owner's and these checks' own use: no outside visitors yet, so nothing here is a measurement of
visitors. Run the report (§6.2) for the current figures.

**Concurrent visitors.** There is no per-minute cap on the Free plan besides the limit per address (§2), so how many
can watch at once is set by the day's 100,000 Worker requests (estimates, from the page's 4 requests a minute):
- **all day:** 80,000 ÷ (4 × 1,440) ≈ 14 viewers at once, round the clock (17 with no reserve);
- **for one evening hour:** about 330 at once would use 80,000 in that hour;
- **a 5-minute burst of 100:** about 4% of the day;
- **behind one address:** about 30 pages at once before the limit turns the next away.

**A burst against a day.** 100 people arriving in 5 minutes make about 4,200 Worker requests over the next 15
minutes, about 400 a minute at the peak. That is 4% of the day, with no per-minute limit to meet. What uses up the day
is sustained watching:
- one tab left open all day is 5,760 requests;
- 17 such tabs use the whole free day;
- 1,000 ten-minute visits equal about 7 tabs open all day.

### 6.4 Free or Paid

**Stay on Free** while the report stays under 70% on most days. That is up to about 1,000 to 1,500 visits a day, as
when sharing with friends and aviation groups.

**Move to Workers Paid ($5 a month)** if any of these hold:
- the 85% warning fires on two days in a week;
- a post is expected to bring more than about 2,000 visits in a day (a large subreddit, a news mention);
- a blank `/api/*` until 05:30 IST would not be acceptable.

At 5,000 visits a day Paid would cost:
- **Worker requests:** 6.3 million a month, inside the 10 million included;
- **Durable Objects:** about 1 million requests a month, near the 1 million included (at most $0.15 over);
- **in all:** about **$5 to $6 a month**.

Paid also lifts the 10 ms CPU limit per request. No subscription was changed.

## 7. When it goes wrong

| What you see | What it means | What to do |
|---|---|---|
| 70% warning | A busy day | Look again in an hour. Hold back on sharing further today. |
| 85% warning | It may run out before 05:30 IST | Stop sharing today. If this repeats, plan for Paid (§6.4). |
| 95% warning, or the page says "used today's free allowance" | `/api/*` has stopped or will soon; the map still loads | Wait for 05:30 IST, or move to Paid, which takes effect at once. Nothing in the object is lost. |
| "Positions are paused until 05:30" | adsb.lol's 1,000 a day are used (its own allowance, separate from Cloudflare's) | Nothing; it resumes at 00:00 UTC. If it happens daily, ask adsb.lol for more (HOSTING.md §7.10). |
| "Positions are not coming in just now" | The feeds fail (the model says so) | `wrangler tail` for the alarm lines; `/api/health` `feeds`. |
| "Can't reach the airport model" / "Lost touch" | The Worker or object failing | `wrangler tail`; `/api/health`; the dashboard's error counts. Roll back if it began with a deploy (§8). |
| A blank airport and no message | The page itself failed | The browser console; `npm test` and `node tools/launch/startup.mjs` locally on the deployed revision. |
| `/api/health` `worker.limited` climbing while totals look normal | Ordinary visitors are being turned away | Raise `limit` in `wrangler.toml` and redeploy. |
| `/api/health` `worker.limiter` is `missing` | Deployed without the binding | Check `[[ratelimits]]` in `wrangler.toml` and redeploy. |
| "Site failing its health check" warning, or `/api/live` answers 404 while the page loads | A version without the Durable Object or the keys is deployed (as on 13 Dec, §8.2) | `node tools/deploy/verify.mjs`; roll back (§8.4); find which tool deployed it. |
| `verify.mjs`: "adsb.lol key in use (500 …)" | The keys are missing from the deployed version | Put them back (§8.3), or roll back. |

## 8. Review, deploy, roll back

### 8.0 Files to review

**First branch, `launch-prep` (merged 12 Dec, PR #1):**
- `worker/api.mjs` (new): the limit, shared answers, timeouts, 429 and 503.
- `worker/index.mjs`: uses it; the map made into text once.
- `worker/wrangler.toml`: `[[ratelimits]]`.
- `public/shared/net.js` (new): the loops, backoff, timeouts.
- `public/app.js`: the loops wired in; the board's failures; the status and stale states; the intro's tiles.
- `public/index.html`: the first `/api/live` asked early; the empty icon; the live region; the folded-panel CSS.
- `public/shared/cards.js`: `linkLine`, the gathering state.
- `tools/usage/` (new): the report, its sums and a fixture.
- `tools/launch/` (new): the hosted stand-in, the first-minute measurer and the visitor simulation.
- `test/api.mjs`, `test/net.mjs`, `test/usage.mjs` (new, in `npm test`); `test/support/` (Node hooks for the
  Worker's code).
- `public/shared/net.js` starts a request that is already due at once, not through a 0 ms timer: the overlaps harness
  (`test/vehicle-overlaps.mjs`) runs page timers only as it steps, and failed with the timer.
- `docs/LAUNCH.md` (this file), `docs/CARDS.md` (the status lines), `docs/HOSTING.md` §6.1 (points here).

**Not touched:**
- the model (`src/`) and the object (`worker/field.mjs`);
- routing and motion;
- tiles and the map version (3).

`worker/field.mjs` is also being changed in another session, for recording. Nothing here depends on that work, and
nothing here enables recording.

**Second branch, `deploy-checks` (13 Dec, for review):**
- `worker/wrangler.toml`: `[secrets] required` (§8.2).
- `tools/deploy/deploy.mjs`, `verify.mjs`, `checks.mjs` (new): the guarded deploy and the checks (§8.1, §8.3).
- `test/deploy.mjs` (new, in `npm test`): the checks on made-up answers.
- `worker/api.mjs`: a timed-out ask of the object is now cancelled (`AbortController`), not left running.
- `tools/usage/`: stale but high figures still warn; the site's health check (§6.2).
- `docs/LAUNCH.md`: this file. The old `n0tacp` address is replaced; the site is at
  `https://tiny-blr.notacp.workers.dev`.

### 8.1 Deploy (needs the owner's yes)

Always through `tools/deploy/deploy.mjs`, from a checkout of `main` with nothing uncommitted under `worker/`,
`public/`, `src/`, `authored/` or `tools/deploy/`. Production refuses other branches and untracked
deployment files. Dry runs also work on clean review branches. Both modes require both local tile sets
and check every file listed in their manifests before reading keys.
1. `npm run test:all`, which must print `ok` for every file.
2. `node tools/deploy/deploy.mjs`: builds the map and the static files, then a dry run. It must list
   `env.PER_ADDRESS (120 requests/60s)`, `env.ADSB_LOL_KEY ("(hidden)")` and `env.FLYITALYADSB_KEY ("(hidden)")`.
3. `node tools/deploy/deploy.mjs --yes`: the same, deployed, then the checks of §8.3. No migration is added, so the
   object and its stored data stay as they are.

The keys come from the environment or from `.env` at the root. They are written only to a private temporary file for
Wrangler (`--secrets-file`), deleted at once, and never printed.

### 8.2 Why the keys went missing on 12 Dec, and the outage of 13 Dec

**What happened.** Cloudflare **Workers Builds** (its Git integration) was connected to this GitHub repository for the
`tiny-blr` Worker. It was connected on 12 Dec, between the deploy of 12:07 UTC (`1c30380`, no build) and 14:14 UTC
(the first build); who connected it is in the account's audit log (§8.5). It built on every push, with no Wrangler
config: the configuration is in `worker/`, not at the root. So Wrangler makes an assets-only Worker: compatibility
date `2026-12-08` (its own default), no script, no bindings and no secrets.
1. **12 Dec, 14:17 UTC.** The PR #1 merge was pushed to `main` (`1c86403`). Build `8f4e2f91` uploaded version
   `1a10a29f`, not deployed.
2. **12 Dec, 14:27 UTC.** A new version takes its secrets from the Worker's **latest** version, not from the one
   serving visitors. So the deploy at 14:27 (`a512d2ff`) went live without `ADSB_LOL_KEY` and `FLYITALYADSB_KEY`:
   adsb.lol fell to the keyless 500 a day and FlyItalyADSB went off. The keys were put back by hand (`e37144a2`,
   `f6a5541b`).
3. **13 Dec, 08:44 UTC.** A documentation commit was pushed to `main` (`510b306`). Build `7673e3b4` made version
   `e2eb7719` and **deployed** it to 100%. `/api/live` and `/api/health` answered 404, and the page loaded with no
   aircraft. Rolled back to `f6a5541b` at 08:52 with the owner's yes; all checks passed after.

Pushes to other branches started builds too, but they failed without making a version (`7e6f560`, `dcdcaf3`, the first
`deploy-checks` push).

**Proof.**
- Each build's GitHub check run ("Workers Builds: tiny-blr") names the version it made:
  `gh api repos/notacp/tiny-blr/commits/<sha>/check-runs`.
- The local Wrangler logs (`~/Library/Preferences/.wrangler/logs`) show no write to the Worker at either time; the
  only writes are our deploy, the two keys and the rollback.
- An early guess, that another agent had uploaded them, was wrong.

**Release safeguards**
- The owner disconnected Workers Builds on 13 Dec. A subsequent test branch received no build check
  in three minutes and no new Worker version appeared. The tokens available could not read the setting
  directly. Keep automatic builds off. A Git checkout lacks the local map data and baked tiles.
- `worker/wrangler.toml` names the keys in `[secrets] required`. A deploy whose version would lack them now fails
  (Wrangler, API error 10057), instead of going live without them.
- `tools/deploy/deploy.mjs` uploads the keys with each version (`--secrets-file`). A stray upload in between makes no
  difference. Note that `e2eb7719`, with no keys, is still the latest version: a plain `wrangler deploy` today would
  lose them again.
- `tools/deploy/verify.mjs` checks the deployed version's bindings by name (§8.3) after every deploy.
- The usage agent checks `/api/health` every 30 minutes and warns if the site fails (§6.2).

**What the fix cannot do.** Anything with access to the account can still deploy over this Worker. Previews and
other tools must use a Worker name of their own (`tiny-blr-preview`), never `tiny-blr` (CLAUDE.md, AGENTS.md). Even
a preview upload to `tiny-blr` changes what the next deploy inherits.

### 8.3 After every deploy: the checks

`node tools/deploy/verify.mjs` (run by `deploy.mjs --yes`; any time on its own). Read only, except that it asks
`/api/live`, which wakes the model as a visitor would. Exit 1 if anything fails. It checks:
- **Bindings, by name, never values** (`wrangler deployments status`, `wrangler versions view`): `ADSB_LOL_KEY` and
  `FLYITALYADSB_KEY` as secrets, `FIELD` (the Durable Object), `PER_ADDRESS` (the limit), `ASSETS`.
- **The page and the map:** `/` is the page; `/api/airport?v=3` is the map, kept an hour.
- **Live flight data:** `/api/live` as the page expects, hosted, with aircraft. The newest report is at most 180 s
  old; it waits up to 3 minutes for a model just woken.
- **API health:** `/api/health` with the limit on and not failing, adsb.lol at 1,000 a day (500 means no key), and
  adsb.lol and FlyItalyADSB answering.

**If the check fails:**
1. Roll back to the last good version (below), and run `verify.mjs` again.
2. If only the keys are missing: from `worker/`,
   `grep -E '^ADSB_LOL_KEY=' ../.env | cut -d= -f2- | tr -d "\"'\r\n" | npx wrangler secret put ADSB_LOL_KEY`, and
   the same for `FLYITALYADSB_KEY`.
3. If a version you did not make is deployed: `npx wrangler versions list` shows who and when; roll back, then find
   the tool that made it.

### 8.4 Roll back (keeps the object's data)

`cd worker && npx wrangler rollback <version>`. The last good version is `f6a5541b` (`1c86403` with both keys, live
since 13 Dec 08:52 UTC); `npx wrangler deployments list` shows the others. Or check out a good commit and deploy it
through §8.1. Both change only code:
- the Durable Object's class, name and migrations (`v1`) are unchanged, so its storage (state, routes, identities,
  adsb.lol's count) stays;
- never delete the Worker or the Durable Object namespace to roll back: that deletes the stored data.

### 8.5 The audit log

The account audit log would say who connected Workers Builds, and when. Neither token at hand can read it:
- the usage token answered "Authentication error" (code 10000) on both `/audit_logs` and `/logs/audit`;
- Wrangler's login has no audit scope.

To look, either:
- open the dashboard: Manage Account → Audit Logs, filtered to Workers, on 12 Dec 12:00 to 14:20 UTC; or
- add *Account → Audit Logs → Read* to a token (*owner*).

The builds themselves are proven by the check runs above.

## 9. Checking it again

```sh
npm run test:all                           # all of it; the new files print api: ok, net: ok, usage: ok, deploy: ok
node tools/deploy/verify.mjs               # the live site, now (§8.3)
node tools/deploy/deploy.mjs               # build and dry run, nothing deployed (§8.1)
node tools/replay.mjs                      # motion: the same output as at 1c30380
node tools/launch/visitors.mjs             # the §5 table
node tools/usage/report.mjs --fixture tools/usage/fixture.json --now 2026-12-12T12:20:00Z

# The first minute, as in §4 (ROOT= another checkout to compare; MODE=warm|cold|quiet|down; FAIL=n; LIMIT=n):
MODE=cold node tools/launch/hosted.mjs 8930 &
node tools/launch/startup.mjs --port 8930 --mobile --slow --for 240 --shot /tmp/cold.png
# The page's loops in a browser: hidden tab, panel toggles, a first failure.
FAIL=1 node tools/launch/hosted.mjs 8932 &
node tools/launch/loops.mjs --port 8932
# The object through rests (§10): before/after by idle time, on the fixture or a local recording with a plan.
ROOT=../tiny-blr node tools/launch/lifecycle.mjs --evict 140              # another checkout, grace off
node tools/launch/lifecycle.mjs --evict 140 --grace 300                   # this one, off and with 5 minutes
# The page after a rest, in a browser: the real object, watched 2 min, left IDLE s, then the visitor.
MODE=return IDLE=300 IDLE_GRACE_MS=300000 node tools/launch/hosted.mjs 8941 &
node tools/launch/startup.mjs --port 8941 --mobile --slow --full --for 170
# The real limiter, locally (only /api/health is asked, so no feed is woken):
cd worker && npx wrangler dev --port 8941 --local
for i in $(seq 125); do curl -s -o /dev/null -w '%{http_code}\n' localhost:8941/api/health; done | sort | uniq -c
```

Last run, 12 Dec 2026, on `launch-prep`:
- **`npm test`:** all 16 files pass (4 min 48 s; 4 min 45 s at `1c30380`).
- **Replays:** default and hosted, identical to `1c30380`.
- **`loops.mjs`:** all checks ok.
- **`wrangler dev`:** 120 × 200 then 429, with `Retry-After: 60` and `no-store`; POST 405, unknown 404, HEAD 200.
- **`wrangler deploy --dry-run`:** 822 KiB, `env.PER_ADDRESS (120 requests/60s)`.

## 10. The first real aircraft after a rest (14 Dec 2026, branch `claude/first-aircraft`)

The question: how soon does a visitor see real aircraft, especially when nobody has visited for a while, and can that
be made sooner without inventing anything? Baseline `da3e45c`. Nothing was deployed and no feed was asked: everything
below is offline, on recordings, at their own times.

### 10.1 What happens on the first ask after a rest

1. `index.html` asks `/api/live` before any code loads (§4). The Worker (`worker/api.mjs`) has no kept answer, so it
   asks the object.
2. **The object.** If it was put away (Cloudflare: 70 to 140 s after its last request or alarm), the constructor runs
   and `load()` reads seven keys: `state`, `learned`, `standFixes`, `routes`, `identities`, `lol`, `watch`.
   `World.restore` takes back:
   - parked aircraft, each until its own end (at most 16 h);
   - a memory of each track (role, phases, line), for 6 h, used only if the same aircraft is heard again within 20 min;
   - events, runway use (under 30 min), and the hosted delay.

   Positions (fixes) are never stored, so no track can be drawn until it is heard again.
3. **The wake.** `fetch` sees a rest, starts the watch afresh if the rest was over 10 min, and sets an alarm for now.
   It answers at once, from the World as it is, before that alarm's poll. The Worker keeps that answer 2 s.
4. **The first alarm** asks adsb.lol, if its pace and count allow, and FlyItalyADSB. It takes the reports in, then
   lays lines over the following 100 ms alarms (3 route searches each).
5. **The page's next ask** (15 s later) gets the new lines. Each line starts at the time its report was heard.
6. **Drawing.** The page draws `delay + kept/1000 + 15` s behind: at least 90 s. An aircraft appears when the time
   drawn reaches its line's start, so about `delay + 45 s − the report's age` after the first poll.

**Two waits, overlapping.** The page's own download comes first: the map was usable at 10.7 to 13.3 s on the desktop
and 57 to 58 s on the slow phone (§10.4). The history wait, about 90 s after a rest, runs at the same time because of
the early ask. On a slow phone the downloads hide most of it; on a desktop it is most of the wait.

### 10.2 Three faults found on the way (all before this branch)

1. **Old lines carried across a rest, once the object had been put away.** `World.ingest` restored a remembered track's
   line from storage without the rule it applies to tracks still in memory: after a rest, only a ground line a page may
   still be drawing is kept. After a 15-minute rest, VTIYJ was drawn where it had been 12 minutes before, 21 km out,
   then moved to where it was now heard in 95 s. Every "first aircraft at 15 s" after a 5 or 15-minute rest in the
   baseline column below is this fault.
2. **A carried-over delay made returns slower than a first start.** `World.restore` took back the delay and its last
   gaps after any rest. Six old gaps, one of them 90 s, and an intake clock 15 minutes old let the delay jump at once
   to 126 s. It reached the 150 s ceiling within three minutes. Visitors returning after 30 min to 4.5 h waited 49 to
   106 s for a first aircraft, against 34 to 89 s once fixed.
3. **The answer made at the moment of waking held every old line.** The object was still in memory (a rest of one to
   about three minutes), and that answer was built before the wake's poll. Ten aircraft were held where they had
   been 4 to 6 minutes before, for up to 15 s, under "Aircraft are on the map."

### 10.3 What changed

- `src/world.mjs` `ingest`: on the first poll after a rest, remembered lines are cleared by the same rule as lines held
  in memory (one shared condition, `stillDrawn`). This holds whichever later poll the aircraft is heard in.
- `src/world.mjs` `restore`: the delay and its gaps are taken back only while a page may still be drawing from before
  the rest (`delay + lateMs`), and only if they are numbers. Otherwise the delay is found afresh by `followGaps`, taken
  whole as on a first start, so it is never below the hosted least of 45 s. How the delay is computed is unchanged.
- `worker/field.mjs` `fetch`: after a rest, or when started afresh from storage, every answer leaves out lines that end
  before the time the page draws, until a poll is taken in. That covers every answer, not only the first: the wake's
  poll can wait seconds on the feed.
- `worker/field.mjs`: **a grace after the last viewer**, `IDLE_GRACE_MS` (`wrangler.toml`: 5 minutes).
  - The same alarms, the same pace (`src/pace.mjs`) and the same adsb.lol count keep going after the last page asks.
  - At most 100 adsb.lol grace asks per UTC day, a tenth of the keyed allowance.
  - None once only adsb.lol's reserve (20%) is left.
  - A count from an earlier UTC day counts as 0; a clock that steps back holds no grace open.
  - Its end is an ordinary rest.
  - `/api/health` shows `adsbLol.grace` (today's grace asks) and `adsbLol.graceMs`.
- `tools/launch/lifecycle.mjs`: the object's whole life, simulated (§10.7).
- `tools/launch/hosted.mjs`: `MODE=return` serves the real object to the browser after a first viewer and a rest.
- `test/lifecycle.mjs`: in `npm test`.

Not changed:
- the page;
- how the delay is computed;
- interpolation and the movement rules;
- the request limit, the deploy scripts, and the meaning of every API field.

Nothing is extrapolated over the time nobody watched, no line already drawn is rewritten, and every report keeps the
time it was heard.

### 10.4 Measured

**The simulation** (`tools/launch/lifecycle.mjs`):
- the real `Field` and `World` in Node, with storage that keeps its alarm;
- the object put away after 140 s idle (also run at 70 s: the same figures);
- the Worker's shared answer, and a page asking every 15 s and drawing as `app.js` draws;
- adsb.lol answered from the owner's local recording (`data/positions.ndjson`, not committed), in stretches with a
  report every 6 s and no holes, at the recording's own times;
- one sample per case, deterministic.

A viewer watches 2 minutes, leaves, and comes back after the idle time; times are seconds from the return's first ask.
- "Warm": another viewer has watched for 10 minutes.
- "First": nothing stored.
- In each cell: first live aircraft / first moving, then live aircraft at 15, 30, 60, 90 and 180 s, then the delay
  in seconds at the end of the visit.

| Idle | Baseline `da3e45c` | This branch, grace off | This branch, grace 5 min (shipped setting) |
|---|---|---|---|
| warm | 0 / 0 · 12 13 13 11 12 · 107 | the same | the same |
| first start | 15 / 58 · 1 2 11 11 13 · 60 | the same | the same |
| 1 min (still in memory) | 0 / 0 · 10 9 13 10 10 · 75 | the same | 0 / 0 · 10 10 13 10 10 · 74 |
| 5 min | 15 / 36 · 2 2 2 4 11 · 91 (the 2 at 15 s are fault 1) | 61 / 90 · 0 0 0 7 10 · 60 | **0 / 0 · 9 9 8 7 11** · 95 |
| 15 min | 15 / 15 · 2 2 2 4 7 · 132 (fault 1) | 65 / 84 · 0 0 0 6 9 · 60 | the same as grace off |
| 30 min | 49 / 105 · 0 0 0 2 10 · 131 | **34 / 93** · 0 0 3 5 10 · 60 | the same |
| 60 min | 106 / 107 · 0 0 0 0 10 · 150 | **89 / 90** · 0 0 0 8 10 · 59 | the same |
| 4.5 h | 85 / 90 · 0 0 0 2 9 · 150 | **69 / 76** · 0 0 0 9 10 · 60 | the same |
| 16.8 h (overnight) | 32 / 49 · 0 0 13 13 15 · 56 | the same | the same |

- **Parked aircraft**: none in these stretches.
- **Empty feed** (a quiet airport): no aircraft and no false ones in any case. The page says "Gathering" or "No
  aircraft".
- **Aircraft drawn but last heard over 150 s before the time drawn**: warm viewing has 6 to 9 of them, and so do the
  1-minute return and the 5-minute return with grace. This is the hosted model holding an aircraft where it was last
  heard (World.prune), the same on both sides. It is not counted as live.

**In the browser** (`MODE=return`, `startup.mjs`): the same recorded instant (return 30 Nov 05:18 UTC after a 5-minute
rest), headless Chrome, software WebGL, one run each. Times are seconds from navigation.

| Case | Map usable | First aircraft drawn | First moving | Moving after map usable |
|---|---|---|---|---|
| Desktop, grace off | 10.9 | 61.6 | 89.4 | 78.5 |
| Desktop, grace 5 min | 13.3 | 5.5 | 5.5 | **0** |
| Phone, slow, grace off | 56.7 | 59.8 | 89.7 | 33.0 |
| Phone, slow, grace 5 min | 58.3 | 52.0 | 52.0 | **0** |

- **Errors and requests**: 0 page errors. 14 `/api/live` asks in each 170 s phone run, with grace on or off.
- **Panel, desktop, grace off**: it said "No aircraft on the map just now." at 5.7 s, then counted down "Catching up…".
  §10.6 says why.
- **Panel, grace on**: "· 10 aircraft moving" from the first answer.
- **Map times**: the map-usable time differs by up to 2.6 s between runs of the same page, which is noise.

**What is left of the wait.** A return within the grace has no wait beyond the page's own download. Any other return,
or a first start, waits for the history: about `delay + 45 s` after the first poll, less the report's age. In these
cases that was 34 to 89 s to the first aircraft and 76 to 93 s to one moving. A first start and the overnight return
show 15 to 32 s only because their first answer carries a delay of 12 s, below the hosted least (§10.9). On a slow phone
some of it hides behind
the download.

### 10.5 Options compared

| Option | Helps | Costs | Taken |
|---|---|---|---|
| Do nothing | – | – | No: faults 1 to 3 |
| Restore recent history, bounded | Returns within the display window (90 to 195 s after the last poll) | Nothing new: the memory and the delay are already stored | **Yes, as the bound** in 10.3 |
| Grace of 5 min after the last viewer | Returns within 5 min: aircraft at 0 s instead of 27 s | Per grace, measured: 5 adsb.lol asks, 46 alarms, 46 rows written (290 kB) while busy; 1 ask and 1 alarm on an empty feed | **Yes**, capped and switchable |
| A slow rolling buffer all day | Needs reports within the display window at the return | See below | No |

**Why not store positions.** A report older than the display window can only be drawn by crossing the time nobody
watched. Within the window, the stored ground lines already cover it (fault 1's rule). Storing fixes would add writes
for no visible gain.

**Why not a buffer.**
- **adsb.lol**: the buffer helps only if its newest report falls within about 90 s of a return. That means asking
  every 90 s or less, round the clock: at least 960 adsb.lol asks a day, which is the whole keyed allowance of 1,000.
- **FlyItalyADSB** at its 20 s pace fits its 300,000 a month (4,320 a day), but it hears no ground traffic at BLR.
- **Either way**, it keeps the object as busy as round-the-clock watching: about 20,000 object requests and 6,000 to
  7,500 GB-s a day, 46 to 58% of the free plan's duration (§6.3). That is spent for visitors who may not come.

### 10.6 Costs and limits of the grace

| | Per grace (5 min) | A day: no visitors | A day: 24 visits of 5 min (simulated, empty feed) | A day: watched round the clock | 100 at once |
|---|---|---|---|---|---|
| adsb.lol asks | 5 busy, 1 quiet (measured) | 0 | 48 → 72 (+24; 22 counted on the new UTC day) | 361 → 361 (no grace while watched) | as one viewer, plus at most one grace after the last leaves |
| Object alarms | +46 busy, +1 quiet | 0 | 72 → 96 | unchanged | unchanged |
| Rows written | +46 busy | 0 | 312 → 336 | unchanged | unchanged |
| Worker requests | 0 (no page asks) | 0 | 0 | 0 | 0 |

- **Ceilings.** At most 100 adsb.lol grace asks a day, that is about 20 busy graces. The grace can only make the
  object poll at times it otherwise would not, so with it the object can never cost more than round-the-clock watching
  (the §6.3 figures: 46 to 58% of the free plan's duration, about 20% of its requests). Twenty busy graces are about
  920 alarms and 920 rows (under 1% of each daily allowance). Their duration is estimated at 525 GB-s (4%), from §6.3's
  measured 35 to 42 s active per watched minute. That is an estimate scaled from measurement, not measured for the
  grace itself.
- **Resets.** adsb.lol's count, and with it the grace count, start again at 00:00 UTC (05:30 IST), as do Cloudflare's
  daily allowances.
- **When an allowance runs out.**
  - adsb.lol: the grace stops at 80% of the count. At 100% adsb.lol is not asked and the panel says so (unchanged).
  - A 429 or a 403: the source rests as before (`feeds.positions`), and its rest holds through the grace. A grace
    while adsb.lol rests still asks FlyItalyADSB every 20 s, at most 15 times; that is far inside its 300,000 a month.
  - Both feeds down: the grace asks nothing useful, and ends after 5 minutes.
- **Visitors.** The upstream asks do not grow with viewers: fifty viewers leaving together cause the same asks as one
  (`test/lifecycle.mjs`).
- **A quiet airport.** At the still pace (one ask every 240 s) the object is put away between grace polls and started
  afresh by each alarm. A return then is drawn like a short rest, not seamlessly. That is honest, and it only happens
  when nothing moves.

**Assumptions not checked against Cloudflare:**
- whether this object, with no WebSockets, counts as hibernatable between alarms (billed or not while idle);
- whether alarm retries count twice.

The duration estimate above assumes it is billed while idle in memory, the worse case.

### 10.7 Tests and checks (14 Dec 2026)

- `npm test`: every file passes, including `test/lifecycle.mjs`, except `vehicle-overlaps`, which fails the same on
  `da3e45c` (below).
- `test/lifecycle.mjs`, on the committed fixture. Run against `da3e45c` (`ROOT=`), it fails its first case: VTIRO
  drawn from 250 s before the return. It checks:
  - put away during a 4-minute rest: no line from before the rest, the delay of a first start and never below 45 s;
  - the same, with one aircraft heard only in a later poll after the rest: still no line from before it;
  - kept in memory through the same rest: the waking answer holds no old line, and none remains a minute on;
  - with the grace: live and moving at 0 s; without it, nothing moving by 30 s;
  - the grace stops on its own; at 0 nothing is asked once the page stops;
  - the count: 100 grace asks a day, none from the reserve, yesterday's count is today's 0, an older stored count
    without `grace` still works;
  - a hidden tab back within the grace; two pages waking it at once (one alarm chain); fifty viewers;
  - a write that fails, then the object stopped partway: no more than one extra ask, and aircraft again after it;
  - broken stored state (a broken line for an aircraft that is heard, a delay that is not a number, memory entries that
    are not records) and state a day old:
    live aircraft, none old, and a delay of at least 45 s.
- **Review** (an independent read, 14 Dec): it found that the first version of this branch still carried an old line
  for an aircraft heard only in a later poll, and that its fresh delay was stepped up from 12 s (20 to 30 s after a
  short rest). Both are fixed above, and each has a case in `test/lifecycle.mjs` that fails without the fix. The
  figures in §10.4 are from after the fix (the first version's table was 25 to 35 s too kind to returns without the
  grace).
- **Second review** (14 Dec, of `342d905`): the fixes hold; a stored memory entry that was not a record made every
  poll after a rest throw, and the alarm retried, asking adsb.lol each time. Guarded, with a case.
- **`vehicle-overlaps`** (a browser check in `npm test`), on `87c85e0`: fails, as it does on `da3e45c`, with the same
  figures (`positions`, aircraft × airside service vehicle 303 s, 2 pairs, mostly an apron bus). It was skipped before
  in this worktree for want of a browser, so those results only cover that checkout. The combined suite passed with the local
  X-Plane airport layout installed. See docs/LAWS.md law 7.
- **Replays** (`tools/replay.mjs`): default, `--hosted --page-every 15000 --kept 30000`, `--alarm-gap 100`, and
  hosted with the ground thinned to 30 s. All byte for byte as at `da3e45c`.
- **Laws harness** (`node test/laws.mjs`, run on `5c51e81` and again on `87c85e0`): fails, with the same 29 broken rows on
  `da3e45c` and on this branch, line for line
  (most in `npm start` mode, which the hosted changes do not reach; 6 in hosted). This branch adds none and removes
  none; the rows are the movement session's (docs/LAWS.md §8).

**Return after a short rest (integration check, 14 Dec).** The history panel retains the original watch for
up to ten minutes. The Worker separately records `gatheringSince` on wake. Until the displayed time reaches
that timestamp, a page without a visible flight or a known countdown says “Gathering flight positions”.
Earlier responses fall back to `watching`. With five minutes of grace and recorded traffic starting at
05:10:59.672 UTC on 30 Nov, returns after 7, 8 and 9 minutes all showed gathering before the countdown.
The lifecycle test also checks a restart during that wait and the eventual quiet state on an empty feed.

### 10.8 Switch and rollback

- **Off:** set `IDLE_GRACE_MS = "0"` in `worker/wrangler.toml` and deploy through `tools/deploy/deploy.mjs` (the
  owner's yes, §8.1). The object then rests a minute after the last ask, as before. The fixes in §10.3 stay: they
  change only what is restored and the waking answer.
- **Whole branch:** `npx wrangler rollback <previous version>` (§8.4); the stored data is kept.
- **Stored data:** nothing to migrate or undo. Older code ignores the additional `lol.grace` and `watch.gatheringSince` fields.

### 10.9 Left, and whose

- **Movement / laws session (World, not changed here):**
  - After a rest while the object is still in memory, the first report after it records a gap as long as the rest
    (`addFix` keeps gaps under 10 minutes). That pushes the delay up for the returning viewer.
  - Tracks not heard again after such a rest are laid again where they were last heard, until pruned (about 45 s
    here).
  - In warm viewing, aircraft last heard 5 to 11 minutes before, two of them in the air, are still drawn where they
    were last heard.
- **The first answer after a cold start carries `delay` 12** (`World` `DELAY_MS`, before the first poll). The page
  draws 57 s behind, below the hosted least, and then slows to about 90 s (unchanged, as before). It makes a first start
  look faster than a return, which now starts at 45 s. The movement session should decide whether a hosted World
  should start at 45 s.
- **Not covered by the simulation:** the harness runs each alarm to its end before the next request, so it cannot show
  real interleaving inside one object. It asks adsb.lol only, so a FlyItalyADSB answer during the grace, a 429 rest and
  both feeds down are checked by reading the code, not by a test. `look()` copies the page's drawing rules; it is not
  the page's own code (the browser runs in §10.4 are).
- **Owner:** whether 5 minutes is the right grace. There are no visitor figures yet; the 11 Dec note behind
  `WATCH_GAP_MS` (a watch restarted three times in 12 minutes) suggests returns within a few minutes are common.
