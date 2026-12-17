# Models: better-looking ground vehicles, cars and aircraft paint

Written 3 Dec 2026 for Claude Code, at the owner's request: bring the vehicles and the aircraft's paint towards
Tiny SFO's level. Read `HANDOFF.md` §8 first; every rule holds. **No image or 3D generation models, no paid
accounts:** the owner has model calls on hold. Start by committing whatever is uncommitted.

The plan in one line: ground vehicles are modelled properly in Blender (scripted, rendered, looked at, fixed);
landside cars start from a free kit; the aircraft keep their measured shapes and get richer paint.

## 1. What is there now

- **Aircraft** (`public/aircraft3d.js`): measured per type, with gear, lamps, moving surfaces, and a livery painted
  on a canvas (`liveryTexture`: colours, windows, doors, cockpit, the airline's name, tail art under `LOGOS`). The
  shapes are good, and since 12 Dec 2026 traced from the makers' three-view drawings (`docs/AIRFRAMES.md`). Against `docs/reference/tinysfo-apron.jpg` the paint is plain (blocks of colour, grey wings with
  no lines) and the ink outline is heavier.
- **Turnaround vehicles** (`buildService`): `belt`, `belt2`, `tug`, `fuel`, `catering`, `gpu`, each a few boxes and
  four wheels. **The pushback tug** (`buildTug`): three boxes, four wheels and a bar. Seen in
  `docs/reference/data-stands-t1.png` and `data-service-roads.png` they read as coloured blocks.
- **Road traffic** (`carShape`, `busShape`): one car and one bus shape, recoloured.
- **How they are drawn** (`public/models.js`): instanced, flat toon fill in three tones with vertex colours, an ink
  outline (the model again, swollen along `outlineNormal`, see `outlineNormals()`), a planar shadow. One draw call
  a kind. Budget to keep (`docs/SMOOTHNESS.md` §6): opening view under 150 calls and 1 M triangles; apron at 4 px/m
  under 60 calls.
- **Scale on screen:** the bake is 8 px/m, so a 3 m baggage tractor is 24 px long at the closest view. What counts
  is a silhouette that reads at once (cab, wheels, belt, steps), not fine parts.

## 2. Set up, once

1. **Blender is not installed. Install it** (the owner has agreed). The skills below are tested on Blender 5.2 LTS
   (5.2.1). With Homebrew: look at `brew info --cask blender` for the version, then `brew install --cask blender`;
   without it, the 5.2 LTS disk image from blender.org. Then
   `/Applications/Blender.app/Contents/MacOS/Blender --version` must print 5.2.x. If only a newer version can be
   had, use it and write here what broke, if anything.
2. **Blender skills** from `github.com/scenario-labs/skills` (MIT; they need Blender only, no account). The family
   installs as one set because the specialists use the lead's scripts:

   ```
   npx skills add scenario-labs/skills --skill scenario-blender-expert scenario-blender-animation scenario-blender-blockout scenario-blender-export scenario-blender-geometry-nodes scenario-blender-grease-pencil scenario-blender-hair scenario-blender-hard-surface scenario-blender-lighting-rendering scenario-blender-previs-storyboard scenario-blender-retopology scenario-blender-rigging scenario-blender-sculpting scenario-blender-texturing-shading scenario-blender-uv-baking
   ```

   Install them for this project. The ones this work uses: `scenario-blender-expert` (the lead: headless runs, the
   review sheet `bx_review`, the delivery gate `bx_audit.deliverable()`), `scenario-blender-hard-surface` (bevels,
   weighted normals) and `scenario-blender-export` (GLB, LODs). Headless runs are
   `blender --background --factory-startup --python-exit-code 1 --python script.py`; no live window or MCP bridge
   is needed for this. **Do not install or use the repository's other `scenario-*` skills** (image, video, 3D
   generation): they work through Scenario's paid service. `scenario-blender-blockout` is installed with the set
   but works through that service's plugin; leave it unused.
3. **Getting a model into the page.** `public/vendor/three.min.js` (r187) has no loaders. Either vendor r187's
   `GLTFLoader.js` beside it, or (simpler at run time) have a tool turn every GLB into one packed file of
   positions, normals, vertex colours and indices that `models.js` reads with one fetch. Choose one and say why in
   §8. Either way a model ends as a `BufferGeometry` with vertex colours going through the instancing that is
   there now (toon fill, `outlineNormals()`, shadow): no textures, no materials of its own, one draw call a kind.

## 3. The ground vehicles to make

Sizes are rough guides. For each, find the maker's data sheet for a common type, build to its measures, and note
the type and source at the top of its script.

