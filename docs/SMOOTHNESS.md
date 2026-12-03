# Smoothness: make Tiny BLR feel as fluid as Tiny SFO

A brief for Claude Code, written 3 Dec 2026 from a review of the code as it stood then (53 commits, plus the
uncommitted separation work). It adds one phase to `HANDOFF.md`; that file's rules (§8) and checks (§7) still hold.

Aircraft movement is not the problem: `node tools/replay.mjs` is within a few percent of the baseline. The problem is
how the page draws. Panning and zooming stutter because the whole map is repainted on the main thread, the page draws
every display frame whether or not anything changed, and the 3D layer draws far more than is on screen.

## 0. Measure first, on the Mac

Everything below was measured in a software-rendered headless browser on a slow two-core machine. It shows where the
time goes. It does not show how fast the Mac is. Before changing anything:

1. `node tools/harness/serve.mjs`, then `node tools/harness/perf.mjs --real`. That opens a visible Chrome with the GPU
   on and runs a fixed session (idle, pan, zoom in, idle close, pan close, zoom out). Keep its output as the baseline.
2. Open `http://localhost:8899/?fps=1` yourself and pan and zoom by hand. Note what stutters.
3. Record a trace in Chrome's Performance panel of one zoom from the opening view to the apron. Check whether the long
   frames are `paintBase` (expected) or something else.

If the real numbers disagree with §1, trust the real numbers and reorder §3.

## 1. What was measured

One 30-second session at 1440×900, device pixel ratio 2 (`node tools/harness/perf.mjs`, software rendering):

| | Figure |
|---|---|
| Main-thread time in `frame()` | 12.7 s |
| of which `paintBase()` | 8.8 s in 15 calls, about 590 ms each |
| of which `drawTiles()` | 6.0 s |
| of which `drawBase()` (vector map under the tiles) | 2.8 s |
| of which `models.update()` | 3.6 s in 306 calls |
| Worst frames while zooming | 0.7 to 1.4 s |
| Frames drawn | every display frame; weather, names and labels redrawn each time |
| 3D redraws with the view still | about 16 a second, at every zoom |
| 3D draw calls, triangles: opening view | 698 calls, 5.0 million |
| 3D draw calls, triangles: 1 px/m | 102 calls, 1.5 million |
| 3D draw calls, triangles: 4 px/m | 49 calls, 1.2 million |
| Tile pictures asked for | 148, never released (about 4 MB each once decoded) |
| `/api/live` | 68 KB every 2.5 s, not compressed |

Where the 3D triangles come from, per redraw, at every zoom:
- 612,624: the 25,526 village houses, one `InstancedMesh` (`models.js`, `houses`). It cannot be culled, so all of them
  are drawn even when none is in view. Over the tiles they are depth-only, but they are still drawn.
- 179,676: the buildings, one mesh, likewise.
- The rest at the opening view is trees, in several hundred patches.

## 2. What Tiny SFO does

Read from the scripts its page loads on 30 Nov and 3 Dec 2026, to learn the techniques. Do not copy its code.

- **Draws on demand.** A frame is requested only when something is marked changed. With the view still, live layers
  are redrawn 20 times a second zoomed out and 30 zoomed in. Nothing is drawn while the tab is hidden.
- **Keeps the map picture and moves it.** The base is drawn larger than the window (15 % each side) and moved with a
  CSS transform while dragging; it is drawn again only when needed.
- **Decodes tile pictures off the main thread** (`createImageBitmap`, and a worker), and lets go of pictures that have
  left the view once a memory cap is reached (400 MB on a laptop, less on a phone).
- **One draw call per model**, pictures of the models in place of meshes when zoomed far out, and no more than a few
  milliseconds of model building in any frame.
- **Small live data.** `/api/live` is about 9 KB every 2 s, compressed; what rarely changes is fetched separately, by
  a hash, and cached.
- **The same gestures as ours.** Wheel zoom is direct (`exp(-deltaY × 0.0015)`; ours 0.0018), with no inertia. Its
  smoothness is frame cost, not gesture design. Do not add easing to hide slow frames.

## 3. The changes, in order

Do them one at a time, and run §4 after each.

### 3.1 No full-map repaint in the path of a gesture

Today `placeBase()` calls `paintBase()` 140 ms after the view stops, and during a gesture whenever the view leaves the
kept picture or zooms past 1.7×. `paintBase()` paints the vector map over the whole oversized canvas (4608×2880 device
pixels here) and then every tile on top.

