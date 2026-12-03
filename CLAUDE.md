# Tiny BLR

A small live model of Kempegowda International Airport, Bengaluru: real aircraft positions (ADS-B), planned taxi
routes, and a toy-like 45° view. The current goal is to bring its graphics to Tiny SFO's level: **read `HANDOFF.md`
first**, then its §0.

## Run and check

- `npm start`: the server at http://localhost:8787 (restarts itself when server files change). Needs network for the
  feeds; the map is built from OpenStreetMap on first run into `data/airport.json`.
- `npm test`: the model's dry run on a made-up airfield; must print `ok`.
- `node tools/replay.mjs`: motion quality on recorded traffic. Must not get worse (HANDOFF.md §7.2).
- `node tools/harness/serve.mjs`, then `node tools/harness/shot.mjs out.png --at x,y,scale`: the page with recorded
  traffic, screenshotted in headless Chrome (needs `npm i -D playwright && npx playwright install chromium`). Look at
  the screenshots; compare with `docs/reference/`.

## Layout

- `server.mjs`, `src/`: feeds, map conversion (`osm.mjs`), the model (`world.mjs`, `paths.mjs`, `graph.mjs`), what
  the page is sent (`live.mjs`), the X-Plane layout laid over the map (`xplane.mjs`; its data is GPL and stays in
  `data/`, see `docs/DATA.md`). Node standard library only.
- `public/`: the page. `app.js` frame loop; `view.js` camera; `basemap.js` painted map; `tiles.js` the baked tiles,
  drawn in WebGL; `models.js` and `aircraft3d.js` the three.js layer; `motion.js` poses; `shared/` code used by both
  server and page.
- `tools/`: harness, replay, frozen fixtures. `tools/data/xplane.mjs` fetches the X-Plane layout. `tools/bake/`: the tiles (`bake.mjs`, `mask.mjs`, `restyle.mjs`,
  `compose.py`; `seamcheck.py` must exit 0, see `docs/SEAMS.md`). `docs/reference/`: target and current screenshots.
- `data/`: the server's working state. Never commit it. `_previous/`, `_to_delete/`: old copies; ignore.

## Rules

- Don't copy Tiny SFO's code or assets; no Google (or other no-derivatives) imagery; airport flight feed stays off (no
  forged Origin). See HANDOFF.md §8.
- Tabs, single quotes, no semicolons. Comments in plain English saying what and why, with units.
- What the page has already drawn of an aircraft's line is never changed (`src/world.mjs` `splice`); keep it so.
