# Belonging: make the live models sit in the painted scene

Written 3 Dec 2026 for Claude Code. The owner looked at the first two Blender vehicles in the page
(`docs/reference/models-tug-belt-in-page.jpg`) and said the models and their motion stand out from the environment
and do not look natural in it. He is right, and it is not the Blender models' fault: the aircraft, jet bridges and
cars have the same trouble. **Do this before the other ten vehicles of `docs/MODELS.md` §3**, so that they inherit
it. No model calls. `HANDOFF.md` §8 holds.

## 1. What is wrong, measured

From `out/models/row-8.png` (three stands at Terminal 1, 8 px/m, by day; the panel and credit line left out):

| | The scene | The models |
|---|---|---|
| Brightness (0 to 1) | apron 0.83; 99 % of the frame is under 0.93 | fuselage white 0.91 to 0.95: the brightest 0.3 % of the frame is the two aircraft |
| Saturation | half the frame under 0.06, 95 % under 0.27 | tug yellow 0.90, marshaller and cones about as loud |
| Darkest | ground ink is `rgb(42 48 58)` at 0.55 strength | outline `#2a303a` at full strength: the darkest 0.5 % of the frame is model outlines, tyres and bridge ends |
| Shadow | buildings' shadows are painted into the ground | an aircraft's shadow lies metres away from it and nothing darkens the ground under it or under a vehicle: they float |
| Edges | an 8 px/m picture, softer still when the view is closer | drawn sharp at the screen's own resolution |
| Surface | paint, joints, tufts, stones | flat fills in three hard steps (`tones` 168, 212, 255) |

So the scene lives in a narrow, pale, quiet band, and the models use the whole range at both ends, with the
sharpest edges and no contact with the ground. Each of those says "pasted on".

Motion, read from the code and not watched: a turnaround vehicle covers its way at one speed in `SERVICE_DRIVE_S`
(25 s) and its working shape is swapped in on arrival (`TWO_STATE`); road traffic runs at one speed for good
(`vehicleAt`: `c.s0 + c.v * t`) and its vehicles shrink to nothing at a lane's ends (`scale`). Nothing speeds up,
slows for a bend, or stops with weight.

What Tiny SFO shows in `docs/reference/tinysfo-apron.jpg` (the method, not anything to copy): its aircraft are not
white but the scene's light on white; their lines are the scene's ink colour and thin; their shadows begin under
them; bridge, aircraft and ground are drawn by one hand.

## 2. The principle

One light, one ink, one range, shadows that touch, one sharpness, movement with weight. Every rule below is applied
**in one place for every live thing** (aircraft, bridges, vehicles, cars, people), not model by model.

## 3. What to change

### 3.1 One range: a scene grade on every model's colour

In the fill shader the models share (`MeshToonMaterial` in `models.js`; `onBeforeCompile`, or a small shader of our
own), after lighting and before the night tint:

- **Ceiling.** Lit white lands no more than 0.05 above the brightest broad ground tone in view (apron 0.83, so
  about 0.88). Scale brightness down above a knee; do not clip.
- **Saturation.** Pull each colour towards its own grey so that the loudest paint (tug yellow, marshaller orange,
  beacon housings) comes to about 0.55. Liveries keep their hue and order; they get quieter together.
- **The scene's light.** Multiply by the day's light colour, a warm paper white by day (start from the apron's own
  `rgb(214 211 201)` normalised), the tint used for the ground at dusk and night after it.
- **Softer steps.** The three tones nearer each other (try 205, 232, 255), as the paintings shade.

Paint colours in `aircraft3d.js`, the livery canvas and `tools/models/common.py` stay the true paint; the grade
is what makes them the scene's. One uniform sets its strength (0 none, 1 full) so it can be tried and compared.

### 3.2 One ink

- The outline's colour is the fill's own colour darkened (about ×0.45) and mixed towards the ground's ink, so a
  white fuselage gets a grey-blue line and a yellow tug a brown one; never the darkest thing in the frame. The
  outline pass already has the vertex colours.
- Its strength matches the ground's lines (0.55 of `rgb(42 48 58)` over the fill's shade).
- Jet bridges, the buildings' `edges` lines and cars by the same rule.

### 3.3 Shadows that touch

- **A contact shade under everything:** the model's own plan shape straight down (no offset), blurred by about
  0.6 m, at about 0.18, into the shadow pass that is there (a second light direction, straight down, at lower
  strength). Under wheels and vehicle bodies it reads as weight; under a fuselage it joins the aircraft to the
  apron.
- **The cast shadow** in the colour and strength the bake gives buildings (`rgb(24 32 46 / 0.2 × k)` in
  `basemap.js`), from the same sun; measure both in one screenshot and make them equal.
