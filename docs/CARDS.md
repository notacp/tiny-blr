# Cards: what a first-time visitor sees and reads

Written 11 Dec 2026 for Claude Code, at the owner's request: he asked how the cards should be for someone seeing
the project for the first time, and left the decision to this brief. `HANDOFF.md` §8 holds: nothing of Tiny SFO's
wording, layout or code is copied. No model calls. The same cards serve `npm start` and the hosted page.

## 1. What is there now, and why it does not work for a newcomer

The panel and the flight card were written while the model was being debugged, and they read like it. From the
owner's screenshots of 11 Dec:

- **The panel** opens with "Drawn about 2 minutes behind (92 s), between places aircraft were heard", then
  "4 in, 4 out (watching since 13:41)", then "adsb.lol 24/1000, every 39 s" and a row of feed lights. Nothing says
  what the page is or what to do with it.
- **A flight card** reads: `6E6035`, "IndiGo · to Allahabad (IXD)", chips `climb` `A320` `VTIFR` `IGO6035`, "Speed
  0 kt", "Off stand: before 13:41, not watching", "Airborne (seen)", "Not heard for 26 s: following its plan. First
  heard 13:40 in the climb."

Every one of those lines is true and was worth having. But a newcomer cannot tell which matter, three of the six
are about our data's gaps, and the codes (`VTIFR`, `B38M`, `IGO6035`) explain nothing.

**Tiny SFO, looked at on 11 Dec 2026 (the approach, not the words):** its panel is a title, two sentences of
welcome, the maker's name, and four closed rows that open on demand (one holds the runways in use and a one-line
count). Selecting an aircraft shows no card at all: the view flies to it and follows. The map is the subject; text
is there when asked for. We keep a flight card, because ours can say where a flight is going and what it is doing,
which is the first thing people ask. But it has to earn its place the same way.

## 2. What a newcomer asks, in order

1. What am I looking at? Is it real?
2. What can I do here?
3. (On a plane) Whose is it, and where is it going or coming from?
4. What is it doing right now?
5. What kind of plane is it?
6. Can I keep watching it?

Then, for the few who want it: how do you know, how fresh is it, where does the data come from.

**The rule for both cards: answer 1 to 6 in plain words on the face; everything about our data's limits goes one
click down, worded for a person, never dropped.**

## 3. The panel

Closed, it is this and no more:

- **Tiny BLR**, and the time being drawn.
- One welcome sentence, fixed: "A small live model of Bengaluru airport. The aircraft are real, shown about two
  minutes after they happen. Click one to follow it." (The delay phrase follows the real delay: "a few seconds",
  "about a minute", "about two minutes".)
- One live line in plain words: "Landing and taking off on 09L · 9 aircraft moving, 12 parked." When none is
  parked because none has been heard yet, leave the parked half out; do not say 0.
- The weather in one line: "27°, clear, light wind from the east."
- Three small buttons with words under icons: Labels, Turn, Reset. Keys shown on hover.
- Rows that open, closed at first:
  - **Flights**: the board that is there now.
  - **About the data**: everything that is on the face today. Why it is behind and by how much (the exact
    seconds); which sources are answering; adsb.lol's count and pace; "watching since"; what "not heard" means.
    Written as three or four short sentences, then the figures.
  - **Credits**: the full attribution that is now a strip along the bottom, the licence, the link to the source,
    "not affiliated with the airport or any airline; not for navigation".
- At the foot of the screen keep one short visible credit line, as the licences ask: "© OpenStreetMap · flight data
  adsb.lol · more", where "more" opens Credits.
