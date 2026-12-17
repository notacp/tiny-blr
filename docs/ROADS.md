# The roads: BMTC's buses, the made-up traffic's pace, and the bus station

Written 16 Dec 2026 on the branch `live-buses`, for whoever works on the roads next. Places are in the map's metres
(x east, y north of the origin in `data/airport.json`). Bus-seconds: seconds of one bus drawn, summed over buses.

## 1. The bus feed

- **Source:** BMTC's buses' positions as reclaim.city republishes them, GTFS-Realtime as JSON
  (`https://maps.reclaim.city/bengaluru/rt/vehicle_positions.json`, `src/config.mjs` SOURCES.buses). Used as its README
  offers it; no licence is stated. The owner is not contacting reclaim.city or BMTC (decided).
- **How often:** every 60 s (`EVERY.buses`), never closer than 30 s (`BUSES_FLOOR_MS`; the feed's README asks 15 to
  30 s at least). Locally only while the server runs; hosted only while a page is open (`worker/field.mjs`). The feed's
  own batches come about every 3 minutes, so most asks bring nothing new for most buses.
- **What is taken:** the whole city's answer (about 1.25 MB, 3,700 buses) is parsed and cut to the map's box
  (`BBOX`), leaving 50 to 150 buses. `src/feeds.mjs` buses() keeps a report only with an id of 1 to 16 letters and
  digits, a finite timestamp no more than 60 s ahead, and finite coordinates; `route` only if it looks like a route id.
- **Never shown:** registration numbers (the page gets `bus<n>`), and no bus at all when no fresh report has come for
  10 minutes (`FEED_STALE_MS`).
- **How late it is:** over the recording below, a report reaches us a median 106 s after it was made (90%: 168 s), and
  a bus's reports are a median 71 s apart (90%: 420 s).

## 2. How a bus is drawn (`src/buses.mjs`)