| Model | Rough size (L × W × H, m) | What must read at 8 px/m |
|---|---|---|
| Pushback tug with towbar | 5 × 2.4 × 1.8, bar 4 | Low flat body, offset cab, big wheels, the bar |
| Baggage tractor | 3 × 1.4 × 1.9 | Open cab with a roof, hitch |
| Baggage cart, loaded | 3.2 × 1.6 × 1.8 | Roof on posts, bags as coloured lumps |
| Container dolly with a ULD | 3.5 × 1.9 × 2.0 | The container's cut corner |
| Belt loader | 8 × 2.1 × 1.2, belt up to 3 | Sloping belt with side rails, cab at the low end |
| Passenger stairs | 7 × 2.5, top at 3.4 | Steps, handrails, canopy or none |
| Catering truck | 8 × 2.5, box lifts to 3.5+ | Cab, box on a scissor lift, front platform |
| Fuel dispenser or bowser | 7 × 2.5 × 2.5 | Tank or platform, hose reel |
| Ground power unit | 3 × 1.6 × 1.5 | Boxy cart on four wheels, cable |
| Apron bus | 13.8 × 3 × 3.1 | Low floor, long windows, three doors a side |
| Operations car (follow-me) | 4.5 × 1.8 × 1.6 | Light bar, chequered or yellow body |
| Fire tender | 12 × 3 × 3.6 | Six wheels, roof monitor |

- **Two states where the thing moves:** belt down and belt up to the hold sill, catering box down and up, stairs
  travelling and at the door. Two geometries a model, switched as `buildService` places them; no rigging.
- **Colours** from the page's palette as vertex colours. Plain fleet colours; no company's logo or name. An amber
  beacon point on each for the night view, as the aircraft's lamps are given.
- **Triangles:** 400 at most for carts and small vehicles, 800 for trucks and buses. Wheels are low prisms; they do
  not turn.
- Each keeps the place and frame today's version has (`buildService` draws each "about its own spot"), so the
  service roads and the turnaround timing need no change.

## 4. The loop for each model

One script a model, `tools/models/<name>.py`, run headless, writing `assets/models/<name>.glb` and a review sheet
`out/models/<name>.png`.

1. Build from primitives at metric scale with the hard-surface skill's method (bevels, weighted normals). Origin on
   the ground under the model's reference point. Blender is Z-up and glTF Y-up; the page is Z-up: settle the turn
   in one place (the export or the packer), and test it with a model that is plainly not symmetric.
2. `bx_audit.deliverable()` must pass (no floating or inside-out parts, scale applied).
3. Render the sheet: the page's own view (orthographic, 45° down, the page's light direction), once large and once
   at true screen size (8 px/m), with the ink outline if the sheet can show it. **Look at it.** Ask: would a
   passer-by name this vehicle from the small picture alone? Fix and render again; three rounds at most, then move
   on and note what still looks wrong.
4. In the page: `node tools/harness/serve.mjs`, `node tools/harness/shot.mjs` on a stand with the vehicle beside
   an aircraft, at 4 and 8 px/m, by day and by night. The page is the judge, not the sheet.

Do the pushback tug and the belt loader first, end to end, and show the owner those two in the page before making
the rest.

## 5. Landside cars

Kenney's Car Kit (kenney.nl/assets/car-kit; CC0, 45 models, glTF among its formats) is the starting point. Keep
only the models used, with its licence file, in `assets/third-party/kenney-car-kit/`.

- Look at what it holds first. Pick six at most: a hatchback, a saloon, an SUV, a van, a small truck, a taxi. If
  it has a bus, try it; if not, model a 12 m city bus in Blender (§4).
- Its cars are drawn with toy proportions and a shared colour texture. In Blender: scale each to a real length
  (hatchback 3.9 m, saloon 4.5, SUV 4.7, van 5.5), turn the texture's colours into vertex colours, cut to 300
  triangles.
- **If they look like toys beside the measured aircraft, drop the kit** and model three cars and a bus in Blender
  to the same recipe as §3. Say which in §8.
- Parked cars and moving traffic use the same shapes; the mix of kinds follows the palette's random choice as now.

## 6. Aircraft: paint, not shapes

No new airframes and no Blender here.

1. **The outline.** Tiny SFO's reads thinner than ours. Try the width at two thirds and at half of today's
   (`outlinePx` and the constants above it in `models.js`), screenshot three stands at 4 and 8 px/m against
   `docs/reference/tinysfo-apron.jpg`, and leave it at the one that reads best; the pictures go in
   `docs/reference/` for the owner to overrule.
