# Routes and the flight card: say where a flight is going, and say so when it isn't known

Written 3 Dec 2026 for Claude Code, from one question by the owner: "why did the arrival or something not show for
this plane?" (IGO508, climbing out of 09L at 17:46 IST; picture in the owner's chat, not kept here). `HANDOFF.md` §8
holds as ever; nothing here calls the image model.

## 1. What happened to IGO508

The card showed "IndiGo", `climb`, and two steps: "Off stand (seen) —" and "Airborne (seen) 17:46". No destination.
Both gaps are honest, and both read like a fault.

**No destination.** VRS standing data has IGO508 as Delhi to Bhubaneswar (`VIDP-VEBS`). `route()` in
`src/feeds.mjs` drops any route that does not touch BLR, rightly, and keeps `null` for good. A second free
database, adsbdb, had a route for the same callsign that touches Bengaluru and fits what the aircraft did (off
09L, then a turn to the north-east). (adsbdb's answers are not reproduced here: its route data may not be republished
without its owner's permission; see NOTICE.)

**No "off stand" time.** Nobody was listening. `data/positions.ndjson` has no poll between 16:59:39 and 17:45:44
IST: no page was open, so after `IDLE_MS` (45 s) the server stopped asking, as it is meant to (it spares adsb.lol's
daily allowance). The first poll after the page was opened, at 17:45:44, found VT-IPL (hex `801569`) already on
09L at walking pace (heard 17:45:37); it lifted off at 17:46:16. Its pushback and taxi-out fell in the 46 minutes
of silence. The restart at the same moment is not the cause: `restore()` and the `memo` in `world.mjs` (line 664)
bring back what was seen, and there was nothing to bring back. The same silence is why the panel read "0 parked"
and "0 in, 1 out".

## 2. How often

Of 589 callsigns looked up so far (`data/routes*.json`), 183 have no usable route: 97 IndiGo, 19 Akasa, 15 Air
India Express, 14 Air India, the rest in ones to fives.

Ten of those 183 were asked of adsbdb on 3 Dec 2026:

(The ten answers are not reproduced here: adsbdb's route data may not be republished without its owner's permission.
Four of the ten touched Bengaluru.)

Four in ten recovered; the other six are stale there too. Two callsigns VRS does have (IGO5089 BLR-BOM, RNA226
BLR-KTM, as VRS has them) came back the same from adsbdb. Ten is a small sample: §3.1 asks for the real count.

## 3. What to change

### 3.1 A second route source

`https://api.adsbdb.com/v0/callsign/<CALLSIGN>` answers
`{ response: { flightroute: { callsign_iata, airline: { name, icao, iata }, origin, midpoint, destination } } }`,
each airport with `iata_code`, `icao_code`, `municipality`, `name`, `country_iso_name`; an unknown callsign is a
404 with `{ response: 'unknown callsign' }`. No key. It blocks a caller for 60 s after 512 requests in a minute; we
will be nowhere near.

- Add `SOURCES.route2` and ask it only when VRS gives nothing usable. Build the same
  `{ flight, airline, from, to, via?, abroad? }` from origin, midpoint and destination, by the same rule: the leg
  that touches BLR, else `null`. Mark where it came from (`src: 'vrs' | 'adsbdb'`).
- **Check the direction against what the aircraft is doing.** A departure's route must leave BLR and an arrival's
  must end there (`tr.role`, once it is `dep` or `arr`). One that runs the other way is the return leg's number or
  stale: don't show it, keep looking it up as unknown. Apply this to VRS's answers too.
- **Unknown is not for good.** Keep a `null` with the time it was learned and ask again after 7 days; the
  databases are corrected by their users. Routes that were found stay for good, as now.
- Ask at most one callsign every 2 s, with the project's User-Agent, and cache on disk as for VRS. On first start
  after this change, work through the 183 kept `null`s at that pace and write in §5 how many came back.
- Add "adsbdb" to the routes credit in the attribution line.

### 3.2 The card says what it doesn't know

In `renderCard()` (`public/app.js`):

- The line under the name: with no route, "IndiGo · destination not known" for a departure, "IndiGo · origin not
  known" for an arrival, in place of the airline alone.
- A step with no time is not shown as "—". Where a departure was never heard leaving its stand, the step reads
  "Off stand: not heard", and the note at the foot says where it was first heard: "First heard 17:45 on runway 09L".
  The same for an arrival first heard on the ground: "Landed: not heard".
- For that, send one more thing in `seen`: `first: { t, where }`, the time of the track's first fix of this flight
  and a word for the place (`stand 14`, `taxiway B`, `runway 09L`, `on approach`, `in the climb`). It costs a few
  bytes an aircraft; keep `docs/SMOOTHNESS.md` §3.5's sizes in view.
- **Say since when the server has been listening.** Keep the time the present run of polls began (after a start,
  or after waking from idle) and send it once in the poll. While it is under an hour old the panel says so beside
  "Last hour": "0 in, 1 out (watching since 17:45)", and "On the map" does not say "0 parked" as if the aprons
  were empty: "24 moving; parked aircraft not yet heard". A step that fell before that time reads "Off stand:
  before 17:45, not watching".
- The board (`liveBoard()`) already falls back to the aircraft type where the city is missing; leave it.

### 3.3 What not to do

- No time made up for "off stand". An estimate from the usual taxi-out time is for the owner to ask for (§4), and
  would be labelled as one.
- Nothing about the restart: it keeps what was seen.
- No routes guessed from the heading after take-off: departures here turn late.

## 4. Decisions for the owner

1. Whether an unheard pushback should show an estimate ("Off stand about 17:32, estimated") from the median
   taxi-out the model already keeps (`seenTaxi.out`), or stay "not heard". The brief leaves it "not heard".
2. Whether the server should go on listening for a while after the last page closes. Today it stops after 45 s.
   Measured from `data/positions.ndjson` (30 Nov to 3 Dec): 97 pauses, 52 of them shorter than 10 minutes, and
   adsb.lol asked 26, 77, 138 and 874 times on the four days (of 1,000). Staying on for 10 minutes would have
   bridged those 52. At the busy pace (one request every 10 s) that is up to 60 requests a pause, too many; at
   the quiet pace (one every 86 s) it is 7 at most, and still times a pushback to within a minute or two. It
   would not have saved IGO508 (46 minutes of silence); §3.2's "watching since" is the answer there. Listening
   all day is not affordable on the free allowance. The brief changes nothing here until the owner says.

## 5. Checks

- `test/sim.mjs`: `route()` with made-up answers from both sources gives a route from adsbdb only when it is switched on;
  a departure with a route ending at BLR shows none; a `null` older than 7 days is asked again.
- `npm test` prints `ok`. The poll stays within `docs/SMOOTHNESS.md` §6's size.
- Screenshots of the card in `docs/reference/`: a departure with a route, one without, one first heard on the
  runway.
- The server log shows no burst of route requests at start: one every 2 s at most.

## 6. Results

(Claude Code: what was done, how many of the 183 came back, and how many routes the direction check turned away.)

### 3 Dec 2026: §3.1 and §3.2 done

**A second source.** `feeds.route()` asks VRS, then adsbdb (`SOURCES.route2`) only when VRS has nothing that
touches Bengaluru, and marks the answer `src: 'vrs' | 'adsbdb'`. An unknown is kept as `{ none, at }` and asked
again after 7 days (`routeDue`); a route found stays. The server asks one callsign every 2 s at most and works
through the plain `null`s kept from before when no aircraft in view is waiting. A route with an end adsbdb cannot
name (no IATA code; one case, IGO144F) counts as no route. The credit line reads "routes also adsbdb".

**How many came back.** The file in use, `data/routes3.json`, held 471 callsigns, 134 with no route (the 589 and
183 of §2 count the two older files too, which the server no longer reads). All 134 were asked again at one every
2 s: **49 came back** (45 from adsbdb, 4 from VRS, which had gained them since), 85 are still unknown (mostly
IndiGo). The owner's server was running at the time and is finishing the same list
itself as pages are open, so the file reaches that state through it.

**The direction check** (`World.routeFor`). A route is not shown when it runs against what the aircraft was seen to
do: left its stand or took off here with a route that does not leave Bengaluru; coming down to land or landed
(heard in the air first, not yet on its stand) with a route that does not end here. Only once it has taken off or
landed under that callsign is the callsign made unknown and looked up again. Two narrower rules than §3.1's
wording, found by running the server's own recording through it:
- An aircraft on its stand often already shows its next leg's callsign while the model still calls it an arrival:
  its outbound route is right, and is shown.
- The model's role for an aircraft first heard far out is a guess (four departures climbing 24 to 57 km out were
  taken for arrivals): a guess is not enough to turn a route away.
