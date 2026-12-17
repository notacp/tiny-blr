# Data: better open sources for the map and the traffic

Written 3 Dec 2026 for Claude Code, from a review of every source the project reads. Read `HANDOFF.md` §8 (rules)
first; they all still hold. This brief says what to add, where it plugs in, what was measured, and how to check it.

The short version: the live traffic source is already the best free one for Bengaluru, so little changes there. The
gains are in the map, where five open datasets replace things the project guesses today or leaves the image model
to invent. Do them in the order of §3; each stands on its own.

## 1. What is read today

| What | Source | Where | State |
|---|---|---|---|
| Aircraft positions | adsb.lol (first), adsb.fi (second) | `src/config.mjs` `SOURCES`, `src/feeds.mjs` | Works. adsb.lol answered 429 thirteen times in the kept log; see §2.1 |
| Routes, aircraft types | VRS standing data (CC0) | `SOURCES.route`, `SOURCES.aircraft` | Works |
| Weather | METAR for VOBL, aviationweather.gov | `feeds.mjs` `metar()` | Works; one report each half hour |
| Map | OpenStreetMap (ODbL) | `src/osm.mjs` → `data/airport.json` | Works; gaps in §2.2 and §2.3 |
| Ground colour, farm plots | Sentinel-2 (Copernicus) | `tools/ground/sentinel.py`, `plots.py` | Works |
| Stand rules | India eAIP, AIRAC 2026-11 (AAI copyright) | `authored/vobl-stands.json` | Works; reuse terms not checked |
| Airport bus routes (Vayu Vajra) and their names | BMTC's GTFS by Vonter/bmtc-gtfs (ODbL 1.0), via reclaim's India_GTFS | `authored/bmtc-routes.json` (`tools/data/bmtc-routes.mjs`) | Works; committed under the ODbL with its credit (owner's yes, 17 Dec 2026) |
| Flight list | Airport gateway | off unless `AIRPORT_FEED=1` | Stays off (rule) |

## 2. What was measured

### 2.1 Who hears Bengaluru

One request to each network from the owner's Mac, 3 Dec 2026 about 09:29 UTC, 40 nm round the field. It is one
moment, not a day; §3.6 asks for a longer count.

| Network | Aircraft | On the ground | Note |
|---|---|---|---|
| adsb.lol | 18 (16 a minute later) | 6 (5) | Ground positions 0 to 58 s old; some with no registration or type |
| adsb.fi | 12 | 0 | |
| OpenSky, no account | 9 | 0 | 400 credits a day; 4,000 with a free account |
| airplanes.live | not known | not known | Answered 403 with a note to write to contact@airplanes.live describing the project |

So adsb.lol is the only free network tested that hears aircraft on the ground here, and what limits ground motion is
its allowance (1,000 requests a day with the key: one every 29 s over the 8 hours in `ADSB_LOL_HOURS`), not the
choice of network.

### 2.2 Stands: X-Plane's airport file against ours

The X-Plane Scenery Gateway's recommended layout for VOBL (scenery 109212, by Orion1918, approved 13 Dec 2025, made
in WorldEditor 2.6) was read and compared with `data/airport.json` and `authored/vobl-stands.json`:

| | X-Plane file | Ours today |
|---|---|---|
| Stands | 176, every one named, each with a heading, a kind (gate or tie-down), a size letter (132 C, 23 E, 9 D, 8 B, 4 F) | 169 from OpenStreetMap, 41 of them unnamed (`#82`, `#143`, …) |
| Names against the eAIP rules file (176) | all 176 match, none over | 124 match; 52 of the eAIP's stands have no named point (39 to 43, 506, 52W to 54W, the twelve `A` stands from 69A to 86A, V36 to V63, V68 to V70) |
| Airlines by stand | on 107 stands | none |
| Taxi network | 564 nodes, 391 edges, 47 names, a width letter on each edge (263 E, 56 F, 54 C, 18 runway) | 3,454 nodes, 3,621 edges, 39 names |
| Service roads | 272 edges for ground vehicles, 104 vehicle parking spots, 43 destinations | none (vehicles are placed by rule) |
| Other | both runways, 25 pavement outlines, 1,699 painted lines, 204 signs, the tower's position, `drive_on_left` | |

Where both have a stand of the same name (124):

