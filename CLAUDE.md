# Tiny BLR

A small live model of Kempegowda International Airport, Bengaluru: real aircraft positions (ADS-B), planned taxi
routes, and a toy-like 45° view. The current goal is to bring its graphics to Tiny SFO's level: **read `HANDOFF.md`
first**, then its §0.

## Run and check

- `npm start`: the server at http://localhost:8787 (restarts itself when server files change). Needs network for the
  feeds; the map is built from OpenStreetMap on first run into `data/airport.json`.
- `npm test`: the quick checks, the model's dry run on a made-up airfield among them; must print `ok`. Run
  `npm run test:all` (about 5 minutes more) once before merging, and whenever traffic, vehicles or stands change.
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

## Deploying (Cloudflare): `tiny-blr` is production only

The same rules are in `AGENTS.md`, for Codex. Why: `docs/LAUNCH.md` §8.2.
- **`tiny-blr` is production and nothing else** (https://tiny-blr.notacp.workers.dev).
  - Deploy it only with the owner's explicit yes, from committed `main`, through `node tools/deploy/deploy.mjs --yes`
    (until that is merged: `docs/LAUNCH.md` §8).
  - Then run `node tools/deploy/verify.mjs`.
- **Never upload anything else to `tiny-blr`.** That means no `wrangler versions upload`, no `wrangler deploy --assets`
  and no preview builds. A new version takes its secrets from the Worker's latest version, so even an upload that is
  never deployed can make the next production deploy lose the feed keys, as an assets-only build did on 12 Dec 2026.
- **No Git-connected builds on `tiny-blr`.** Cloudflare Workers Builds was connected to this repository on 12 Dec
  2026. It builds with no Wrangler config (that is in `worker/`), so it makes an assets-only Worker with no API, no
  Durable Object and no keys. A push to `main` deployed one and took the API down (13 Dec). The owner disconnected it on
  13 Dec. A test branch push produced no build check or new version. If a build trigger reappears, pause pushes
  and merges to `main` until the owner confirms the trigger is disconnected again.
- **Previews go to the Worker `tiny-blr-preview` only.** It has its own name, its own Durable Object and no feed keys.
  It does not exist yet: creating or deploying it needs the owner's yes.
- **Before deploying anything:** `cd worker && npx wrangler versions list` and look for versions you did not make.
- **Rollback:** `npx wrangler rollback <version>`, which keeps the stored data. Never delete the Worker or its Durable
  Object namespace.
- **Keys and tokens:** never printed, committed or put on the page. No new tokens or rotation without the owner.

## Who works on what (13 Dec 2026)

- **Codex:** airport layout and scenery, including the ground pictures' loading (`docs/LAUNCH.md` §4: options A and
  B, and loading houses and trees whether or not the satellite picture loads).
- **A Claude Code session:** aircraft movement and the laws harness (branch `laws`).
- **A Claude Code session:** the API limit, the page's polling, deploy tooling and usage monitoring
  (`worker/api.mjs`, `public/shared/net.js`, `tools/deploy/`, `tools/usage/`).
- One agent per working tree: use a git worktree of your own. Don't change another's files without the owner.
