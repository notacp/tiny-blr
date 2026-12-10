# Positions for the hosted page: sources, a view a minute behind, and fewer requests

Written 10 Dec 2026 for Claude Code. Follows `docs/HOSTING.md` (the Cloudflare trial and one-hour test of 4 Dec).
`HANDOFF.md` §8 holds. No model calls. **Nothing is deployed, no account or key is created and no message is sent
without the owner's yes each time.** `npm start` on the owner's Mac stays as it is throughout.

## 1. What is known now

From the one-hour test, a research pass on 10 Dec 2026 (the networks' own pages; check them again before relying on
a number), and one request made from the owner's Mac:

| Source | From Cloudflare | Free allowance | Ground at BLR | Public page allowed |
|---|---|---|---|---|
| adsb.lol, free key | Yes, with the key | 1,000 a day (one every 86 s) | **Yes** (the only one seen to) | Yes: ODbL 1.0, with credit |
| adsb.lol, feeder key | Yes, from anywhere | 7,200 a day (one every 12 s) | Yes | Yes |
| FlyItalyADSB, free key | Not tested | 30 a minute, 300,000 a month (about one every 9 s) | No (see below) | Yes: "one attribution line (CC BY-SA 4.0)" |
| adsb.fi | **No**: 403 from Workers | 1 a second from a home address | No | Personal, non-commercial: ask first |
| airplanes.live | No | Contributors only, from the feeder's own address (their email of 1 Dec) | not known | Ask |
| OpenSky | not tested | 4,000 credits a day with an account | No | **No**: a live page needs a written licence |

**FlyItalyADSB at Bengaluru, measured 10 Dec 2026 12:03 UTC** (their keyless coverage answer,
`https://api.flyitalyadsb.com/api/coverage?lat=13.1986&lon=77.7066&radius=75`, which reported a 50 km radius): 367
aircraft in the last 24 hours, 53 in a typical hour, 10 at that moment with positions 0.2 s old at the median and
18.7 s at the 90th percentile, **0 on the ground**, and no receiver of its own within 100 km (so what it has here
comes from networks it takes in). It can stand where adsb.fi stood, for aircraft in the air. Not yet known: whether
it answers a Cloudflare address, and how its count compares with adsb.lol's at the same moment.

Two things found that are not about positions:
- **adsbdb** (the second route source, `docs/ROUTES.md` §3.1): its route data reportedly "may not be copied,
  published, or incorporated into other databases without the explicit permission" of its owner. Kept routes in
  `data/routes*.json` are such a copy. See §3.5.
- adsb.lol tightened its limits in November 2026 and airplanes.live closed in August, both naming automated
  traffic. Every request must say who we are (`UA_CONTACT`), and we ask before we lean on anyone.

## 2. The plan in one paragraph

On Cloudflare the page takes ground and air from adsb.lol at a pace its allowance can keep all day, and air from
FlyItalyADSB every 10 s if it answers there and the owner gets a key. Because the gaps are long, the hosted page
draws about a minute behind and only ever moves an aircraft between two places it was really heard: no prediction,
so none of the 4 Dec faults (the circle, the invented take-off) can come back however thin the data. If the owner
later feeds adsb.lol from a receiver, the same code simply asks every 12 s and the delay comes down.

## 3. What to build

### 3.1 A source that can be switched: `SOURCES` by where the server runs

- Add FlyItalyADSB to `src/feeds.mjs` (`https://api.flyitalyadsb.com/v2/lat/{lat}/lon/{lon}/dist/{km}`, key in the
  `X-Api-Key` header, radius in **kilometres**: 40 nm is 74). Its answer is said to be the ADS-B Exchange v2 shape
  that `adsbLol` and `adsbFi` already use; confirm on a real answer. Read `X-FIA-Used-Month` and keep it with the
  feed's status.
- Which sources are asked is a setting, not code: the Mac keeps adsb.lol and adsb.fi; the Worker has adsb.lol and
  FlyItalyADSB. A source with no key, or that answers 403, is left out and said so on the panel.
- No source is asked more often than its terms allow, whatever the settings say: put each one's floor beside its
  address (adsb.lol by its daily count, FlyItalyADSB 10 s, adsb.fi 1 s).

### 3.2 The hosted page draws behind, between heard places only

- A hosted mode of the model (a flag the Worker sets; `npm start` unchanged): the page's delay is not the fixed
  `DELAY_MS` of 12 s but **1.5 times the longest gap now expected between reports of an aircraft on the ground, no
  less than 45 s and no more than 150 s**, sent with the poll so the page follows it. It changes slowly (a few
  seconds a minute) so nothing jumps.
