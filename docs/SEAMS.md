# Seams: make the map one continuous picture

A brief for Claude Code, written 3 Dec 2026. The owner sees square patches all over the map: grass, earth and asphalt
change tone at straight lines, mowing stripes change width and strength, and soft bands run along some lines. This
says why, with measurements, and what to change. `HANDOFF.md`'s rules (§8) still hold.

Pictures: `docs/reference/seams-09L-restyled-vs-bake.jpg` (the runway 09L threshold as shown now, over the plain bake
of the same place), `seams-09L-trial-fix.jpg` and `seams-apron-trial-fix.jpg` (a trial of §3.1, with its faults).

## 1. Why it breaks

The plain bake (`public/tiles`) is one renderer's picture and has no breaks. Every break is put in afterwards:

1. **Each 2×2 block of tiles is repainted by the image model on its own** (`tools/bake/restyle.mjs`; a block is 256 m
   by 362 m of ground). The model decides afresh, block by block, how strong the mowing stripes are, how purple the
   asphalt is, how pink the earth is, and even what the ground is: one block's lawn is the next block's bare earth.
2. **`matchColour()` cannot undo that.** It sets each block's average colour and spread to the bake's, over the whole
   block. So a block with more grass in it gets a different correction from its neighbour, and the same asphalt comes
   out a different tint in each.
3. **The seam pass (`seams.mjs`) adds a third look.** It repaints a window over each join and fades it in as a band.
   The band is another independent painting: its edges are the soft stripes and smears now seen beside the joins. 348
   joins have been done.
4. **The colour pass (`balance.mjs`) shifts each tile by its average colour**, sloping the shift across the tile. It
   cannot move a step that lies at a line, and it leaves slopes of tone inside tiles.
5. **The blocks kept were painted in several runs with three versions of the prompt** (see
   `public/tiles-styled/meta`), and 28 tiles whose blocks were rejected show the plain bake among the restyled ones.

Measured with `python3 tools/bake/seamcheck.py` (the colour step across tile edges, 0 to 255):

| | Median step | Edges with a visible step (over 6) |
|---|---|---|
| Plain bake, any edge | 2.0 | 15 % |
| Restyled, inside one block | 2.5 | 17 % |
| Restyled, between two blocks | 6.5 | 55 % |

So the joins between blocks step three times as hard as the picture does anywhere else, after both repair passes.

## 2. The principle

One source for everything broader than a few metres. Tone, ground cover and stripes must come from the bake, which is
continuous. The image model may add only what is fine and local: outlines, roof detail, window lines, tree shapes.
Whatever the model is allowed to decide block by block will differ block by block.

## 3. What to change

### 3.1 Broad tone from the bake, fine detail from the restyle (no model calls)

For each restyled block: `out = styled + blur(plain − styled)`, the blur worked out inside the block alone (edges
held, not mixed with the neighbours), about 2 m wide (16 px at 8 px/m). Everything broader than that then equals the
bake on both sides of every join.

A trial of exactly this on the current tiles:

| | Median step between blocks | Over 6 |
|---|---|---|
| Now | 6.5 | 55 % |
| Trial, 2 m | 2.4 | 17 % |
| Trial, 4 m | 3.0 | 20 % |

It is not finished as it stands. In the trial pictures:
- faint halos round trees and along stripe edges, where the model moved an edge a little;
- where the model had turned the bake's earth into lawn (landside, by Terminal 1) the lawn goes back to earth, and a
  dark smudge is left where it had painted over something green.

So do it by surface, not blindly (§3.2), and start from tiles without the seam and colour passes (§3.4).

### 3.2 The model paints objects; the bake paints ground

- Render a mask with the bake: what is a building, a car park, a tree, and what is ground (runway, taxiway, apron,
  mown strip, earth, road). Buildings and trees are models in the 3D layer, so a mask of them can be rendered.
