---
name: verify
description: Prove a Tiny BLR change works before calling it done. Use after any change to src/, public/, server.mjs, worker/ or the map, and whenever asked to verify, test, check or screenshot the page. Runs the tests, compares aircraft motion with main, and screenshots the page on recorded traffic. Offline and local; never deploys.
---

# Verify a Tiny BLR change

Run it from your own working tree:

```bash
bash .claude/skills/verify/check.sh                       # everything, about 5 minutes
bash .claude/skills/verify/check.sh tests motion views    # the quick parts, about 2 minutes
```

The parts are `tests`, `motion`, `views` and `overlaps`. `overlaps` is the slow part of `npm test`; run everything in the
background and carry on. It needs `npm install` and `npx playwright install chromium` once. Evidence goes to `out/verify/` (gitignored).

| What changed | Run |
|---|---|
| How the page looks, `public/` | `tests views` |
| How aircraft move: `src/world.mjs`, `paths.mjs`, `graph.mjs`, `public/motion.js`, `separation.js` | everything |
| Vehicles, jet bridges, turnarounds | everything |
| Feeds, `server.mjs`, `worker/`, `tools/` | `tests` |
| Before a merge, or unsure | everything |

## Then judge it yourself

A passing script is not proof. Do both of these:

1. **Open every PNG with the Read tool.** Compare it with `docs/reference/` (which picture goes with which view:
   HANDOFF.md §7.1). Check the thing you changed, then look for what you did not mean to change. If the five views do
   not show your change, frame it: start `node tools/harness/serve.mjs 3700 <port>`, then
   `node tools/harness/shot.mjs out/verify/mine.png --port <port> --at x,y,scale` (or `--follow ID,scale`). Stop the
   server afterwards.
2. **Read the motion difference.** `<` is main, `>` is now. `frames_backwards`, `pivots_on_the_spot_frames` and
   `overlap_seconds` must stay 0 (the script fails if not). Any other figure that rises (except `seconds`, `speed_p50`, `speed_p95`) needs a
   reason you can state. Compare with main as run here, not with the table in HANDOFF.md §7.2, which dates quickly.

For something that shows only over time (a turn, a dock, an overlap), a still is not enough: use
`tools/harness/overlaps.mjs` or `laws.mjs`. Each explains itself in its first lines.

## What this does not prove

- Speed: the harness draws in software. Use `node tools/harness/perf.mjs --real` on the Mac (HANDOFF.md §7.3).
- The live feeds: traffic here is recorded.
- Production: only `node tools/deploy/verify.mjs` after a deploy the owner has approved. Never deploy to verify.

## Report

Say what you ran, the result, the pictures' full paths, what you saw in them, and any motion figure that moved. If you
skipped a part, say which. If something failed, fix the cause and run it again; do not report it as done.
