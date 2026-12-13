# Laws: what the page may never show, checked everywhere

Written 12 Dec 2026 for Claude Code. The owner keeps finding aircraft doing impossible things on the live page
(`tiny-blr.n0tacp.workers.dev`, 12 Dec 15:42 to 15:44 IST), each one a different fault from the last. This brief
changes the method. **Stop fixing cases. State the laws once, check them on every drawn frame in every test and on
the live page, and make the model refuse to draw what breaks one.** `HANDOFF.md` §8 holds. No model calls. No new
features until §5 is done.

## 1. What was seen on 12 Dec

- **AI2RP (VT-RTV):** "Being pushed back", 85 km/h, in the middle of bare ground between Terminal 2 and runway
  09R, a straight grey trail behind it from the terminal, its dashed line ahead curling onto the runway.
- **6E327M (VT-IWU):** "Taxiing to stand 22 after landing", drawn on Terminal 2's roof, its line running straight
  across the terminal and the car parks.
- **801975 and IX2051** (earlier the same day): two aircraft 100 m apart on one runway, one with no identity.
- Before these: a jet circling on a taxiway, a take-off that never happened, a landing onto a taxiway, an aircraft
  standing sideways on a runway, an aircraft over a bus.

Each was fixed, with a test, and each fix was sound. They keep coming because of how the work is checked, not
because any one is hard:

1. **Tests ask "is this case fixed?", never "is anything impossible being drawn?"** Backwards frames and pivots
   are counted; being on a roof is not.
2. **When the model cannot find a proper way between two places, it draws a straight line.** Every mode and rule
   added since has its own such fall-back, and thin data reaches them often. Hosted mode's "between places
   aircraft were heard" is the newest.
3. **The hosted page has never been replayed against real data.** Its test recordings are made up, and it keeps
   no record of what it receives, so what the owner sees cannot be reproduced.

## 2. The laws

