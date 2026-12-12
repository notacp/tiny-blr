# Handoff: take Tiny BLR to Tiny SFO's level of graphics

This is a brief for Claude Code. It says where the project is, what "Tiny SFO's level" means in concrete terms, how
Tiny SFO gets there, the approach and stack recommended for Bengaluru, the work broken into phases with checks, and
the rules that must not be broken. Read it all once before changing anything. Then do §0.

Reference images are in `docs/reference/`. Look at them. `comparison.jpg` puts Tiny SFO and Tiny BLR side by side in
the same kind of view.

---

## 0. First session

1. `git init` and commit the current state as the baseline. The folder is not under version control yet;
   `.gitignore` already leaves out `data/`, `_previous/`, `_to_delete/` and `node_modules/`.
2. Run what exists and record the numbers you will be held to:
   - `npm test`. The model's dry run must print `ok`.
   - `node tools/replay.mjs`. Motion quality on 66 minutes of recorded traffic (§7.2); keep the output.
   - `npm i -D playwright && npx playwright install chromium`. Then `node tools/harness/serve.mjs` in one shell and
     `node tools/harness/shot.mjs /tmp/now.png --at 560,430,4` in another. This screenshots the page with the recorded
     traffic. Compare with `docs/reference/ours-apron.jpg`.
3. Read `public/models.js` and `public/aircraft3d.js` (the 3D layer), `public/view.js` (the camera) and
   `public/basemap.js` (the painted map). Most of the graphics work happens in and around them.
4. Before Phase 3, ask the owner the open decisions in §9.

---

## 1. The goal, made concrete