2. **Richer paint, in the order of the traffic.** From `data/positions.ndjson` (450 flights seen on the ground or
   under 4,000 ft): IndiGo 46 %, Air India Express 19 %, Akasa 10 %, Air India 7 %, then 37 airlines sharing 18 %.
   For those four first, then the rest by share, add to `liveryTexture` what the real aircraft carries and ours
   lacks: engine cowls in the airline's colour with a bare metal lip, winglets coloured on both faces, the belly
   colour and its edge line, door outlines and the overwing exits, the registration on the rear fuselage, the
   airline's name at its true place and size, the cockpit glazing's shape for the type.
3. **The wing and tail in plan**, for every type: panel lines for flaps, ailerons and spoilers, the walkway line,
   a darker inboard leading edge, the fuel-cap dots. They are what is seen most from above.
4. Describe each livery from memory of its general scheme and the type's public drawings. Trace no photograph.
   Tail art stays as the `LOGOS` flag has it today. No image model paints anything.

## 7. Checks

- `npm test` prints `ok`; `node tools/replay.mjs` unchanged (nothing here touches motion).
- Draw calls and triangles at the opening view and on the apron at 4 px/m no higher than `docs/SMOOTHNESS.md` §6;
  the first load no more than 300 KB heavier.
- Outlines do not crack on any new model (the reason `outlineNormals()` exists): look at each at 8 px/m.
- Before-and-after pictures in `docs/reference/`: `models-apron-before-after.jpg` (a served aircraft with every
  vehicle), `models-landside-before-after.jpg`, `models-paint-before-after.jpg` (the four airlines), one at night.
- Every script in `tools/models/` runs headless from a clean checkout and gives the same GLB.
- Credits: add "Vehicles: Kenney (CC0)" to the README if the kit is used. The skills are tools and need no credit
  on the page.

## 8. Results

(Claude Code: the Blender version installed, the choice in §2.3 and §5, what each model's sheet still gets wrong,
the outline width chosen, and what was left.)

### Set-up and the first two models, 3 Dec 2026

Stopped here for the owner to look, as §4 asks. Nothing is committed.

- **Blender 5.2.5 LTS**, from blender.org's disk image (checksum matched), in `/Applications`. Homebrew's cask is
  already at 5.3.0, so it was not used. Nothing broke.
- **Skills:** the fifteen `scenario-blender-*` skills, in `.claude/skills/` with `skills-lock.json` (3.4 MB, MIT).
  Used: the lead's gate `bx_audit.deliverable()` and the export skill's `bx_export.export()`. The hard-surface skill's
  method is used cut down (`tools/models/common.py` `_part`): one chamfer, hardened and weighted normals. Its own
  toolkit works in millimetre bevels with three segments, which cost triangles and do not show at 8 px/m. The review
  sheet is our own (`common.py` `sheet`), since §4.3 wants the page's view and true size, which `bx_review` has not.
  The model scripts import the skills from `.claude/skills/`: a clean checkout needs that folder committed, or
  `npx skills install` first. Owner to choose.
- **§2.3: the packed file.** `tools/models/pack.mjs` turns `assets/models/*.glb` into `public/models/vehicles.json`
  (positions in mm, normals, a palette and each vertex's colour, triangles, the beacon's place), read with one
  `fetch` at the top of `aircraft3d.js`. Why not `GLTFLoader`: it is some 100 KB of loader for materials, textures
  and scenes the page must then strip, and it loads each file on its own; the page wants only arrays for the
  instancing that is there. Three models are 70 KB (8 KB gzipped). At this rate all twelve are near the 300 KB limit
  uncompressed: if the server does not gzip, change the file to binary then.
- **The turn** is settled in the export: Blender's x forward, y left, z up goes out as glTF's (x, z, -y), which is
  the page's model frame as it stands (`B()` in `aircraft3d.js`). Tested with the tug, whose cab is off to one side:
  the beacon, placed in Blender on the cab's roof, lands on the cab's roof in the page.
- **Pushback tug** (`tug.py`, TLD TMX-150, 440 triangles): gate passes. Built to the maker's 4.5 × 2.0 × 1.99 m, which
  is smaller than §3's rough 5 × 2.4. With the aircraft's nose up the screen the nose hides most of it and the bar;
  from the side it reads at once. The cab was moved to the far end after the first look in the page, where it sat
  under the nose. Still wrong: at 4 px/m it is a yellow block with a white dot.
- **Belt loader** (`belt_loader.py`, TLD NBL, 436 triangles, belt down and up): gate passes. It now stands square to
  the fuselage at the forward hold (it lay along it before), drives in with the belt down and works with it up
  (`TWO_STATE` in `models.js`: a second part for the travelling shape; `at` carries the way it faces at work). The NBL
  has an open seat beside the boom, not §3's cab at the low end; built as the maker has it. Still wrong: the belt's
  front is fixed at 2.1 m, a narrowbody's sill, so on a widebody it stops short of the hold; the rails are under a
  pixel wide at 4 px/m and show only as the outline.
