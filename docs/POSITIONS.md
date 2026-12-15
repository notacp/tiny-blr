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
- **15 Dec 2026: cut off at 500.** The hosted object stopped asking adsb.lol at about 08:56 UTC, at its 502nd ask
  of the day, and did not ask again that day; only adsb.lol reports aircraft on the ground, so the page showed
  none. What is known: the last landing recorded was at 08:55 UTC; the pace puts ask 502 between 08:40 and 09:13 UTC
  (it would have been about 640 by the 12:05 UTC deploy, which is therefore not the cause); the object rests only
  after a 403 (an hour) or a 429 (its Retry-After, obeyed in full), and the rest outlasted an hour. adsb.lol's own
  pages (adsb.lol/docs/open-data/api) say: 500 a day with no key or with an "anonymous" key from adsb.lol/mmb,
  1,000 with an "adhoc" key from its request form, and over the allowance a 429 whose Retry-After runs to the end
  of the day's bucket (00:00 UTC). So adsb.lol allowed this key 500 that day, while the object paced for 1,000 and
  had spent half of that by 09:00 UTC. Not known: why 500 (the key may be an anonymous one; on 14 Dec it seems to
  have answered past 500). The rest showed nowhere: the answer is kept only in memory and the object had been
  started afresh.
  - The allowance is now a setting, `ADSB_LOL_PER_DAY` (`worker/wrangler.toml`, 480 until the key's allowance is
    known), which the pace spreads over the whole day: about every 1.5 to 2.5 minutes by day, not every 45 to 75 s.
  - A rest is kept with its reason and said on the panel and in `/api/health` (`feeds.adsbLol`: `ok: false`,
    "resting until HH:MM IST"; `adsbLol.restUntil`), also by an object started afresh (`test/lifecycle.mjs`).
  - `/api/health` says whether a key is set (`adsbLol.key`); the deploy check reads that, not the allowance.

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

All pinned in `test/replay-figures.mjs`. The last case was held at no more than 37 frames: VT-IBK; found and fixed in
§6.3, now 0.

