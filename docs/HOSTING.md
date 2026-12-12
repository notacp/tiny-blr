# Hosting: Tiny BLR on Cloudflare, free plan first

Written 4 Dec 2026 for Claude Code. The owner will put the page on the public web. `HANDOFF.md` §8 holds. No
model calls. Nothing here is deployed without the owner saying so: deploying, creating accounts, and making a
repository public are his steps or need his yes each time.

## 1. Decided by the owner, 4 Dec 2026

- **Cloudflare**, on the free plan to begin with, at a `workers.dev` address (no domain of his own).
- **The source is public under the GPL.** That settles the X-Plane share-alike question of `docs/DATA.md` §6.2.
- **Airline names, colours and tail art stay** (`LOGOS` as it is).
- Not decided yet: listening for 10 minutes after the last viewer leaves (`docs/ROUTES.md` §4.2), and writing to the
  position networks (§6 below). Neither blocks the trial.

## 2. What has to be true on Cloudflare

Today `server.mjs` is one Node program that stays up: it holds the `World` in memory, runs seven timers (positions
every 6 s, look-ups, weather…), reads and writes files in `data/`, and serves the page and four `/api/` routes.
Cloudflare has no program that stays up, but it has one thing that fits: **a single Durable Object** that holds the
`World`, wakes itself with an alarm, and keeps its state in its own storage. A Worker in front serves `/api/*` from
it; the page and tiles are static assets.