Tiny SFO (https://tinysfo.com, by Eliot Hertenstein) is a live, toy-like model of an airport. It reads as a hand-painted
diorama that happens to be live. Tiny BLR must reach the same feel for Kempegowda International (VOBL). The things
that make Tiny SFO look the way it does, all visible in `docs/reference/tinysfo-*.jpg`:

| Area | Tiny SFO | Tiny BLR today |
|---|---|---|
| Ground | Textured asphalt and concrete with slab joints, tyre marks, worn paint; apron safety markings (red squares, hatched areas); grass with texture; water | Flat vector fills from OpenStreetMap |
| Buildings | Every building illustrated: curtain-wall glazing, mullions, rooftop solar arrays, HVAC plant, skylights, parapets, stairs, signage, car-park decks with ramps | Extruded footprints, two colours, a few procedural roof boxes |
| Landside | Roads with lane lines and arrows, kerbs, crossings, every parking bay drawn with cars in it, trees, lamp posts, the AirTrain guideway and stations | Road lines, cars in rows in 25 car parks, no trees, no markings |
| Aircraft | Per-type measured 3D models (nose, nacelles, wingtips from airport planning drawings), moving gear/flaps/spoilers/nose wheel, painted liveries with titles and logos, three-tone shading, ink outline, soft shadow | Procedural 3D per type from span and length, three-tone shading, outline, planar shadow, liveries in colours and plain names, gear only |
| Life | Docking jet bridges, marshallers, wing walkers, operator-specific tugs, trucks, fire units, trains, highway traffic, ride-hail cars | Static 3D jet bridges, a generic tug, procedural service vehicles at parked aircraft |
| Night | Tinted tiles with lit windows and lamp glows, model lights with real flash patterns, light pools | Darkened colours, model lights with flash patterns, light pools, lamp heads |
| Game layer | Collection, achievements, TV mode, ATIS, controllers' bubbles, easter eggs | Follow mode, flight card, board |

**Done means:** at the five views in §7.1 a person cannot tell at a glance which of the two is the "toy" and which the
"real" one. Concretely:
- every surface carries detail at 4–8 CSS px per metre;
- no building is a plain box;
- every aircraft type seen at BLR has a measured model and its airline's livery;
- the apron has life round every parked aircraft;
- the frame rate holds the budget in §7.3.

---

## 2. Where things stand

**Architecture.** A zero-dependency Node ≥ 20 server (`server.mjs`, `src/`) and an ES-module page (`public/`), no build
step. `npm start` runs `scripts/dev.mjs`, which restarts the server when server files change.

- `src/feeds.mjs` reads two ADS-B networks (adsb.lol, adsb.fi), routes per callsign (adsbdb), METAR VOBL, and the airport's
  own flight feed (off, see §8).
- `src/osm.mjs` turns OpenStreetMap into `data/airport.json`, a map in local metres about 13.1983 N, 77.7065 E.
  It holds runways, taxiways, aprons, 323 buildings, 42 jet bridge lines, 169 stands, 25 car parks, roads, rail, land
  cover, and a taxi graph. `MAP_VERSION` forces a rebuild.
- `src/world.mjs` (with `src/paths.mjs`, `src/graph.mjs`) is the model. It works out each aircraft's role, its plan
  (landing roll-out, taxi in, pushback, taxi out, take-off), and one continuous drawn line. That line is points with a
  velocity each (`public/shared/line.js`), and the part already drawn is never changed. The page draws 12 s in the
  past. This took a lot of work: see §7.2 before touching it.
- `public/motion.js` turns the line into a pose: nose-wheel trailer steering on the ground; bank, pitch, flare,
  rotation and gear in the air.
- `public/view.js` holds the camera, a parallel projection from 45° above, seen from the north (`view.up = 172`).
  Screen x is `(p·r − cx)·scale`. Screen y is `H/2 − (p·u − cy + z)·scale·√½`, so height and distance up the view move
  a point up the screen equally.
- `public/basemap.js` paints the static map to a cached canvas (ground, pavement, markings, building shadows, names,
  night lights).
- `public/models.js` + `public/aircraft3d.js` are the 3D layer (three.js r187, vendored in `public/vendor/`, MIT).
  It is a WebGL canvas between the base map and the label canvas. An orthographic camera tilted 45° reproduces the
  projection above exactly. It draws:
  - aircraft (procedural meshes, shared per type and livery);
  - jet bridges, buildings with roof props, apron floodlight masts and lamp heads;
  - cars (InstancedMesh), tugs, and service vehicles.

  The shading: `MeshToonMaterial` with a 3-step gradient; an inverted-hull outline (`ShaderMaterial`, back faces,
  pushed out along normals by a pixel width per object); a planar shadow (each caster flattened onto the ground along
  the sun and drawn once through a stencil); lamp sprites; ground pools. `?flat=1` falls back to the old 2D aircraft
  (`public/plane.js`).
- `public/app.js` runs the frame loop, input, flight card, board, follow mode, tyre smoke and contrails.

**Constraints of the machine it runs on.** The owner runs it locally on a Mac (`~/Projects/tiny-blr`). The data feeds
are fetched by the server there.

**Known weaknesses (not graphics):**
- About 0.3 % of taxi frames still show an aircraft backing up.
- The heading can snap round on the first frame an aircraft appears.
- Stands are guessed (no stand data is published), so widebodies sometimes overlap at multi-use stands.
- adsb.lol sometimes times out.

---

## 3. How Tiny SFO does it

What follows was learned from the scripts its page loads, to understand the techniques. Its source is not published:
none of the author's 90 public repositories is Tiny SFO. **Do not copy its code, tiles, models, liveries or sprites.**
Write our own.

- **The base map is illustrated tiles, not geometry.** The map is a set of 1920×1200 frames at 8 px/m. Each was captured
  from Google Earth at heading −28°, tilt 45°, with a near-zero field of view (almost orthographic), then redrawn into an
  illustration by an image model. A later "joined pass" repaired the seams. The frames hold about 6.6 px/m of real
  detail, and the closest zoom is held near that. Its scripts include `pyramid.ts` (tile levels), `building-matte.ts`
  and `building-heights.py`. Every rooftop, car and road arrow comes from the photographs.
  - We cannot do this for BLR: Google's imagery may not be redrawn and republished. It is still why the look works.
- **Occlusion comes from the tiles themselves.** A matte traced from each tile marks building pixels. Because a wall
  stands straight up the screen in this view, a wall pixel's height is its distance up the screen from the matte's
  foot in that column. A roof pixel is capped. The renderer hides any model pixel lower than the building at that
  pixel. Hand-fitted occluder blocks go into the depth buffer for the rest.
- **Live models are drawn by a custom WebGL renderer in three passes, matching the tiles:**
  1. a soft shadow on the ground;
  2. the model swollen and drawn inside out in dark ink: the outline, which uses a separate "outline normal" per
     vertex so that hard edges do not crack;
  3. the model in three flat tones.

  Each model is one draw call: all its parts share a buffer, each vertex carries its part index, and the parts' matrices
  go to the shader as a uniform array (13 parts for an aircraft, 5 for a jet bridge). Below about 0.5 px/m, models are
  replaced by baked pictures of themselves ("impostors") that keep a per-pixel height, so a distant fin still stands
  above a terminal. Building a model is spread over frames (a few ms each).
- **The aircraft models are built in code from measured data.** Nacelles (diameter, position, fan and core cowl
  lengths), flight decks and wingtips are measured from the manufacturers' airport-planning documents (Boeing *Airplane
  Characteristics for Airport Planning*, Airbus *Aircraft Characteristics*, Embraer *Airport Planning Manual*). Other
  types use class proportions (airliner, regional, turboprop, business jet).
  - Moving parts are separate: gear, flaps, spoilers, nose wheel. They are set from the phase of flight
    (`aircraft-config.js`): gear down below about 600 m on approach, flaps from 1,200 m and full by 300 m, bank from
    the physics of the turn, capped at 25°.