- **Position:** 20.5 m apart at the median, 63 m at the 90th percentile, 69 m at most. The difference lies along the
  aircraft's axis: our point is 17 m behind X-Plane's at the median. The two sources mark different points on the
  stand (ours the OpenStreetMap node, X-Plane's where it sets the aircraft down); which is the nose wheel is not
  settled. See §3.1.
- **Heading:** 4.6° apart at the median, 16° at the 90th percentile; 13 stands differ by more than 20° (98° at
  most). Ours is the bearing from the nearest taxiway node (`osm.mjs` line 200), so X-Plane's drawn heading is the
  likelier one.

Ours also has stands 44, 46, 48 and 50, which neither the eAIP nor X-Plane lists.

### 2.3 Reached and not reached

Checked from the owner's Mac on 3 Dec 2026 (listings and one answer only; nothing was saved):

- Open-Meteo answers with no key: wind 082° at 9.9 kt, gusts 20 kt, cloud 14 %, and rain in 15-minute steps. Its
  grid point is 13.181 N, 77.694 E at 901 m.
- Overture Maps: newest release `2026-11-18.0` (`s3://overturemaps-us-west-2/release/2026-11-18.0/`).
- ESA WorldCover: `s3://esa-worldcover/v200/2021/map/ESA_WorldCover_10m_2021_v200_N12E075_Map.tif` is there (128 MB,
  a cloud-optimised GeoTIFF; read a window, not the file).
- Meta/WRI canopy height: `s3://dataforgood-fb-data/forests/v1/alsgedi_global_v6_float/` is there; the tile holding
  the airport was not looked up.
- Not reached: Google Open Buildings 2.5D (Earth Engine needs an account).

## 3. What to change

### 3.1 Stands and service roads from the X-Plane Gateway

`tools/data/xplane.mjs` (new): ask `https://gateway.x-plane.com/apiv1/airport/VOBL` for `recommendedSceneryId`, then
`/apiv1/scenery/<id>`; its `masterZipBlob` is a base64 zip holding `VOBL.dat` (apt.dat 1200 text). Write what is
used to `data/xplane-vobl.json` in local metres, with the scenery id, author and date in it. Rows that matter:

- `1300 lat lon heading kind classes name`, followed by `1301 size-letter operation airlines…`: stands.
- `1201` nodes, `1202` edges with name and width letter, `1204` runway zones: the taxi network.
- `1206` ground-vehicle edges, `1400` vehicle parking, `1401` vehicle destinations.
- `100` runways, `110` pavement outlines, `120` painted lines, `14` the tower.

Use, in this order, each a step that can be checked alone:

1. **Names and headings.** Give each unnamed OpenStreetMap stand the name of the X-Plane stand it lies nearest
   along the same apron line, and take the heading from X-Plane wherever the two differ by more than 10°. Add the
   stands OpenStreetMap lacks. The eAIP rules in `authored/vobl-stands.json` then apply to all 176, not to 124.
2. **Which point is the nose wheel.** Don't settle it from imagery (rule: no Google). Settle it from what the map
   already has: on a contact stand the jet bridge's end (`jetBridges`, 42 of them) must meet door L1 of the
   aircraft the stand is sized for. Whichever source puts an A320 or 737 with its door at the bridge is right; write
   the finding here and apply one offset rule to the remote stands.
3. **Size letter.** A stand takes no aircraft above its letter (ICAO code by wingspan: C under 36 m, D under 52 m,
   E under 65 m, F under 80 m). Use it where the model chooses a stand for an aircraft whose position hasn't shown
   it yet, with the airline list as a tie-break only: observed positions always win.
4. **Service roads.** Route the turnaround vehicles along the `1206` edges between `1400` spots and stands instead
   of straight lines. `drive_on_left` is 1.

Leave the taxi graph on OpenStreetMap: it is six times finer and motion is tuned to it. Take only the taxiway names
ours lacks (X-Plane has 47, ours 39), by nearest edge.

**Licence:** X-Plane's airport data is GPL. Keep everything derived from it in `data/xplane-vobl.json`, read at
start like `data/airport.json`, never mixed into `authored/`, and credit "X-Plane Scenery Gateway (GPL)" in the
attribution line. What publishing a page built on it requires is the owner's to decide (§6).

It adds to the eAIP file, it does not replace it: which stand blocks which, and the docking guidance, are only in
the eAIP.

### 3.2 Lawn or earth: land cover from data

Ties in with `docs/SEAMS.md` §3.5. The bake now paints the ground, so the ground must know what it is.

- **Sentinel-2 greenness, first.** `tools/ground/sentinel.py` already reads the scenes. Add the near-infrared band
  (B08) beside red (B04) and write NDVI = (B08 − B04) / (B08 + B04) at 10 m to `public/ground/green.png`, as the
  median over the cloud-free scenes of the last 12 months, and one image each for the dry and the wet season. Above
  about 0.4 is grass or crop in leaf, under about 0.2 bare earth or pavement; tune the two numbers on the runway
  strips (mown grass) and the aprons (none).
- **ESA WorldCover 2021** (10 m; 10 trees, 20 shrub, 30 grass, 40 crop, 50 built, 60 bare, 80 water) for the class
  where OpenStreetMap has no `cover` polygon. It is from 2021, before Terminal 2's gardens: inside the airfield
  fence trust the current NDVI over it.
- Fill `cover` only where OpenStreetMap is silent; a mapped polygon wins.

### 3.3 Building heights

`osm.mjs` `height()` uses the `height` tag, else `building:levels` × 3.4 m, else a number by kind. First count how
many of the 323 buildings fall through to a guess, and how the houses outside the fence get theirs, and write the
counts here.

- **Overture Maps buildings** (ODbL): `pip install overturemaps`, then
  `overturemaps download --bbox=77.64,13.15,77.78,13.25 -f geojson --type=building`. It joins OpenStreetMap with
  Microsoft's and Google's footprints and carries `height`, `num_floors` and `roof_shape` where known. Match by
  footprint overlap; take a height only where ours is a guess. It may also bring footprints OpenStreetMap lacks in
  the villages.
- **Google Open Buildings 2.5D Temporal** (CC BY 4.0): a 4 m height raster for each year to 2023, made from
  Sentinel-2. It is licensed open data, not Google imagery, so the rule allows it. It needs an Earth Engine
  account; skip it if Overture leaves few guesses.
- Write `public/ground/heights.json` (building index → metres, with the source) and have `osm.mjs` read it, so the
  map can still be built with no network.

Then: masks again (`mask.mjs`; delete `out/mask` first, the buildings changed), `compose.py`, `seamcheck.py`.

### 3.4 Trees where they stand

Meta/WRI canopy height (CC BY 4.0, about 1 m, single trees visible). Find the tile for the airport in
`forests/v1/alsgedi_global_v6_float/tiles.geojson`, read the window, and take local maxima above 3 m at least 4 m
apart as trees: position, height, crown width from the area above half height. Write `public/ground/trees.json`.

- Its imagery is some years old (the listing does not say which year for this tile; find and note it). Trees
  planted with Terminal 2 will be missing and trees since felled will be present. Inside the fence keep today's
  placed trees wherever the canopy map shows none within 10 m; outside, the canopy map replaces the scatter.
- Keep the count near today's so the draw budget of `docs/SMOOTHNESS.md` §3.4 holds; thin by height if over.

### 3.5 Weather between the half hours

Open-Meteo, no key, CC BY 4.0, free under 10,000 calls a day for non-commercial use:

`https://api.open-meteo.com/v1/forecast?latitude=13.1986&longitude=77.7066&current=temperature_2m,precipitation,rain,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m&minutely_15=precipitation&forecast_minutely_15=4&wind_speed_unit=kn&timezone=UTC`

It is a model's estimate, not a reading at the field. The METAR stays the word on runway direction, QNH and what
the panel prints. Open-Meteo only eases what is drawn between two reports (rain starting and stopping, cloud, the
windsock) and is dropped the moment a fresh METAR disagrees. Every 15 minutes is enough. Add it to the attribution.

### 3.6 Live traffic

Keep adsb.lol first and adsb.fi second. Three small things:

1. **Count who hears the ground.** Have the server note, for each source and each hour, how many aircraft it gave
   and how many on the ground (one line an hour in the log). After two days the table in §2.1 is a fact, not a
   snapshot.
2. **airplanes.live, if they agree.** Its API is free for non-commercial use at one request a second, which would
   be a far better second source than adsb.fi if it hears the ground here; that could not be tested. It refused us
   with a note asking for an email. Writing is the owner's to do (§6). If they agree, add it to `SOURCES` with
   the same honest User-Agent, asked every 6 s, and let step 1 show whether it sees the ground.
3. **Nothing else.** OpenSky adds only airborne aircraft we already have. ADS-B Exchange is paid ($10 a month for
   10,000 requests, no better than now). No free source gives stands or gates continuously; the airport feed stays
   off.

## 4. Licences and the attribution line

| Source | Licence | What it asks |
|---|---|---|
| X-Plane Gateway | GPL | Credit; derived data shared alike if published (owner's decision, §6) |
| Overture Maps | ODbL (buildings) | Credit "Overture Maps Foundation"; share-alike on the data |
| Google Open Buildings 2.5D | CC BY 4.0 | Credit |
| Meta/WRI canopy height | CC BY 4.0 | Credit |
| ESA WorldCover | CC BY 4.0 | Credit "ESA WorldCover 2021" |
| Open-Meteo | CC BY 4.0, non-commercial free tier | Credit and link |
| airplanes.live | Non-commercial, by their leave | Credit |

Add each to the page's attribution line when its data first reaches the page, not before.

## 5. Checks

- `npm test` prints `ok`; `node tools/replay.mjs` no worse than `out/replay-baseline.txt`.
- §3.1: every stand in `authored/vobl-stands.json` has a point; no stand named `#…` is left; a screenshot of three
  contact stands at Terminal 1 and three at Terminal 2 with an A320 parked shows the bridge at door L1.
- §3.2 to §3.4: bake, masks, `compose.py`; `python3 tools/bake/seamcheck.py` exits 0; before-and-after pictures of
  the Terminal 1 forecourt, a village and the 09L threshold in `docs/reference/`.
- `docs/SMOOTHNESS.md` §4 after trees and buildings change: draw calls and triangles at the opening view no higher
  than its §6.
- The map still builds with the network off, from the files in `public/ground/` and `data/`.
- Every new fetch sends the project's User-Agent and is cached on disk; none runs on each page load.

## 6. Decisions for the owner

Also decided on 3 Dec 2026: the richer bake of `docs/SEAMS.md` §3.5 goes ahead (no model calls), and repainting by
object (`docs/SEAMS.md` §3.3) is on hold. So nothing in this brief may call the image model.

1. **Write to airplanes.live** (contact@airplanes.live) with the project's address or a description, that it is a
   personal, non-commercial model of one airport, and the rate wanted (one request every 6 s, 40 nm round VOBL).
2. **GPL data in the project** (§3.1): **agreed by the owner, 3 Dec 2026.** Use it, kept apart in
   `data/xplane-vobl.json` and credited as §3.1 says. Raise share-alike again when the page is to be published.
3. **A receiver** near the field would lift the ground cadence to once a second and unlock feeder access on
   adsb.lol and adsb.fi, but only with line of sight to the aprons. Not needed for anything above.
4. **Earth Engine account** for Google's height raster, only if §3.3 leaves many guessed heights.

## 7. Results

(Claude Code: fill in what was done, the counts asked for in §3.3 and §3.4, the finding of §3.1 step 2, and what
was left.)

### §3.1, 3 Dec 2026: done

`node tools/data/xplane.mjs` reads the Gateway (scenery 109212, Orion1918, approved 13 Dec 2025) into
`data/xplane-vobl.json`; the Gateway's answer is kept beside it and not asked for again. `src/xplane.mjs` lays it
over the map when the server starts (and in `tools/harness/serve.mjs`; `XPLANE=1 node tools/replay.mjs` for the
replay). Nothing from it is in `authored/` or `public/`.

| | Before | After |
|---|---|---|
| Stands | 169, 41 unnamed | 181: OpenStreetMap's 169 and 12 added (39 to 43, 52W to 54W, V48, V68 to V70) |
| Unnamed | 41 | 1 (`#105`, see below) |
| eAIP stands with a point | 124 of 176 | 176 of 176 |
| Taxiway names | 39 | 47 (A2, A10, A11, B3, B6, L1, L3, P1; 149 graph edges named) |

1. **Names and headings.** 40 unnamed stands took the name of the nearest unclaimed X-Plane stand (2 to 24 m away,
   each name used once: 69A to 86A, 506, V36 to V63 less V48). 26 stands took X-Plane's heading (more than 10° off).
   A stand whose heading is not the way its link arrives is entered through a point 30 m behind it on its axis, so
   aircraft roll in along the heading and do not pivot at the end.
2. **Which point is the nose wheel: X-Plane's.** With an A320 on the stand point, door L1 lies 6.1 m from the jet
   bridge's resting end at the median with X-Plane's point (1.2 m along the aircraft's axis), 20.7 m with ours
   (17 bridges whose stand both sources name). So every paired stand, contact or remote, takes X-Plane's point (164
   moved). After the merge all 42 bridges have a stand within 45 m of their end; door L1 of an A320 is 7.7 m from
   the resting end at the median, and within the bridge's reach on all. `calibrateStands` still runs after and
   moves a stand to where aircraft are seen to stop.
3. **Size letter.** `World.tooSmall` goes by the letter where there is one (no wingspan at or over 36 m on C, 52 on
   D, 65 on E, 80 on F; 24 on B), and only when choosing a stand for an aircraft not yet seen on one. Among the
   candidate stands, those listing the aircraft's airline are preferred when any do.
4. **Service roads.** `public/service.js`: each turnaround vehicle comes from one of the six waiting places nearest
   by road, along the `1206` edges on the left of the road, then straight to its place by the aircraft, at 8 m/s
   over at most the last 320 m. 180 of 181 stands are served (median way 97 m). The straight-line arrival is kept
   where the map has no service roads.

Checks: `npm test` ok (with a test of the merge). Replay with the layout against without: ground accel p99 1.86
(1.92), yaw p99 12.2 (12.5), lateral p99 1.09 (1.15), speed steps 43 (49), pivots 36 (36), backwards frames 226
(362), air figures the same, overlap 0 s. Pictures: `docs/reference/data-stands-t1.png` (an A321 on stand 7, bridge
at the forward door), `data-stands-t2.png` (a 737 on V60), `data-service-roads.png` (baggage train and fuel truck on
the road to stand 506). The 103 tiles round the stands were baked again (stand numbers and lead-in lines at the new
points; the old tiles are in `out/data/bake-before-xplane/`) and composed; `seamcheck.py` passes (2.0 between
blocks, 1.9 inside).

Left, or different from the brief:
- `#105` stays unnamed: a lone parking position 440 m beyond the 09L threshold that neither X-Plane nor the eAIP
  lists. No name was made up for it; the model already never guesses an aircraft onto a `#` stand.
- The check asks for three A320s on contact stands at each terminal. The recording put one aircraft on a contact
  stand at each when looked at (pictures above); the rest is the measurement over all 42 bridges.
- A vehicle's last stretch from the road to its place is a straight line and can cross under the nose.
- Stands 44, 46, 48 and 50 (OpenStreetMap's only) are kept as they were.
- The page's credit line gains "Stands and service roads X-Plane Scenery Gateway (GPL)" when the layout is in the map.
- Learned gate-to-stand pairs and stand fixes in `data/` keyed by the old made-up names (`#82` …) no longer apply.

### §3.3: counted only, 3 Dec 2026

OpenStreetMap's box today has 322 buildings: 1 with a `height` tag, 6 with `building:levels`, and **315 whose height
is a guess by kind** (246 plain `building=yes` at 7 m, 17 industrial, 12 roofs, 11 under construction, 7 offices,
6 warehouses, 5 greenhouses, the 4 terminals, and a few others). The 25,526 village houses outside the fence are all
guesses too: `tools/ground/plots.py` gives each 3.2 to 3.8 m or 6.4 to 7.0 m at random.

(What came of it is under "§3.3, 3 Dec 2026: Overture read" below.)

### §3.2, 3 Dec 2026: done

`rasterio` 1.4.3 was installed for the Mac's `python3` (3.9).

- **`python3 tools/ground/green.py`** (new; a separate tool, not inside `sentinel.py`, which reads one scene's
  colours): asks Element 84's open catalogue for the last 12 months' Sentinel-2 scenes of tile 43PGQ under 10 % cloud
  (26), takes the two clearest of each month (14, from 7 months: none from May to September, the monsoon), reads
  B04, B08 and the scene classification for the map's window only, and writes NDVI at 10 m as the median over the
  year (`public/ground/green.png`), the dry months (`green-dry.png`, 10 scenes) and the wet (`green-wet.png`, 4,
  October and November). It also writes ESA WorldCover 2021's class (`worldcover.png`). The bands are kept in
  `out/ground/` and not fetched again. Reflectance carries an offset of 1,000 in these files; without taking it off
  NDVI reads a third too low.
- **The two numbers, tuned as asked:**

  | Surface | NDVI, year (10th / median / 90th) | Dry | Wet |
  |---|---|---|---|
  | Aprons | 0.00 / 0.00 / 0.04 | 0.00 | 0.00 |
  | Runway pavement | 0.03 / 0.05 / 0.07 | 0.05 | 0.07 |
  | Runway strips (mown grass) | 0.13 / 0.32 / 0.48 | 0.29 | 0.48 |
  | OpenStreetMap grass | 0.13 / 0.29 / 0.49 | 0.27 | 0.39 |
  | OpenStreetMap wood | 0.42 / 0.60 / 0.78 | 0.55 | 0.69 |

  Grass here reads 0.3, not 0.4: `GRASS_NDVI = 0.3` in `plots.py`. Pavement and bare ground are under 0.1.
- **`tools/ground/plots.py`:** inside the fence a 30 m zone is grass where OpenStreetMap maps grass (the mapped
  polygon wins) or where its NDVI over the year reaches 0.3; grass zones are painted as mapped grass is
  (`basemap.js`). 49 % of the zones inside the fence are grass (28 % of that ground by NDVI alone). Outside the
  fence, where OpenStreetMap maps no cover, a farm plot that WorldCover calls water or trees is painted as that
  (WorldCover over the map: crop 52 %, built 15 %, grass 9 %, shrub 9 %, trees 7 %, bare 7 %, water 1 %). Plots,
  zones and the 25,526 houses are where they were (checked equal), so the paintings of houses still fit.
- **Tiles:** all 1,456 baked again (the old bake is in `out/data/bake-before-green/`), composed, no model calls.
  `seamcheck.py` exits 0: 2.1 between blocks, 2.1 inside, 15 % over 6. `npm test` ok.
- Pictures: `docs/reference/data-green-t1-before-after.jpg` (the forecourt's lawns are back, from data),
  `data-green-village-before-after.jpg`, `data-green-09L-before-after.jpg`, `data-green-opening-after.png`.
- The page's ground credit gains "ESA WorldCover 2021".

For the owner to look at: **the airfield now reads green, not red earth, from the opening view**, in 30 m blocks
with mapped grass's mowing stripes. Two things set how much: `GRASS_NDVI`, and the rule that a mapped grass polygon
wins (those polygons read 0.29 at the median, so about half of them are under the line and would be earth by NDVI).
To change either: edit `plots.py`, run it, bake, `compose.py`.

Left: the dry and wet pictures are written but not used (the map shows one season); WorldCover's other classes
(shrub, grass, bare, built) change nothing; outside the fence the plots keep the dry-season scene's colours.

### §3.3, 3 Dec 2026: Overture read; it adds no heights

`overturemaps` 0.18.0 was installed and the box downloaded (release 2026-11-18.0; 38,931 buildings: 31,949 from
Google Open Buildings, 4,032 from Microsoft, 2,950 from OpenStreetMap; kept in `out/overture/`). Of them 80 carry a
height and 491 a number of floors, nearly all OpenStreetMap's own. Matched by footprint to the map's 323 buildings:
308 match, and **6 of those carry a height or floors, every one from OpenStreetMap's tags, which `osm.mjs` already
reads**. So Overture takes no building off the list of 315 guesses, `public/ground/heights.json` was not written,
and no building changed (no masks or repainting needed for this).

What is left for heights is Google Open Buildings 2.5D, which needs an Earth Engine account (§6.4, the owner's).
Overture does have 17,975 footprints outside the fence within the ground's extent, against the 25,526 houses
`plots.py` places by the scene's brightness. Using them was not done: the houses in the tiles are the image
model's paintings of the placed ones, and with no model calls every replaced house would show the plain bake's.

### §3.4, 3 Dec 2026: done

- **`python3 tools/ground/trees.py`** (new) reads Meta and WRI's canopy height (tiles 123303312 and 123303310, 1.2 m)
  for the ground within 1,500 m of the airport's box (9.6 by 6.1 km), kept in `out/canopy/`. Peaks of 3 m and over,
  at least 4 m apart: 34,754 trees; the tallest 26,000 are written to `public/ground/trees.json` with height and
  crown radius. Canopy over 3 m covers 4.6 % of that ground.
- **The picture's year:** the set's date layer reads `20` at the airport's middle, which is taken to mean 2020 (not
  confirmed against the set's documentation). So Terminal 2's garden, opened later, is not in it.
- **`public/props.js`:** outside the fence the mapped trees replace the scatter; inside it the placed trees stay
  where no mapped tree is within 10 m. No tree is drawn above 22 m (the map reads up to 51 m, on masts and roof
  edges), none on a building or road, and 24,500 in all.

  | | Before | After |
  |---|---|---|
  | Trees | 24,411 placed by rule | 24,500: 5,441 placed ones kept inside the fence, 19,059 from the canopy map |
  | Inside the fence | 5,681 | 5,884 |

- **No model calls, so the trees in the tiles are now the bake's own**, not the image model's paintings: the
  mask (`mask.mjs`) leaves trees out, and `compose.py` takes whatever is not in the mask from the bake. A painted
  tree that overlapped a roof can still show on that roof's edge.
- Baked, masked and composed with §3.5 of `docs/SEAMS.md` in one run; `seamcheck.py` exits 0 (see there).
- Speed (`docs/SMOOTHNESS.md` §4): at the opening view 75 draw calls and 0.79 M triangles (74 and 0.78 M in its §6;
  trees are not drawn that far out, the difference is the aircraft in view); the apron at 4 px/m 46 calls. `perf.mjs
  --real` was not run again.
- The page credits "Trees: canopy height Meta and WRI".

### §3.5, 3 Dec 2026: done

`feeds.nowcast()` asks Open-Meteo every 15 minutes (kept in `data/nowcast.json`, with the project's User-Agent) and
the server sends it as `nowcast`. `weatherFrom()` on the page uses it only while it is newer than the METAR (than
when that report's text first came): rain by how much fell in the last quarter hour (from 0.1, 1 and 4 mm), cloud
cover, and the wind the cloud shadows and rain drift by. The panel, the runway direction and QNH stay the METAR's.
Open-Meteo is credited on the page from the first estimate that reaches it. One answer on 3 Dec: wind 083° at 9.9 kt,
gusts 20, cloud 13 %, no rain.

Not checked: `server.mjs` was not run (it would call the live feeds), so the job's timing and the credit line were
not seen working; `feeds.nowcast()` and `weatherFrom()` were run by hand. There is no windsock on the map to turn.

### §3.6, 3 Dec 2026: step 1 done

The server logs one line an hour (UTC) for each source: its answers, the aircraft and the aircraft on the ground in
them on average, and the most in one answer (`heard in 2026-12-03T09Z: adsbLol …; adsbFi …`). Not seen running, for
the same reason. Step 2 waits on the owner's email to airplanes.live.

### Terminal 2 and the service yard, 12 Dec 2026

Map version 3 keeps the OpenStreetMap identifier, name, access and use of each parking area.
Way 840025691 is Ground Vehicle Parking. Other restricted lots can still hold passenger cars.
Keep the source order because each lot's index seeds its cars and bay markings.

The airport perimeter, cargo village and short Terminal 2 wall follow OpenStreetMap ways
252746837, 251882750 and 1389717032. The longer planted strip by the terminal is illustrative.
`public/shared/layout.js` leaves openings for mapped roads, service routes and rail. The 3D
walls, landscaping and spare equipment in `public/boundaries.js` appear over either map.
They do not enter the routing graph. The yard markings and the mown verge are design choices.

Between Terminal 2 and taxiway G, `public/infield.js` uses the annual vegetation index in
`public/ground/green.png` at 10 m intervals to vary the soil and grass colours. Finer texture
comes from a fixed seed. The layer is drawn before the pavement. The vector map can fall back
to the regular infield colours if the vegetation data is missing.

For a release, use a version 3 map in `data/airport.json` and rebuild the Worker map. Changes
to the yard surface or infield require fresh plain and styled tiles including the coarser levels.
The regular bake skips files already on disk. Keep a backup and use a clean bake for a full
rebuild. Check `node test/layout.mjs` and `python3 tools/bake/seamcheck.py` before publishing.