Free-plan limits that decide whether this works (from Cloudflare's pages on 4 Dec 2026; check them again):

| Limit | Free plan | What it means here |
|---|---|---|
| CPU for one invocation | 10 ms | One model step (a poll taken in, plans relaid) must fit, or be split. **Not measured.** |
| Memory | 128 MB | `World`, the map and graph (3,454 nodes), the stand data. **Not measured.** |
| Requests | 100,000 a day, then errors | Every viewer's poll is one. At a poll every 2 s that is about 55 viewer-hours a day |
| Durable Object time | 13,000 GB-s a day | Awake all day at full memory is about 11,000: fits, narrowly. Sleeping when nobody watches helps |
| Static assets | 20,000 files, 25 MiB each | `public/` is 5,745 files, 563 MB, largest 11 MB, before trimming. Requests for them are free |
| Paid plan, if needed | $5 a month | Lifts the CPU cap and the daily request limit. The owner would rather not |

## 3. Step one: a one-day trial that answers three questions

Do only this first, and stop with the answers. No porting of the whole server yet.

1. **CPU.** In plain Node, time what the server does for one poll (`positions` to the end of the model's step) over
   `tools/fixtures/positions.ndjson` and over the 4 Dec stretch: median, 99th percentile, worst, in ms of CPU. Then
   the same inside `wrangler dev` (local, no account needed) in a Durable Object's alarm. If the worst is over
   10 ms, say what the step spends it on and whether it splits cleanly across alarms (route planning for one
   aircraft a turn, say).
2. **Memory.** The heap with the map loaded and 40 aircraft followed.
3. **Do the feeds answer a Cloudflare address?** This one needs a deployed Worker, so it needs the owner's account
   and his yes: a Worker that fetches each source once (adsb.lol with the key as a secret, adsb.fi, VRS routes,
   adsbdb, aviationweather, Open-Meteo) with the project's User-Agent and reports status and count. Some networks
   refuse data-centre addresses; better to know on the first day.

Write the three answers in §7 and stop. If CPU or memory does not fit and cannot be made to, the fallback is §5.

## 4. If the trial passes: the port

Keep `src/` and `public/shared/` as they are wherever possible; the model is the valuable part and its tests must
keep passing in Node.

- **`worker/`** (new): the Worker, the Durable Object, `wrangler.toml`. The object owns the `World`; its alarm
  replaces `setInterval`; its storage replaces `data/*.json` (state, routes, aircraft, learned, stand fixes, the
  adsb.lol counter). `data/positions.ndjson`, `debug-live.json` and `server.log` are not kept in production.
- **Node-only imports to deal with:** `node:http`, `node:fs/promises` and `node:path` in `server.mjs`;
  `readFileSync` in `src/world.mjs` (the stand rules: import the JSON or pass it in). The map (`data/airport.json`
  with the X-Plane layer) is built at deploy time and shipped, not fetched from OpenStreetMap at start.
- **One answer for every viewer.** `/api/live?have=…` gives each viewer his own answer, so every poll would reach
  the object. Make the snapshot the same for all (the full paths, or parts fetched by their hash as static-like
  URLs) and let the Worker cache it for 2 s. Keep the wire size near `docs/SMOOTHNESS.md` §6's.
- **Resting.** Keep "ask only while someone watches": the object stops its alarm `IDLE_MS` after the last poll and
  starts it on the next. adsb.lol's 1,000 a day is the same for one viewer or a thousand.
- **What ships** (`tools/deploy/assets.mjs`, new): the page, `public/models`, `public/ground` as the page needs it,
  and of the tiles only what `tiles.js` loads: `public/tiles-styled/{0..5}` and its manifest, plus `public/tiles`
  where a styled tile is missing. Not `painted/`, `rejected/`, `meta/`, the `.txt` lists. Report files and MB.
  The tiles are not in git; the deploy reads them from the owner's disk. Long cache headers on tiles, with the
  bake's version in the path or query so a new bake is seen.
- **Secrets:** `ADSB_LOL_KEY` as a Worker secret. `FAL_KEY` is never deployed. `AIRPORT_FEED` stays off.
- **`npm start` still runs the Node server** for local work; both use the same `src/`.

### 4.1 The plan for `worker/` (proposed 4 Dec 2026, not built yet)

Done so far, in `src/`, with every test and replay figure unchanged:
- **`World.deferred`.** A host that sets it to a Set gets a poll that only takes the reports in. Then each
  `World.updateNext(now)` does one piece for one aircraft:
  - its new plan, when one is due; or
  - the rest of bringing it up to date (role, stand, whether a new plan is due).
- **After the last piece**, `synthesise` and `prune` run, as they did after the updates.
- **`npm start` and the tests** leave `deferred` unset and do all at once, as before.
- CPU per alarm is in §7.5.

What `worker/` would be:

1. **`worker/wrangler.toml`.**
   - One Worker, and one SQLite-backed Durable Object class, `Field`.
   - An assets binding for what `tools/deploy/assets.mjs` lists.
   - `compatibility_flags = ["nodejs_compat"]`, and the secret `ADSB_LOL_KEY`. No `FAL_KEY`; `AIRPORT_FEED` off.
   - `UA_CONTACT` as a plain variable, set by the owner.
2. **`worker/index.mjs`, the Worker.**
   - `/api/live` asks the object, and keeps its answer in the edge cache for 2 s: one answer for every viewer.
   - `/api/health` gives counts only. Everything else is a static asset.
   - It writes nothing, and its errors carry no paths.
3. **`worker/field.mjs`, the object.**
   - **The map:** the built map (`data/airport.json` with the X-Plane layout and calibrated stands, by
     `tools/deploy/map.mjs`, from `tools/trial/build.mjs`) is imported as a JSON module. The `World` is made from it
     as the object wakes: 1 ms (§7.2).
   - **Taking in a poll (one alarm):** `positions` every 6 s while someone has asked within `IDLE_MS`, then
     `ingest`.
   - **Pieces:** one `updateNext` per alarm, every 100 ms while pieces wait; at most 34 waited, and they were done
     within 2.3 s, inside the 6 s.
   - **I/O-bound jobs in the alarms between pieces:** route and aircraft look-ups, the weather every 10 min, the
     nowcast every 15 min. One fetch an alarm; they cost little CPU.
   - **Storage replaces `data/*.json`:** `world.dump()` every 15 s, and restored on waking. Also the routes and
     aircraft found, `learned`, the stand fixes, and adsb.lol's daily count.
   - **Resting:** the alarms stop `IDLE_MS` after the last `/api/live` and start again with the next.
4. **Node-only code to move out of the way.** The trial only got round these with a stand-in for `import.meta.url`.
   - **`src/world.mjs`** reads `authored/vobl-stands.json` with `readFileSync` as it loads. Move that read to a small
     Node-only module that `server.mjs` and the tests import. The worker imports the JSON and passes the rules in,
     as `World` already allows.
   - **`src/config.mjs`** finds `.env` from `import.meta.url`. Keep the addresses and constants there, and move the
     reading of `.env` and the paths (`ROOT`, `DATA`, `PUBLIC`) to the Node side. In the worker, the key and
     `UA_CONTACT` come from the environment's bindings.
   - **`src/live.mjs`** uses `node:crypto` (md5 marks for each line) and `node:zlib` (gzip). In the worker,
     Cloudflare compresses, and the marks would be a small hash in plain JavaScript, shared with Node, so `slim`
     works in both.
5. **`tools/deploy/assets.mjs`.** It lists what ships, as §4 says: the page, `public/models`, the ground the page
   uses, `public/tiles-styled/{0..5}` and its manifest, and `public/tiles` where a styled tile is missing. It
   reports the files and MB. Not `painted/`, `rejected/`, `meta/` or the `.txt` lists. Tiles get long cache headers,
   with the bake's version in the path.
6. **Tests.**
   - The Node tests stay as they are.
   - `tools/replay.mjs --alarm-gap 100` measures the motion as the object runs the model, against
     `--page-poll` (§7.5).
   - A short check under `wrangler dev`: `/api/live` answers, and the alarms run.

**Two questions before building it:**
- **The motion cost of one piece per alarm (§7.5).** It is small but real, and should be understood first.
- **The feeds.** On Cloudflare, adsb.fi does not answer (§7.1), so positions would come from adsb.lol alone. Its
  1,000 asks a day are spread over 8 h of viewing (`ADSB_LOL_HOURS`): about every 10 s while the field is busy, and
  every 86 s while it is still. Today adsb.fi fills in every 6 s. Until adsb.fi lets Workers through (§7.3), the
  page on Cloudflare would update less often than the page today.

## 5. The fallback, if the free plan does not fit

Keep the Node server exactly as it is on a machine that stays on (the owner's, or a free virtual machine), reached
through a Cloudflare Tunnel, with the tiles as Cloudflare static assets. No port. Write up what it would take; do
not set it up without the owner.

## 6. Before the page is public

1. **Licence.** Add `LICENSE` (GPL; check which version the X-Plane Gateway's terms need before choosing 2 or 3)
   and a `NOTICE` listing what is not ours and its licence: three.js (MIT), the Blender skills in `.claude/skills`
   (MIT), OpenStreetMap (ODbL), X-Plane Gateway data (GPL), Sentinel-2, ESA WorldCover, Meta/WRI canopy height
   (CC BY 4.0), VRS standing data (CC0), adsbdb, Open-Meteo (CC BY 4.0). Say plainly that the baked tiles are not
   in the repository and how they are made. No key is in the history (checked 4 Dec: `.env` was never committed).
2. **The credit line** still says "Flights bengaluruairport.com"; that feed is off: take it out. Add, small: not
   affiliated with the airport or any airline; not for navigation.
3. **The stand rules** (`authored/vobl-stands.json`) are facts taken from AAI's eAIP, which is AAI's copyright. Say
   so in `NOTICE`. Whether to ask AAI is the owner's call.
4. **The position networks.** adsb.lol and adsb.fi are free for non-commercial use; a public page with no adverts
   should be within that, but nobody has asked. Draft one short message to each (and to airplanes.live, who asked
   for one) for the owner to send: what the page is, that it is free and carries no adverts, one poller however
   many viewers, the rate. Sending is his.
5. **No adverts, payments or analytics that sell data.** Cloudflare's own free web analytics is fine.
6. **Safety:** no route that writes; `/api/health` gives counts only; errors do not leak paths; a limit on requests
   per address if the free plan allows one.
7. **A look on a phone**, and the first load's weight on a slow connection.


### 6.1 The request limit, prepared and not applied (12 Dec 2026)

**Superseded by docs/LAUNCH.md §2** (built, not deployed): 120 a minute per route and address, in `worker/api.mjs`,
with the page backing off (`public/shared/net.js`). The draft below is kept as it was.

A workers.dev address has no Cloudflare zone, so a dashboard rate-limiting rule (WAF) cannot apply to it; that needs a
custom domain. On workers.dev the limit is the Workers Rate Limiting binding
(https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), checked in `worker/index.mjs`. Only
`/api/*` runs the Worker (`run_worker_first`); the page and tiles are served as static files and are not limited.

The page asks `/api/live` every 15 s (4 a minute); a reload asks `/api/airport`, `/api/live` and `/api/board` once.
Limit: 60 API requests a minute per address, per Cloudflare location (approximate; Cloudflare's own advice is that
addresses are shared, so the limit is set well above one viewer's need: a school or office behind one address can
have about a dozen open pages before any is turned away).

`worker/wrangler.toml`:

```toml
[[ratelimits]]
name = "PER_ADDRESS"
namespace_id = "1001"

  [ratelimits.simple]
  limit = 60
  period = 60
```

`worker/index.mjs`, at the start of the `/api/` branch, before the object is asked:

```js
// One address may ask the API 60 times a minute (docs/HOSTING.md §6.1); a page asks 4.
const who = req.headers.get('cf-connecting-ip') ?? ''
if (env.PER_ADDRESS && !(await env.PER_ADDRESS.limit({ key: who })).success) return new Response(JSON.stringify({ error: 'Too many requests; try again in a minute.' }), { status: 429, headers: { ...json, 'Retry-After': '60' } })
```

The page already treats an error answer as "trying again" and keeps drawing what it has.

## 7. Results

### 7.1 The trial, 4 Dec 2026

The scripts are in `tools/trial/` (`cpu.mjs`, `profile.mjs`, `build.mjs`, `worker/`, `feeds/`). The map is the one
the server builds: `data/airport.json` with the X-Plane layout and the calibrated stands. Three recordings were used:
`tools/fixtures/positions.ndjson` (66 min, 14 aircraft at most), the 4 Dec stretch (`igo384l.ndjson`, 40 polls) and
the server's own recording from 4 Dec (`data/positions.ndjson`, 1,678 polls, 31 aircraft at most). CPU means one
poll's `World.ingest`: the fixes taken in, the plans relaid and the lines spliced.

**1. CPU: does not fit 10 ms as it stands.**

| ms of CPU per poll | standard fixture | 4 Dec stretch | 4 Dec recording |
|---|---|---|---|
| Node: median / p99 / worst | 7.1 / 27.7 / 44.9 | 3.2 / 17.9 / 17.9 | 4.6 / 37.5 / 83.0 |
| `wrangler dev`, in a Durable Object: median / p99 / worst | 6 / 22 / 44 | 3 / 17 / 17 | 4 / 34 / 82 |
| polls over 10 ms (`wrangler dev`) | 19 of 158 | 2 of 40 | 273 of 1,678 (16 %) |

- **Excluded from the Node row:** the first poll of a run (warm-up) is left out: it took 66.8 ms and 36.0 ms. The
  4 Dec recording has no such split.
- **The alarm run:** an alarm per poll, as the port would run, gave the same figures over 260 polls (median 4,
  p99 20, worst 23). The local alarms fire about once a second, and the run stopped there. The rest was timed in one
  request to the same object. workerd's clock reads whole milliseconds.
- **Building the map and the `World`: 34 to 39 ms, once each time the object wakes.** That is over 10 ms on its own.
- **The page's snapshot** (`World.snapshot` plus `JSON.stringify`) takes 0.2 ms median and 2.1 ms worst. Parsing a
  poll's JSON takes under 0.3 ms.

What the heavy polls spend it on (`tools/trial/profile.mjs`; the 317 polls over 10 ms in Node, 5.8 s of CPU in all):

| Where | Share |
|---|---|
| the graph's route search (`graph.route`) | 65 % |
| `stopShort` | 9 % |
| `inTurn` | 8 % |
| `closing`, `nodeFor` and `targetStand` | 4 % each |

A heavy poll is one where 23 to 34 aircraft are all replanned at once, because the 30 s ground replan lines up with
new reports. Such a poll runs 260 to 520 route searches: each plan tries routes to many stands and to every runway end.

**Does it split cleanly across alarms?** Partly:
- **Splitting by aircraft:** each aircraft's update is independent of the others in the same round, so replans can
  be spread over several alarms. Most rounds would then fit.
- **One aircraft can still be too much.** Over the 4 Dec recording one aircraft's update took 0.9 ms median, 9.4 ms
  at p99 and 26.1 ms at worst; 63 of 7,630 replans were over 10 ms on their own. Splitting alone does not get under
  10 ms.
- **What would also be needed:**
  - Fewer route searches. The graph never changes, so routes to the stands and runway ends could be searched once
    and kept.
  - A way not to rebuild the map on every wake.
- This is work on the model and has not been tried. The alternatives are the paid plan (no 10 ms cap) or §5.

**2. Memory: fits.** Heap figures in Node (workerd does not report its heap):

| What is held | Heap used |
|---|---|
| empty | 4.1 MB |
| the map, the graph and an empty `World` | 8.0 MB |
| 40 aircraft followed | 21.5 MB |
| 78 aircraft at the end, after garbage collection | 20.4 MB |

The 40 came from the 4 Dec recording laid over a later stretch of itself, with the addresses renamed. That is far
under 128 MB.

**3. The feeds from a Cloudflare address: all but adsb.fi answer.** This was a Worker, `tiny-blr-feed-check`,
deployed with the owner's yes on 4 Dec about 17:15 IST, asked three times, then deleted. Cloudflare ran it in
Marseille (MRS). It sent the project's User-Agent, and adsb.lol was asked without the key.

| Source | Answer |
|---|---|
| adsb.lol | 200, 17 aircraft. Asked again 8 s later: 429. After 30 s: 200 again. Keyless, it wants its requests spaced; with the key (not tried) it allows 1,000 a day |
| adsb.fi | **403 in 5 ms, every time**: its own Cloudflare protection, "Sorry, you have been blocked". From a Worker it does not answer at all |
| VRS routes (`AIC804`) | 200 |
| VRS aircraft (raw.githubusercontent.com) | 200 |
| adsbdb (`AIC804`) | 200 |
| aviationweather (METAR) | 200 |
| Open-Meteo | 200 |

From the owner's own machine all seven answer 200, adsb.fi included. So on Cloudflare the model would hear adsb.lol
alone, unless adsb.fi lets Workers through; that could be asked in §6.4's message.

**In short:**
- **CPU:** does not fit the free plan's 10 ms today, and splitting the replans alone does not make it fit.
- **Memory:** fits easily.
- **Feeds:** adsb.fi blocks Cloudflare.
- **Next:** the owner's call between three ways on:
  - the model work above, then the port;
  - the $5 plan;
  - §5.

### 7.2 Routes kept, the map built once: CPU before and after (4 Dec 2026)

**What changed in the model.** Every test and every `tools/replay.mjs` output is the same, byte for byte, as is the
replay's `--dump` of every drawn frame. This was checked on the standard recording, with the X-Plane layout, and on
the 4 Dec stretch.

- **Routes are kept** (`src/graph.mjs`). The graph never changes once made, so a route once found is kept, and so
  are the distance tables (`spread`).
- **One search per start.** All the routes from one place now come from a single search, kept as a tree of shortest
  paths. A plan asks for routes from where the aircraft is to dozens of stands and to every runway end; that was one
  search each.
- **Rules have keys.** Routes under a "don't turn back" rule are kept too: the rule says exactly what it depends on
  (`allow.key`: position, heading, speed). A rule without a key is still searched afresh.
- **Stores.** Free routes, routes under a rule, trees and tables are each kept in their own store, with a cap on
  each. Kept answers are frozen, so a caller cannot change one.
- **Test.** `test/routes.mjs` compares the kept answers with a fresh search over about 46,000 routes on the real map,
  with and without a rule.
- **No second search** (`World.routeOn`). When the shortest route already obeys the "don't turn back" rule, the
  search under the rule is skipped: it would find the same route.
- **One walk along a path** (`stopShort`, `inTurn`). Both asked for a point every few metres along a path, and each
  ask walked the path again from its start. They now walk it once (`walk()` in `src/paths.mjs`).
- **The map built once.** It is built at deploy time and shipped as one file: the X-Plane layout laid over it, the
  stands calibrated (`tools/trial/build.mjs`). Before, the X-Plane layout alone took 30 of the 34 to 39 ms. Now a
  waking object makes its `World` from the shipped map in 1 ms. Parsing the map, 1.6 ms, happens as the code loads,
  not in a request. No change to `src/` was needed for this; the port's deploy step does it.

**CPU per poll, ms, before / after:**

| | standard fixture | 4 Dec stretch | 4 Dec recording |
|---|---|---|---|
| Node: median | 7.1 / 3.5 | 3.2 / 1.1 | 4.6 / 1.8 |
| Node: p99 | 27.7 / 23.8 | 17.9 / 10.9 | 37.5 / 13.1 |
| Node: worst | 44.9 / 29.2 | 17.9 / 10.9 | 83.0 / 32.6 |
| `wrangler dev`: median | 6 / 3 | 3 / 1 | 4 / 2 |
| `wrangler dev`: p99 | 22 / 12 | 17 / 9 | 34 / 12 |
| `wrangler dev`: worst | 44 / 32 | 17 / 9 | 82 / 30 |
| polls over 10 ms (`wrangler dev`) | 19 / 3 of 158 | 2 / 0 of 40 | 273 / 32 of 1,678 |
| making the `World` on waking | 34 to 39 / 1 | | |

- **The first poll** of a run in Node is left out of the table (warm-up). After the changes it takes 47.5 ms on the
  standard fixture and 32.9 ms on the 4 Dec stretch, because nothing is kept yet.
- **Why the standard fixture still has a p99 of 12 to 24 ms:** it is short (158 polls), and its routes are searched
  for the first time.

**One aircraft's replan** over the 4 Dec recording, timed on the main thread: p99 2.2 ms, 1 in 1,000 over 3.3 ms,
worst 8.6 ms. It was 9.4 ms at p99 and 26 ms worst. Process CPU, which also counts the garbage-collector and compiler
threads, gives p99 2.6 and worst 22.3, with 6 of 3,385 replans over 10 ms.

**What this means for the free plan:**
- **Not yet:** a whole poll still goes over 10 ms 2 % of the time, at worst 30 ms.
- **With splitting:** each aircraft's replan is under 10 ms. Split a round's replans across alarms (some aircraft
  per alarm, the rest on the next) and every alarm would fit, as far as these recordings show.
- **The split is not written.** It belongs to the port, since it changes when an aircraft's plan is relaid.

**Memory.** The kept routes cost heap. With 40 aircraft it is 25.9 MB, up from 21.5. At the end of the 4 Dec
recording it is 46.7 MB, up from 20.3, with the stores near their caps. That is still well under 128 MB, and the caps
in `src/graph.mjs` can be lowered.

### 7.3 Drafts to adsb.fi, for the owner to send

Two drafts, both his to send, in his name; neither has been sent. The first asks both questions at once; the second
asks only the technical one, for a place like their GitHub or Discord. Their address is on adsb.fi's own contact page;
it is not copied here.

The User-Agent quoted below is the server's since 4 Dec 2026 (`src/config.mjs` `UA`): `tiny-blr/0.2 (Tiny BLR, a free
live model of Bengaluru airport; contact <UA_CONTACT>)`, where `<UA_CONTACT>` is the owner's contact address, set as
`UA_CONTACT` in `.env` and kept out of the code. Put the address in where the drafts quote it, and add the page's
address to the User-Agent once there is one.

**1. Permission, and the block on Cloudflare**

> Subject: A small free page using adsb.fi's open data: OK for public use, and a block on Cloudflare Workers
>
> Hello,
>
> I have built Tiny BLR, a small live model of Kempegowda International Airport, Bengaluru (VOBL). It draws the
> aircraft at and around the field on a toy-like map: where they are, their taxi routes, their landings and take-offs.
> It is free, has no adverts, collects nothing about its viewers, and its source will be public under the GPL. adsb.fi's
> open data is one of its two position sources, credited on the page.
>
> However many people watch, the page has one server, and only that server asks you. It asks
> `opendata.adsb.fi/api/v2/lat/13.1986/lon/77.7066/dist/40` once every 6 seconds while someone is watching, and
> stops when nobody is. It identifies itself with the User-Agent `tiny-blr/0.2 (Tiny BLR, a free live model of Bengaluru airport; contact <UA_CONTACT>)`.
>
> Two questions:
>
> 1. Is this within your terms for non-commercial use, on a public page? If you would rather it asked less often,
>    or credited you differently, I will change it.
> 2. I plan to run it on Cloudflare (Workers and a Durable Object). From there, your API answers 403 with Cloudflare's
>    "Sorry, you have been blocked" page, in under 10 ms, on every request; from my own connection the same request
>    answers normally. Is blocking Workers intended? If not, could requests with this User-Agent be let through, or
>    is there another way you would prefer, such as an API key?
>
> Thank you for keeping the data open.
>
> <name>
> <the page's address, once public>

**2. Only the block (shorter, for GitHub or Discord)**

> Requests from Cloudflare Workers to `opendata.adsb.fi/api/v2/...` get a 403 with Cloudflare's "Sorry, you have been
> blocked" page; the same request from a home connection answers normally. Seen on 4 Dec 2026 from a Worker in
> Cloudflare's Marseille location.
>
> I am moving a small free, non-commercial page (a live model of Bengaluru airport, one poller asking every 6 s while
> someone watches, User-Agent `tiny-blr/0.2 (Tiny BLR, a free live model of Bengaluru airport; contact <UA_CONTACT>)`) onto Workers. Is this block intended? If not, could Workers, or
> this User-Agent, be let through? Or is there a way to identify ourselves, a key say, that you would prefer?

### 7.4 adsb.lol with its key, from Cloudflare (4 Dec 2026)

The feed check (`tools/trial/feeds/`) was deployed again with the owner's yes, with `ADSB_LOL_KEY` as a Worker secret
piped from `.env`. It was asked three times, 10 s apart, from Cloudflare's Marseille location, then deleted, its
secret with it.

| Source | Answers |
|---|---|
| adsb.lol | 200 all three times: 25, 24 and 23 aircraft, 138 to 151 ms. Without the key, a second ask 8 s after the first got 429 (§7.1) |
| adsb.fi | still 403, its Cloudflare block (§7.3) |

With its key, adsb.lol answers a Worker at the server's own pace.

### 7.5 One piece per alarm: CPU per alarm, and what it does to the motion (4 Dec 2026)

**CPU.**
- **Node** (`tools/trial/alarms.mjs`): a take-in alarm, then one piece per alarm, 100 ms apart. Main-thread time.
- **workerd** (`tools/trial/worker/`, `/alarms`): the same schedule, run in one request to the object. Its clock
  reads whole ms. It was run twice.

| ms per alarm | standard fixture | 4 Dec stretch | 4 Dec recording |
|---|---|---|---|
| Node, take-in: median / p99 / worst | 0.02 / 0.48 / 1.0 | 0.01 / 0.08 / 0.08 | 0.01 / 0.12 / 0.38 |
| Node, one piece: median / p99 / worst | 0.1 / 2.1 / 5.4 | 0.03 / 2.2 / 2.6 | 0.09 / 1.7 / 5.1 |
| workerd, take-in: worst | 1 | 1 | 1 |
| workerd, one piece: p99 / worst, run 1 | 2 / 11 | 2 / 3 | 2 / 12 |
| workerd, one piece: p99 / worst, run 2 | 2 / 8 | 2 / 2 | 2 / 10 |
| alarms over 10 ms (workerd, run 1 / run 2) | 1 / 0 of 1,877 | 0 / 0 of 339 | 1 / 0 of 17,365 |

- **The workerd outliers.** Node's worst piece is 5.4 ms on the main thread. The 11 and 12 ms seen once each in
  workerd, but not in the second run, are most likely garbage collection landing on that alarm. Process CPU in Node,
  which counts the collector's threads, shows the same: at worst 15 ms, in 1 to 3 alarms of thousands.
- **The queue.** At most 34 pieces waited after one poll. With 100 ms between alarms the last was done 2.3 s after
  the poll, within the 6 s to the next. At 250 ms apart it no longer keeps up.
- **What one piece was:** the take-in only takes the fixes. Bringing an aircraft up to date and planning it anew are
  two pieces, in turns of their own. One alarm doing both reached 11 to 13 ms in workerd.

**Motion** (`tools/replay.mjs`). Lines reach the page every 2.5 s, as `public/app.js` fetches them. The plain replay
hands them over the moment they change, which flatters every figure, so `--page-poll` is the fair baseline.

| standard fixture | `--page-poll` | `--alarm-gap 50` | `--alarm-gap 100` | `--alarm-gap 150` |
|---|---|---|---|---|
| ground accel p99 | 1.73 | 1.69 | 1.69 | 1.69 |
| lateral p99 | 0.86 | 0.90 | 0.96 | 0.91 |
| one-frame speed steps | 38 | 22 | 32 | 33 |
| backwards frames | 0 | 69 | 0 | 17 |
| seconds backing off | 0 | 0 | 7 | 30 |
| air speed jumps | 23 | 24 | 20 | 17 |
| air accel p99 | 15.8 | 16.8 | 19.6 | 21.4 |
| 4 Dec stretch: backwards frames | 146 | 204 | 220 | 295 |

- **The page's fetch interval matters most.** Fetching every 2.5 s, against the plain replay, already moves the air
  figures a lot: speed jumps 10 to 23, air yaw max 84 to 115. That is true of the page as it is today, not of the
  port.
- **The alarms on top** add a little, unevenly: some backwards frames on the ground and higher air accel p99. They
  are not proportional to the gap, which suggests order effects, not delay. With all done at once, each aircraft's
  plan sees every other's new one; one at a time, some see the last poll's.
- **To understand before porting:** plan the aircraft in the same order as before, the ones nearer the runway first.

### 7.6 Rolling back and pivots, page fetch and alarms (4 Dec 2026)

`tools/replay.mjs` now hands the page its lines every 2.5 s, as `public/app.js` fetches them (`HANDOFF.md` §7.2).
`--alarm-gap 100` runs the model as the port would.

| backwards frames / pivots | standard fixture | X-Plane layout | 4 Dec stretch |
|---|---|---|---|
| page fetch, before | 0 / 0 | 0 / 0 | 146 / 6 |
| page fetch, now | 0 / 0 | 0 / 0 | **0 / 0** |
| one piece per alarm, before | 0 to 69 / 0 | 4 / 0 | 200 to 295 / 6 |
| one piece per alarm, now | **0 / 0** | **0 / 0** | **0 / 0** |

**Causes found and fixed in `src/world.mjs`** (tests in `test/igo384l.mjs` §6 and `test/replay-figures.mjs`):
- **A curve onto a truth too close to stop at.** From the speed it had, the line ran past and came back: VT-IIH,
  VT-BWL, T7-VIR. Easing across is now done only at a like speed. A join that would overshoot (covering more than
  three times the gap at its speed, for a cubic that ends at rest) stops ahead instead, braking at 1.2 m/s².
- **A truth still coming up from behind was met at once** (VT-IIH, with the alarms). It is now waited for along its
  road.
- **After standing 2 min, an aircraft no longer knew which way it faced** (IGO384L). Without that it could not tell
  that its truth was behind it, and drove back to it. The way it last faced is now kept on the track.
- **A route turning round through a junction** (VT-BWW): shortest by the graph, a hairpin by any aircraft. A route
  that doubles back within its first 40 m now starts after the turn, and the aircraft turns round on its own circle.
  Nodes under 3 m apart at the start are dropped too.
- **A lined-up aircraft facing nowhere until it rolled** (VT-IBK). The page looks only 8 s ahead for a heading. The
  wait on the runway now states the runway's heading.
- **The lead-off added on 4 Dec (VT-IBW)** was applied after `turnFirst`, and so cut the arc it lays to turn round.
  It now comes first, and applies at any speed.
- **The rest point that states a reported heading** had the heading in the vertical-speed slot.

**The last event**, VT-IIH at 54.7 s on its line with the alarms, was found later the same day. It was not a change
to what had been drawn: the new line itself raced 32 m back to where VT-IIH had been heard, at up to 34 m/s. The
truth was to come up level with it and stop, leaving no road to roll on along, and the join was aimed at a moment 1.5
to 8 s on. That is before the truth's report began, so it aimed at where the report placed it. Now a rolling aircraft
stops ahead and waits, and a standing one meets the truth as it arrives. With the alarms, the 4 Dec stretch is
**0 / 0** too, and `test/replay-figures.mjs` holds both modes at 0.

**Tried and dropped:** taking the truth to have been moving before its first report, back along its first velocity.
It halved the alarm case but made the page-fetch case worse (0 to 37).

### 7.7 Draft to airplanes.live, for the owner to send

Their API answered the project's first try with 403 and a note asking for an email describing the project
(`docs/DATA.md` §2 and §6). The address is the one in that note, contact@airplanes.live. Not sent; his to send, in
his name. The User-Agent is the one in §7.3.

> Subject: Tiny BLR, a free live model of Bengaluru airport: may it use your API?
>
> Hello,
>
> Your API asked me to write before using it, so here is what I would like to use it for.
>
> Tiny BLR is a small live model of Kempegowda International Airport, Bengaluru (VOBL). It draws the aircraft at
> and around the field on a toy-like map, with their taxi routes, landings and take-offs. It is free, has no
> adverts, collects nothing about its viewers, and its source will be public under the GPL. Each source of positions
> is credited on the page.
>
> However many people watch, one server would ask you, about once every 6 seconds and only while someone is
> watching, for aircraft within 40 nm of 13.1986 N, 77.7066 E (`/v2/point/13.1986/77.7066/40`, or whatever you
> prefer). Its User-Agent is `tiny-blr/0.2 (Tiny BLR, a free live model of Bengaluru airport; contact <UA_CONTACT>)`.
>
> It will run on Cloudflare (a Worker and a Durable Object). Another network blocks requests from Workers outright;
> if yours does too, or if you would rather it asked less often, identified itself another way, or credited you
> differently, please say and I will do as you prefer.
>
> Thank you,
>
> <name>
> <the page's address, once public>

### 7.8 `worker/`, built and run under `wrangler dev` (4 Dec 2026, not deployed)

**What it is**, as §4.1:
- **`worker/index.mjs`:** the Worker. It serves `/api/airport` from the built map, and `/api/live`, `/api/board` and
  `/api/health` from the object. Everything else is a static file.
- **`worker/field.mjs`:** the Durable Object `Field`.
- **`worker/wrangler.toml`.**
- **`tools/deploy/map.mjs`:** the map, built once into `worker/build/airport.json`, 504 KB.
- **`tools/deploy/assets.mjs`:** the static files, copied into `worker/dist`: 1,997 files, 120 MB, none over 25 MiB.
  Both folders are git-ignored.

**What changed in `src/` for it:** only `src/config.mjs`, which no longer assumes it is a file (`import.meta.url`).
- **`src/world.mjs`'s read of the stand rules** fails safely there. The object passes the rules in.
- **`node:crypto` and `node:zlib`** in `src/live.mjs` work under `nodejs_compat`.

**How it runs:**
- **The pieces:** one alarm takes a poll in, then one piece per alarm, 100 ms apart.
- **Between pieces:** the weather, the nowcast, and route and aircraft look-ups, one fetch each.
- **Storage:** every 15 s, what the server kept in `data/`.
- **Resting:** it rests `IDLE_MS` after the last `/api/live`.
- **One answer for every viewer:** the Cache API does nothing on a `workers.dev` address, so the object keeps its
  `/api/live` answer for 2 s itself. Every viewer's poll is still a request to it, which counts against the free
  plan's requests.

**Run live** under `wrangler dev` for 5 minutes, with the page's 2.5 s fetch imitated. It followed 17 aircraft, and
every feed answered from the owner's machine.

| ms per alarm | n | median | p99 | worst | over 10 ms |
|---|---|---|---|---|---|
| taking a poll in | 51 | 0 | 2 | 2 | 0 |
| one piece | 1,304 | 0 | 8 | 18 | 6 |
| a look-up (the time is mostly the network's wait) | 80 | 0 | 807 | 807 | not CPU |

- **Higher than the recordings gave**, where Node's worst piece was 5.4 ms (§7.5). This was a freshly started object:
  nothing kept yet (routes, trees) and no code yet compiled, with new aircraft arriving all through the run.
- **Next:**
  - Note which kind of piece goes over: the update or the new plan.
  - Split the slowest further: the plan and the line's re-laying in turns of their own.
  - Keep the route trees from one wake to the next.

**The motion as the object runs the model** (`tools/replay.mjs --alarm-gap 100`, §7.6): backwards frames and pivots
are 0 / 0 on the standard fixture and with the X-Plane layout. On the 4 Dec stretch they are 72 / 0, the one open
event.

**Later on 4 Dec: the slow pieces by kind.** `World.lastPiece` names each piece. A new plan on the ground now has a
turn before it (`prepare`) that does the route searches it will make, and the plan finds them kept. The plan and the
re-laying of its line were tried as two turns, but laid an alarm later the line rolled back (245 frames on the 4 Dec
stretch), so they stay one. Live under `wrangler dev`, 5 minutes:

| ms per alarm | n | median | p99 | worst | over 10 ms |
|---|---|---|---|---|---|
| taking a poll in | 51 | 0 | 8 | 8 | 0 |
| update | 513 | 0 | 4 | 9 | 0 |
| prepare | 17 | 3 | 7 | 7 | 0 |
| new plan and line | 316 | 0 | 11 | 13 | 5 (2 in the object's first second) |

The same plans take at most 4.4 ms in Node. `wrangler dev` runs workerd with a debugger attached, so the real figure
needs a deployed object (the two-hour test). With the alarms, the motion figures are 0 / 0 everywhere (§7.6), at
alarms 50, 100, 150 and 250 ms apart.

### 7.9 The one-hour test on workers.dev (4 Dec 2026, 19:25 to 20:26 IST)

**The run.** Deployed with the owner's yes, `npm start` not running, kept watched by fetching `/api/live` every
2.5 s (787 fetches), then deleted. After deletion the account listed neither the script nor any Durable Object
namespace, and the address answered 404.

**CPU per alarm**, Cloudflare's own figure (`cpuTime` in `wrangler tail`). `wrangler tail` sampled: it caught 1,776
of the hour's roughly 9,400 alarms. So these are a sample, though a large one.

| kind | sampled | median ms | p99 | worst | over 10 ms |
|---|---|---|---|---|---|
| look-up | 735 | 0 | 1 | 2 | 0 |
| update | 701 | 0 | 3 | 17 | 1 |
| new plan and line | 260 | 0 | 14 | 20 | 6 |
| take-in | 38 | 0 | 3 | 3 | 0 |
| prepare | 19 | 5 | 12 | 12 | 3 |
| weather | 4 | 1 | 21 | 21 | 1 |

**Killed and retried:** none killed for CPU: every outcome was `ok`, except 7 `canceled`, which used 0 ms of CPU.
None was retried; every logged alarm had `retryCount` 0.

**Requests** (Cloudflare analytics):
- **The Worker:** 792 invocations, no errors. `/api/live` and `/api/health`; static files are not counted.
- **The Durable Object:** 10,192 invocations, of which about 9,400 were alarms.

**adsb.lol:** asked 168 times. It answered 429 from about minute 53 onwards, and the object rested it. adsb.fi
answered 403 throughout.

### 7.10 Draft to adsb.lol, for the owner to send

To their Zulip, or to info@adsb.lol. Not sent; his to send, in his name. The User-Agent is §7.3's, with the owner's
`UA_CONTACT` in it once he has set it in `.env`.

> Subject: Tiny BLR, a free live model of Bengaluru airport: our use of your API, and checking our key
>
> Hello,
>
> I have built Tiny BLR, a small live model of Kempegowda International Airport, Bengaluru (VOBL). It draws the
> aircraft at and around the field, on the ground as well as in the air, on a toy-like map. It is free, has no
> adverts and collects nothing about its viewers; its source will be public under the GPL. Your data is credited
> on the page: "Flight data: adsb.lol contributors, ODbL 1.0", linked.
>
> However many people watch, one server asks you, only while someone is watching, for aircraft within 40 nm of
> 13.1986 N, 77.7066 E. It keeps within the free key's 1,000 requests a day, spreading them over the day: about one
> every 30 s while aircraft move on the ground, a few minutes apart when all is still. It identifies itself with the
> User-Agent `tiny-blr/0.2 (Tiny BLR, a free live model of Bengaluru airport; contact <UA_CONTACT>)`. It runs on
> Cloudflare.
>
> Three questions:
>
> 1. Is this within your terms, and is the credit as you would like it?
> 2. How can I confirm that our key is being applied? Answers with and without the `x-api-key` header look the
>    same to us (200, `"msg": "No error"`, no limit headers). On 4 Dec, after 168 requests in an hour with the key
>    set, we were answered 429. Is there a header, an account page or an endpoint that shows the key's use and what
>    is left today?
> 3. Is there an allowance for a free public page like this one, or is feeding from a receiver the way to more
>    requests?
>
> Thank you for adsb.lol.
>
> <name>
> <the page's address, once public>