- When a feed fails or an allowance is spent, one plain line appears on the face ("Positions are paused until
  05:30"); the detail stays in About the data.

## 4. The flight card

### 4.1 The face

In this order; a line with nothing true to say is left out, not shown empty.

1. **Who and where.** The airline and the flight number as a passenger knows it, then the route as the headline:
   "IndiGo 6E 6035" / "Bengaluru → Prayagraj". Arrivals read "Delhi → Bengaluru". With no route: the airline and
   number, then "Destination not known" or "Origin not known". With no airline either (a business jet): the
   registration, then what it is ("Private jet").
   A thin stripe in the airline's colour from the livery table runs down the card's edge.
2. **What it is doing**, one sentence from the phase and what is known (§4.3).
3. **The aircraft**, in words: "Airbus A320neo · VT-IFR · 3 years old". The type's full name from
   `aircraft.model`, the registration with its hyphen, the age from `built`. Never the bare type code.
4. **Two numbers at most, only when they mean something:** in the air, speed and height ("315 km/h · 900 m up");
   moving on the ground, speed only; standing or parked, none. Metric first, since most visitors are not pilots;
   knots and feet are in the details.
5. **The journey, only for what has a time:** "Left the stand 13:28 · Took off 13:41" or "Landed 13:30 · At the
   stand 13:38". A step with no time is not shown. For a route we know, one more line: "About 1,400 km, roughly
   2 hours" (great-circle distance between the two airports; time as distance at 780 km/h plus 30 minutes; the
   word "roughly" stays).
6. **Follow**, as the card's one clear button. Esc or × closes.

### 4.2 "Details", closed at first

Callsign; type code; transponder address; stand, with "(our guess)" where it is one; runway; taxi route; speed in
knots and height in feet; and the data line in plain words: "Last position 26 s ago, from adsb.lol. First seen at
13:40, already in the air, so we did not see it leave its stand." That one sentence replaces "Off stand: before
13:41, not watching", "following its plan" and "First heard". Wording for each case of §3.2 of `docs/ROUTES.md`
stays truthful: say what was not seen and why, once.

### 4.3 The sentence for each phase

| Phase | Sentence (fill what is known; drop the clause that is not) |
|---|---|
| approach | "On approach to runway 09L, about 12 km out." |
| final | "About to land on 09L." |
| landing | "Just landed on 09L, slowing down." |
| taxi-in | "Taxiing to stand 12 after landing." (no stand: "Taxiing to the terminal.") |
| parked | "Parked at stand 12 since 13:38." With a turnaround under way: "Being unloaded and refuelled." |
| pushback | "Being pushed back from stand 12." |
| taxi-out | "Taxiing to runway 09L for take-off." |
| holding | "Waiting to take off, second in line for 09L." (the place in the queue from `inTurn`; alone: "Waiting to enter 09L.") |
| lined up | "Lined up on 09L, about to go." |
| take-off | "Taking off from 09L." |
| climb | "Climbing away after take-off from 09L." |
| overflight | "Passing over at 11,000 m, not landing here." |

One list of these strings in one place (`public/shared/`), so the board and labels can use them too.

### 4.4 Parked aircraft and other things

- A parked aircraft's card: who it is, "Parked at stand 12 since 13:38", "Arrived from Delhi as 6E 508" when that
  is known, the aircraft line. No numbers.
- Clicking a ground vehicle, a jet bridge, the tower or the fire station opens a two-line card saying what it is
  and what it does ("Belt loader: lifts bags into the hold"). Twenty short entries; do this last.
- Nothing selected: no empty card. The welcome sentence already says to click.

## 5. Looks and behaviour

- One card style for panel and flight card; the route line is the largest text on the flight card.
- On a phone: the panel is a title bar that opens; the flight card is a sheet rising from the bottom, the face
  only, pulled up for Details. Nothing covers more than a third of the map when closed.
- Opening a card does not move the map; Follow does.
- A card for an aircraft that leaves the map closes itself with a brief "6E 6035 has left the area".
- Text changes in place without the card's height jumping at every poll: reserve the lines that come and go.

## 6. Checks

- Pictures in `docs/reference/cards-*.png`, desktop and phone width: the panel closed and with each row open; a
  departure with a route in each of taxi-out, holding, climb; an arrival on final and at its stand; a flight with no
  route; a private jet; a parked aircraft; a vehicle.
- A test over every phase and every missing-data case that the face of a card never contains: "heard",
  "watching", "plan", "seen)", a bare ICAO type code, a callsign that repeats the flight number, "0 kt", an empty
  step, or a quota figure. Those words may appear under Details and About the data.