A law is checked on what is **drawn** (the page's pose each frame), not on what the model planned.

| # | Law | Measure (must be 0) |
|---|---|---|
| 1 | An aircraft on the ground is on pavement: a runway, taxiway, apron or stand, with its nose wheel and both main gear on it | seconds off pavement |
| 2 | An aircraft is never inside or over a building's footprint while on the ground | seconds in a building |
| 3 | Speed fits what it is doing: pushback at most 10 km/h; taxi at most 60 km/h (90 on a runway); nothing parked moves | seconds over the limit for its phase |
| 4 | The phase fits the place: "pushed back" only within 150 m of a stand; "taxiing" only on pavement; "landing", "lined up", "take-off" only on a runway; "climb", "approach", "final" only above the ground | seconds of phase and place disagreeing |
| 5 | One transponder address is one aircraft; no two aircraft within 150 m of each other on a runway while either is over 60 km/h | duplicate addresses; such pairs |
| 6 | No rolling backwards (but pushback), no pivot on the spot, no two aircraft overlapping | already counted: keep at 0 |
| 7 | No vehicle under or through an aircraft, another vehicle or a building | already counted: keep |
| 8 | In the air, height and speed change no faster than an airliner can (climb or sink under 30 m/s, turn under 6°/s above 300 m) | seconds beyond |
| 9 | Nothing is drawn that was not heard and cannot be reached lawfully from what was heard | see §3 |
| 10 | The laws cost no aircraft: with the checks on, as many aircraft are on the map each minute as with them off | aircraft-minutes lost (report it; aim 0) |

Put the limits in one file (`public/shared/laws.js`) with the reason for each number beside it. If a real aircraft
is found breaking a limit in the recordings, change the limit and say so; do not weaken the check.

## 3. What the model does when it cannot obey: skip, don't invent

This is the fall-back that replaces every straight line.

- **The number of aircraft on the map must not fall because of this brief** (the owner's condition: a full
  airport is the appeal). An aircraft is never removed for breaking a law; only the impossible movement is.
- Between two places an aircraft was heard on the ground, the way is **along the taxi graph**. If no way along
  the graph fits the time between them at lawful speeds, the aircraft **stays drawn, standing on pavement at the
  last lawful place**, and when it is next heard it drives there along the graph at a lawful speed, late if it
  must be. Only when the graph has no way at all between the two does it fade out there and fade in at the new
  place; that should be rare, and each time is counted. The card says so in plain words ("We lost track of it for
  a minute").
- A report that is itself off pavement by more than a wingspan is treated as a bad position: snapped to the
  nearest pavement within 60 m, else not used.
- A phase is given only when place and speed agree with it (law 4); otherwise the card says only what is sure
  ("On the ground at Bengaluru").
- The same in the air: no straight flight to the ground, no line through the ground.
- A fade is honest and looks deliberate. A jet crossing a roof is neither.

## 4. Where the laws are checked

1. **`tools/harness/laws.mjs`**: steps the page over a recording as `overlaps.mjs` does and prints the table of
   §2, with a picture of the worst breach of each law. Run it on every recording, in `npm start` mode and hosted
   mode, with the reports as recorded and thinned to 30 s and 90 s.
2. **`test/laws.mjs`**: pins every row at 0. It joins `npm test`. No fix is done until this passes; no later
   change may be committed while it fails.
3. **On the live page:** the same checks run in the page each frame, cheaply (a point-in-polygon against the
   pavement and building outlines the page already has). A breach is not shown: §3's fade applies. Each breach
   is counted by law, and the Worker keeps the day's counts and the last twenty breaches with what was heard
   (address, reports, the line) so the next one arrives with its evidence. Show the counts in About the data.
4. **A real recording of hosted mode:** the Worker under `wrangler dev` writes what it receives (each report
   with its source) as `npm start` does. Record an hour at a busy time and make it the hosted test recording in
   place of the made-up ones.

## 5. Order

1. `laws.mjs` and the table **before any fix**: how often is each law broken today, in each mode? Show the owner.
2. §3, the skip. This alone should bring laws 1, 2 and 9 to 0.
3. Law by law to 0, the commonest first. For each: the cause, the fix, the pin.
4. §4.3 and §4.4, then deploy.
5. Only then anything else.

## 6. The map (separate from the motion; after §5 step 3)

Seen in the same screenshots:

- **A car park drawn airside**, rows of coloured cars on the grass beside stands 54 to 65. Find what the map
  says it is (its OpenStreetMap tags, its access). If it is staff or ground-equipment parking inside the fence, it
  is drawn as that: a few airport vehicles in fleet colours on a paved yard, no rows of private cars. If the map
  is wrong, leave it out.
- **No boundary.** The bare ground between Terminal 2 and the airfield reads as open country. Draw the airport's
  fence and walls: the map's `airfield` outline and any mapped `barrier` lines, as a low fence in the 3D layer
  (one mesh) and a line in the bake, with gates where roads cross. Landside from airside must be plain to see.
- **The apron north of N2** has a notch cut into it, a thin wedge of taxiway colour (screenshot 4). Find whether
  it is the map's outline or the drawing, and mend it.
- **A fuller airport.** The live page often shows no parked aircraft at all ("13 aircraft moving"), because an
  aircraft is only known to be on a stand if it was heard arriving while someone was watching. Propose, with the
  cost in adsb.lol requests, a slow listen when nobody is watching (one ask every few minutes) so that the stands
  are already filled when a visitor arrives, and say how many more parked aircraft that would show at a busy
  hour. Do not build it without the owner's yes.
- The bare ground itself: say what the land-cover data calls it and whether it should be grass by the same rule
  as the rest (`docs/DATA.md` §3.2).

## 7. Learned taxi routes (after §5 step 3; the owner's idea)

The laws stop an aircraft leaving the pavement. They do not say which taxiways it takes. Today the model picks the
shortest way along the graph; real aircraft follow the airport's habits (one-way stretches, the usual exits, the
usual way to each apron). Learn those from what has been heard, and use them where reports are thin.

- **Learn, offline first.** From every recording kept (`data/positions.ndjson` holds days of traffic), take each
  taxi that was heard well (a report at least every 20 s from runway to stand or stand to runway) and snap it to
  the graph. Keep, for each pair of ends (runway exit or entry, and apron or stand group, by direction in use):
  the ways taken and how often, the time each took, and where aircraft were heard to stop and wait.
- **Keep it small and shipped:** `data/learned-routes.json`, built by a tool (`tools/learn/routes.mjs`) and read
  at start by both `npm start` and the Worker. The live server adds to it from well-heard taxis as it runs.
- **Use it two ways.** (1) Between two heard places, take the learned way for that pair when there is one, in
  preference to the shortest. (2) Weight the route search by use everywhere else: an edge real aircraft take
  often costs less; an edge never taken in the direction asked, where a taken one exists, costs much more. Taxi
  speeds and times come from the learned times, within law 3.
- **Never beyond the laws:** a learned way is still checked by `test/laws.mjs`. A pair never seen falls back to
  the weighted search, never to a straight line.
- **Say how much is known:** how many well-heard taxis the recordings hold, how many pairs of ends they cover,
  and what share of the taxis in the test recordings then follow a learned way. If the recordings hold too few
  well-heard taxis to learn from, say so plainly: that is a reason for the slow listen of §6.
- Check on the 4 Dec stretch and the hosted recording thinned to 90 s: the ways drawn must match the ways
  really taken (from the unthinned recording) more often than the shortest-way model does. Report both shares.

## 8. Results

### 8.1 The first table, before any fix (12 Dec 2026)

`node tools/harness/laws.mjs` (limits in `public/shared/laws.js`), on every recording in `tools/fixtures`
(positions, igo384l, vtifr, vtyav; the last two are synthetic), a frame every 0.5 s. Each cell: seconds the law is
broken, summed over aircraft, and how many aircraft (or pairs). Thinned means one ground report every 30 or 90 s
kept; air reports whole. Run in three parts (`--modes 0,1` etc., `--json`) and joined with `--tables`.

| law | npm start | npm start, ground 30 s | npm start, ground 90 s | hosted | hosted, ground 30 s | hosted, ground 90 s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 15766 | 16170 | 16142 | 21516 | 20053 | 18112 |
| 1 off pavement | 150.5 s (10) | 310.5 s (7) | 91.0 s (4) | 69.0 s (2) | 135.5 s (2) | 45.5 s (3) |
| 2 in a building | 0 | 0 | 0 | 0 | 0 | 0 |
| 3 over the speed for its phase | 268.0 s (4) | 83.5 s (4) | 25.0 s (2) | 276.0 s (8) | 24.5 s (5) | 8.5 s (4) |
| 4 phase and place disagreeing | 684.0 s (19) | 556.0 s (18) | 225.5 s (17) | 472.5 s (15) | 475.5 s (14) | 328.0 s (14) |
| 5 one address drawn twice | 0 | 0 | 0 | 0 | 0 | 0 |
| 5 pairs within 150 m on a runway at speed | 0 | 0 | 0 | 0 | 0 | 0 |
| 6 rolling backwards | 66.0 s (2) | 2.0 s (1) | 65.5 s (2) | 73.0 s (5) | 79.0 s (6) | 66.0 s (3) |
| 6 pivots on the spot | 0.5 s (1) | 0 | 0 | 0 | 0 | 0 |
| 6 aircraft overlapping | 0 | 17.5 s (1) | 0 | 7.5 s (1) | 7.0 s (1) | 6.0 s (1) |
| 7 vehicle under or through an aircraft or vehicle | 20.0 s (12) | 138.0 s (8) | 244.0 s (22) | 6.5 s (6) | 5.5 s (5) | 12.0 s (8) |
| 7 vehicle in a building | 33910.5 s (378) | 33869.0 s (375) | 33967.5 s (379) | 60030.0 s (373) | 60029.0 s (372) | 60025.0 s (371) |
| 8 in the air beyond an airliner | 50.5 s (4) | 50.0 s (3) | 50.0 s (3) | 0 | 0 | 3.5 s (1) |
| 9 a breach where it was not heard | 916.0 s (22) | 720.5 s (20) | 294.5 s (19) | 616.5 s (17) | 482.0 s (17) | 352.5 s (18) |

The worst of each, as the harness found them (pictures in `out/laws/part*/`):
- **1:** VT-YAI, 67 to 80 s with three wheels off pavement (positions, hosted). VT-IBW, 77 s (npm start, ground 30 s).
- **3:** VT-IBW pushed back at 13 to 16 km/h for about 4 minutes. VT-TQH "taxi-in" at 133 km/h (hosted, ground 30 s).
- **4:** VT-TQH and VT-IIW, "landing" for 2 to 2.5 minutes off the runway. VT-IYH "final" while on the ground, drawn
  sideways on 09L (igo384l, hosted, ground 90 s).
- **6:** VT-IIW rolling backwards at 7 km/h for 64 s on the apron at stand 13, not in a pushback. VT-ICT and VT-YAK
  overlapping (hosted). VT-BWW and VT-IIH overlapping (igo384l, npm start, ground 30 s).
- **7:** turnaround vehicles of one or two aircraft meeting (VT-IZD, VT-IFZ). Every road car is drawn inside
  Terminal 1: five mapped roads run through its outline (two secondary roads and three service roads).
- **8:** VU-MPZ sinking at 52 m/s; climbing at 109 m/s when hosted.
- **9:** VT-IBW's pushback far from any stand; VT-IIW's landing off the runway.

**Laws 5 and 2 are 0 on these recordings.** None holds the 801975 case: it was not recorded. The Worker now records
(`RECORD=1`; `tools/data/hosted-rec.mjs`), and §4.4's hour of hosted recording is what will test law 5.

**Differences from earlier counts.**
- Rolling backwards: `tools/replay.mjs` counts 0, because it leaves out the separation's backing off (`rate < 0`).
  Law 6 allows only a pushback.
- Overlaps: the replay counts 0 where this finds VT-ICT and VT-YAK. The harness reads the page's own poses at
  0.5 s steps.

**Not run.** `data/positions.ndjson` (the server's own 11 Dec recording, about 3 hours drawn): too long for every
mode here.

### 8.2 §5 steps 2 and 3: the skip, then law by law (13 Dec 2026, branch `laws`)

On main at 1c86403 (with Codex's ee21660 and 1c30380), against the branch. The harness was first corrected for the
review's findings, so the "before" figures are not §8.1's: hosted stretches no longer overlap in time (each runs on
200 s at most up to the next), law 4 asks "above the ground" of the wheels (over 5 cm), law 8 checks the frame an
aircraft reaches or leaves the ground, law 9 allows for the distance flown since a report. It also counts what any
hiding costs: aircraft drawn, seconds faded by a skip, seconds hidden by the page's own checks.

Seconds each law is broken, summed over aircraft, over the four recordings in `tools/fixtures`; main → branch:

| law | npm | npm, g30s | npm, g90s | hosted | hosted, g30s | hosted, g90s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 15766 → 15766 | 16170 → 16170 | 16142 → 16142 | 21398 → 21581 | 20013 → 20195 | 18540 → 18907 |
| aircraft drawn | 48 → 48 | 48 → 48 | 48 → 48 | 46 → 46 | 46 → 46 | 46 → 46 |
| aircraft-seconds faded (§3) | 0 → 36.1 | 0 → 27.9 | 0 → 16.4 | 0 → 1014 | 0 → 1002 | 0 → 821 |
| aircraft-seconds hidden by page checks | 0 → 0.5 | 0 → 1 | 0 → 71.8 | 0 → 0 | 0 → 0 | 0 → 0 |
| 1, off pavement | 2 → 1 | 2 → 1 | 0 → 73 | 0 → 0 | 0 → 0 | 205 → 0 |
| 2, in a building | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 3, over the speed for its phase | 28 → 3.5 | 24 → 1.5 | 0.5 → 2 | 41 → 4.5 | 22.5 → 0.5 | 6 → 1 |
| 4, phase and place disagreeing | 9 → 1 | 8 → 0.5 | 6.5 → 0.5 | 1 → 0.5 | 17 → 0 | 91 → 0.5 |
| 5, one address drawn twice | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 5, pairs within 150 m on a runway at speed | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 6, rolling backwards | 2 → 0 | 3.5 → 0 | 1.5 → 0 | 0 → 0 | 4 → 0.5 | 0 → 0.5 |
| 6, pivots on the spot | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 6, aircraft overlapping | 0 → 0 | 17.5 → 17.5 | 0 → 0 | 7.5 → 0 | 7 → 0 | 6 → 0 |
| 7, vehicle under or through an aircraft or vehicle | 15.5 → 26 | 138 → 143 | 20 → 391 | 4.5 → 4.5 | 4.5 → 6.5 | 8 → 7 |
| 7, vehicle in a building | 33911 → 33911 | 33869 → 33869 | 33968 → 34014 | 58829 → 58811 | 58829 → 58828 | 58829 → 58810 |
| 8, in the air beyond an airliner | 50 → 43 | 50 → 43 | 50 → 43 | 0 → 0 | 0 → 0 | 3.5 → 0 |
| 9, a breach where it was not heard | 80 → 47.5 | 75 → 45 | 51.5 → 118 | 33 → 5 | 37.5 → 0.5 | 302 → 1.5 |

The same aircraft are drawn in every mode, as long or longer. Faded by §3's skip: 0.2 % of the time drawn under
`npm start`, 4 to 5 % hosted (VT-IIW alone about a fifth, below).

**What was wrong, and the fix** (src/world.mjs unless said):

- **The skip (§3).** Where no lawful way joins where an aircraft is drawn to where it was heard, it rests, fades out
  over a second and fades in on its truth: hosted at the first place it was heard (on the ground or in the air)
  after it faded, and on through each place heard since; else no sooner than 2 s on. Sent as `skips` with each
  aircraft; the page and `tools/replay.mjs` fade by them (`public/shared/skips.js`) and draw a returning aircraft
  afresh (mover, trailing wheels, separation, timed by the moment drawn); the card says "We lost track of it for a
  minute". The fade is a dithered discard in the model's shaders through a spare per-aircraft value
  (`public/models.js`): no sorting of parts, no cost when whole. The straight-line fall-back is not restored, and
  the line is kept as it was up to F through a skip too: what the page has drawn is never changed.
- **VT-IIW (backwards; Codex's finding).** A join is accepted only if it can be driven (`drivable`): the nose wheel
  follows it, the main wheels trail it as `public/motion.js` has them, the nose wheel is never steered more than 75°
  off the body, and it turns no more than 450° in all. The hook of about 120° in 5 m is rejected and VT-IIW skips.
  Its long fade (about 200 s hosted) is a map gap: on the graph, the only way west from its stand is a 1,083 m loop
  east, where it was heard going west. That is Codex's (airport fixture geometry).
- **VT-YBG (off the paving; Codex's finding).** A line at rest now says which way the body faces, from the trailing
  main wheels (`src/ground.mjs` `bodyAt`), not the way the line was going (mid-turn they differ); a skip's fade-in
  says the way it was heard going; `src/ground.mjs` no longer takes a heading from the chord across a skip; a fresh
  mover with nothing ahead looks back along the line. A fresh page drew it at 1803,753 facing 0° with two wheels on
  the grass; now 284°, all on the paving.
- **801970 (law 5, the real recording).** Left on a stand under its registration (VT-NOV) and heard again with none,
  it was not found by its address, and was drawn twice for 20 minutes, parked and moving. Parked aircraft are now
  found and cleared by address too, in the model and on the page.
- **VT-ICT and VT-YAK; VT-NHM and VT-IBB (overlap).** Hosted, an aircraft held at its last report on the ground,
  heard rolling there, fades out when one heard since is to be drawn over the ground it covers (footprints, as law 6
  counts), or within 40 m, unless it stands on a stand: it has gone on unheard. It comes back where heard again.
- **Phases (laws 3, 4).** After every re-plan the phases from F on are made to fit the line (`fitPhases`, sampled
  at its points and every 2 s): flying, a phase of flight; on the ground, a ground one; rolling fast on a runway,
  landing or take-off; landing, lining up or take-off only on a runway. (VT-TQH and VT-IZD "taxiing in" on their
  landing rolls; VT-EXV "taxiing out" on its take-off roll; VT-ILY "taxiing" 5 km out, climbing; VT-IYH "final" on
  09L.) The catch-up pace is 15 m/s: at 16 the curve through its points ran to 61 km/h.
- **VT-IYH.** A hosted coast in the air no longer sinks below 60 m; where it ends it fades out unless heard again.
- **VU-MPZ (law 8).** A reported height that would need a climb or sink over 25 m/s from the last is a bad height and
  is taken only that far (positions placed by timing, repeated times under newer heights).
- **VT-YAK and VT-YAI (backwards).** A taxi-in or taxi-out route through a fork too sharp to drive (checked as it is
  laid, corners rounded) is searched again counting turns (`g.taxi`); a taxi-in none of whose routes can be driven
  taxis as far as it can and stops (put on its stand later if heard no more). A line-up that cannot be driven is
  rounded, or skipped.
- **Recorder** (`worker/field.mjs`): records only when `RECORD` is `1`, after the poll is taken in and paced; a
  failure there is logged and never fails the alarm.

**The page's own checks (§4.3), in part.** `public/app.js` checks each aircraft drawn four times a second with
`public/shared/laws.js`, counts the seconds each law is broken since the page opened ("Drawing checked" in About the
data), and fades out an aircraft while it is off the paving or in a building. The harness still checks it as if
shown and reports the seconds hidden. Cost: 0.23 ms a check for 60 aircraft. **Not done:** sending the counts and the
last twenty breaches to the Worker, which needs a write endpoint on the public API (the page only reads): the owner's
decision, with the launch work's rate limit.

**The replay** (`tools/replay.mjs`, positions; aircraft / frames rolling backwards / frame speed steps):

| | main | branch |
|---|---|---|
| `npm start` | 36 / 62 / 54 | 36 / 0 / 41 |
| hosted, delivered late (`--hosted --page-every 15000 --kept 30000`) | 30 / 835 / 43 | 30 / 63 / 11 |
| … ground every 30 s | 31 / 576 / 45 | 31 / 0 / 8 |
| … ground every 90 s | 27 / 61 / 4 | 27 / 0 / 3 |

Overlap seconds and pivots are 0 in all. The 835 is Codex's figure, which was right: my earlier 62 for that command
was the plain run (zsh passed the options as one word). The 63 left are VT-YAK, drawn backwards only by the replay:
it keeps its old delay across the recording's pause and draws ahead of where the model froze the line; the harness,
a fresh page per stretch, does not.

**Model cost** (the standard recording, ms a poll, the machine otherwise idle; it varies by 10 to 20 % run to run):
`npm start` 6.0 to 7.0 on main, 6.6 to 7.4 on the branch; hosted 3.1 to 3.4, against 3.6 to 4.3. Most of it is
`fitPhases` and the drivability checks.

### 8.3 The real hosted recording (§4.4)

The Worker under `wrangler dev` (`RECORD=1`, the keys from `.env`) recorded 65 minutes on 13 Dec, 14:46 to 15:51
IST: 289 polls, 3,069 reports (adsb.lol 1,531, FlyItalyADSB 1,538), 60 aircraft, 42 heard on the ground. Kept in
`data/positions-hosted-2026-12-13.ndjson`, not in git: it carries FlyItalyADSB's data (CC BY-SA) and adsb.lol's
(ODbL), and committing it to the public repository publishes it. Whether it may join `tools/fixtures` is the
owner's call. Laws, hosted as recorded (`--pause 60`: its polls come 16 to 30 s apart, which the default 20 s would
take for pauses):

| hosted, as recorded (13 Dec, 65 min) | main | branch |
|---|---|---|
| aircraft-seconds drawn | 81532 | 76811 |
| aircraft drawn | 57 | 58 |
| aircraft-seconds faded (§3) | 0 | 2128 |
| aircraft-seconds hidden by the page's checks | 0 | 0 |
| 1, off pavement | 0 | 0 |
| 2, in a building | 0 | 0 |
| 3, over the speed for its phase | 650 (16) | 17 (6) |
| 4, phase and place disagreeing | 4 (8) | 1 (2) |
| 5, one address drawn twice | 0 | 0 |
| 5, pairs within 150 m on a runway at speed | 156 (24) | 9.5 (2) |
| 6, rolling backwards | 13 (1) | 18 (3) |
| 6, pivots on the spot | 0.5 (1) | 0.5 (1) |
| 6, aircraft overlapping | 3224 (77) | 36.5 (4) |
| 7, vehicle under or through an aircraft or vehicle | 5 (2) | 6695 (14) |
| 7, vehicle in a building | 72484 (108) | 74927 (123) |
| 8, in the air beyond an airliner | 0 | 2 (1) |
| 9, a breach where it was not heard | 635 (24) | 18 (7) |

Drawn 6 % less of the time: 2.6 % faded by skips, the rest aircraft let go sooner once faded. One more aircraft is
drawn (58).

### 8.4 Left, and whose

- Law 7, vehicles in Terminal 1: five mapped roads run through its outline (Codex: Terminal 1 roads).
- Law 7, turnaround vehicles meeting (6,695 s on the real recording, 391 s `npm start` ground every 90 s): at stand
  13 the turnaround's belt loader and ground power unit, and its catering truck and fuel dispenser, are laid on each
  other (VT-NHR, VT-IZD). Main showed none of it because it left those aircraft standing on taxiway Q unheard; the
  branch puts them on their stand. The models layer's turnaround at that stand.
- `test/vehicle-overlaps.mjs` fails (vehicle × vehicle 21.25 s, at most 16): VT-IFZ now reaches stand 90 about 56 s
  sooner, and its bus meets an airside vehicle there. The vehicle code is unchanged; the limit was not raised.
- Law 1, A4O-MG (72 s, `npm start` ground every 90 s): holding where taxiway A11 bends onto 09L, two wheels outside
  the paving the map gives that bend. The page hides it. A map question at that corner.
- Law 8, VU-MPZ turning 13.7 °/s (43 s): positions placed by timing, with no track.
- Law 6: VT-BWW and VT-IIH overlapping 17.5 s (igo384l, `npm start` ground every 30 s), as before; VT-ICT one
  0.5 s frame; VT-TYC rolling back at 8 km/h (17 s, the real recording).
- `test/laws.mjs` therefore still fails, and is not in `npm test`.

### 8.5 Each recording (main → branch)

**positions**

| law | npm | npm, g30s | npm, g90s | hosted | hosted, g30s | hosted, g90s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 13484 → 13484 | 13888 → 13888 | 13860 → 13860 | 18257 → 18440 | 16927 → 17109 | 16088 → 16456 |
| aircraft drawn | 36 → 36 | 36 → 36 | 36 → 36 | 34 → 34 | 34 → 34 | 34 → 34 |
| aircraft-seconds faded (§3) | 0 → 32.1 | 0 → 26 | 0 → 16.4 | 0 → 819 | 0 → 838 | 0 → 735 |
| aircraft-seconds hidden by page checks | 0 → 0.5 | 0 → 1 | 0 → 71.8 | 0 → 0 | 0 → 0 | 0 → 0 |
| 1, off pavement | 2 → 1 | 2 → 1 | 0 → 73 | 0 → 0 | 0 → 0 | 205 → 0 |
| 3, over the speed for its phase | 27 → 3 | 23 → 1 | 0.5 → 1.5 | 41 → 4.5 | 22.5 → 0.5 | 6 → 1 |
| 4, phase and place disagreeing | 6 → 1 | 5 → 0.5 | 3.5 → 0.5 | 0.5 → 0.5 | 17 → 0 | 1 → 0.5 |
| 6, rolling backwards | 0 → 0 | 1.5 → 0 | 0 → 0 | 0 → 0 | 4 → 0.5 | 0 → 0.5 |
| 6, aircraft overlapping | 0 → 0 | 0 → 0 | 0 → 0 | 7.5 → 0 | 7 → 0 | 6 → 0 |
| 7, vehicle under or through an aircraft or vehicle | 13.5 → 24 | 135 → 140 | 16 → 379 | 4.5 → 4.5 | 4.5 → 6.5 | 8 → 7 |
| 7, vehicle in a building | 16821 → 16824 | 16792 → 16795 | 16821 → 16803 | 32735 → 32717 | 32735 → 32734 | 32735 → 32716 |
| 8, in the air beyond an airliner | 50 → 43 | 50 → 43 | 50 → 43 | 0 → 0 | 0 → 0 | 3.5 → 0 |
| 9, a breach where it was not heard | 78.5 → 47 | 73.5 → 44.5 | 51 → 117 | 32.5 → 5 | 37.5 → 0.5 | 216 → 1.5 |

**igo384l**

| law | npm | npm, g30s | npm, g90s | hosted | hosted, g30s | hosted, g90s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 1704 → 1704 | 1704 → 1704 | 1704 → 1704 | 2635 → 2635 | 2580 → 2580 | 1919 → 1919 |
| aircraft drawn | 10 → 10 | 10 → 10 | 10 → 10 | 10 → 10 | 10 → 10 | 10 → 10 |
| aircraft-seconds faded (§3) | 0 → 4 | 0 → 1.9 | 0 → 0 | 0 → 195 | 0 → 164 | 0 → 85.5 |
| 4, phase and place disagreeing | 3 → 0 | 3 → 0 | 3 → 0 | 0.5 → 0 | 0 → 0 | 90 → 0 |
| 6, aircraft overlapping | 0 → 0 | 17.5 → 17.5 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 7, vehicle under or through an aircraft or vehicle | 0 → 0 | 1 → 1 | 1 → 1 | 0 → 0 | 0 → 0 | 0 → 0 |
| 7, vehicle in a building | 3815 → 3815 | 3802 → 3802 | 3802 → 3802 | 6825 → 6825 | 6825 → 6825 | 6825 → 6825 |
| 9, a breach where it was not heard | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0 → 0 | 86.5 → 0 |

**vtifr**

| law | npm | npm, g30s | npm, g90s | hosted | hosted, g30s | hosted, g90s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 125 → 125 | 125 → 125 | 125 → 125 | 60 → 60 | 60 → 60 | 60 → 60 |
| aircraft drawn | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 |
| 7, vehicle in a building | 5362 → 5362 | 5362 → 5362 | 5362 → 5362 | 8355 → 8355 | 8355 → 8355 | 8355 → 8355 |

**vtyav**

| law | npm | npm, g30s | npm, g90s | hosted | hosted, g30s | hosted, g90s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 454 → 454 | 454 → 454 | 454 → 454 | 446 → 446 | 446 → 446 | 473 → 473 |
| aircraft drawn | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 |
| 3, over the speed for its phase | 1 → 0.5 | 1 → 0.5 | 0 → 0.5 | 0 → 0 | 0 → 0 | 0 → 0 |
| 6, rolling backwards | 2 → 0 | 2 → 0 | 1.5 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 7, vehicle under or through an aircraft or vehicle | 2 → 2 | 2 → 2 | 3 → 10.5 | 0 → 0 | 0 → 0 | 0 → 0 |
| 7, vehicle in a building | 7914 → 7911 | 7914 → 7911 | 7984 → 8048 | 10914 → 10914 | 10914 → 10914 | 10914 → 10914 |
| 9, a breach where it was not heard | 1 → 0.5 | 1 → 0.5 | 0 → 0.5 | 0 → 0 | 0 → 0 | 0 → 0 |

### 8.6 Combined airport and movement checks (13 Dec 2026)

Use the full checkout, including `authored/vobl-stands.json`, and the local X-Plane layout and aircraft
identities. Without the stand file the model silently uses no blocking rules and the page has no stand
guidance list. That changes which aircraft park together and which service vehicles meet.

The combined branch keeps both the movement cases and the deployment tests in `npm test`. All 18 test
scripts passed. On the standard positions replay the vehicle test measured 10.25 s of vehicle contact
(limit 16 s) and 1.75 s of bridge contact (limit 2.5 s). These are seconds with any contact in the row.
The laws tables below count time for each pair separately.

Run `node test/turnaround.mjs` for the last stretch of the positions fixture with ground updates every
90 seconds. This needs Playwright Chromium and X-Plane. The test checks the fuel truck and belt loader
at the depot and catches a new catering dispatch during VT-IIW's pushback. Vehicles already working
can still drive away. With the same stand rules and 0.5-second sampling, the laws harness measured the
following on that stretch.

| Change | Vehicle contact, pair-seconds | Longest pair, seconds |
|---|---:|---:|
| Geometry and movement combined | 159 | 77.5 |
| Wait for a returning vehicle using the same depot | 102.5 | 77.5 |
| Also stop new dispatches once the departure order is set | 26.5 | 4.5 |

The real recording in §8.3 stays local. Replay it with
`node tools/harness/laws.mjs --polls data/positions-hosted-2026-12-13.ndjson --pause 60 --modes 3 --no-shots`.

| Measure on the 65-minute recording | Movement branch (§8.3) | Combined |
|---|---:|---:|
| Aircraft drawn | 58 | 58 |
| Aircraft overlapping, pair-seconds | 36.5 | 36.5 |
| Vehicle contacts with aircraft or vehicles, pair-seconds | 6,695 | 96.5 |
| Vehicles inside building footprints, vehicle-seconds | 74,927 | 22,435.5 |

Both before and after the final dispatch change, the combined replay had 2,128.3 aircraft-seconds of
skip fades, no aircraft hidden by the pavement check and no duplicate addresses. VT-IBB at stand 77A
and the VT-NOV baggage train account for 86 of the 96.5 contact seconds. The worst road vehicle was
bus 738 near map coordinates (1143, -1746). These results still fail the zero-breach goal of §2.
The stand 26 entry removes one gap on the positions fixture. The earlier gap between (397, 452)
and (296, 501) remains without a verified connection between the lanes.

The browser checks use local replay servers. They do not measure capacity on Cloudflare. Existing
baked tiles were used for the visual check and still need refreshing for the changed pavement and road.

### 8.7 Follow-up fixes (13 Dec 2026, branch `claude/airfield-followup`)

Same inputs as §8.6: the full checkout with `authored/vobl-stands.json`, the local X-Plane layout and aircraft
identities, the shipped tile sets, Playwright Chromium, a frame every 0.5 s. The baseline is release `5e2429f`, run
from a separate checkout so that no edit could reach it mid-run.

**The 65-minute hosted recording** (`--pause 60`, hosted mode), release → branch:

| measure | hosted |
|---|---|
| aircraft-seconds drawn | 76811 → 76811 |
| aircraft drawn | 58 → 58 |
| aircraft-seconds faded (§3) | 2128.3 → 1898.2 |
| hidden by the page checks | 0.0 → 0.0 |
| 1, off pavement | 0 → 0 |
| 2, in a building | 0 → 0 |
| 3, over the speed for its phase | 17.0 (6) → 3.5 (1) |
| 4, phase and place disagreeing | 1.0 (2) → 1.0 (2) |
| 5, one address drawn twice | 0 → 0 |
| 5, runway pairs at speed | 9.5 (2) → 0 |
| 6, rolling backwards | 18.0 (3) → 0 |
| 6, pivots on the spot | 0.5 (1) → 0 |
| 6, aircraft overlapping (pair-s) | 36.5 (4) → 1.5 (1) |
| 7, vehicle contacts (pair-s) | 96.5 (13) → 12.5 (11) |
| 7, vehicles in a building (vehicle-s) | 22435.5 (81) → 116.5 (16) |
| 8, in the air beyond an airliner | 2.0 (1) → 2.0 (1) |
| 9, breach where not heard | 18.0 (7) → 4.5 (2) |

What changed, and why:

- **VT-NOV's baggage train at 80A against VT-IBB at 77A** (86 of the 96.5 contact pair-seconds). Its depot, an
  X-Plane parking spot between 77A and 78A, was joined to the service road at the nearest road node, which lay west
  of it: the train crossed in front of VT-IBB's nose to that junction, turned back, and stood there against VT-IBB and
  its ground power unit. Each waiting place now joins its road square off (`public/service.js`), and a stand on the
  same stretch reaches it directly. Join legs within 12 m of a stand's nose wheel: 26 to 15. A turnaround vehicle on
  its way in now also waits for a marshaller still standing ahead of a nose (VT-IZD's GPU, come from a nearer depot,
  drove through the marshaller at 72A).
- **Road vehicles in buildings** (22,435.5 vehicle-seconds; bus 738 alone 2,479.5). Three kinds of crossing:
  - *Canopies* (`building=roof`, drawn as a slab 3.8 m up): vehicles under them were counted as inside. The building
    check now takes the vehicle's height (`laws.js CANOPY_M`); every road vehicle is under 3.4 m.
  - *Walls beside a road*: bus 738's lane passes a 1,200 m² building 3 m from the road's middle, and a bus's side sweeps
    it. Where a kind would touch a wall its lane's middle stays clear of, the next smaller kind drives the lane (bus to
    car; apron bus and fuel truck to an operations car). Moving the lane towards the road's middle was tried: the two
    ways then touch, and the phase solver switched whole lanes off.
  - *Roads mapped into or through a building* (the ISTL building on the primary road south of Terminal 1, the
    DoubleTree, a service road ending inside building 39): the map does not say whether these are covered drives or map
    errors; the vehicle is hidden there with its timing kept, as through the terminals. No lane is newly switched off;
    two more carry traffic. Offline, over every lane at full traffic: 23,630 vehicle-seconds an hour in buildings to 0,
    and 0.25 % less vehicle time drawn.
  - What remains (116.5 s) is turnaround vehicles on X-Plane service roads that run inside the OpenStreetMap outlines of
    Terminal 1 (stand 16, VT-NHR, along y ≈ 338 m) and Terminal 2: a map question.
- **VT-IBB and VT-NHM overlapping** (32.5 s). VT-NHM stood where last heard on the lane by stands 89 and 90, its fade
  set for when VT-IBB's first line would reach it; VT-IBB was then laid afresh to come back where it was heard, 124 s
  sooner. A fade not yet begun is now set again when the other comes sooner, and `inTheWay` looks where the other
  line ends, facing as its last point says (`line.js at()` gives no heading at the very end of a long jump).
- **VT-TYC rolling backwards** (17 s). Its line ended at 6.6 m/s; joined again after it ended, the curve ran 43 m on
  and came back. A join after a line's end now puts the rest the page drew into the line first.
- **VT-IMR and VT-TYC on 09L** (law 5, 9.5 s). Repeated standing reports were merged into the first, so the model
  forgot VT-TYC was still at the holding point 64 s before it was heard entering; it was drawn creeping off early and
  lined up for 78 s while VT-IMR landed over it. A fix now keeps `until`; a standing aircraft is held where it was heard
  standing until then, and lines up no sooner than it must to go when the truth goes. Lining up, it now tries the
  next runway entrances within 150 m when the nearest cannot be driven into, instead of fading out: in the release
  VT-IBN and VT-BWI were faded out for 145 s and 143 s so, and holding VT-BWQ until it was last heard did the same to
  it (142 s) until this was added.
- **VT-IMR at 62 km/h** (11.5 s). Its line was at 53 km/h; the page plays a held aircraft's line up to 35 % faster
  to catch up. The catch-up now stays under the phase's law 3 limit, with 3 % to spare.
- **VT-NHR facing north on 09L** (pivot, 0.5 s): a page opened before its line began had no heading to go by. The
  mover now looks along the line for the way it first goes.
- **One-frame jumps to a stand** (VT-IIZ 1.8 km, VT-NOV, VT-BXL, VT-IBB): an aircraft no longer followed is left
  parked on its planned stand; the page drew it there at once. It now fades in there (`public/app.js`).

Faded time, by aircraft (release → branch): VT-IBN 145.2 → 0, VT-BWI 186.8 → 43.8, VT-NHM 13.4 → 50.2 (the earlier
fade above), VT-TYC 225.0 → 240.9, and 0.8 s each for the five parked fade-ins.

**All four fixtures, six modes** (summed over recordings, release → branch):

| measure | npm start | npm start, ground every 30 s | npm start, ground every 90 s | hosted | hosted, ground every 30 s | hosted, ground every 90 s |
|---|---|---|---|---|---|---|
| aircraft-seconds drawn | 15766 → 15766 | 16170 → 16170 | 16142 → 16142 | 21580 → 21580 | 20195 → 20195 | 18907 → 18907 |
| aircraft drawn | 48 → 48 | 48 → 48 | 48 → 48 | 46 → 46 | 46 → 46 | 46 → 46 |
| aircraft-seconds faded (§3) | 38.1 → 38.0 | 27.9 → 25.4 | 18.5 → 20.8 | 897.5 → 852.6 | 886.1 → 828.2 | 704.8 → 643.9 |
| hidden by the page checks | 0.5 → 2.0 | 1.0 → 2.5 | 1.0 → 1.0 | 0.0 → 0.0 | 0.0 → 0.0 | 0.0 → 0.0 |
| 1, off pavement | 1.0 (2) → 2.5 (3) | 1.0 (1) → 2.5 (2) | 1.0 (1) → 1.0 (1) | 0 → 0 | 0 → 0 | 0 → 0 |
| 2, in a building | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 3, over the speed for its phase | 3.5 (4) → 2.0 (2) | 1.5 (2) → 0.5 (1) | 2.0 (3) → 0.5 (1) | 4.5 (2) → 4.0 (1) | 0.5 (1) → 0 | 1.0 (2) → 0.5 (1) |
| 4, phase and place disagreeing | 1.0 (1) → 2.0 (2) | 0.5 (1) → 2.0 (2) | 0.5 (1) → 0.5 (1) | 0.5 (1) → 0.5 (1) | 0 → 0 | 0.5 (1) → 0.5 (1) |
| 5, one address drawn twice | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 5, runway pairs at speed | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 6, rolling backwards | 0 → 0 | 0 → 0.5 (1) | 0 → 0 | 0 → 0 | 0.5 (1) → 0 | 0.5 (1) → 0 |
| 6, pivots on the spot | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 6, aircraft overlapping (pair-s) | 0 → 0 | 17.5 (1) → 17.5 (1) | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| 7, vehicle contacts (pair-s) | 14.5 (9) → 11.5 (10) | 7.0 (5) → 15.0 (8) | 30.5 (16) → 28.5 (19) | 7.5 (6) → 3.5 (4) | 5.0 (5) → 6.5 (6) | 5.0 (5) → 5.5 (5) |
| 7, vehicles in a building (vehicle-s) | 9574.5 (226) → 50.0 (10) | 9543.5 (222) → 19.5 (6) | 9576.5 (227) → 55.0 (11) | 16721.5 (217) → 14.0 (3) | 16748.0 (219) → 41.0 (5) | 16732.0 (219) → 23.5 (5) |
| 8, in the air beyond an airliner | 43.0 (3) → 43.0 (3) | 43.0 (3) → 43.0 (3) | 43.0 (3) → 43.0 (3) | 0 → 0 | 0 → 0 | 0 → 0 |
| 9, breach where not heard | 47.5 (8) → 47.5 (6) | 45.0 (5) → 45.5 (5) | 45.5 (6) → 44.0 (4) | 5.0 (3) → 4.5 (2) | 0.5 (1) → 0 | 1.5 (3) → 1.0 (2) |

Worse than the release, all small: in `npm start` modes (local only), off pavement 1.0 → 2.5 s and phase and place
1.0 → 2.0 s (VT-IFZ, VT-YBD at 09L's west end on take-off), one 0.5 s rolling-backwards jump (VT-YAI, ground every 30 s)
and vehicle contacts 7.0 → 15.0 pair-s (ground every 30 s); in hosted ground-every-30 s and 90 s, vehicle contacts
5.0 → 6.5 and 5.0 → 5.5 pair-s. The longest new contact is VT-IZD's bus and baggage train (6 s), crews of one
aircraft queued differently since depots changed and vehicles wait for marshallers. Not chased further.

`npm test` passes (all 18 scripts). On the standard positions replay the vehicle test measured 10.25 s of vehicle
contact (limit 16; release 10.25) and 1.75 s of bridge contact (limit 2.5; release 1.75). `node test/turnaround.mjs`
passes: pushed, nothing blocked, no late dispatch, 17 vehicles seen. `XPLANE=1 node tools/replay.mjs --hosted
--page-every 15000 --kept 30000`: frames backwards 64 → 61, seconds over 25 kt 91 → 86, seconds faded 384 → 339,
pivots 0 → 0. Regressions are pinned in `test/laws-cases.mjs` cases 4 to 7, `test/sim.mjs`, `test/airfield.mjs` and
`test/terminal-roads.mjs`; each fails on the released code.

**Left:**
- From review (Fable 5.2, read-only): the hold until last heard standing covers the connector join and goFrom
  but not the "truth comes by" branch; just-in-time line-up applies only to a standing aircraft; the parked fade-in
  treats a symptom (the cause is `prune` settling an arrival on its planned stand wherever its line ended); the
  entrance search walks runway nodes, not entrances. Its structural advice: one timeline of dwells and passes from the
  reports, honoured by every join; `splice` split into route, time, check-against-laws; one occupancy table for
  runways, holding points and stand lanes.
- Law 7, turnaround vehicles inside the terminal outlines (116.5 s, above) and meeting airside tractors on the same
  service roads (about 8 pair-seconds).
- Laws 3 and 4 at a rapid exit off 09L near (264, −924) (VT-IOH 3.5 s at 75 km/h, VT-IOH and VT-IRO 0.5 s "landing" just off
  the runway): an aircraft leaving by a rapid exit is faster than law 3's 60 km/h taxi limit. Whether the limit or the
  phase should change there is the owner's call.
- Law 8, VT-YAB turning 40 °/s at 6 km (2 s); law 6, VT-BXB and VT-IMR touching for 1.5 s near (1901, −7).
- The gap between (397, 452) and (296, 501): three parallel apron taxilanes joined only at their west end, 988 m
  round against 110 m across. No connector is mapped, so none was added; the aircraft fades (§3).
- `npm start` mode only, not what visitors see: on the sparse fixture VT-IFZ, parked by guess at 80A, jumps 1 km to
  where it is first heard, and its take-off is laid late and caught up within two seconds.

**Ground pictures.** Baked today, 50 level-0 tiles differ from the shipped set. Two, `15_-7` and `16_-7`, are the A11
flare (`taxiPavements`, `a0fb4b0`); the stand 87 service bend lies under the apron paint and changes no pixel; the
other 48 are public car parks whose parked cars are drawn by newer car models than the shipped bake's, a change of look
the owner should decide on (the styled set takes its cars from the paintings, which only the image model can redo).
The A11 tiles and their parents were rebuilt in both sets, outside the repository; every other tile is byte-identical
and `tools/bake/seamcheck.py` exits 0 with the shipped figures.