- **Liveries are painted "sheets".** For each type, a blank sheet is rendered with the plan view in the left half and
  both side views in the right half. An image model paints the airline's livery on it from reference photographs,
  credited (Wikimedia, CC licences). The renderer projects each view back onto the faces it shows, changing over high
  on the fuselage's shoulder. Special liveries are keyed by registration.
- **The jet bridges are left out of the tiles** so that they can be 3D and move: fixed walkway, rotunda, two-part
  telescoping tunnel swinging about it, a cab that turns to the door, a wheeled support, stairs.
- **Lights follow published flash patterns.** The A320 family's LED anti-collision lights double-flash, for example.
  A light can be day- or night-only, and the headlights and landing lights throw pools on the ground.
- **The life is many small dedicated models:**
  - tugs per operator (towbarless versus towbar, sizes from makers' data sheets), with the airline-to-handler mapping
    researched;
  - marshallers only at gates without docking guidance;
  - wing walkers, trucks, fire units;
  - road vehicles baked to sprites per pose and batched onto a bitmap layer.
- **Movement follows the feed closely, with a separation guard on screen** (read 1 Dec 2026):
  - It polls every 2 s and draws 5 s behind. It interpolates with Hermite curves through the last fixes, and it decays
    corrections instead of snapping. On the ground it waits rather than reversing, and it extrapolates for 3 s at
    most, then fades out.
  - The nose-gear point is pulled onto taxiway centrelines and stand lead-in lines. The best line is chosen by a
    sticky, heading-aware score, and progress along it only goes forward. The body trails the nose gear as a bicycle
    model.
  - Routes come from the server, partly from transcribed ATC audio. They only bias which line is chosen.
  - `surface-queue.js` orders ground aircraft front to back, with footprint circles of max(length, span)/2 + 4 m. An
    aircraft that would overlap the one ahead holds where it is, or is walked back along its line to a free spot.
  - `hold-short.js` freezes aircraft 6 m behind runway hold bars until a clearance is heard or the aircraft clearly
    moves.
  - Parked aircraft without live data are drawn only where no live aircraft is (`clearOfLive`). Stands are sticky, and
    each type stops at its own stop mark.
  - It relies on dense ADS-B on the ground at SFO. BLR's ground reports are often a minute or more apart, so here the
    plan carries an aircraft for minutes and must know about the others.
- **The rendering is cheap where it can be.** The base map is drawn larger than the window and only moved during a
  drag. Live layers redraw only when their picture would change, about 30 times a second at most.

---

## 4. Recommended approach for Bengaluru

### 4.1 Two tracks, one world

There is no imagery we may redraw, so **every pixel must come from our own models of the place**. The recommended
architecture builds one detailed 3D world in code, used two ways:

1. **Offline: a baked base map.** Render the static world (ground, markings, buildings with full detail, trees, parked
   cars, lamp posts) in the map's exact camera, at 8 px/m, into a tile pyramid. Offline rendering affords what real
   time cannot: ambient occlusion, soft shadows from the sun, high-resolution textures, hundreds of thousands of props,
   anti-aliasing at 2× and downsampling. The bake also writes a **depth/height tile** per colour tile. That is
   Tiny SFO's occlusion matte, but exact and free, because we know the geometry.
   - Optional: an **AI restyle pass** per tile (image-to-image, constrained by the bake's depth, normals and line art) to
     get the hand-illustrated finish. All inputs are ours. See §9 for the owner's decision and the provider's terms.
2. **Live: the 3D layer** for everything that moves or changes: aircraft, vehicles, jet bridges, people, lights. It is
   drawn with the same shading model as the bake, so they sit together.

Build the static world first as a live three.js scene (a `?world=live` mode is useful for development). Bake tiles from
that same scene in headless Chrome. This keeps one code path for geometry, and the live mode is a fallback while the
bake is unfinished.

**Alternatives considered:**
- **Everything live in real time.** This is simpler: no pipeline. It cannot afford AO and the prop density at 60 fps
  over the whole airfield. Use it only as the stepping stone above.
- **Google Photorealistic 3D Tiles** (`3d-tiles-renderer`). These are accurate, but photoreal not illustrated, paid,
  and their terms forbid caching or derivative restyling. They are not suitable as the base. Do not use Google
  imagery as a modelling reference either.
- **Esri, Mapbox or Bing aerial imagery.** Their terms forbid restyling and republishing tiles. They are not usable for
  the base. Bing imagery may be used to improve OpenStreetMap through OSM's editors, under OSM's own rules (§4.3).

### 4.2 Stack

- **Server:** keep as is (Node stdlib only). Add endpoints only as needed (for example `/tiles/...` static).
- **Client:** move to **Vite + TypeScript** with **three.js** from npm (r18x), keeping the page's modules. Vite's dev
  server proxies `/api` to `localhost:8787`. `npm run build` writes `dist/`, which `server.mjs` serves. Keep
  `public/shared/*` importable by both server and client (the model and the page must agree on `line.js`, `geo.js`,
  `types.js`).
- **Rendering libraries** (check each licence file before adding):
  - `three` (MIT); `BatchedMesh`, `InstancedMesh`, `MeshToonMaterial`, and `EdgesGeometry` for building line art.
  - `postprocessing` (pmndrs, Zlib) for SMAA and, in the bake only, N8AO or SAO ambient occlusion.
  - `three-mesh-bvh` (MIT) only if picking or bake ray-casts need it.
  - `earcut` is inside three's `ShapeUtils`; `polygon-clipping` (MIT) for building and ground polygon operations.
- **Bake tooling:** Playwright (Apache-2.0) driving headless Chrome (already used by `tools/harness/shot.mjs`).
  `sharp` (Apache-2.0) to cut, downsample and encode tiles as WebP or AVIF. A tile manifest like Tiny SFO's frames list
  (`{ file, x, y }` per frame, camera heading/tilt/scale) so the page can place tiles.
- **Assets:** prefer code. Where a real model helps (cars, buses, ground vehicles, trees), use **CC0** packs only:
  Kenney (Car Kit, City Kit), Quaternius, Poly Haven textures (CC0). Keep their licence files in `public/assets/` and
  credit them on the attribution line. No CC-BY-NC, no "free for personal use" packs, no ripped game assets.
- **Optional AI restyle:** an image model with structure control. Options are local SDXL or Flux with ControlNet
  (depth, lineart) through ComfyUI, or a hosted image API that accepts a reference image. Whichever the owner chooses,
  store the prompt, seed and model id per tile, and keep the unstyled bake so it can be redone.

### 4.3 Getting the place right

The world is only as good as the data. In order of value:
- **OpenStreetMap tags** the converter ignores today: `building:levels`, `height`, `roof:shape`, `roof:height`,
  `building:part`, `man_made`, `natural=tree` and `tree_row`, `highway=street_lamp`, `lanes`, `turn:lanes`,
  `parking_space`, `aeroway=parking_position` sizes, `aeroway=jet_bridge`. Extend `src/osm.mjs`, bump `MAP_VERSION`.
- **Hand-authored BLR data** in `data/authored/*.json` (checked in, not fetched) for what OSM lacks:
  - Terminal 2's garden-terminal form (its roof sweeps and hanging gardens);
  - Terminal 1's facade bands;
  - the ATC tower's shape;
  - the Statue of Prosperity (Kempegowda statue) near T2;
  - hotel blocks, cargo terminals, MRO hangars.

  Author these as simple shape descriptions (extrusions, sweeps, roof types) that the world builder reads.
- **Improving OSM itself**, if the owner wishes, through OSM's editors with imagery OSM permits. Never copy Google.
- **Measured aircraft data** from the public airport-planning PDFs named in §3, for the types actually seen at BLR.
  Count them from `data/positions.ndjson` and `tools/fixtures/positions.ndjson` (field `type`). Expect the A320neo
  family and ATR 72 (IndiGo); the 737-8 and -800 (Akasa, Air India Express); A350, 787 and 777-300ER (Air India,
  foreign carriers); a few freighters. Measure the top 12 first.

---

## 5. Phases

Each phase ends with the checks in §7 passing and new screenshots in `docs/reference/` (`after-<phase>-<view>.jpg`).
Keep commits small and the app working at every commit.

### Phase 1: renderer foundations (live layer)
- One draw call per model. Merge parts with a part index and a uniform array of part matrices (or `BatchedMesh` per
  kind), so moving parts (gear, flaps, props, bridge sections) cost nothing extra.
- Outline normals as their own vertex attribute (averaged across hard edges), so the inked hull never cracks at wing
  edges or box corners. Outline width in CSS pixels, constant with zoom, thinner for small models.
- Soft shadows: keep the planar projection, but render casters into an offscreen shadow buffer, blur it slightly, and
  composite once (no double-darkening, soft edge). Shadows follow the real sun (`sunPosition` in `view.js`); at night a
  faint contact shadow.
- Impostors below about 0.5 px/m: bake each model kind at 32 headings into an atlas with a height channel.
- Occlusion against the base map's height tiles once Phase 3 has them (the live layer reads the height tile under each
  fragment and discards what is lower). Until then, keep the building solids in the depth buffer.
- Frame-on-change: render the 3D layer only when something moved, the view changed, or a lamp flashed.
- **Check:** draw calls under 150 with 60 aircraft on screen; no outline cracks in a 12 px/m close-up of an A320 and a
  jet bridge.

### Phase 2: aircraft fidelity
- A measured type table (`public/shared/airframes.ts`). For each common type, from airport-planning documents:
  - nose length and flight-deck window line;
  - fuselage diameter;
  - wing root and tip chords, sweep, dihedral, kink position;
  - nacelle diameter, length, position, and fan versus core cowl;
  - pylon shape;
  - fin and tailplane dimensions;
  - wingtip device (sharklet, split scimitar, blended, raked);
  - gear track and wheelbase, wheels per bogie;
  - door positions.

  Class proportions for everything else (as now).
- Better shapes: an airfoil section (not a lens) with a wing-to-body fairing, flap-track fairings, an engine with
  separate fan cowl, core cowl and exhaust cone, the APU exhaust, an ATR's six-blade propellers, the tail cone's
  upsweep per type.
- Moving parts driven from the phase:
  - gear (doors, retraction sequence) and nose-wheel steering from turn rate;
  - flaps and slats (take-off and landing settings), spoilers on roll-out, thrust reversers on landing;
  - propellers turning (blurred disc when fast);
  - beacon on before pushback.
- **Liveries:** a sheet pipeline like §3. Generate a blank plan-and-sides sheet per type from the model; paint it per
  airline; project it back. Start with procedural painting in code (colours, cheatlines, titles, belly, engine cowls,
  tail colour sweeps), which is what we do now. Logos and AI-painted sheets depend on the owner's decision (§9).
  Special liveries keyed by registration.
- **Check:** close-ups at 12 px/m of the five most common types, side by side with Tiny SFO's of similar types; the
  owner signs off.

### Phase 3: the world and the baked base map
- A world builder (`src/world3d/` or `public/world/`, shared with the bake) that turns `airport.json` plus
  `data/authored/` into three.js scenes, in tiles of the ground:
  - **ground:** apron concrete in 7.5 m slabs with joint lines, asphalt with aggregate noise, rubber deposits on the
    runway touchdown zones, oil stains at stands, grass with mowing stripes, water;
  - **markings from data:**
    - runway designators, threshold keys, TDZ and aiming points;
    - taxiway centre and edge lines, holding points;
    - stand lead-in lines, stop bars, safety and equipment-restraint areas (the red boxes of Tiny SFO), and gate
      numbers painted on the apron;
  - **buildings:**
    - real roof shapes from tags;
    - curtain walls with mullion grids on terminals, banded windows on offices, parapets and roof plant;
    - rooftop solar on the large flat roofs, signage, terminal canopies over the forecourt;
    - multi-storey car parks with ramps;
  - **landside:**
    - roads with lane markings and arrows from `lanes` and `turn:lanes`, kerbs, crossings, medians with planting;
    - every parking bay drawn and mostly full;
    - trees (OSM, plus fill along roads and in green areas, seeded so they stay put), lamp posts.
- The bake (`tools/bake/`): Playwright renders the world tile by tile in the map's camera at 8 px/m, 2× supersampled.
  It writes per tile:
  - colour (with AO and sun shadows);
  - a height map (metres, 8-bit in 0.25 m steps as Tiny SFO does, or 16-bit);
  - an optional night colour, with lit windows and lamp pools.

  Downsample to a pyramid; write a manifest.
- The page draws tiles instead of `basemap.js`'s vector paint where they exist, with the vector paint as fallback.
  Seams: render tiles with overlap and crop; keep lighting identical across tiles.
- Optional AI restyle (§9): per tile from colour plus depth plus line art, with a fixed style reference; a seam-join
  pass over tile borders; keep both versions and a toggle (`?paint=bake|styled`).
- **Check:** the landside and apron views in §7.1 against `docs/reference/tinysfo-landside.jpg` and
  `tinysfo-apron.jpg`; bake reproducible bit for bit from a seed.

### Phase 4: life on the apron and landside
- **Jet bridges that dock:** model them as Tiny SFO's (rotunda, telescoping tunnel, turning cab, wheeled support) from
  the OSM bridge lines; dock to the forward door of an aircraft on the stand, and retract when it leaves.
- **A turnaround choreography per stand, timed from the aircraft's arrival:**
  - chocks and cones;
  - belt loaders (narrowbody) or ULD loaders (widebody);
  - baggage tug trains;
  - fuel (hydrant dispenser or bowser);
  - catering truck lifting to a door;
  - power unit;
  - a pushback tug (towbarless or towbar by aircraft size);
  - marshaller and wing walkers at pushback.
- **Remote stands:** aircraft on BLR's remote stands are boarded by apron bus and stairs. Add both at remote stands.
- **Landside traffic** along OSM roads: cars, taxis, airport buses; drop-off at the T1 and T2 kerbs.
- **Check:** a parked aircraft has a believable crew at 8 px/m; nothing clips through an aircraft; the frame budget
  holds.

### Phase 5: night, weather and atmosphere
- **Night tiles** with lit windows; warm apron floodlight pools; runway and taxiway edge lights (have);
  approach-light "rabbit" sequence; aircraft lights (have, keep the published patterns).
- **METAR-driven weather:**
  - morning fog and haze (BLR winters);
  - rain with wet-ground sheen (monsoon);
  - drifting cloud shadows;
  - wind on windsocks.
- **Check:** the night view at §7.1 against `docs/reference/ours-night.jpg` and Tiny SFO by night.

### Phase 6: the game layer
- **Collection:** types, liveries and registrations spotted, kept in local storage.
- Achievements, TV mode (an automatic camera that follows landings, take-offs and pushbacks), shareable deep links
  to an aircraft.
- Easter eggs that are true to BLR, such as the Statue of Prosperity and T2's gardens. Check each one is true before
  adding it.

---

## 6. Order and effort

Phase 1 is the base for everything; do it first and quickly. Phase 2 and Phase 3 can go in parallel once Phase 1 is
in (aircraft versus world). Phase 3 is the largest piece by far: it decides whether the result reads as Tiny SFO. Do
Phase 4 after the world has stands, markings and bridges to attach to. Phases 5 and 6 come last.

---

## 7. How to check your work

### 7.1 The views

Screenshot all five after every visible change. Use the same command each time: `serve.mjs` serves the page with
recorded traffic from `tools/fixtures/` at 3,700 s into the recording.

| Name | Command (after `node tools/harness/serve.mjs`) | Compare with |
|---|---|---|
| apron | `node tools/harness/shot.mjs out/apron.png --at 560,430,4 --size 1190x700` | `tinysfo-apron.jpg`, `ours-apron.jpg` |
| landside | `node tools/harness/shot.mjs out/landside.png --at 470,120,2.2 --size 1190x700` | `tinysfo-landside.jpg`, `ours-landside.jpg` |
| close-up | `node tools/harness/shot.mjs out/close.png --follow VTIZD,11` | `ours-serviced-closeup.jpg` |
| widebodies | `node tools/harness/shot.mjs out/wide.png --at 1730,190,5` | `ours-widebodies.jpg` |
| night | `node tools/harness/shot.mjs out/night.png --query "?night=1" --at 520,230,2.6` | `ours-night.jpg` |

Look at every screenshot yourself before saying a change works. The harness uses software WebGL, so it measures
correctness, not speed.

### 7.2 Movement must not get worse

`node tools/replay.mjs` replays 66 minutes of recorded BLR traffic through the model and the page's motion code at
30 fps and prints the figures below. The baseline on 30 Nov 2026, before which the same figures were 14.4 / 38 / 5.45
/ 349 / 475 / 1,454 / 121:

Since 4 Dec 2026 `tools/replay.mjs` hands the page its lines every 2.5 s, as `public/app.js` fetches them; before, it
handed them over the moment they changed, which flattered the figures (`--instant` still does that).
`--alarm-gap 100` runs the model as the Cloudflare port does (`docs/HOSTING.md` §4.1).

| Measure | Now (12 Dec 2026, page fetch every 2.5 s) | 12 Dec, `--instant` | Since the separation work, 1 Dec 2026 | Before it | Before the eAIP stand rules |
|---|---|---|---|---|---|
| ground accel p99 | 1.67 m/s² | 1.68 | 1.92 | 1.87 | 1.88 |
| ground yaw p99 | 10.4 °/s (max 44.8) | 10.4 | 12.5 | 13.0 | 12.8 |
| lateral p99 | 0.88 m/s² | 0.88 | 1.15 | 1.17 | 1.12 |
| one-frame speed steps | 38 | 32 | 49 | 47 | 44 |
| pivots on the spot | 0 frames | 0 | 36 | 36 | 36 |
| backwards frames | 0 | 0 | 362 | 370 | 518 |
| air speed jumps | 23 (air yaw max 115.2) | 10 (84.2) | 25 | 27 | 27 |
| ground overlap | 0 s | 0 | 0 | about 456 | not measured |

On the 4 Dec stretch (`--polls tools/fixtures/igo384l.ndjson`), backwards frames and pivots are 0 (`test/replay-figures.mjs`).

On 12 Dec the replay began taking each aircraft's wheelbase from the one size table the page draws from
(`public/shared/types.js` `size()`, docs/AIRFRAMES.md §6) instead of 34 % of its length: ground yaw p99 10.6 to 10.4,
its max 51.1 to 44.8, lateral 0.90 to 0.88, accel p99 1.68 to 1.67; nothing else moved. Seconds over 25 kt on the
ground stand at 298.

Seconds over 25 kt on the ground rose from 204 to 266 on 4 Dec: a landing heard only well down 09R (VT-NCH) now
lands ahead of where it was heard and taxis on along the runway, at its 15 m/s, to an exit that does not turn back.

"Ground overlap" is how long aircraft on the ground, parked ones included, are drawn overlapping. Each aircraft is
counted as two rectangles, its fuselage and its wing (`public/shared/footprint.js`). On the server's own recording of
30 Nov to 1 Dec (35 h), it fell from 3,702 s to 173 s with the separation work:
- **Stand clearance** (server): an aircraft heard or left on a stand takes off it whatever was thought to stand there,
  or too close beside it. A stand is guessed only where the wings clear the aircraft next door, and a widebody is not
  guessed onto a stand where its tail or wings would reach a taxiway that an A320's would not.
- **Departure queue** (server, `inTurn`, `stopShort`): a departure is never played lining up or taking off from its
  plan alone. It waits at the holding point, or behind those last heard nearer to it, and stops short of any aircraft
  heard standing on its way. It lines up (where its taxiway meets the runway, turning straight to the take-off heading)
  only once a report shows it on the runway or in the air (`goFrom`). Test: `test/igo384l.mjs` (4 Dec 2026, 13:34 to
  13:41 IST, `tools/fixtures/igo384l.ndjson`).
- **Separation guard** (page, `public/separation.js`; also run by the replay, `--no-separate` turns it off):
  - Each aircraft on the ground looks up to 10 s ahead along its line. It checks against where the others are now and
    where they will be then. If it would run into one, it brakes, waits, then moves off and plays its line up to 35 %
    faster until it has caught up (taxiing only: never on a run or in the air).
  - When two are each in the other's way (head-on, or at a crossing), the lower ranked gives way. It holds where it
    is if that is clear of the other's next 20 s. Otherwise it backs off along the way it came at 3 m/s, as if pushed
    back, for 300 m at most. The other waits until it is out of the way.
  - Backing off is counted in `seconds_backing_off`, not as frames rolling backwards.
  - It waits 90 s at most.
  - A parked aircraft not heard for a while is not drawn where a live one is.

What remains is mostly two live transponders on one stand (VT-ICT and VT-IOX on stand 20, 97 s) and plans that
start two aircraft already overlapping.

A graphics change must leave these within 10 %. `--worst` lists the worst moments if something regresses. `npm test`
also checks that what has been drawn is never changed and that a taxiing aircraft stays on paved ground.

### 7.3 Speed

Budget: 60 fps on an Apple-silicon MacBook at 1728×1117 CSS px at 2×, with 60 aircraft and the whole airfield in view,
under 150 draw calls for the live layer, and under 400 MB of decoded tiles. Measure in real Chrome on the owner's
machine (`tiny.models.stats()` in the console reports draw calls; add an FPS meter behind `?fps=1`). Never let a frame
build more than 4 ms of new models; spread the work.

---

## 8. Rules

- **Do not copy Tiny SFO.** No code, tiles, models, sprites, liveries, data files or text. Techniques described in §3
  are fair to reimplement in our own code.
- **No Google imagery or 3D tiles**, as base, as a tracing reference or as AI input. The same applies to Esri, Mapbox,
  Bing or any imagery whose terms forbid derivatives, except through OSM's own editing rules for improving OSM.
- **The airport's flight feed stays off.** `gateway.bengaluruairport.com` answers only requests that claim to come from
  the airport's own website. We decided not to forge that `Origin` header. Leave `AIRPORT_FEED` off unless the airport
  permits it.
- **Honest network identity.** Keep the server's User-Agent `tiny-blr/0.1 (personal prototype; local use)` and the
  polite polling (adsb.lol every 6 s; the server rests when no page is open).
- **Attribution line:**
  - OpenStreetMap (ODbL), the ADS-B networks, aviationweather.gov;
  - three.js and any CC0 asset packs used;
  - for liveries painted from photographs, credit each reference as its licence requires.
- **Airline logos and trademarks:** not drawn until the owner decides (§9). Airline names in plain type and airline
  colours are what we use now.
- **Local data:** `data/` is the server's working state (feeds' cache, state, logs); do not commit it.
  `tools/fixtures/` is the frozen test data; keep it.