- Vehicles cast one too; today the tug has next to none.

### 3.4 One sharpness, one surface

- Find the closest view the page allows and how the ground looks there. If the models are plainly sharper than the
  ground beyond 8 px/m, choose one: stop the zoom at about 12 px/m, or bake a 16 px/m level for the tiles that hold
  stands. Say which in §6 with the sizes.
- A faint grain over the whole frame, ground and models alike (one small repeating texture, about 3 %, fixed to
  the map and not the screen so it does not swim), drawn in the last pass. It must cost no extra frames when
  nothing moves.

### 3.5 Movement with weight

- **Turnaround vehicles:** a speed profile along the way instead of one speed: pull away at up to 1.5 m/s², hold
  the service road's speed, slow so that sideways acceleration in a bend stays under 1.5 m/s², brake at up to
  2 m/s² to a stop on the spot. The heading follows the way's tangent a little ahead, not the segment it is on.
  The total time may change; keep the order of arrival.
- **Two-state vehicles:** stop first, wait a second, then raise: the belt as its own part turning on its hinge
  over about 4 s (one more part of the model), not a swap of shapes. If that is too much for now, cross-fade the
  two shapes over 0.5 s while it stands still.
- **Road traffic:** no shrinking. A vehicle enters and leaves where the eye expects (the map's edge, a car park's
  mouth); elsewhere fade it in over the first 20 m. Give each lane's speed a slow change with the bends on the
  same curvature rule, still a function of time alone so that it needs no state.
- `docs/SMOOTHNESS.md` §3.3 holds: nothing here may ask for frames while nothing moves.

### 3.6 Judge models where they will stand

`tools/models/common.py` `sheet`: put the model on a crop of the real apron tile at that scale, through the same
grade, outline and shadows, not on a plain backdrop. A model that looks good on grey and wrong on the apron has
been the trouble.

## 4. A number to drive it: `tools/harness/belong.py`

Two screenshots of one view, models on and models off (add a way to the harness to hide the live layer). Model
pixels are where the two differ. Print, and exit 1 when over:

| Measure | Now (from §1) | Aim |
|---|---|---|
| A lit white fuselage minus the apron beside it | +0.08 to +0.12 | at most +0.05 |
| Models' saturation, 95th percentile | 0.90 (tug) | at most 0.55 |
| Models' darkest 1 % against the ground's darkest 1 % | darker | within 0.08 |
| Ground under a model's plan shape against open ground beside it | not measured; none to be seen | 0.03 to 0.08 darker |
| Edge strength of model outlines against ground lines | not measured | at most 1.5 times |

Take the "now" row again with the tool before changing anything, and correct this table. The numbers are a guard,
not the judge: the owner's eye is.

## 5. Order and what to show the owner

1. `belong.py` and the baseline.
2. §3.1 to §3.3 on everything live. Then a strip of one view (a served aircraft with the tug and belt loader, a
   bridge and parked cars in frame) at grade 0, 0.5 and 1, by day at 4 and 8 px/m, and at 1 by dusk and night:
   `docs/reference/blend-strip.jpg`. **Stop and show him**; he picks the strength.
3. §3.4, §3.5, §3.6.
4. Then back to `docs/MODELS.md` §3.

Checks throughout: `npm test`; draw calls and triangles within `docs/SMOOTHNESS.md` §6 (the contact shade must not
double the shadow pass's cost: measure it); the night view still reads (windows, lamps and beacons are lights and
are not graded); no cracked outlines.

## 6. Results

(Claude Code: the baseline, what was changed, the strength chosen, the choice in §3.4, and what was left.)

### Steps 1 and 2, 3 Dec 2026: stopped for the owner to pick the strength

Nothing is committed. The strip is `docs/reference/blend-strip.jpg`.

**The baseline, with the tool** (`tools/harness/belong.py`; the row view of §1, `--at 640,362,8`, box
`300,0,1400,650`), and the same measures at grade 1 on the strip's view (`--at 573,372`, at 8 and at 4 px/m):

| Measure | Now, measured | Grade 1, 8 px/m | Grade 1, 4 px/m | Aim |
|---|---|---|---|---|
| Lit white over the apron beside it | +0.144 (§4 said +0.08 to +0.12) | +0.024 | +0.019 | at most +0.05 |
| Models' saturation, 95th percentile | 0.66 over every model pixel (§4's 0.90 is the tug alone) | 0.31 | 0.27 | at most 0.55 |
| Ground's darkest 1 % minus models' darkest 1 % | 0.307 | 0.074 | 0.070 | at most 0.08 |
| Contact shade (ground in a 3 px rim against ground beside) | 0.022 | 0.025 | 0.032 | 0.03 to 0.08 |
| Edge strength, models over ground | 2.0 | 2.1 | 2.1 | at most 1.5 |