- Ground pixels: the bake's own, or §3.1 with a short blur if the model's fine texture is wanted there.
- Object pixels: the restyle's, with the mask's edge feathered by a metre or two.
- If the owner prefers what the model made of some ground (the green lawns), put that in the bake's data (the land
  cover in `public/ground`), so that it is the same everywhere. Do not leave it to the model.

### 3.3 Never split an object between two paintings

Seams inside the terminals' roofs come from a roof lying across blocks. Repaint by object, not by grid: a window
round each building (or group of buildings), large enough to hold it whole, composited through its mask. Joins then
fall only on ground, which is the bake's. One prompt for every window; keep the seed and prompt beside each as now.

### 3.4 Take the repair passes out

Go back to the tiles from before `seams.mjs` and `balance.mjs` (`out/seams-before*`, `out/balance-before`; check they
are complete before relying on them, else repaint the affected blocks), and stop running both. With §3.1 to §3.3
there is nothing for them to repair, and what they add is part of the problem.

### 3.5 Make the bake good enough to stand on its own

After §3.2 the ground is the bake's, so its look is the map's look. If it reads as too plain beside the restyled
buildings, improve it there: an ink line at the edges of pavement, texture in the grass and earth, softer patch
edges. One change in the renderer changes the whole map alike.

## 4. Checks

- `python3 tools/bake/seamcheck.py` exits 0: the median step between blocks is within 1.3 times the step inside a
  block. Add it to the bake's routine.
- By eye at 1 px/m and 4 px/m over: the 09L threshold, the A8 crossing, the Terminal 1 forecourt, and the opening
  view. No straight line of changing tone anywhere.
- The five views of `HANDOFF.md` §7.1, and `npm test`.
- Record before and after figures at the end of this file.

## 5. Results, 3 Dec 2026

Done: §3.1, §3.2 and §3.4, with no model calls. Not done: §3.3 (it costs model calls) and §3.5 (a choice of look);
both are for the owner to decide, below.

`python3 tools/bake/seamcheck.py`:

| | Median step | 90 % | Over 6 | Exit |
|---|---|---|---|---|
| Before: between blocks | 6.5 | 13.8 | 55 % | 1 |
| Before: inside a block | 2.5 | 8.0 | 17 % | |
| After: between blocks | 2.0 | 7.6 | 16 % | 0 |
| After: inside a block | 1.9 | 7.6 | 15 % | |
| Plain bake, any edge | 2.0 | 7.4 to 7.8 | 15 to 16 % | |

By eye at 1 and 4 px/m over the 09L threshold, the A8 crossing and the Terminal 1 forecourt, and at the opening
view: no straight line of changing tone. Pictures: `docs/reference/seams-landside-before-after.jpg`,
`seams-apron-before-after.jpg`, `seams-after-09L-T1-1pxm.jpg`. `npm test` ok; the five views of `HANDOFF.md` §7.1
draw without errors.

### What was done

- **The paintings from before the repair passes (§3.4)** are in `public/tiles-styled/painted/` (1,428 tiles):
  - 768 from `out/seams-before` (blocks painted before 15:40 on 1 Dec, copied before the seam runs that touched them);
  - 16 from `out/seams-before-all` (four blocks painted before 13:00 and seamed in the first run);
  - 323 from `out/balance-before` (painted at 17:00 on 1 Dec, never in a seam window);
  - **321 from `out/balance-before` with no clean copy**: painted at 17:00 and seam-passed after, with nothing kept in
    between. They are listed in `public/tiles-styled/painted-seamed.txt` (110 blocks). They carry the seam bands,
    but not the colour pass. Only what stands on the ground is taken from them now, so the bands show only where
    a building or tree lies in one.
  `seams.mjs` and `balance.mjs` now refuse to run.
- **A mask of what stands on the ground (§3.2):** `node tools/bake/mask.mjs` renders, for each tile, the 3D layer
  without its shadows (buildings, trees, houses, masts, lamp posts, parked cars and their bays) into `out/mask/`.