Recommended: **draw the tiles in the WebGL layer**, as textured quads on the ground.
- A tile `(i, j)` at level `z` covers `tileM[0] × 2^z` metres across the view and `tileM[1] × 2^z` up it. Because the
  view adds height and ground distance equally, a flat quad that size on the ground, along `view.r` and `view.u`, shows
  the tile exactly as baked when `view.up` equals the manifest's `up`. (When the view is turned, keep today's fallback
  to the vector map.)
- Draw them first, without writing depth; the depth-only buildings, trees and houses then hide aircraft as now.
- Pick the level as `drawTiles()` does now. Keep the coarser level drawn under a finer one until the finer has loaded,
  so nothing is ever blank and zoom stays sharp continuously.
- Night: tint the quads in the material. The lights and signs that `paintBase()` lays over the tiles can stay on a 2D
  canvas, drawn only when they change.
- The fade at the edge of the restyled area (`feathered()`): bake it into those tiles in `tools/bake`, not per page
  load.
- Where tiles cover the view, do not paint the vector map under them at all.

An acceptable alternative, if it measures as well: one `<img decoding="async">` per tile in a CSS-transformed
container, which leaves panning and zooming to the browser's compositor. Choose by measurement.

**Done when:** `paintBase` (or its successor) is not called during a pan or a zoom over the tiles, and no frame in
`perf.mjs --real` is longer than 50 ms once the tiles in view have loaded.

### 3.2 Tile pictures: off the main thread, with a memory cap

- Load with `fetch` + `createImageBitmap` (or `img.decode()` before first use), never by drawing an undecoded `Image`.
- Keep at most about 400 MB of decoded tiles on a laptop (scale with the window's pixels); let the longest unseen go
  first, and close their bitmaps or dispose their textures.
- Ask for tiles nearest the middle of the view first; cancel requests for tiles that have left it.
- `server.mjs` sends `Cache-Control: no-store` for everything. Tiles and other static files should be cacheable
  (a version in the URL or an ETag); keep `no-store` for `/api/*`.

**Done when:** memory holds steady after five minutes of panning and zooming everywhere, and a reload shows the map
from cache.

### 3.3 Draw on demand

- Replace the unconditional `requestAnimationFrame(frame)` with a request made only when something changed: the view,
  an aircraft's drawn pose (to a fraction of a pixel, as the 3D layer's key already works out), a lamp's flash, the
  weather step, the selection or hover.
- With the view still, cap live redraws at 30 a second zoomed in and 20 zoomed out. While the view moves, keep the
  display's rate.
- Redraw the 2D `live` canvas (weather, names, labels, route, smoke) only when its own content changed. The names of
  the terminals do not change from frame to frame.
- Stop drawing and polling while `document.hidden`; on return, poll at once and carry on.
- `separate()` and the movers can still step every drawn frame; they are cheap.

**Done when:** with the view still and no aircraft moving on screen, the page draws at most a few frames a second, and
Chrome's task manager shows the tab's CPU near idle.

### 3.4 The 3D layer draws what is in view

Budget (from `HANDOFF.md` §7.3): under 150 draw calls with 60 aircraft and the whole airfield in view.
- Houses and trees: group by ground cell (trees already are) so that cells out of view are culled, and merge cells
  where there are too many calls. Zoomed out below about 0.5 px/m, where the tiles already show them, do not draw the
  depth-only props at all: nothing that small can pass visibly behind a tree.
- Buildings: split the one mesh by tile or block so that it culls.
- Aircraft zoomed far out: pictures of the models (as `HANDOFF.md` Phase 1 asked) or simply the models without their
  small parts.
- Clouds and road traffic force a redraw 16 times a second. Keep that, but make each redraw cheap: with the view still
  and no aircraft moving, only they change.
- At device pixel ratio 2, measure with antialiasing off, and with the shadow buffer at half size; keep whichever
  looks the same and costs less.

**Done when:** `tiny.models.stats()` reports under 150 calls and under 1 million triangles at the opening view, and
under 60 calls at 4 px/m.

### 3.5 Smaller live data