- Nothing true is lost: for each line on today's cards, say in §7 where it now lives.
- `npm test`; the poll no larger than now; no new frames asked for while nothing moves
  (`docs/SMOOTHNESS.md` §3.3).

## 7. Results

### 11 Dec 2026, second pass: the owner's corrections, and the vehicle cards (§4.4)

**What changed.**

- **"Waiting to enter 09L" only at the holding point.** `waitingFor()` in `public/shared/cards.js` decides it from
  what the page draws and the map, with the model's own numbers: an aircraft is at the holding point when it stands
  where the model's plan stops a departure (`src/world.mjs` `inTurn`: `HOLD_SHORT_M`, 20 m, short of `onPavement`'s
  band, which reaches 14 m beyond the runway's edge; so 34 m beyond the edge, give or take 40 m), or within 40 m of
  a holding position the map marks for that runway (`airport.holds`, OpenStreetMap's `aeroway=holding_position`, the
  one nearest that runway's centre line: aircraft heard waiting stand there, 108 to 191 m out at 09L, not where the
  plan stops them). The line behind it is those holding for the same runway end, each within 120 m of one already in
  it (the model spaces them `QUEUE_M`, 60 m; heard, up to twice that); places are counted from the one nearest the
  runway. Held anywhere else (unheard where it was last heard, or stopped short behind another on its way) it reads
  "On its way to runway 09L.", and "On its way to the runway." when its plan names no runway: the nearest runway end
  is not said, as it may not be the one it is for (VT-NTB, unheard on the apron 440 m out, is nearest 27R and went to
  09L). Nothing was added to the poll: the page already had the runways, the holds and every aircraft's position.
- **No route:** the headline is the airline and the registration ("IndiGo · VT-IFZ"), "Destination not known" or
  "Origin not known" under it in smaller grey (`.sub`), the flight number above it only when there is one, and the
  registration not repeated on the aircraft line. Private jets ("T7-VIR" / "Private jet") and aircraft with no airline
  are as they were.