- **A line drawn behind time.** Each bus is a line of `[t, x, y]` points, drawn `DELAY_S` (300 s) behind real time, so
  that the next report has usually come before the bus is drawn reaching the last. A line is only ever added to,
  never redrawn (the replay's `redrawn` counts any change).
- **On the roads.** A report snaps to the nearest road within 40 m (`SNAP_M`; it tries the 3 nearest, `SNAPS`). The way
  from the last place is the shortest by the map's roads (Dijkstra over a 50 m grid of pieces), but no longer than 3
  times the straight distance plus 300 m (`DETOUR`, `DETOUR_M`). Without one, the bus fades out where it was and in
  where it now is ("straight for want of a road", §6).
- **On its own side.** BMTC drives on the left: the line is offset to the left of the road's middle
  (`public/traffic.js` laneOffset). Where the way turns back on itself (a U-turn) the bus stands `TURN_S` (4 s) to
  turn round, never reversing.
- **Driven together, as buses drive** (`src/drive.mjs`, 17 Dec 2026). A line is final only `FREEZE_S` (60 s) ahead of
  the moment drawn; past that, after each answer of the feed, every bus is driven again from there, all of them stepped
  together 0.5 s at a time (`Buses.driveAll`, `simulate`): pulling away at 1 m/s², braking as it means to at 1.5, slowing
  for bends (sideways pull at most 2 m/s², a junction's kerb at least 8 m round, bends measured over 10 m either side),
  standing 4 s to turn round, keeping its distance behind the bus ahead (the intelligent driver model), pulling out
  round one standing in its way (not in the bus station, where buses queue), and never moving onto another bus. A bus
  held up 5 minutes gives up: it fades out, and its next report brings it in again. New buses fade in no sooner than
  `FREEZE_S` ahead, and never where another is or is about to be.
- **How long it stays.** `HOLD_S` (600 s) after its last report, then it fades out (`BUS_FADE_S`, 3 s).
- **Which bus.** On a Vayu Vajra route (the airport service: `route_desc` in BMTC's static GTFS,
  `tools/data/bmtc-routes.mjs` writes `authored/bmtc-routes.json`, committed under the ODbL) a Volvo 8400 or a Switch
  EiV 12, 60 / 40 by a hash of the registration (`VOLVO_SHARE`); on any other route the Tata Starbus EV. The server and
  the Worker both read the list (the hosted page since 17 Dec 2026).
- **On the page** (`public/traffic.js` busAt, `public/app.js`, `public/models.js`): speed and heading from the line;
  wheels, lean and dip, brake lamps, indicators and doors in the vertex shader; doors open over `BUS_DOORS_S` (2 s) once
  it stands.

## 3. The delay: late legs against how stale the buses look

A leg is late when the bus could not be drawn reaching the reported place by the reported time: it then arrives
later. "Too far" legs are late at any delay: the report is further than the fastest bus (16 m/s) could go since the
last, a jump in the positions or a long way round. Over the whole recording (§5), `node tools/replay-buses.mjs --file
data/buses.ndjson --delay <s>`:

| Delay (s) | Late legs | Of them too far | Late otherwise | Drawn behind real time, local | Hosted (answers up to 30 s old, fetched every 15 s) |
|---|---|---|---|---|---|
| 180 | 35% | 12% | 23% | 3 min | up to 3 min 45 s |
| 240 | 14% | 5% | 8% | 4 min | up to 4 min 45 s |
| **300 (now)** | **7%** | **4%** | **3.4%** | **5 min** | **up to 5 min 45 s** |
| 360 | 5% | 3.7% | 1.6% | 6 min | up to 6 min 45 s |
| 420 | 5% | 3.6% | 1.0% | 7 min | up to 7 min 45 s |
| 480 | 5% | 3.6% | 0.9% | 8 min | up to 8 min 45 s |
| 600 | 5% | 3.6% | 1.0% | 10 min | up to 10 min 45 s |

Beyond 360 s nothing more is gained: what is left is the too-far legs. The other counts barely move with the delay
(off the road and jumps 0 throughout; 3 to 4 reversing frames at 480 s and 600 s).

## 4. The made-up traffic's pace (`src/pacing.mjs`)

The made-up cars and cabs on the public roads are paced by what the model sees. One share and one rate for all public
roads; no per-road speeds yet.

- **How many are out:** the last hour's take-offs (the departures to come) plus twice the landings of 15 to 45 minutes
  ago, against `BUSIEST` 40 moves an hour (the busiest hour fully watched, 10:00 IST on 30 Nov, had 35), from at least
  `QUIETEST` 0.2 of them. It is blended with the hour's usual share (`public/traffic.js` BY_HOUR, still the fallback)
  by how long the model has watched (fully after an hour) and how many moves it counted (fully from 20). It moves at
  most 0.02 a minute; a car whose rank the share passes fades (`SHARE_FADE`).
- **How fast:** BMTC's buses moving on trunk and primary roads, away from the stops, 30 s to 10 min between reports;
  their median over the last half hour against `FREE_FLOW_MS` 13.5 m/s (their median 02:00 to 05:00 IST), held
  between 0.45 and 1, moving at most 0.02 a minute. Standing buses are left out (laid over, not held up). Over the
  recording: about 0.95 overnight, 0.57 at 08:00 IST, 0.45 to 0.8 in the afternoon. `node tools/replay-buses.mjs
  --speeds` gives the speeds by hour.
- **One clock for every viewer:** the server sends `traffic: { share, clock: { t, tau, rate } }`. The page runs its own
  reading at `rate` and closes any gap by at most 0.1 s a second (`followClock`), so no car jumps when an answer comes
  late. Airside roads keep real time.
- **Tests:** `test/traffic-pacing.mjs`.

## 5. Recording and replaying

- **Record:** `node tools/trial/buses.mjs` appends each pull to `data/buses.ndjson` (cut to the box) once a minute.
  Keep the Mac on mains power. `data/` is never committed, and neither is a recording.
- **The recordings:** `data/buses.ndjson`, 1,153 pulls from 15 Dec 19:06 to 16 Dec 19:29 IST (24 h; the recorder is stopped); `data/buses-a.ndjson`,
  66 pulls, a frozen copy for quick comparisons.
- **Replay:** `node tools/replay-buses.mjs --file data/buses.ndjson` draws every bus as the page would, every 0.5 s, and
  counts what must not happen: off_road, reversing, jumps, redrawn, overlapping (standing: both still), on_canopy and
  askew at the station. `--worst` lists the first 40 cases (all with `ONLY=text`), `--line busN` one bus's line,
  `--straight` the legs with no road, `--speeds` the corridor's speeds, `--delay s`, `--hosted`.
- **CPU:** `node tools/trial/cpu.mjs --buses data/buses-raw.json data/buses.ndjson` (one saved answer of the feed,
  and the recording).
- **In the page:** `BUSES=data/buses.ndjson BUS_AT=<s into the recording> node tools/harness/serve.mjs`, then
  `tools/harness/shot.mjs` for stills and `tools/harness/frames.mjs` for frames a fixed time apart on the page's clock.

Over the whole recording, at 300 s, on 16 Dec: off_road 0, reversing 0, jumps 0, redrawn 0; overlapping 4,642
bus-seconds (passing through each other on the roads, mostly), standing on each other 20.5; on_canopy 268, askew 320.

## 6. Legs with no road

75 of 4,940 legs over the recording (`--straight`):

| Where | Legs | Why |
|---|---|---|
| The east edge: SH104 (x 3530 to 3790) and the secondary road north-east (y 1500 to 2150) | 31 | The map lacks SH104's last 130 m to its junction with that road (ways 1335920130 to 1335920137, with two short bridges): they lie wholly east of the map's box (x 3631), and the map is made only of ways with a point inside it. Through the map the way round is 15 to 16 km. |
| West of the terminals: the roads at x -690 to -770, y 60 to 140 and y -340, to and from the KIAL Entry Road at (-520, 13) | 22 | The service road there passes under both carriageways in a tunnel (way 1078417627, `tunnel=yes`, `layer=-1`): no junction, rightly. By the map the way is 1.2 to 1.5 km for 170 to 400 m apart; how the buses really join the Entry Road there is not in OpenStreetMap. |
| The bus station to the forecourt road (y 2) | 10 | The station's lanes are one way east: out through its east end and round is 630 to 850 m for 95 m apart, more than `DETOUR` allows. |
| The far west edge (x below -2600) | 9 | The map's edge, as in the east. |
| Elsewhere | 3 | Detours of 5 to 11 times. |

**Eastbound buses west of the terminals sit north of the carriageway.** 151 eastbound reports (x -2500 to -350): 74%
are 0 to 12 m north of the KIAL Entry Road's middle (the road is 5 lanes, about 17 m wide; westbound buses on the Exit
Road sit 0.2 m off its middle). The other 26% are 20 to 25 m north:
- x -700 to -500 (26 reports): on the mapped service road to the tunnel and the roads north of it. The match has that
  road and puts them on it.
- x -1600 to -1300 (16 reports): no road there in OpenStreetMap (checked 16 Dec); only the Entry Road, whose edge is
  about 9 m from its middle. Either the positions are biased north there, or there is an unmapped lay-by or bus bay.
  So there is no parallel road the match leaves out.

## 7. The bus station

Read with `Claude outputs/bus-station-findings.md` in the main tree (its picture shows where recorded buses stood).

- **What the model has:** `public/shared/bus-station.js`, made by `node tools/data/bus-station.mjs` from OpenStreetMap
  (the station's paved area, way 393790443; two canopies; its four "Bus Route" lanes, one way east; nine bays, each a
  shelter and a stop position, named by route). The map's conversion (`src/osm.mjs`, Codex's) carries only the
  canopies and the lanes.