- Compress `/api/*` responses (gzip or brotli from Node's `zlib`; 68 KB becomes about 20 KB).
- Send each aircraft's line only when it changed (a version per line), or only the part of it ahead of what the page
  has. Parked aircraft, stands and anything else that rarely changes go in a part fetched by hash.
- Parse and merge without stalling a frame; if a poll's handling ever shows in a trace, move it to a worker.

**Done when:** a typical poll is under 15 KB on the wire and its handling is under 2 ms in a trace.

### 3.6 After the above, if wanted

- Draw aircraft closer to now. The page draws 12 s behind (`DELAY_MS`); Tiny SFO draws 5 s behind, but SFO's ground
  reports are dense. Try 8 s and check `tools/replay.mjs` does not get worse.
- Preload: while idle, fetch the tiles one level closer around the middle of the view.

## 4. Checks after every change

- `npm test` prints `ok`.
- `node tools/replay.mjs`: within 10 % of the table in `HANDOFF.md` §7.2 (drawing changes should not move it at all).
- The five views in `HANDOFF.md` §7.1 look the same as before the change. Compare the screenshots side by side.
- `node tools/harness/perf.mjs --real` on the Mac. Targets, at the Mac's own window size and pixel ratio:
  - panning and zooming over loaded tiles: 60 frames a second, no frame over 50 ms;
  - `paintBase` calls during the session: none over the tiles;
  - the 3D budget in §3.4;
  - decoded tile memory under 400 MB.
- Write the before and after figures at the end of this file, with the date.

## 5. Things to leave alone

- What the page has drawn of an aircraft's line is never changed (`src/world.mjs`, `splice`).
- The gestures: direct zoom and pan, no inertia or easing added.
- The look: this phase changes how the picture is drawn, not what it shows.
- `local/earth/` stays local: not served, not committed, not an input to the published tiles (`HANDOFF.md` §8).

## 6. Results

(Add the baseline from §0 here, then the figures after each change.)

### Baseline, 3 Dec 2026 (MacBook Pro M5 Pro, 120 Hz display; Playwright's Chrome, GPU on)

`node tools/harness/perf.mjs --real` at 1440×900, device pixel ratio 2. "JS" is the time inside the page's frame
callback, so it leaves out the GPU's own work.

| Phase | Frames/s | JS p50 | JS p99 | Worst frame | Frames over 50 ms |
|---|---|---|---|---|---|
| idle wide | 94 | 3.5 ms | 74 ms | 393 ms | 8 |
| pan wide | 104 | 2.6 ms | 37 ms | 118 ms | 3 |
| zoom in | 110 | 2.4 ms | 8.7 ms | 184 ms | 2 |
| idle close | 117 | 2.5 ms | 4.2 ms | 81 ms | 2 |
| pan close | 116 | 2.6 ms | 15 ms | 80 ms | 1 |
| zoom out | 95 | 2.7 ms | 63 ms | 255 ms | 7 |

- `paintBase`: 45 calls, 3.0 s in all (about 68 ms each); `drawTiles` 2.0 s of it, `drawBase` 0.9 s.
- `models.update`: 7.0 s over 3,099 frames (2.3 ms a frame), of which 3.2 s is three.js `updateMatrixWorld`.
- Every display frame is drawn (3,099 in 29 s); weather and names redrawn on each.
- Tile pictures asked for: 283, none released.
- One wheel zoom from the opening view to the apron, traced: 11 main-thread tasks over 50 ms (55 to 236 ms). All but
  the first are `paintBase`, and most of that is `drawTiles` waiting on `Decode Image` (45 to 190 ms a frame): the
  tile pictures are decoded on the main thread at the moment they are first drawn. This agrees with §1, so the order
  of §3 stands.
- `npm test` ok; `node tools/replay.mjs` equal to the table in `HANDOFF.md` §7.2.
- §0 step 2 (panning by hand) was not done: it needs a person.

### After §3.1, 3 Dec 2026 (same machine and session)

What changed: the tiles are drawn by `public/tiles.js` as textured rectangles in a WebGL canvas of their own
(`#tiles`), under a 2D canvas (`#over`) that holds only the taxiway signs and the night's lamps. The pictures are
fetched and decoded off the main thread (`fetch` + `createImageBitmap`); a coarser tile shows until the finer one is
in. The night's tint and the fade at the edge of the restyled area are done in the tile shader (not baked into the
tiles: no page-load work is left to save). The painted map is only needed beyond the tiles' edge, mostly under the
clouds; with tiles on it is painted once, the whole area in one 4096-pixel picture, and moved after that.