- **Welcome:** "… Click one to see where it’s going." (also the page's text before the script runs).
- **"Being unloaded and refuelled"** now goes by time since parking, not by vehicles being drawn: from 2½ minutes
  after the aircraft parks (`public/models.js` sends the belt loader 20 s and the fuel dispenser 60 s after it parks,
  each up to 90 s on its way, `SERVICE_DUE_S`, `SERVICE_WAY_S`) until 2 minutes before its pushback when the page
  knows it (`pushIn`; the vehicles have all driven off `PUSH_CLEAR_S`, 20 s, before it, the first about a minute
  earlier). With no parking time known it has been parked a while and the sentence is said, as the picture then shows
  its vehicles in place. No upper limit, because the picture has none: a long-parked aircraft keeps its vehicles.
  So that the two agree when the page opens just after an aircraft has parked, the picture's turnaround now begins
  when the aircraft parked where the page knows that (`parkedAgo`, from `seen.onb` or the parked list's `since`), on
  the card's clock, instead of "long ago, all in place". `models.serviced()` is gone.
- **The vehicle cards.** A click (or tap) on something drawn that is not an aircraft opens a card of two lines, its
  name and what it does, with no Follow and no Details: 19 entries in `THINGS` (`public/shared/cards.js`): ground
  power unit, belt loader, baggage tractor, fuel dispenser, catering truck, passenger stairs, apron bus, pushback tug,
  marshaller, wing walker, operations car, car, taxi, bus, jet bridge, control tower, fire station, fire tender, Statue
  of Prosperity. `models.things()` lists what the last picture drew (turnaround vehicles, tugs, wing walkers,
  marshallers, road and apron traffic in view, fire tenders, the jet bridges as a post every 4 m), each as a post with
  a foot, a top and a radius; the page adds the tower, the fire station and the statue from their footprints. Picking
  measures the distance on screen from the pointer to each post, within its size or 8 px (16 px for a finger). It is
  worked out when asked, once a picture, and asks for no frame. An aircraft wins when the pointer is on its body (its
  fuselage up to 5 m, its wing at 2.5 m, from `shared/footprint.js`), or anywhere in its round hit area when nothing
  else is there; a vehicle standing beside it, inside that round area but off its body, opens its own card.
- `test/cards.mjs`: both holding cases and the line (`waitingFor` on a made-up runway with a marked hold), the
  no-route headline, the turnaround windows, the welcome, and that every kind drawn has a card: each of
  `aircraft3d.js` `SERVICE`, each traffic kind in `traffic.js`, each kind `models.js` `things()` gives and the three
  landmarks.
- `tools/harness/cards.mjs` gained `near=ID,thing=kind`: it centres the view on an aircraft and clicks (taps, at
  phone size) the nearest drawn thing of that kind, through the page's own pointer handling.

**Pictures** (new or taken again): `holding` (VT-IIH alone at the A11 holding point, `igo384l.ndjson` at 215 s:
"Waiting to enter 09L."), `holding-away` (new: VT-NTB unheard on the apron, `positions.ndjson` at 380 s: "On its way
to the runway."), `holding-queue` (VT-IIH second behind T7-VIR, at 150 s; it has no route, so it also shows the new
headline), `private-jet` (T7-VIR, first in line), `no-route` (VT-IFZ taxiing, at 230 s: "IndiGo · VT-IFZ" /
"Destination not known"), `at-stand` (VT-IOX, at 440 s, being unloaded and refuelled), `parked` (VT-IFZ on the parked
list at 440 s, its vehicles still driving in: "Parked at stand 80A."), `panel` and the phone's `panel-open` (the new
welcome), `vehicle` (new: a belt loader beside VT-IFZ, clicked), `bridge` (new: a jet bridge at VT-IOX's stand). Each
as `cards-desktop-*` and `cards-phone-*`.

**Decided differently, and why.**

- The runway is named for one held away from the holding point only when its plan names one (above).
- `IN_LINE_M` is 120 m, not the plan's 60 m: heard, VT-BWW waited 99 m behind VT-IIH.
- The jet bridge, tower, fire station and statue are pickable as well as the vehicles; terminals are not (too large:
  a click near a parked aircraft would open the terminal's card).
- "Being unloaded and refuelled" is also said of a departure parked before its pushback, as the picture shows its
  vehicles; there is no time limit, as above.

**Checks.** `npm test` ok. `node tools/replay.mjs` output identical to 5c48532 (the model is not touched). The poll is
unchanged: nothing was added to what the server sends. Frames, the view still, software GL: 3.7 a second with
nothing open, 3.3 with a vehicle's card open, 3.5 after moving the mouse over the map (as before: 3.6 and 3.3).

### 11 Dec 2026: §3, §4.1 to §4.3, §4.4's parked card, §5 and §6 done; the vehicle cards (§4.4) not yet

**What was built.**

- `public/shared/cards.js`: every word of the panel's face and the flight card, as plain functions with no DOM, so
  that Node can test them: `PHASE_SENTENCES` (the one list of §4.3, for the board and labels too), `flightCard()`
  (face, Details rows and the data sentence), `welcome()` with `delayPhrase()`, `liveLine()`, `weatherLine()`,
  `troubleLine()`, and `TYPE_NAMES` (full names by ICAO type).
- `public/index.html`, `public/app.js`: the panel as §3 asks (title and time drawn; welcome with the delay phrase;
  live line; weather; Labels, Turn, Reset with icons, words under them and keys on hover, L, R and a new H; rows
  Flights, About the data, Credits closed at first; the short credit line at the foot whose "more" opens Credits; one
  plain line on the face when positions stop or the model does not answer). The flight card as §4 asks, with Follow
  as its one button, × and Esc to close, Details closed at first. On a phone the panel is a title bar that opens and
  the card a sheet from the bottom with its face only, pulled up (or tapped) for Details, pulled down to fold or close.
- A card for an aircraft that leaves closes with "6E 415 has left the area" for 4 s: gone from what the server sends
  for 3 s, or flown out of the area where aircraft are drawn after being over it.
- `public/models.js`: `serviced(id)`, whether the picture shows a turnaround vehicle at work beside an aircraft.
- `test/cards.mjs` (in `npm test`): 340 faces, every phase by twelve kinds of missing data, local and hosted, and the
  parked list with and without what was known of it. The face never says "heard", "watching", "plan", "seen)", a bare
  type code, a callsign beside a flight number, 0 kt, km/h or m, knots or feet, an empty or untimed step or a quota
  figure; the callsign, type code, transponder and stand (with "(our guess)") are under Details. Also the brief's own
  examples and the panel's lines.
- `tools/harness/cards.mjs` takes the pictures (one page a window size; rows, selection and view set per picture);
  `tools/harness/serve.mjs` now names the aircraft from `data/aircraft.json` when it is there, as the server does.

**Pictures** (`docs/reference/`, each at 1400×900 as `cards-desktop-*` and 390×844 as `cards-phone-*`):
`panel` (closed; on the phone also `panel-open`), `panel-flights`, `panel-data`, `panel-credits`; `taxi-out` (retaken 12 Dec:
VT-YBG, Akasa AKJ507Q, at 230 s; the fixture's route for it has no destination since adsbdb went, so the card reads
"Destination not known" over "Taxiing to runway 09L for take-off."), `holding` (VT-NTB, IX 2464 to Ranchi, alone: "Waiting to enter 09L"), `holding-queue`
(VT-IIH, second in line behind the jet), `climb` (VT-IBW, IndiGo to Chennai), `details` (VT-NTB with Details open),
`final` (VT-BXS, Hyderabad to Bengaluru), `at-stand` (VT-IOX, parked after arriving from Calicut as 6E 153, its
turnaround at work), `no-route` (VT-IFZ, IGO461V), `private-jet` (T7-VIR, a Gulfstream G280), `parked` (VT-IFZ on
the server's parked list), and `cards-hosted-panel.png` (the hosted page from `wrangler dev`, About the data open).
From `tools/fixtures/positions.ndjson` at 230 s and 440 s and `igo384l.ndjson` at 150 s. Every case of §6 but the
vehicle is in the recordings: positions.ndjson has no business jet, igo384l.ndjson has T7-VIR.

**Where each line of today's cards now lives.**

| Today | Now |
|---|---|
| Panel: "Kempegowda International, Bengaluru" | The welcome sentence ("Bengaluru airport") |
| "Drawn about 2 minutes behind (92 s), between places aircraft were heard" | Welcome's delay phrase; the seconds and "only between places an aircraft was heard" in About the data |
| "Gathering what was heard… appear in about 40 s" / "No aircraft heard yet" | Live line: "Gathering positions: the map catches up in about 95 s." (the model has only just started following), "Catching up: aircraft appear in about 40 s." / "No aircraft on the map just now."; also a sentence in About the data. Both counts come from the answer's own times (docs/LAUNCH.md §4) |
| "Waiting for the server…", over the whole map | The trouble line, the map still usable: "Can’t reach the airport model yet", "Lost touch with the model", "Positions last came 3 minutes ago", "Too many requests from this network just now", each with "Trying again in N s." (docs/LAUNCH.md §3) |
| Weather row (`27° clear, wind 090° 8 kt`) | Weather line in words; the raw METAR in About the data and on hover |
| Runways row | Live line; with when each was last seen used, About the data |
| On the map: "24 moving; parked aircraft not yet heard" | Live line, the parked half left out at 0; About the data says a parked aircraft shows only once heard |
| Last hour, "(watching since 13:41)" | About the data: Last hour, Watching since, and a sentence |
| Typical taxi | About the data |
| Feed lights, "adsb.lol 24/1000, every 39 s", errors | About the data; a stop or a spent allowance as one plain line on the face |
| Flights button and the board on the right | The Flights row, the same board |
| Credit strip along the bottom | Credits row in full with the licences; the short line at the foot |
| Card: `6E6035` | "IndiGo 6E 6035" |
| "IndiGo · to Allahabad (IXD)" | Route headline "Bengaluru → Allahabad"; the codes and the source under Details (Route) |
| Chip `climb` | The phase sentence |
| Chips `A320`, `VTIFR`, `IGO6035` | Face: the type's full name and VT-IFR; Details: Type code, Registration, Callsign |
| "Speed 0 kt" | Face: km/h (and m up in the air), only when moving; Details: knots and feet, never 0 kt for one flying |
| "Off stand: before 13:41, not watching", "Airborne (seen)" | Face: only steps with a time; what was not seen in the Details sentence ("…so we did not see it leave its stand: this model only began watching at 13:41") |
| "Not heard for 26 s: following its plan." | Details sentence: "Last position 26 s ago, from adsb.lol. Since then it is drawn along the way it was expected to go." |
| "First heard 13:40 in the climb." | Details sentence: "First seen at 13:40, already in the climb, …" |
| Scheduled, Status, Arrives at (airport feed) | Details |
| Aircraft (model, built), Operator | Face: name and age; Details: VRS's model and year, Operator |
| Stand "(guessed)", Runway, Taxi via, Taxi took | Phase sentence names stand and runway; Details: Stand "(our guess)", Runway, Taxi route, Taxi took |
| "Stand assumed from its taxi plan" / "Last heard on this stand" / "Placed from the airport's milestones" | Details sentence |
| "calls here on the way" | Headline "Delhi → Bengaluru → Chennai"; Details (Route) |

**Decided differently, and why.**

- **No distance and time line.** Neither the project nor the route data has airport coordinates (VRS and adsbdb
  routes carry code, city and name only), so the line is left out. It needs a table of airport positions.
- **Type names from a table first.** `aircraft.model` is VRS's string ("Airbus A320 251NSL", "Boeing 737-8 200"),
  which reads as codes; `TYPE_NAMES` gives "Airbus A320neo", "Boeing 737 MAX 8". VRS's string is the fallback and is
  kept under Details.
- **A flight number only when it is one.** Callsigns such as IGO749P or AXB9HL are not numbers a passenger knows;
  with one, the face shows the airline alone ("Akasa Air"), and the callsign is under Details.
- **Parked with a turnaround.** "Parked at stand 20, being unloaded and refuelled." keeps where and since; it is said
  only while the 3D layer shows one of its vehicles at work (zoomed out, none are drawn, and the plain sentence shows).
- **The place in the queue is counted on the page**, among aircraft holding for the same runway end, nearest first:
  the server's `inTurn` count is not sent (it would grow the poll), and an aircraft held where it was last heard has
  no runway in its plan; for it the nearest runway end within 800 m is taken.
- **Which way it is going** ("Destination not known" or "Origin not known", the journey's steps) follows the phase
  where the phase says: the server's role for an aircraft first heard on the ground can lag (VT-IFZ taxiing out as
  an arrival in the recording).
- **No numbers while holding or lined up**: it can be drawn creeping into its slot, and "waiting" beside 50 km/h
  read wrong. Heights are to 10 m below 100 m, so never "0 m up". In the air with no report in the last 20 s the
  speed last reported is shown while it is a flying speed (the hosted drawing can hurry to catch up: 1,935 km/h was
  seen), else the speed drawn (one drawn climbing from a plan made on the ground).
- **Overflights** are never "Origin not known", whatever the server's role says.
- **The card's height** does not shrink while it is open (it keeps the tallest it has been, reset on reopening and
  when Details fold) rather than reserving every line; a line still never shows empty.
- **On the desktop the card is at the top right** (where the board was), away from the panel.
- **Credits**: the repository has no licence of its own and no public address, so "the licence, the link to the
  source" is each source's licence and link; the project's own are for the owner to add.
- **A board row selects** and no longer flies the view there (§5: opening a card does not move the map).
- **Welcome**: "Click one to follow it" kept as written, though a click opens the card and Follow follows. A
  helicopter with no operator reads "Helicopter", a light aircraft "Light aircraft".

**Checks.** `npm test` ok (with `test/cards.mjs`). `node tools/replay.mjs`: identical to 7f6f0c3 (the model is not
touched). The poll is unchanged: nothing was added to what the server sends. Frames: with the view still, the harness
page asked for the same frames with the card closed and open (3.6 and 3.3 a second under software GL); the panel and
card are written once a second only where their text changed, and ask for no frame.