Over `data/positions.ndjson` (512 arriving or departing callsigns, 344 shown a route): **7 turned away**, 5 from
VRS (AKJ1362, IGO742H, IGO7254, AKJ314Q, AXB932) and 2 from adsbdb (AXB2174, BDA434). The first, wider rule turned
away 22. On the 66-minute fixture: none.

**The card and the panel** (`public/app.js`; picture `docs/reference/routes-cards-watching.png`; the
other picture of 4 Dec showed routes from adsbdb and was removed):
- "IndiGo · destination not known" / "origin not known" where there is no route.
- A step with no time shows none, not a dash. "Off stand: not heard", "Landed: not heard", and also "Airborne: not
  heard" for one first heard already flying; the note ends "First heard 09:57 on taxiway A".
- The server sends `seen.first: { t, where }` (`World.whereWord`: `stand 14`, `runway 09L`, `taxiway B`, `on the
  apron`, `on approach`, `in the climb`, `in the air`) and `watching`, when the present run of polls began (at start
  and on waking from idle). While that is under an hour old: "6 in, 6 out (watching since 09:57)"; "24 moving;
  parked aircraft not yet heard" when none is parked; and a missed step of an aircraft first heard within 90 s of
  it reads "Off stand: before 09:57, not watching".

Checks: `npm test` ok, with the three cases of §5 and the two narrower rules. A later poll is 2.3 KB on the wire
(2.4 in `docs/SMOOTHNESS.md` §6), the first 13.7 KB. Replay unchanged. The server's log shows `routes: ok` and no
burst (the job runs every 2 s and asks one callsign).

Not done or different:
- The pictures show a departure with a route, one without, and aircraft first heard on a taxiway and in the climb;
  the recording has none first heard on a runway.
- §4's two decisions are untouched: no estimate for an unheard pushback, and the server still stops after 45 s.

**For the owner: adsbdb's terms.** This project dropped adsbdb on 30 Nov 2026 because its terms were read as not
allowing its data to be republished without its compiler's leave (the note is in `src/config.mjs`; that reading
was not checked again today). It is back by this brief, for local use, marked `src: 'adsbdb'` so that its routes
can be told apart or dropped. Settle it before the page is published, with the GPL question of `docs/DATA.md` §6.

## 7. adsbdb off by default (11 Dec 2026)

adsbdb is now asked only when `ADSBDB=on` is in this machine's `.env` (`src/config.mjs` `ADSBDB`; `feeds.route`'s
`second`), never on the Worker (`worker/field.mjs` passes `false`). None of its data is in this repository:
`tools/fixtures/routes.json` keeps a route whole only where VRS standing data (CC0) gives the same, and otherwise only
which end is Bengaluru (what the recording itself shows); the card treats a route with an end it cannot name as no
route. `test/sim.mjs` uses made-up answers. Older commits still hold the earlier fixture; that history is not rewritten.