**Run locally under `wrangler dev`** (hosted, with adsb.lol and adsb.fi as heard from the owner's machine): a delay of
45 s, 21 aircraft, each with its last heard place, and the panel as above. The page asks for three files the deploy
does not ship (404); not yet looked at.

**Not done in step 1:** the picture pair in `docs/reference/` (the same minute from full data and from 30 s data).

**Steps 2 and 3:** §6.4 and §6.5.

### 6.3 VT-IBK rolling back (11 Dec 2026)

**What happened.** With the ground thinned to every 90 s, VT-IBK has one ground report: on the runway at 2 m/s,
34.5 s before the recording's first poll. Next it is heard flying, 1.1 km on.
- **Too far behind to take off from.** The page draws 145 s behind, so at that poll the line is cut 119 s before the
  first report. `goFrom` started a take-off there. It lifted off about 90 s before the truth did, and could not meet
  it.
- **An invented past.** The line was then started afresh as for an aircraft first seen flying: a past of 25 s at
  flying speed, back along its track. That put it 1.6 km behind, beyond the runway's end, 8 m up. The page drew it
  standing there, as it was drawing before that past began.
- **The loop.** At the next polls it was "lined up" from there. It taxied away from the runway, round a loop, and
  rolled back 37 frames on the turn (replay time 60 to 80 s).

**The fix**, in `src/world.mjs`, for the hosted mode only:
- **`splice`:** an aircraft first drawn flying that was heard on the ground in the 2 minutes before is drawn from that
  ground report. It stands there until the report's time, then goes straight to where it was first heard flying: no
  invented past.
- **`goFrom`:** a take-off never starts before the aircraft was last heard on the ground.

Now it stands where it was heard, starts its run at that report's time, and lifts off 1.5 s after it was first
heard flying.

**Figures** (`tools/replay.mjs --polls tools/fixtures/igo384l.ndjson`):
- **Hosted, ground every 90 s:** frames rolling backwards 37 to 0. Ground yaw p99 8.5 to 1.3°/s, lateral p99 0.63 to
  0.05 g. Air accel p99 23.5 to 24.
- **The other hosted cases** move a little, as aircraft are drawn from their ground report, not from an invented
  past. Air seconds rise (513 to 536 as recorded). Air accel p99 moves both ways (38 to 36.1 at 30 s; 79.7 to 82.6
  with the ground at 90 s and the air at 10 s).
- **Unchanged:** every case not hosted (`npm start`'s, and the alarms at 50, 100, 150 and 250 ms), and the default
  `node tools/replay.mjs`.
- **Pinned:** the case is now held at 0 / 0 / 0 / 0 in `test/replay-figures.mjs` with the others.

### 6.4 §4 step 2: fewer requests, and adsb.lol's count made to last (11 Dec 2026, `wrangler dev` only)

Nothing deployed. Built:
- **`worker/field.mjs`, fuller alarms.**
  - An alarm comes only when a source is due: adsb.lol at its pace below, FlyItalyADSB every 10 s.
  - That alarm takes the poll in, then does pieces (`World.updateNext`) until 3 route searches made from scratch
    have been spent. `src/graph.mjs` counts them (`g.stats.searches`): about 0.3 to 0.6 ms each in Node, and a
    piece that makes none takes a hundredth of a millisecond. Only when the budget runs out does another alarm follow,
    100 ms later.
  - With every aircraft up to date, the same alarm fetches the weather and nowcast when due and makes up to 4
    look-ups. The 30 s replans of standing aircraft come with each poll's take-in, as before.
  - `/api/health` counts alarms, page fetches, polls and searches since the object woke.
- **`worker/index.mjs`:** the `/api/live` answer is kept 2 s in the Worker's memory, so the object is asked at most
  once in that time. Viewers who ask meanwhile share one answer.
- **`public/app.js`:** the page fetches every 5 s when the answer says `hosted`, which the object adds.
- **`src/pace.mjs`, adsb.lol's pace.** `lolGap(now, used, busy)` works out the gap afresh at every ask, from what is
  left of the UTC day and of the count:
  - Busy (anything moving on the ground or low nearby, `World.busy`): half the even gap, at least 30 s.
  - Still: the even gap, at least 4 minutes.
  - Spent: nothing until 00:00 UTC (05:30 IST).
  - The even gap counts the evening peak, 12:00 to 17:30 UTC (17:30 to 23:00 IST), twice over, which keeps a reserve
    for it all day. In `data/positions.ndjson` (30 Nov to 9 Dec), the most aircraft taxiing, landing or taking off in
    an afternoon or evening hour were 25 and 28, both at 12 UTC. The morning (01 to 05 UTC) is as busy, but comes
    first in the UTC day, when the count is full.
  - As the count runs down the even gap grows, so it never runs out before the day ends.
  - The object works out the gap after each poll is taken in, while what was heard is fresh enough to say whether
    anything moves. Worked out before the poll, with every report a minute old, the field always looked still. The
    gap counts from the last ask.
  - The hosted delay follows the busy gap (`World.expectedGapMs`).
  - Never when nobody watches: the alarms rest `IDLE_MS` after the last page fetch, as before.
- **The key** goes to the fetch from the Worker's own settings (`env.ADSB_LOL_KEY`), not from `process.env`. One log
  line a day says whether each key is there, never what it is. The count is written to storage at each ask.
- **The panel's feed line** shows "adsb.lol 39/1000, every 42 s". Spent, it says "adsb.lol: today's allowance is used;
  back at 05:30 IST", and the page keeps drawing what the other sources give.
- **`npm start`** keeps its own pace (`ADSB_LOL_*`, about every 10 s while busy, as adsb.fi fills in), and its feed
  line shows the count and gap too. Checked: it serves and polls as before.

**A day watched round the clock**, by `lolGap` (busy 06:00 to 00:00 IST; `test/pace.mjs` runs the same day): 999
asks.

| UTC | IST | asks | mean gap |
|---|---|---|---|
| 00 to 03 | 05:30 to 08:30 | 170 | 64 s |
| 03 to 06 | 08:30 to 11:30 | 178 | 61 s |
| 06 to 09 | 11:30 to 14:30 | 156 | 69 s |
| 09 to 12 | 14:30 to 17:30 | 135 | 80 s |
| 12 to 15 | 17:30 to 20:30 | 205 | 52 s |
| 15 to 18 | 20:30 to 23:30 | 114 | 95 s |
| 18 to 21 | 23:30 to 02:30 | 23 | 7.9 min |
| 21 to 24 | 02:30 to 05:30 | 18 | 9.4 min |

So "about every 30 s while busy" holds only while most of the day's count is left. A day watched throughout gets
50 to 95 s, as 1,000 asks over 18 busy hours allow.

**Tests:** `test/pace.mjs`, in `npm test`:
- spent until midnight UTC;
- 30 s while busy with plenty left;
- 4 minutes while still;
- a longer gap the more is used;
- a shorter gap entering the peak;
- the simulated day uses no more than 1,000 asks, and averages under 75 s in the peak.

**Measured under `wrangler dev`**, both runs at once, from 06:53 to 07:18 UTC (12:23 to 12:48 IST, busy: 15 to 29
aircraft):
- **Before:** the 4 Dec code, adsb.fi every 6 s and adsb.lol keyless, one piece per alarm, the page fetching every
  2.5 s.
- **After:** the new code, with adsb.lol and its key. FlyItalyADSB had no key there, so it was left out and the
  panel said so.

| per hour | before | after |
|---|---|---|
| alarms | 14,770 | 395 (89 polls, 300 to go on, a few idle) |
| page fetches reaching the object | 1,434 | 726 (one viewer, every 5 s) |
| **object requests** | **16,200** | **1,121** |
| route searches per poll | | 12.7 |

- **CPU per alarm** (`wrangler dev`, where the clock moves): the pieces of one alarm took 3 ms at the median, 13 at
  p99 and 17 at worst, with 3 of 148 alarms over 10 ms. So a budget of 3 searches is as much as an alarm should
  carry. Taking a poll in took 0 to 1 ms.
- **Four viewers** for 2 minutes (one at 5 s, three more): about 100 page fetches reached the object 26 times.

**A day watched round the clock, estimated:**
- **adsb.lol alone.** Its count caps the polls at about 1,000 a day, and each brought about 4.4 alarms (1 + 3.4 to
  go on; the same in a Node replay of `data/positions.ndjson` at 30 to 60 s, 4.35 to 4.64). That is about 4,400
  alarms a day.
  - **One viewer:** 17,280 page fetches + 4,400 alarms = about **21,700**. Just over the 20,000 aimed at, and 80% of it
    is the page's fetches.
  - **Before:** about 389,000.
- **With FlyItalyADSB every 10 s:** 8,640 more polls, at about 3 alarms each in the Node replay. That is about 26,000
  alarms more, about **48,000** a day for one viewer.
- **More viewers.** The Worker's 2 s keeps the object below 43,200 page fetches a day however many watch from one
  place, so the object stays under 100,000 (about 48,000 with adsb.lol alone, about 69,000 with FlyItalyADSB too).
- **The real limit is the Worker's own 100,000 requests a day.** Every viewer's fetch is one, so 5 all-day viewers fit
  (5 × 17,280 = 86,400). Static files are not counted.

**Not built, for the owner to choose:**
- **To come under 20,000 with one viewer:** keep the answer in the Worker until the object's next poll, at most 30 s.
  That would need the answer's `now` stamped afresh, as the page sets its clock by it. It would come to about
  2,900 page fetches and 4,400 alarms, about 7,300 a day. Or let the hosted page fetch every 10 s (8,640).
- **FlyItalyADSB less often** (every 20 or 30 s) would cut its 26,000 to a half or a third.

**Seen in the run:** the hosted delay stood at its 150 s ceiling ("about 3 minutes behind"). Some aircraft are missing
from some adsb.lol answers, so the gaps seen between ground reports (their 90th percentile, §6.2) run well past the
42 s asked. Not changed here.

### 6.5 §4 step 3: FlyItalyADSB in the code, not deployed (11 Dec 2026)

- **The settings (`src/config.mjs`).**
  - The address `SOURCES.flyItaly`: radius 74 km for 40 nm.
  - Each source's floor beside the addresses (`FLOOR_MS`): adsb.lol 0, as its count paces it; FlyItalyADSB 10 s;
    adsb.fi 1 s.
  - Its key's setting and header (`KEYS`: `FLYITALYADSB_KEY` in `X-Api-Key`, needed). adsb.lol's key is optional.
- **Which sources are asked is a setting**, `FEEDS`:
  - the Mac: `adsbLol,adsbFi` by default, or `FEEDS` in `.env`;
  - the Worker: `adsbLol,flyItaly`, in `worker/wrangler.toml`. Its keys come from its secrets.
- **`src/feeds.mjs`.**
  - `adsb(name, key)` takes the key from the host, and returns FlyItalyADSB's `X-FIA-Used-Month` as the list's
    `used`. It goes into the feed's status as `usedMonth`.
  - `positions(...)`, used by both hosts, asks those due, each no sooner than its floor.
  - A source that needs a key and has none is left out, marked `off` with "no key". One that answers 403 is left out
    for an hour, marked `off` with "answered 403". A 429 rests the source, as adsb.lol's did.
  - The panel shows each as "FlyItalyADSB off (no key)". A position source is shown only where it is asked.
- **Its answer** was confirmed in §6.1. One answer was recorded on 11 Dec, 12:17 IST:
  - 8 aircraft, none on the ground;
  - its `x-fia-*` limit, plan, quota, used-month and picture-age headers, never the key;
  - kept in `tools/fixtures/flyitaly.json`.
- **`test/feeds.mjs`, in `npm test`, with no network:**
  - the fixture read like adsb.lol's;
  - the key in `X-Api-Key`, the radius 74;
  - the month's count kept;
  - no key, left out and said so;
  - a 403, left out the next time;
  - FlyItalyADSB not asked again before 10 s, and asked at 10 s while adsb.lol is held by its pace.
- **Requests to FlyItalyADSB from this machine:** 1, to record the fixture.
- **Not done:** asking FlyItalyADSB from Cloudflare. It needs the key as a Worker secret and the owner's yes.

### 6.6 The owner's choices for the hosted pace (11 Dec 2026, `wrangler dev` only)

**Chosen:** the Worker keeps the /api/live answer until the object's next poll, at most 30 s; FlyItalyADSB is asked
every 20 s; the hosted page fetches every 15 s.

**What changed:**
- `worker/field.mjs`: the answer carries `kept: 30000` and an `X-Until` header (the next poll plus 1 s, at most 30 s
  ahead, at least 2 s); FlyItalyADSB's pace is 20 s (`PACE_MS`), above its 10 s floor; an object counts as watched
  for 60 s after it was last asked, since the Worker asks it at most every 30 s.
- `worker/index.mjs`: the answer is kept until `X-Until`; each viewer's copy gets `now` stamped afresh (a second
  `"now"` at the end of the JSON, which JSON.parse takes), since the page sets its clock by it.
- `public/app.js`: the hosted page fetches every 15 s, and draws `kept` plus 15 s further behind.
- `tools/replay.mjs`: `--page-every ms` and `--kept ms`, to replay the page as the Worker delivers it.

**Why drawn further behind.** Answers up to 30 s old, fetched every 15 s, at the old delay: the lines ran out between
answers (4 Dec stretch, hosted, ground every 30 s: frame speed steps 0 to 66, ground accel p99 1.22 to 14.55 m/s²,
air accel p99 36 to 89; ground every 90 s: one frame rolling backwards). Drawn 45 s further behind, all hosted cases
are 0 ahead, overlap, backwards and pivots, pinned in test/replay-figures.mjs:

| hosted case, delivered late | speed steps | ground accel p99 | air accel p99 | delay drawn |
|---|---|---|---|---|
| as recorded | 0 | 0.62 | 7.6 | 95 s |
| ground every 30 s | 0 | 0.62 | 6.0 | 106 s |
| ground every 90 s | 18 | 0.45 | 60.6 | 188 s |

The cost: the hosted page is drawn about 1.5 to 2 minutes behind (3 minutes when the ground is heard only every 90 s).

**Measured** (12 minutes, 11 Dec, one headless viewer, adsb.lol and FlyItalyADSB with their keys from `worker/.dev.vars`):
- 48 page fetches, 42 object fetches, 84 alarms, 54 polls (adsb.lol 19, about every 39 s; FlyItalyADSB about every
  20 s). The panel: "Drawn about 2 minutes behind (135 s)".
- **Per viewer-day:** 5,760 Worker requests (/api/live every 15 s). The Worker's 100,000 a day leaves room for about
  **17 all-day viewers**.
- **The object, per day:** about 10,100 alarms plus at most one fetch per poll, about 6,500 (the Worker's kept answer
  lasts until the next poll, about every 13 s with both sources), whatever the number of viewers: about **16,600**,
  under the 20,000 aimed at.

### 6.7 What the owner saw on 11 Dec, 13:40 to 13:50 IST (`wrangler dev` only)

**"Watching since" started afresh three times (13:37, 13:41, 13:48).**
- **Cause: the page stopped asking.** `public/app.js` does not fetch while its tab is hidden. In the local trace store
  (`worker/.wrangler/state/v3/observability`), the page fetched every 15 s from 13:24:07 to 13:36:15. Then it went
  quiet three times: 66 s (13:36:15 to 13:37:21), 3 min 34 s (13:37:33 to 13:41:07) and 5 min 27 s (13:43:25 to
  13:48:52). Each is longer than the object's 60 s watch, so it rested and the next fetch started a new watch, at
  exactly those three times.
- **Not the Worker's kept answer.** While the page fetched, 57 of 69 fetches reached the object, never more than 31 s
  apart.
- **Eviction made it worse.** After the second and third rests, the object was put away: at 13:41:07 and 13:48:52 it
  read its storage again, and its first alarm had no tracks. `watching` was only in memory, so a rule kept there
  would have been lost too.
- **Fix (`worker/field.mjs`).**
  - A rest of up to 10 minutes (`WATCH_GAP_MS`) keeps the same watch.
  - `watching` and the last ask are written to storage (`watch`): on waking, at each 15 s save, and when it rests.
  - Also kept now: the hosted delay and the gaps it follows (`World.dump`/`restore`), and adsb.lol's next ask (`lol.due`).
  - No signal from the Worker is needed, so the request count is unchanged: one storage write per wake.

**IGO6035 (VT-IFR) first heard climbing; drawn standing sideways on the runway at 0 kt, "climb", before its line began.**
- **Cause.** An aircraft first heard flying was given a past of 25 s, back along its track. That past was taken below
  the ground (105 m up, climbing at 9.5 m/s), so it started at 0 m, 1,040 m along 09L.
- The page drew far behind, so it drew that first point, facing 0° (north), for 107 s before the line moved.
- **Fix.**
  - Hosted, the line starts at the first report, at the height, speed and track heard (`World.splice`).
  - The hosted page (`public/app.js`, and `tools/replay.mjs` with `--hosted`) draws nothing before a line starts.
  - A hosted line is never cut or begun again before its start. Before, each poll moved the start of an aircraft first
    heard on the ground earlier, to where the page was drawing.

**VT-YAV heard on final, next on a taxiway; drawn flying straight down onto it.**
- **Cause.** Drawn in the air and now heard on the ground, it took the in-the-air join: one curve to the truth.
- **Fix (`World.landFrom`, hosted).** The line runs down the approach to the runway it was lined up for (else the one
  in use): touchdown 400 m in, roll-out, an exit ahead (`World.offRunway`, taken out of `arrive`), then the taxi route.
  - It goes through each place heard on the ground since and not yet drawn, no sooner than it was heard there.
  - The same holds while it is drawn still rolling out.
- **Two causes found with it:**
  - The hosted page draws 45 s behind the model's delay (kept 30 s, fetched every 15 s), but lines were trimmed 150 s
    back from now, and ground aircraft were dropped by the model's delay alone. `World.lateMs` (45 s, set by the object)
    keeps lines back to where the page draws, and ground aircraft until it gets there. In the air the drop is as before:
    an answer may be drawn up to the delay behind.
  - An arrival quiet on final was parked on its planned stand by plan alone (VT-YAV was left on stand 12 in the
    object's storage), then drawn taxiing out of the stand. Hosted, no longer from the air.
- **Limit.** If the next ground report comes after the model's delay less 8 s from the end of the air coast, the
  aircraft has been dropped. It then appears where it was heard, with no landing drawn.

**Fixtures:** `tools/fixtures/vtifr.ndjson` and `vtyav.ndjson`. They are synthetic: adsb.lol's history (`globe.adsb.lol`
traces) answers this network "access blocked … automated scraping", and the object keeps no reports.
- They are built from what was seen, at the hosted pace: polls every 13 to 20 s, FlyItalyADSB every 20 s in the air,
  adsb.lol on the ground.
- VT-IFR is first heard 18 s after lift-off from 09L.
- VT-YAV is heard on final, last 2.5 km before touchdown. It is next heard 90 s later on the rapid exit east of A6,
  then 42 s later on the parallel taxiway.
- `test/hosted-cases.mjs` (in `npm test`) checks both, drawn 135 s plus 45 s behind as in that session. It fails on the
  old model: VT-IFR's line starts 25 s before it was heard; VT-YAV's line went from 4.8 km out, 157 m up, straight to
  the taxiway. `test/replay-figures.mjs` pins both as delivered late: 0 ahead, overlapping, backwards, pivots; air yaw
  under 10 °/s (453 before).

**Page text (`public/app.js`):**
- Hosted, the card says "drawn only as far as where it was heard" on the ground, or "drawn straight on from there,
  briefly" in the air. It no longer says "following its plan".
- The delay goes to the nearest half minute: 92 s is "a minute and a half".
- The clock and "watching since" are both on the time being drawn. Before the drawn time reaches the watch's start, it
  says "watching from".
- The hosted credit line names only the sources in the answer's `feeds`:
  - the position sources asked and not left out (adsb.lol contributors, ODbL 1.0; FlyItalyADSB, CC BY-SA 4.0);
  - VRS, and adsbdb once one of its routes is shown;
  - aviationweather.gov once the weather is fetched.
  `npm start`'s page keeps its own line.

**Figures (`tools/replay.mjs`):**
- The default output and every case not hosted: unchanged.
- Hosted on the 4 Dec stretch: 0 ahead, overlapping, backwards and pivots, as pinned.
  - Air yaw max goes from 446 to 787 °/s down to 0.5 to 2.2: aircraft first drawn standing at their line's start and
    swung round.
  - Air speed jumps go from 2 to 14 down to 0 to 3.
  - Frame speed steps, ground every 90 s, delivered late: 18 to 1.
  - Ground p99s rise a little over fewer frames (accel 1.82 to 2.40 m/s² as recorded; lateral 0.05 to 0.11 g at 90 s):
    standing frames before lines start are no longer drawn.
- `tools/fixtures/positions.ndjson`, hosted, delivered late (not pinned):
  - frames backwards 1,345 to 495;
  - overlap 13 to 0 s;
  - ahead of report 23 to 0 s;
  - air accel p99 113 to 15.
