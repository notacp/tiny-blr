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

### 7.1 The first table, before any fix (12 Dec 2026)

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