- **Beacons** are steady amber points by night, not flashing: a flash would ask for new frames round every parked
  aircraft (`docs/SMOOTHNESS.md` §3.3).
- **Added for looking:** `?tug=1` hooks a tug to every parked aircraft (the recording at the harness's moment has no
  pushback); `shot.mjs --up deg` turns the view.
- **Checks:** `npm test` ok. `tools/replay.mjs` reads nothing that changed. Draw calls 17 to 31 in the pictures
  taken (limit 60 on the apron). Each script run twice gives the same GLB. No cracked outline seen at 8, 16 or
  22 px/m. Pictures: `docs/reference/models-tug-belt-in-page.jpg`, `models-tug-belt-sheets.jpg`.
- **Left:** the other ten vehicles of §3, §5, §6, and §7's before-and-after pictures.

### The other ten vehicles, 4 Dec 2026

One script each in `tools/models/`, its type and source at its top; all pass the gate; all in
`public/models/vehicles.json` (232 KB, 33 KB gzipped; it was 8 KB).

| Model | Type and measures built to | Triangles | In the page |
|---|---|---|---|
| `baggage_tractor` | TLD JET-16, 2.91 × 1.36 × 1.86 m | 308 | Heads the baggage train |
| `baggage_cart` | ETW closed trailer, platform 2.5 × 1.5 m, 1.97 m high | 312 | Three behind the tractor (narrowbody) |
| `container_dolly` | LD3 (AKE) on a dolly; the dolly from memory | 176 | Three behind the tractor (widebody) |
| `passenger_stairs` | TLD ABS-580, 7.85 × 2.49 m, platform at 3.4 m | 480 | Not placed |
| `catering_truck`, `catering_truck_box` | Mallaghan CT6000, 8.735 × 2.5 × 3.8 m | 248 + 104 | Rear right door |
| `fuel_dispenser` | Rohr AHD hydrant dispenser, 7.5 × 3.0 × 2.55 m | 468 | Under the right wing |
| `gpu` | ITW GSE 4400, 2.944 × 1.682 × 1.64 m | 272 | At the nose, its cable to the aircraft |
| `apron_bus` | Cobus 3000, 13.92 × 3.0 × 3.1 m (3.35 with roof units) | 408 | Not placed |
| `ops_car` | No one type; §3's 4.5 × 1.8 × 1.6 m | 344 | Not placed |
| `fire_tender` | Rosenbauer Panther 6x6, 12.0 × 3.0 × 3.6 m | 372 | Not placed |

- **Where §3 was not followed.** "Two geometries a model, switched" gave way to `docs/BLEND.md` §3.5: a vehicle's
  moving piece is its own model and its own part (`TWO_STATE`, `move` in `buildService`). The catering truck's body
  goes up to the door's sill and then runs forward over the cab; on the real truck only the platform runs forward.
  The stairs have one state, at the door.
- **Places.** The GPU, fuel dispenser and baggage train stand where their stand-ins stood. The catering truck now
  noses up to the door, square to the fuselage, as the belt loader does; it stood alongside before.
- **Not placed: stairs, apron bus, operations car, fire tender.** The page has nowhere for them yet (no remote-stand
  boarding, no follow-me, no fire station traffic), and §3 does not say where. They are packed and cost 12 KB
  gzipped of the first load between them; the owner to say where they go, or they come out of the pack.
- **What still looks wrong.** The carts' bags hardly show under the roof at 8 px/m. The bus and the fire tender
  are longer than the review sheet's frame (13 m), so their sheets are cropped; they have not been seen in the
  page. Each model had one round on its sheet, not three.
- **Checks.** `npm test` ok. On a served stand at 8 px/m: 31 draw calls, 323,900 triangles (was 28 to 30 and
  314,700). By night the four placed vehicles read and their beacons light.

### The four placed, fleet colours, and the sheet, 4 Dec 2026

The sheet: `docs/reference/vehicles-sheet.jpg` (all twelve in the page, 8 px/m, day, the recording at 4500 s on the
real map, `?night=0&tug=1&turnaround=1`).

- **Stairs and bus.** A jet parked more than 15 m from every bridge's stand (`ON_STAND_M`) is on a remote stand.
  Stairs come 10 s after it parks to the front left door and stay. The bus comes at 30 s, waits 180 s
  (`SERVICE_STAY_S`) beside the stairs' foot, then drives back the way it came and is not drawn again. Both only for
  an aircraft the page saw arrive: one already parked when the page opens gets neither (nor any other vehicle
  driving in; it has them standing, as before). Propeller types get neither: they have their own steps.