- **Where buses stand:** in a lane, along it, at their route's bay where it has one (KIA-8C stands at bay KIA8C; the
  route list carries the routes' names), else in the nearest lane. A report in the band north of the north canopy (y
  108 to 111), where no lane is mapped, stands in a row along the canopy's north edge, 1.8 m out, parallel to it,
  with room between buses; going there or leaving, the bus fades out and in. The lanes are one way for the router; a
  report a little behind where a bus stands there leaves it standing.
- **What is drawn:** `public/station.js`: the paving (over the tiles, 85% cover, kept off the lanes and the canopies)
  and nine shelters (roof, posts, back panel, bench), open to their lane.
- **Still unknown:**
  - What stands north of the north canopy: a third lane, a parking row, or positions that far out. Settle it from the
    owner's knowledge or photographs, openly licensed photographs, or by mapping it in OpenStreetMap (with the imagery
    its editor permits), never from Google's.
  - The canopies' real width, height and colour; the shelters' real form.
  - How buses leave: the one-way lanes send them out east, which the recorded positions do not contradict but do not
    confirm.

## 8. What a viewer can see of the motion

The page goes no closer than 7 CSS px a metre (`public/app.js` zoomAt: 12 screen pixels a metre, so 6 CSS px/m on a
2× screen). At 8 px/m (the harness's close look) a car is about 32 px long, a bus about 96.
- **Seen:** where each vehicle is and the way it faces; speeding up and slowing down (the spacing from frame to frame);
  turning through bends; queuing and giving way; a bus pulling in and standing at its bay; its open doorway (a light
  patch about 8 px wide on the kerb side, seen only when the view looks at that side); at night the headlamps, their
  pools on the road and the red tail lamps. The indicators were not looked for in the captures.
- **Not seen:** the wheels turning (a car's wheel is 5 px across) or steering; the body leaning in a bend (at most
  0.05 rad: the roof moves 0.6 px on a car, 1.2 px on a bus) or dipping under braking (at most 0.03 rad, half a pixel);
  the brake lamps by day; the yellow cab plates, unless one looks for them.
- **Trees hide a lot:** in the capture of a car through a bend, the bend was under the verge's trees for about a second.
- **To watch it:** `tools/harness/frames.mjs` (frames 0.25 s apart on the page's clock).

## 9. Still rough

- **Hosted buses' CPU:** deployed 17 Dec 2026, the bus work in alarms of 100 units, 1 s apart. Cloudflare measured
  them at 1 ms CPU (median), 13 ms at the 99th percentile, 47 ms at worst (2 of 270 over 20 ms: a single route search
  or placement cannot be split). The aircraft alarms, unchanged, run at 14 ms median and 39 at worst.
- **The diagonal corner at the station:** a bus held in a queue on the diagonal way in is later drawn straight across
  the corner to the middle lane, over the south canopy's west end: 268 bus-seconds over 24 h.
- **Standing on each other:** 20.5 bus-seconds over 24 h, at turning places (the road at x 775 to 790, y 5 to 70; x
  -1030, y -560; x -132, y 158), where one bus is planned to turn round where another comes to stand later.
- **Late legs:** 7% at 300 s (§3).
- **Standing on each other:** 80.5 bus-seconds over 24 h (all overlaps 156, from 4,642 before the joint driving).
- **At the station:** askew 599 and across a canopy 210.5 bus-seconds (from 20.5 and 7.5 before the speed-up of 17 Dec,
  which records stands exactly): a bus left standing 193 s angled at the middle lane's east end, buses queued round the
  corner from the diagonal (natural, but the check counts them), and one at bay KIA7A facing the way it should not.
- **Late legs: 51%** (7% with the old constant speed): real pulling away, braking and bends take longer than the
  reports' spacing allows on these roads, and backlog carries over. Buses are drawn that much further behind.
- **CPU:** a pull's `take` costs 2.7 ms median, 16.5 at p99, 52.8 at worst on this Mac (0.5 / 7.2 / 26 before the joint
  driving; 23 / 47 / 74.5 before its speed-up). A Worker is slower: the tail is over its 10 ms. Next: a 1 s step, or the
  drive split across alarms.
- **The made-up traffic's pace** is one rate for every public road, from buses on a few trunk and primary roads.
- **The station's paving** lets the canopies' baked shadows through only faintly; the shelters have no lamp at night.