Two are still over at 8 px/m. Edges: §3.4 is theirs and is not done; the lighter line alone did not move the number,
which in this view is set by the livery's dark blue on white and the vehicles' colours against each other. Contact
shade: within the aim at 4 px/m, a little under at 8; left at §3.3's 0.18 rather than tuned to the number.

**What was changed** (all in `public/models.js`, one place for everything live):

- §3.1: `GRADE`, a piece of shader put at the end of the fill of every live model (`inScene`): aircraft, bridges,
  vehicles, road traffic, parked cars, marshallers. Scenery the bake also paints (buildings, trees, houses, masts)
  keeps the plain fill, or it would stop matching its baked self. Saturation 0.58 of the way from grey, the
  apron's paper white, a knee at 0.72 bending to a ceiling of 0.9, tones 205, 232, 255. One thing §3.1 does not
  list: a floor of 0.26, without which tyres and dark housings stay far under the ground's darkest and the third
  measure cannot be met.
- **Night:** graded models keep the day's light and take the ground's own night tint (`tiles.js` `NIGHT`), at 0.86
  of the ground's strength: at the full strength they came out darker than the floodlit apron they stand on.
  Windows, lamps and beacons are not graded.
- §3.2: the outline takes its fill's colour (the paint in the shade's light, graded), ×0.45, half way to
  `rgb(42 48 58)`, laid at 0.55. Aircraft, vehicles and both kinds of bridge. Not done: cars have no outline to
  change, and the buildings' `edges` lines already are `#46505e` at 0.55 and show only off the tiles.
- §3.3: the contact shade is a second draw of each kind into the shadow picture's green, straight down, darkest
  under what touches the ground and none under what is 6 m up, blurred 0.6 m, at 0.18. Road traffic, parked cars
  and marshallers get it too (they had no shadow at all). The cast shadow is now `rgb(24 32 46)` at 0.2 × the
  sun's: measured in one screenshot, a painted bridge shadow takes 0.19 of the apron's light and a model's 0.2
  (0.1 under an aircraft whose stand is assumed, which is drawn at half).
- `?grade=0..1` sets the strength; the page now opens at 1, the bake at 0. `shot.mjs --off` takes the second
  picture with the 3D layer hidden.

**Cost.** The contact shade adds one draw call a kind in view, so the shadow pass's calls double; the frame's go
from 29 to 35 to 37 in the row view, and 32 on the strip's view at 4 and at 8 px/m (limit 60). Its time was not
measured. `npm test` ok. No cracked outline seen.

**The strip has no parked cars:** the car parks are landside, out of any frame that holds a stand at these scales.

**Left:** the owner's choice of strength; §3.4, §3.5, §3.6; then `docs/MODELS.md` §3.

### The owner's choices and step 3, 4 Dec 2026

Steps 1 and 2 are commit 5866539. Nothing after it is committed.

**The strength chosen:** 0.5 by day, 1 by night (`GRADE_DAY`, `GRADE_NIGHT`; between them by how far the night has
come). The outline keeps its 0.5 look at any strength (`OUTLINE_LOOK`). `?grade=` still fixes a strength by hand, and
0 puts the old outlines and shadows back.

**The contact shade** is no longer tied to the strength: 0.5 at most (was 0.18), blurred 1.0 m (was 0.6), fading
out by 9 m up (was 6), so that a fuselage 2 to 6 m up still shades the apron. It now shows plainly under wings, tail
and vehicles. `belong.py`'s contact measure hardly moves with it (0.034 to 0.040 on the pale apron): it reads a 3 px
rim's median, which the near side of a model hides. Trust the picture here, not the number.

**The measures at the chosen strength** (strip view, 8 px/m, by day): white over apron +0.057 (aim 0.05), saturation
0.50, darkest 0.181 (aim 0.08), contact 0.040, edges 2.8 (aim 1.5). Three are over, as expected of half a grade: the
aims were set for the full one. Kept as the owner chose.