| Phase | Frames/s | JS p50 | JS p99 | Worst frame | Frames over 50 ms |
|---|---|---|---|---|---|
| idle wide | 120 | 2.5 ms | 4.5 ms | 8 ms | 0 |
| pan wide | 120 | 2.8 ms | 4.1 ms | 6 ms | 0 |
| zoom in | 120 | 2.5 ms | 4.2 ms | 8 ms | 0 |
| idle close | 118 | 3.1 ms | 5.3 ms | 6 ms | 0 |
| pan close | 113 | 4.7 ms | 5.5 ms | 7 ms | 0 |
| zoom out | 119 | 0.7 ms | 5.4 ms | 7 ms | 0 |

- Measured again on mains power with the painted map as one picture: 120 frames a second in every phase, worst
  frame 16 ms. (On battery at 12 % the laptop held every page, a blank one too, to 30 frames a second.)
- `drawBase` during the session: 0 calls (45 before). `paintBase`: 30 calls, now only the signs and lamps.
- The wheel zoom to the apron, traced: 1 task over 50 ms (11 before), and it is `models.update` at the opening view
  (69 ms, §3.4), not the map.
- Decoded tiles: 309 on the GPU, about 1,236 MB, none released yet (§3.2).
- `npm test` ok; `node tools/replay.mjs` identical to the baseline; the five views compared side by side with the
  baseline: no difference but the road traffic and clock.
- Different from before: beyond the tiles' edge the painted map is less sharp when zoomed in (seen only with
  `?clouds=0` or at the clouds' edge), and at night it is darkened once, not twice.
- `tools/harness/perf.mjs` takes `--port`; `tools/harness/shot.mjs` waits up to 60 s for the page (software rendering
  is slow at the opening view).

### After §3.2, 3 Dec 2026

What changed (`public/tiles.js`, `server.mjs`, `tools/harness/serve.mjs`): at most 6 tile pictures are fetched at
once, those nearest the middle of the view first; a fetch for a tile that has left the view is cancelled. Decoded
tiles are capped at 400 MB for a 1728×1117 window at 2× (in proportion for a smaller one, never under 128 MB); beyond
that the tiles longest out of view leave the GPU. Tiles are asked for with `?v=` the manifest's date and served
`immutable`; other static files carry an ETag and are revalidated (`no-cache`); `/api/*` stays `no-store`.

- Five minutes of gliding to a random place and zoom every 1.5 s (1440×900 at 2×): 67 tiles, 268 MB, at every
  30-second reading (1,236 MB and growing before).
- Reload, and opening the page again: 32 of 32 tile pictures from the browser's cache.
- `perf.mjs --real`: 120 frames a second in every phase; worst frame 15 ms; none over 50 ms after loading.
- `npm test` ok; replay identical; the five views unchanged.

### After §3.3, 3 Dec 2026

What changed (`public/app.js`, `public/weather.js`): a frame is asked for only while the view moves (for 200 ms
after its last change), at the display's rate. With the view still the model is stepped 30 times a second zoomed in
(from 1 px/m) and 20 zoomed out; the live 2D canvas is drawn again only when what it shows changed (the view, a
label or route moving a quarter pixel, the weather's step, a flash, smoke, the server's word), and the 3D layer by
its own key as before. Polling stops while the tab is hidden and starts at once on return, in one chain only.

| View still | Steps/s | 3D redraws/s | Main thread |
|---|---|---|---|
| opening view | 18 | 18 | 70 ms/s |
| apron, 4 px/m | 27 | 27 | 68 ms/s |
| apron, 1 px/m | 26 | 26 | 81 ms/s |

- Before, every display frame was drawn: 120 a second, 300 to 400 ms of main thread a second.
- The 3D layer still redraws on every step: road traffic moves 30 times a second from 0.3 px/m, and in the recording
  aircraft are moving at the opening view. Each redraw is made cheaper in §3.4.
- `perf.mjs --real`: gestures 105 to 110 frames a second (each phase ends with 0.7 s still, which now lowers its
  average); worst frame 15 ms; none over 50 ms after loading. `drawWeather` and `drawNames` ran in 1,501 of 1,985
  frames (every frame before).
- `npm test` ok; replay identical; the five views unchanged.

### After §3.4, 3 Dec 2026