- **Fire tenders.** Two, parked nose out, 12 m apart, 11 m before the long wall of the building the map names
  "Airport Rescue and Fire Fighting Station", on the side facing the nearer runway. Drawn live, not baked; they do
  not move. They stand on the sand there: the map has no forecourt.
- **Operations cars.** Three, each on its own out-and-back walk along the X-Plane service roads (250 to 900 m,
  7 m/s, paced by `public/pace.js`, the same every load). Background traffic only; no follow-me.
- **Fleet colours** (`tools/models/common.py`), one muted colour a type: belt loader teal `#5f9aa0`, baggage tractor
  orange `#d08a4a`, stairs and cart roofs slate `#6f8296`, apron bus sky `#9fc0d6`, fuel dispenser rust `#b8574a`,
  catering truck cream body `#e4e2d8` over a green cab. The tug stays yellow, the GPU blue, the fire tender red.
  The pack is 232 KB (33 KB gzipped).
- **Found and fixed while watching.**
  - A turnaround's clock restarted whenever its aircraft left the view, so vehicles drove in again each time the
    owner panned back. The clock is now kept while the aircraft is out of view and dropped only when it is seen
    moving.
  - The catering truck and the far loader drove straight through the wing. A vehicle bound for the other side of
    the wing now goes round the tip: out to 8 m beyond it (`SERVICE_CLEAR_M`), along, and in.
  - On a widebody the dolly train stood under the wing and the inner engine and could not be seen. It now waits
    forward of the wing, beside the forward loader.
- **`?turnaround=1`** (harness only): every parked aircraft's vehicles all come, and its clock starts when it is
  first seen, so a recording shows the whole of it. Off, the page is as before.