- In this mode a line is laid only up to the last report. An aircraft whose reports have run out stops where it
  was last heard along its route, in order behind those ahead of it (the queue rules of 4 Dec), and its card says
  when it was last heard. Nothing is played from a plan: no line-up, take-off, landing roll or taxi beyond the
  last report.
- In the air the same: between reports, then held to a short, straight, labelled coast of at most 20 s, then
  dropped.
- The panel says it: "about a minute behind", with the real figure. The clock shown is the time being drawn.
- Tests: the 4 Dec stretch thinned to a report every 30 s and every 90 s for ground aircraft (keep every air
  report in one run, thin them to 10 s in another). Backwards frames, pivots and overlaps stay 0; no aircraft is
  ever drawn ahead of its last report; add the figures to `test/replay-figures.mjs`. Put a picture pair in
  `docs/reference/` of the same minute drawn from full data and from the 30 s data.

### 3.3 Fewer requests (your proposals of 4 Dec, agreed)

Poll at the pace of the source that is due, not every 6 s; fuller alarms by a cost budget counted in route
searches; look-ups, weather and the replans of standing aircraft folded into the poll's alarms; the `/api/live`
answer kept 2 s in the Worker; the hosted page fetches every 5 s. Aim: under 20,000 object requests for a day
watched round the clock, and say how many all-day viewers the 100,000 then leaves room for.

### 3.4 Making an allowance last the day

- adsb.lol: the gap is worked out afresh at every ask from what is left of the UTC day and of the count; about
  every 30 s while anything moves on the ground or is low nearby, about every 4 minutes when all is still; never
  when nobody watches; a reserve kept for the evening peak (find the peak hours from `data/positions.ndjson`).
  The count and the gap are shown on the panel's feed line.
- The key is passed to the fetch directly from the Worker's settings, with one log line a day saying whether it
  was used. On 4 Dec adsb.lol answered 429 after 168 requests in an hour; find out why (the key not applied, or
  an hourly limit) with one short deployed test, which needs the owner's yes.
- When an allowance is spent the page says so ("adsb.lol's allowance for today is used; back at 05:30 IST") and
  keeps drawing what the other source gives.

### 3.5 Routes: adsbdb

Until its owner agrees, the hosted page must not show or keep adsbdb's routes. Make the second route source a
setting that is off on the Worker; routes already kept from it are not shipped (mark each kept route with its
source, which `src` already does). Draft a short message to adsbdb's owner for the owner to send. adsb.lol also
has a route look-up; see whether it can stand in, within its terms, and say what it returns for IGO508.

### 3.6 Credits and messages

- The credit line, when a source's data reaches the page: "Flight data: adsb.lol contributors, ODbL 1.0" linked to
  adsb.lol and the licence; FlyItalyADSB as its terms word it (CC BY-SA 4.0), linked. Note in `NOTICE` what each
  licence asks of anything we publish that is derived from the positions (we publish none: no tracks are kept in
  production).
- Drafts for the owner to send, in `docs/HOSTING.md` beside the others: to adsb.lol (their Zulip or
  info@adsb.lol: what the page is, one poller however many viewers, the pace, the credit, and the question of an
  allowance for it); to adsb.fi as an issue on `adsbfi/opendata` (public use, and the 403 from Workers with its
  Ray ID); the reply to airplanes.live asking whether a feeder may show the data on a free public page.

## 4. Order

1. §3.2 and its tests, with no network at all: it is the part that makes thin data safe.
2. §3.3 and §3.4 under `wrangler dev`.
3. §3.1; the owner gets a FlyItalyADSB key (his email, his step) and says yes to one short deployed test that
   answers: does FlyItalyADSB answer from Cloudflare, how do its aircraft compare with adsb.lol's in the same
   minute, and was the adsb.lol key applied.
4. §3.5 and §3.6. Then show the owner the page in hosted mode on his Mac (the Worker under `wrangler dev`) before
   anything public.

## 5. For the owner to decide later

A receiver feeding adsb.lol (the feeder key: every 12 s, from anywhere). The research put the hardware at about
₹10,000 to 18,000, unchecked against Indian shops, and found the rules on owning receive-only equipment in India
unclear. From the city it would not hear the ground at the airport; the key is what it buys.

## 6. Results

### 6.1 FlyItalyADSB and adsb.lol from Cloudflare (10 Dec 2026, 12:14 to 12:17 UTC)

A throwaway Worker (`tiny-blr-fia-test`), deployed with the owner's yes. Both keys were secrets piped from `.env` and
never printed. It asked FlyItalyADSB (`/v2/lat/13.1986/lon/77.7066/dist/74`, `X-Api-Key`) every 10 s for 3 minutes,
and adsb.lol (40 nm, its key) once a minute. Then it was deleted, its secrets with it: the address answers 404, and
the account's scripts no longer list it. `UA_CONTACT` is not in `.env`, so the User-Agent named Tiny BLR without a
contact.