**The apron trial** (`docs/reference/blend-strip-apron.jpg`: left as it is, right the trial; day at 8 and 4 px/m,
night at 8). Trial values in `public/basemap.js`: `apron` `#d6d2c9` (0.83) to `#bfbbb3` (0.73), `red` `#c8372d` to
`#b4665c`. Only the 16 tiles round the strip's view were baked again, with no model call (the paintings' objects
were laid over the new ground by `compose.py` as before). What it shows besides the look: on the darker apron the
aircraft stand out more, not less (white over apron +0.154 against +0.057), because the grade's ceiling was set
against 0.83; if the darker apron is chosen, `GRADE_CEILING` and `GRADE_KNEE` must come down with it by about 0.09.
**The trial is not applied:** `basemap.js` and the tiles are back as they were; the trial's tiles are kept in
`out/blend2/tiles-new` and `out/blend2/tiles-styled-new`. To apply: the two colours, then the whole bake and
`compose.py` again (1,456 tiles, about 20 minutes).

**§3.4, the choice: the zoom stops at 12 of the screen's pixels a metre** (`NEAREST_PX` in `app.js`): 6 px/m on a
screen of density 2 (it was 7, which is 14), unchanged at 7 on a plain screen. Not the 16 px/m level: the paintings
of buildings and bridges are 8 px/m and cannot be made again without a model call, so a finer level would sharpen
the ground alone and leave them soft beside it. The grain is a layer of the page (`#grain`, over the models, under
the labels): a 128 px picture repeated every 16 m of ground, at most 6 % and about 3 % on average, moved with the
view only when the view moves, hidden below 1.5 px/m. It asks for no frames. It does not turn with the map.

**§3.5:**

- `public/pace.js` (tested in `npm test`): a line cut into even steps, the speed at each from the cruise, the bend
  (sideways at most 1.5 m/s²), pulling away at 1.5 m/s² and braking at 2 m/s²; where a vehicle is at a time is then a
  look-up. The heading is towards the line a few metres ahead.
- Turnaround vehicles drive by it (cruise 8 m/s, 2 m steps), on the service road or straight in, and straighten up
  over their last 9 m. The straight way in now takes about 11 s (it was a fixed 25 s); the longest road way under
  75 s (it was 45 s). They set off at the same times, so the order holds.
- The belt loader is now two pieces, the vehicle and its boom (`belt_loader.glb`, `belt_loader_boom.glb`;
  `belt_loader_up.glb` is gone). It stops, waits 1 s, and the boom turns up about its rear end over 4 s (6.7°, to
  the 2.1 m sill). The arms turn with the boom, their feet inside the chassis so that no gap opens.
- Road traffic: no shrinking. Each lane has a pace (4 m steps, passing through at both ends), so vehicles slow for
  bends, still a function of the time alone. They fade over a lane's first and last 20 m, by drawing fewer of
  their pixels in a fine pattern (no blending). Not done: telling a map's edge or a car park's mouth from any
  other end; every end fades. A vehicle's contact shade does not fade with it.
- Frames: the picture is kept changing for 190 s after an aircraft parks (it was 155 s), since the ways take
  longer. Not shown: that the page then stops drawing. With the recorded traffic the count of frames grows at about
  11 a second at 200 s as it did before these changes, other aircraft being on the move.

**§3.6:** `common.py` `sheet` puts the model on a piece of the real apron (`public/tiles-styled/0/-7_0.webp`),
through the grade at 0.5, with a shade under it. Two things stand in: the shade is under the model's outline as
seen, not its plan shape, and the cast shadow is not drawn. Workbench's outline hardly shows on a clear backdrop.
Without baked tiles the backdrop is plain, with a warning.

**Cost:** 28 to 30 draw calls on the strip's view (limit 60), 314,700 triangles. `npm test` ok. `tools/replay.mjs`
was not run: it reads none of the files changed.

**Left:** the owner's choice on the apron; then `docs/MODELS.md` §3.

### The darker apron applied, 4 Dec 2026

The owner chose it. `public/basemap.js`: `apron` `#bfbbb3` (0.73), `red` `#b4665c`. All 1,456 tiles baked again and
composed over the paintings, no model call; `seamcheck.py` exits 0. `GRADE_CEILING` and `GRADE_KNEE` are left as
they were, as he asked. The picture: `docs/reference/apron-darker-day.jpg` (day, 8 and 4 px/m).

Measured on it (8 px/m, then 4): white over apron +0.157, +0.150 (aim 0.05; it was +0.057 on the pale apron);
saturation 0.38, 0.23; darkest 0.208, 0.176; edges 2.7, 2.7. The aircraft are now the brightest thing on the apron
by a clear step, which is the look chosen.

**To undo:** the two colours back (`#d6d2c9`, `#c8372d`), and the old tiles from `out/apron-old/tiles` and
`out/apron-old/tiles-styled` back over `public/tiles` and `public/tiles-styled`. The trial's partial tiles in
`out/blend2/tiles-new` and `tiles-styled-new` are no longer needed.