What changed (`public/models.js`, `public/tiles.js`, `public/app.js`):
- Trees, houses and lamp posts are made once the page knows where the tiles reach, in instanced meshes per patch of
  ground (trees 500 m, houses and posts 1 km), those the tiles show apart from the rest. Patches out of view are
  culled; the 25,526 houses were one mesh that never was.
- Over the tiles, whatever the tiles show is depth-only (as before), and below 0.5 px/m is not drawn at all. The 3D
  layer is told "tiles are on", no longer "the tiles cover this whole view".
- The scenes' matrices are worked out when something is added, not on each of a frame's three renders (three.js
  `updateMatrixWorld` was 3.2 s of the baseline's 7.0 s in `models.update`).

| | Before | After | Target |
|---|---|---|---|
| Opening view | 698 calls, 4.85 M triangles | 74 calls, 0.78 M | under 150, under 1 M |
| Apron, 4 px/m | 48 calls, 1.17 M triangles | 48 calls, 0.54 M | under 60 calls |
| Apron, 1 px/m | 101 calls, 1.46 M triangles | 105 calls, 0.85 M | |
| View still, main thread: opening / 4 px/m / 1 px/m | 70 / 68 / 81 ms/s | 30 / 62 / 70 ms/s | |
| `models.update` over the `perf.mjs` session | 7.0 s | 3.8 s | |

- The wheel zoom to the apron, traced: the 69 ms `models.update` task at the opening view is gone. One task of 56 ms
  is left, at the first wheel event, with no page function sampled inside it.
- `npm test` ok; replay identical; the five views unchanged.
- **The opening view looks different, and the owner should decide whether to keep it.** Before, the opening view was
  not wholly covered by tiles, so the 3D layer painted every building, tree and house over them (crisper, darker
  roofs); a view wholly on the tiles showed the tiles alone. Now every view over the tiles shows the tiles alone, as
  §3.4 asks and as its triangle target needs. Painting the buildings (not the trees) far out again would cost one
  call and no more triangles. Beyond the tiles' edge the trees and lamp posts are also left out below 0.5 px/m.
- Not done: the buildings are still one mesh (180 k triangles, one call, depth-only over the tiles); splitting them
  would reshuffle the lit windows at night, which are dealt out in one seeded run. Aircraft far out are unchanged.
  Antialiasing off and a half-size shadow buffer were not measured: at a steady 120 frames a second nothing here
  shows the GPU's spare time.

### After §3.5, 3 Dec 2026

What changed (`src/live.mjs`, `server.mjs`, `tools/harness/serve.mjs`, `public/app.js`, `test/sim.mjs`): the page
tells the server which lines it holds (`?have=id:mark,…`, the mark a hash of the line as sent), and the server leaves
those out; JSON replies are gzipped.

| `/api/live`, 12 aircraft and 9 parked | Before | After |
|---|---|---|
| First poll, on the wire | 67.9 KB | 20.6 KB |
| Later polls, on the wire | 67.9 KB | 2.4 KB |
| Reading a later poll (`res.json()`) | | 0.4 ms |

- Not done: parked aircraft and stands in a part fetched by hash (they are 1.9 KB of a poll before compression), and
  a worker (nothing to move there at 0.4 ms).
- `npm test` ok (with a check that a held line is left out and a changed one sent); replay identical; five views
  unchanged; `perf.mjs --real` as after §3.4.
- `server.mjs` itself was not run (it would call the live feeds): its cache headers, gzip and `?have=` were checked
  through `tools/harness/serve.mjs`, which shares `src/live.mjs` but has its own copy of the static-file lines.

### The session before and after, 3 Dec 2026 (`perf.mjs --real`, 1440×900 at 2×, M5 Pro)

| | Baseline | After §3.1 to §3.5 |
|---|---|---|
| Frames over 50 ms after loading | 23 | 0 |
| Worst frame after loading | 393 ms | 12 ms |
| Frames a second in a gesture | 95 to 116 | 120 (105 to 110 averaged with each phase's still tail) |
| Frames drawn in the session | 3,099 | 1,986 |
| `paintBase` / `drawBase` calls | 45 / 45 | 24 (signs and lamps only) / 0 |
| Decoded tiles | 283 pictures, about 1.1 GB, growing | 67, 268 MB, steady |
| 3D at the opening view | 698 calls, 4.85 M triangles | 74 calls, 0.78 M |
| Typical poll on the wire | 68 KB | 2.4 KB |