- **Style of this codebase:**
  - tabs, single quotes, no semicolons, small modules;
  - comments in plain English that say what a thing is and why, not how;
  - units in names or comments (metres, m/s, ms);
  - no unexplained magic numbers.

  The server takes no runtime dependencies. Client dependencies go through npm and Vite once Phase 1 sets that up.

---

## 9. Decisions for the owner

Ask before the phase that needs each one.

1. **AI restyle of the baked tiles** (Phase 3): yes or no, and which image model (local or hosted). It gives the painted
   finish Tiny SFO has, at the cost of a pipeline, per-tile seams work and the provider's terms. Without it the bake
   is a clean toon render.
2. **Airline logos on liveries** (Phase 2): plain names and colours only (now), or logos too. Logos are trademarks.
   Tiny SFO paints them for a personal, non-commercial site; that is the owner's call to make for Tiny BLR.
3. **AI-painted livery sheets** versus liveries painted in code (Phase 2).
4. **Hosting:** stays local, or goes public. Going public changes the feed rate limits, the attribution duties, and
   whether logos and AI-styled tiles are acceptable.

---

## 10. Reference

- **Camera:** parallel, 45° tilt; `view.up = 172` (screen-up points 172° from north, so the model is seen from the
  north and the aprons face the viewer). Orthographic camera equivalent: see `models.js`, where it is set from
  `view.r`, `view.u`, `view.cx`, `view.cy`, `view.scale`. The map frame is x east, y north, z up, in metres from
  13.1983 N, 77.7065 E; the field elevation is 915 m. In three.js: x east, y up, z south.
- **Files to start from:**
  - `public/models.js` (3D layer);
  - `public/aircraft3d.js` (model builders: aircraft, tug, bridges, buildings, masts, cars, service vehicles);
  - `public/basemap.js` (vector base map);
  - `public/app.js` (frame loop);
  - `public/motion.js` (poses);
  - `src/world.mjs` (the model);
  - `src/osm.mjs` (map conversion);
  - `tools/` (harness, replay, fixtures).
- **Reference images:**
  - `docs/reference/tinysfo-apron.jpg`, `tinysfo-landside.jpg`, `tinysfo-airside.jpg` (owner's screenshots of Tiny
    SFO, 30 Nov 2026);
  - `ours-*.jpg` (Tiny BLR at the same date);
  - `comparison.jpg` (side by side).
- **Previous handoffs and history:** `README.md` (how it works and what it cannot see); `_previous/` holds earlier
  versions of changed files.
