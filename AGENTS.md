# Tiny BLR: notes for coding agents

`CLAUDE.md` is the project's guide: how to run and check it, the layout, and the rules. Read it first; it applies to
every agent. The deploy rules and who works on what are repeated here because they matter most.

## Deploying (Cloudflare): `tiny-blr` is production only

Why: `docs/LAUNCH.md` §8.2.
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