- **Watched.** Stand 7, a picture every 2 s for 170 s: the belt's boom comes up once the loader has stopped (6.7°,
  small but seen); the catering truck comes round the wing tip, parks, its body goes up and then forward to the
  door (the sheet's last panel).
- **What still looks wrong.**
  - The stairs' platform is 3.4 m up for every type. At the 747 it meets the fuselage below the door.
  - On the real map the bridge at stand 7 does not reach the aircraft (`stats().docked` 0); with the fixture map it
    does. Not looked into.
  - The belt loaders and the GPU are very small beside a 747. They are to scale.
  - "Arrivals only" is "seen to arrive by this page"; the page does not ask the server whether a parked aircraft
    is inbound or outbound.
- **Checks.** `npm test` ok. 18 to 26 draw calls and 224,000 triangles at 8 px/m over the sheet's views.
  `tools/replay.mjs` not run: nothing the server sends has changed.

### Landside cars (§5), 4 Dec 2026

- **Kenney's kit was tried and dropped.** Car Kit 3.1 (CC0) has a sedan, hatchback, SUV, van, pick-up and taxi, and
  no bus. Its cars are 1.7 to 2.2 times as long as wide and about twice as long as tall (a real saloon: 2.5 and
  3.1), about 2,050 triangles each (the hatchback, SUV and delivery van up to 2,480). At §5's real length the sedan
  is 4.5 × 2.65 × 2.29 m with wheels a metre across:
  a toy beside the measured aircraft. Squeezed to a real car's box its wheels are ovals, and cutting it to 300
  triangles would leave little of it. `docs/reference/models-kit-trial.jpg`: the kit's sedan at a real length, the
  same squeezed, and our operations car. Nothing of the kit is in the repository, and the README needs no credit.
- **Made instead** (`tools/models/cars.py`, `tools/models/city_bus.py`; no one maker's type):

| Model | Size | Triangles | Used for |
|---|---|---|---|
| `car_hatch` | 3.9 × 1.7 × 1.5 m | 260 | A quarter of the cars |
| `car_saloon` | 4.5 × 1.8 × 1.45 m | 260 | Half of the cars |
| `car_suv` | 4.7 × 1.9 × 1.75 m, roof rails | 284 | A quarter of the cars |
| `car_cab` | The saloon with a yellow roof sign | 272 | Cabs |
| `city_bus` | 12.0 × 2.55 × 3.1 m (3.3 with its roof unit), doors on the left | 352 | Buses |

- **Colour.** Their bodies are pure white, and the page multiplies each by its own colour as before (the parked
  cars' palette, the cabs' white, the buses' three fleets); glass, tyres and bumpers stay dark. On a red or green
  bus the glass takes a little of the colour.
- **Which car is which kind** follows from a number the car already has (a moving car's colour number, a parked
  car's place), so no car changes its colour, its place or its road.
- **Parked cars** use the same three shapes, but only where no baked tile is under them. In the tiles the parked
  cars are the image model's painting of the old boxes; changing them needs that model, which is not to be called.
- The old `carShape()` and `busShape()` are gone.
- **Checks.** `npm test` ok. The pack is 305 KB, 39 KB gzipped (was 232 and 33). On the access road at 8 px/m: 44 draw
  calls and 383,000 triangles (40 and 369,000 before): each kind of car is a mesh and its contact shade.
  `docs/reference/models-landside-before-after.jpg`. `tools/replay.mjs` not run: nothing here touches motion.
- **What still looks wrong.** A car is 36 px long at 8 px/m and its lamps and bumpers do not show; the glass and
  the wheels do. No van or small truck was made (§5 asks for three cars and a bus once the kit is dropped).

### Four fixes before §6, 4 Dec 2026

- **Fire tender, second round** (`docs/reference/fix-fire-tender.jpg`). It was a red slab: its glass was dark on
  dark red, its wheels were under the body, its monitor was a thin grey bar. Now the glass wraps the cab's corners
  over a white band; the chassis is narrow under a raised body, so each wheel (0.72 m radius, pale hub) shows whole
  from the side; the monitor is white on the red roof over the cab, its barrel 3 m long with a dark nozzle; the
  roof has two hatches and each side three lockers and a yellow stripe. 704 triangles. In the page the two tenders
  stand nose towards the opening view, so there the wheels are behind the cab; they show from the side (Turn).
- **Bridges** (`docs/reference/fix-bridges.jpg`). `stats().docked` was 0 for two reasons. First, where it was read:
  the page hands the models only the aircraft in view, so with the view elsewhere every bridge is drawn back; at a
  bridge stand it was 1. Second, a real fault: a bridge was tied to the stand nearest its end, and where three
  stands share one piece of apron (13, 14, 15; 20 to 22: a widebody's centre line between two narrowbody lines)
  that is often not the stand in use. Stand 14's aircraft had no bridge, and was given stairs and a bus as a remote
  stand. Now each parked jet takes the bridge whose rotunda is nearest its forward door, on its left and within
  50 m (a widebody the two nearest), and "remote" means no bridge took it. All five bridge stands with a jet in the
  recording dock (2, 7, 14, 20, V60).
- **Stand 119** (`docs/reference/fix-stand-119.jpg`). Nothing is wrong: the aircraft stands 0.0 m from the stand's
  point, on its heading (96° against 95.5°). 118, 119 and 120 are one such group: 119 is the widebody's line
  between the other two, 20 m from each. The fuselage is drawn about 30 px above its line at 8 px/m because it is
  5 m up and the view is 45° down, and it hides the line, so the eye takes the 118 and 120 lines for its own.
- **Cars by night** (`docs/reference/fix-cars-night.jpg`). They read as cars but carried no lights. Each road
  vehicle now shows a headlamp ahead and a tail lamp behind once the night is 0.3 on (two sets of points, two draw
  calls, by night only).
- **Found on the way.** A cab with its roof sign was driving on the apron: the map's service roads there carried
  the landside mix. Roads that touch an apron now carry cars only.
- **Checks.** `npm test` ok. The pack is 325 KB.

### The outline (§6.1), 4 Dec 2026

`docs/reference/models-outline-trial.jpg`: stands 7, 81 and 83, and 119 at 8 and 4 px/m, by day, with the outline at
1.0 px (as it was), 0.67 and 0.5, beside crops of `tinysfo-apron.jpg`. Left at **0.67** (`OUTLINE_PX`): the line
no longer thickens the vehicles' small parts, and a white wing still parts from the pale apron; at 0.5 the wings'
edges begin to go. The difference is small at either scale. `?outline=k` multiplies the width, for the owner to
overrule: `?outline=1.5` is the old line, `?outline=0.75` is half.

### Tenders, the fade, airside traffic, and the numbers, 4 Dec 2026

- **Fire tenders** (`docs/reference/fix-fire-pad.jpg`). The two stand turned 35° from the view (`TENDER_TURN` in
  `public/shared/landmarks.js`), so the cab and one side with its three wheels show at the opening heading. Under
  them is a concrete pad, painted by `basemap.js` from the same `fireStand()` that places the tenders, so the two
  cannot drift apart. Six tiles were baked again (`1..2_-3..-1`) and their four blocks composed with `compose.py`;
  no image model ran. `seamcheck.py` exits 0.
- **The fade** (`docs/reference/fix-fade.jpg`). A vehicle at a lane's end was thinned by a screen-door pattern,
  which showed as a checkerboard at 8 px/m. It is now blended: the material is transparent and its alpha is
  multiplied by the fade. Only the road traffic uses this material.
- **Airside traffic** (`docs/reference/fix-airside-traffic.jpg`). A road with any point on an apron carries only
  operations cars, baggage tractors, apron buses and fuel dispensers (shares 0.4, 0.35, 0.1, 0.15), white in the
  fleet's trim: no private car, cab or city bus. The rule also takes a road that only ends on an apron, for its
  whole length; that is a handful of short service roads. The apron bus is in the mix but not in the picture.
- **Numbers, against `docs/SMOOTHNESS.md` §6.** The vehicles had first taken the page over budget (the opening
  view 1.04 M triangles, the apron at 4 px/m 69 calls). Three trims brought it back: below 0.25 px/m a kind draws
  only its own aircraft, not its vehicles (`VEHICLES_FROM`, by draw range); the road vehicles' ground shades are
  one mesh, not one per fleet; below 6 px/m every parked and driving car is the saloon (`CAR_KINDS_FROM`).

| | SMOOTHNESS §6, after | Now, with every vehicle and the paint | Target |
|---|---|---|---|
| Opening view | 74 calls, 0.78 M triangles | 82 calls, 0.74 M | under 150, under 1 M |
| Apron, 4 px/m | 48 calls, 0.54 M | 59 calls, 0.60 M | under 60 calls |
| Apron, 1 px/m | 105 calls, 0.85 M | 120 calls, 1.04 M | none set |
| Frames over 50 ms after load (`perf.mjs --real`) | 0 | 0 | 0 |
| Worst frame after load | 12 ms | 13.4 ms (zoom in) | |
| Frames in the session | 1,986 | 1,988 | |
| Tiles held | 67, 268 MB | 67, 268 MB | |

  By phase (script time per frame, p50 / p99 / max, ms): idle wide 3.7 / 4.8 / 4.8; pan wide 1.6 / 3.3 / 4.6; zoom
  in 3.7 / 7.2 / 13.4; idle close 5.3 / 6.9 / 6.9; pan close 3.0 / 5.6 / 6.6; zoom out 3.8 / 6.5 / 6.8. The load has
  one frame of 214 ms, as before. The apron at 4 px/m is one call under its budget, and at 1 px/m there are 15
  calls and 0.19 M triangles more than §6 had: the next vehicle kind will need a trim there first. The road
  traffic's `vehicleAt` is now the largest page function, 1.2 s of the 29 s session, and `models.update` takes
  5.3 s of it in all against §6's 3.8 s: worse, and all of it vehicles.
- **Replay** (`node tools/replay.mjs`): ground accel_p99 1.92, yaw_p99 12.5, lateral_g_p99 1.15, pivots 36,
  frames_backwards 362, overlap_seconds 0, frame_speed_steps 49; air speed_jumps 25. The same as `HANDOFF.md`
  §7.2's first column: nothing here touches motion. `npm test` ok.

### Paint (§6.2 to §6.4), 4 Dec 2026

`docs/reference/models-paint-before-after.jpg`: IndiGo (A321neo, stand 7), Air India Express (737-8, V60), Akasa
(737-8, stand 81) and Air India (A320neo), each before and after at 10 px/m by day.

- **Every jet.** The fan cowl's first 7 % is a bare metal lip, and the lip is an open ring: its front face used to
  be closed and hid the fan and spinner, which now show from ahead. Winglets take `winglet` (else the tail's
  colour) on both faces. A 35 to 43 m aircraft has two overwing exits a side.
- **The wing and tail in plan, every jet** (`aircraft3d.js`, `strip`): hinge lines for the flaps and spoilers and
  for the ailerons, two breaks between flap panels, a darker inboard leading edge, the walkway line, two fuel caps
  a wing, and the elevator's hinge line. They are thin strips of geometry just above the wing, not texture, since
  the wing carries none. Propeller types have none yet.
- **The four airlines** (`public/shared/types.js`). IndiGo: blue winglets, the name further aft and smaller. Air
  India Express: orange cowls, turquoise winglets, no belly colour. Akasa: orange cowls and winglets, the name in
  purple, no belly colour. Air India: red cowls, winglets and belly, "AIR INDIA" in capitals, larger and forward.
  Each from memory of the scheme; no photograph traced; tail art as `LOGOS` has it.
- **Not done.** The registration on the rear fuselage: the livery picture is shared by every aircraft of a type
  and airline, and a registration each would be one picture and one batch per aircraft. The cockpit glazing was
  already by type. Door outlines and the belly's edge line were already there. The other 37 airlines have the lip,
  the wing lines and the second exit, but no colours of their own for cowls and winglets. No night picture.
- **What still looks wrong.** At 10 px/m the wing lines are one pixel and read as faint; the fuel caps are below a
  pixel. Air India's cheatline windows and Akasa's name on the far side are as before.

### Clean-up, 4 Dec 2026

- **Propeller types (§6.3).** Every propeller type now has the wing in plan: the flaps' and ailerons' hinge lines,
  the break between the two flaps, two fuel caps, and the black de-icing boot along the whole leading edge of the
  wing and of the tailplane (the boot is what an ATR shows most from above). Looked at on the ATR 72 on stand 4;
  the other ten propeller types take the same lines by rule and were not looked at.
- **The four airlines by night and at 4 px/m.** Nothing needed fixing. By night the wing lines stay faint, the
  metal lip reads as a pale ring round the dark fan, and the cowl and winglet colours hold. At 4 px/m the lines
  are below a pixel and the colours carry the paint.
- **Pictures.** `models-apron-before-after.jpg`: the baseline's served A320 beside stands 83 and 81 now.
  `models-night.jpg`: Akasa on stand 81 by night, and an apron bus on an airside road with its lamps on.
- **The flight card's speed.** An aircraft in the air and not heard for 20 s showed the model's own speed, which
  can be 0. It now shows the speed last reported, marked "last heard"; in the air with no speed ever reported the
  row is left out sooner than say 0 kt. On the ground nothing changed.
- `npm test` ok. Nothing here touches motion; the replay was not run again.

**Left:** cowl and winglet colours for the other 37 airlines; the registration (see above).

### Road vehicles that look and move like real ones, 16 Dec 2026

The owner lifted §2's rule against generation models for this round, free ones only
(`Claude outputs/generation-services.md`). Pictures: `docs/reference/models-road-vehicles-before-after.jpg`,
`models-bus-station-before-after.jpg`.

- **Generation was tried and not kept.** Hunyuan3D 2.1 and TRELLIS.2 both ran on this Mac (M5 Pro, 24 GB) from a
  render of the scripted model (`tools/models/gen_hunyuan.py`, `gen_trellis.py`, `fit_generated.py`). Fitted to the
  real measures and cut to the same budget, neither was better than the scripted shells at 8 px/m: they round off the
  picture they are given, and cutting them down costs their clean edges. Nothing generated is in the repository;
  Hunyuan's licence excludes the EU, the UK and South Korea in any case.
- **Smooth shells** (`tools/models/shell.py`): body lines as curves through a few knots, the surface laid at its
  triangle budget, glass as painted faces, lamps lifted off the corners. Cars: `car_dzire.py`, `car_swift.py`,
  `car_creta.py`, `car_innova.py` (about 1,000 triangles each). Buses (`bus.py`, one builder): `bus_switch_eiv12.py`,
  `bus_volvo_8400.py`, `bus_tata_starbus_ev.py` (1,416 to 1,480). Each script names its type and every measure's
  source; estimates are marked. §3's 800-triangle limit is raised to 1,600 for these (`pack.mjs`).
- **Far off** (below 6 px/m) every car and cab is the old 260-triangle saloon and every bus the 364-triangle city bus
  in the Switch's colours, so the opening view keeps its 981,960 triangles and 91 calls.
- **Which bus**: BMTC's buses are real (`src/buses.mjs`). On a Vayu Vajra route (`tools/data/bmtc-routes.mjs`, from
  the static GTFS, committed as `authored/bmtc-routes.json` under the ODbL) a bus is the Volvo or the Switch, 60 to 40 by its registration; on any other
  route the Tata. Cabs are half Dzires, half Innovas, with yellow plates.
- **Motion** in the road traffic's vertex shader (`models.js` `VEHICLE_MOTION`), no new draw call by day: wheels roll
  and the front pair steers, the body leans and dips, tail lamps light when braking or held, indicators before a sharp
  bend, a bus's doors open at a stop. By night the headlamps light the road (one draw). The pack tags each vertex with
  its part and each wheel's middle; road vehicles with parts carry no normals (the page works them out).
- **Numbers**: the pack is 615 KB (106 KB gzipped), 291 KB and 63 KB more than before. Opening view 91 calls, 981,960
  triangles; apron at 4 px/m 55 calls; access road at 8 px/m 40 calls, 506,000 triangles (497,000 before).
- **Still wrong**: motion was judged on stills; at 8 px/m wheels, lean and indicators are under a pixel. A made-up
  car's indicator follows its lane's bend (it never turns at a junction). The Tata's two-tone hardly shows from above.
  The Volvo's measures are mostly estimates (no Volvo India page). Cars in the car parks are still the tiles' painting
  where tiles are under them.