- **FlyItalyADSB answers from Cloudflare:** 200 on all 18 asks, in 190 to 650 ms.
- **Its `X-FIA` headers:**

  | header | value |
  |---|---|
  | `x-fia-plan` | `free` |
  | `x-fia-limit-per-min` | `30` |
  | `x-fia-quota-month` | `300000` |
  | `x-fia-used-month` | counted 0 to 17. It does not always rise (11, then 9, then 10): read it as approximate |
  | `x-fia-picture-age-ms` | 92 to 1,420 |
  | `x-fia-cell` | `it` |
  | `x-fia-code`, `x-fia-live` | short codes |

- **Aircraft, in the same minutes:**

  | minute (UTC) | FlyItalyADSB, all / on the ground | adsb.lol, all / on the ground |
  |---|---|---|
  | 12:14 | 11 / 0 | 21 / 8 |
  | 12:15 | 12 / 0 | 21 / 9 |
  | 12:16 | 11 / 0 | 21 / 8 |

  FlyItalyADSB has about the aircraft in the air that adsb.lol has (12 or 13 there), and none on the ground. adsb.lol
  stays the only ground source.
- **The same shape:** both are the ADS-B Exchange v2 answer.
  - At the top, both have `ac`, `now` and `total`. FlyItalyADSB adds `count`; adsb.lol adds `ctime`, `msg` and
    `ptime`.
  - Each aircraft has 49 fields in common. Only FlyItalyADSB has `dbFlags`, `rId` and `recentReceiverIds`; only
    adsb.lol has `dir` and `dst`.
  - So `src/feeds.mjs`'s reading of `adsbLol` and `adsbFi` reads it as it is.
- **Was the adsb.lol key applied? Not known from the answer.**
  - The key was there and sent (`x-api-key`).
  - With the key and without, adsb.lol answered alike: 200, `msg` "No error", the same headers, none about limits.
  - One request without the key failed before a later one succeeded.
  - To know, read the key's use on adsb.lol's side (its account page, if it has one), or ask them.
- **Requests used:** FlyItalyADSB 18, adsb.lol 5 with the key and 2 without.

### 6.2 §4 step 1: the hosted mode (10 Dec 2026)

Done, with no network:
- **`World.hosted`** (`src/world.mjs`; `worker/field.mjs` sets it).
  - On the ground it plays nothing beyond the last report. In the air, a straight coast of at most 20 s.
  - The truth starts going as it was heard going, so lines run through heard places at the speed heard there.
- **The delay** follows 1.5 times the 90th percentile of the gaps seen between ground reports. It is never less than
  the gap the host expects, kept within 45 to 150 s, and moves at most 5 s a minute.
- **The poll** carries the delay and each aircraft's last heard place (`last`).
- **The page:**
  - It follows the delay by at most 0.1 s a second, so its clock never runs back. Taking each new delay at once was
    what made the replay roll back at every page fetch.
  - Drawn more than 15 s behind, the clock shows the time being drawn, and the panel says "Drawn about a minute
    behind (45 s), between places aircraft were heard."
- **`tools/replay.mjs`** has `--hosted` and `--thin-ground` / `--thin-air`. Its new figure,
  `seconds_ahead_of_report`, counts aircraft drawn after their last report, moving away from where they were heard
  and more than 10 m past it (in the air, after the 20 s coast).

**On the 4 Dec stretch**, as frames rolling backwards / pivots / seconds overlapping / seconds drawn beyond the last
report:

| | as `npm start` | hosted |
|---|---|---|
| as recorded | 0 / 0 / 0 / 338 | **0 / 0 / 0 / 0** |
| ground every 30 s | 0 / 0 / **18** / many | **0 / 0 / 0 / 0** (also with the alarms) |
| ground every 90 s, air every 10 s | 0 / 0 / 0 / many | **0 / 0 / 0 / 0** |
| ground every 90 s, air whole | 0 / 0 / 0 / many | 37 / 0 / 0 / 0 |

All pinned in `test/replay-figures.mjs`. The last case is held at no more than 37 frames: VT-IBK, at a delay of 145 s,
drawn before most first reports of a recording that starts mid-stream. Not yet understood.

**Run locally under `wrangler dev`** (hosted, with adsb.lol and adsb.fi as heard from the owner's machine): a delay of
45 s, 21 aircraft, each with its last heard place, and the panel as above. The page asks for three files the deploy
does not ship (404); not yet looked at.

**Not done in step 1:** the picture pair in `docs/reference/` (the same minute from full data and from 30 s data).

**Not started:** steps 2 and 3.