- **`python3 tools/bake/compose.py`** makes the tiles the page shows:
  - ground: the bake's own pixels;
  - what stands on it (the mask grown by 0.5 m and feathered by 0.5 m): the painting, with one shift of colour for
    each block that brings its objects' average to the bake's (§3.1 with a blur as wide as the block, over the
    objects alone);
  - the coarser levels and the manifest, with the plain bake where a block has no painting.
  `restyle.mjs` now keeps its paintings in `painted/` and ends by running `compose.py` and `seamcheck.py` (that
  change to `restyle.mjs` was not run: it needs model calls).
- The bake painted the made-up names of unnumbered stands (`#161`) on the apron; the paintings had hidden them. They
  are no longer painted (`basemap.js`), and the 14 tiles holding them were baked again (the old ones are in
  `out/bake-before-stands/`).
- The tiles as they were are in `out/compose-before/` (levels 0 to 5 and the manifest): copy them back over
  `public/tiles-styled/` to undo.

### What was tried and left

- §3.1 on the ground with a 2 m blur (the painting's fine texture kept): the join still showed, because the model
  rules the mowing stripes at a different width in each block, and that is fine detail.
- Objects with a 2 m blur: every roof unit glows. With 6 or 20 m: a corner of roof with mostly glass in its block
  takes the glass's shift, as a patch. Hence one shift per block.

### What it costs in look (for the owner)

- The ground is now the bake's: flat fills, no ink line at pavement edges, no painted texture, plain roads without
  the model's lane arrows and crossings. The lawns the model had made of bare earth by Terminal 1 are earth again.
  Real stand numbers painted by the bake (5, 6, 8, …) now show on the aprons. This is §3.5's subject.
- Roofs that lie across blocks (the terminals) match in tone now, but each block's roof detail is still its own
  painting, and 28 tiles (7 rejected blocks) show the plain bake's buildings. This is §3.3's subject.

### Decisions for the owner

**Decided by the owner, 3 Dec 2026:** 1 is on hold: no model calls, and `restyle.mjs` is not to be run. 2 goes
ahead; `docs/DATA.md` §3.2 gives the bake the land cover it needs for the lawns, so do that first.

1. **§3.3, repaint by object** (model calls on fal.ai, paid): a window round each building or group, composited
   through the mask. It would also replace the 321 tiles with seam bands and the 28 plain ones. Roughly 100 to 150
   windows; price per call as for the blocks.
2. **§3.5, a richer bake:** ink lines at pavement edges, grass and earth texture, road markings, and whether the
   forecourt lawns should be lawns (in `public/ground`'s land cover). Then a full bake (1,456 tiles), masks and
   `compose.py` again; no model calls.

### §3.5, the richer bake, 3 Dec 2026: done (no model calls)

In `public/basemap.js` and `public/textures.js`, from 1.5 px/m up (the bake is at 8):
- an ink line 0.3 m wide along the edges of roads, taxiway shoulders, runways and aprons, as the painted buildings
  have (under the roads, so it does not cross a junction);
- dry tufts, low scrub and stones scattered on open ground (one repeating tile of 56 m, not in the car parks);
- the patches of ground inside the fence run softly into each other: they are drawn on a canvas a margin wider than
  the tile and laid back blurred by 1.5 m, so both sides of a tile's edge blur alike;
- lane dashes on the roads 0.25 m wide (0.15 before).
The lawns are from data now (`docs/DATA.md` §3.2).

All 1,456 tiles baked again with these, the land cover and the trees of `docs/DATA.md` §3.4, then masks and
`compose.py`. `seamcheck.py` exits 0: 2.1 between blocks, 2.2 inside, 14 % over 6 (plain bake 2.1, 13 to 14 %). By
eye at 1 and 4 px/m over the 09L threshold, the A8 crossing, the Terminal 1 forecourt and at the opening view: no
straight line of changing tone. Pictures: `docs/reference/rich-bake-*.jpg`, `rich-bake-opening.png`. The bake before
is in `out/data/bake-before-rich/`.

Not done of the owner's list: arrows and crossings on the roads (only the dashes are bolder).
