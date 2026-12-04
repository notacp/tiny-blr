// tools/replay.mjs's counts of frames rolling backwards and of pivots on the spot, on the 4 Dec 2026 stretch
// (tools/fixtures/igo384l.ndjson), as `npm start` runs the model and as the Cloudflare port does (--alarm-gap 100).
// Causes fixed on 4 Dec: a curve onto a truth too close to stop at from the speed the aircraft had, rolling back
// (VT-IIH, VT-BWL, T7-VIR); a truth still coming up from behind met at once (VT-IIH); a standing aircraft forgetting,
// after 2 min, which way it faced (IGO384L); a route turning round through a junction (VT-BWW); a lined-up aircraft
// facing nowhere until it rolled (VT-IBK). Run with `npm test`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const replay = fileURLToPath(new URL('../tools/replay.mjs', import.meta.url))
const run = (...args) => JSON.parse(execFileSync(process.execPath, [replay, '--polls', fileURLToPath(new URL('../tools/fixtures/igo384l.ndjson', import.meta.url)), ...args], { encoding: 'utf8' })).ground
const plain = run()
assert.equal(plain.frames_backwards, 0, 'frames rolling backwards')
assert.equal(plain.pivots_on_the_spot_frames, 0, 'pivots')
const alarms = run('--alarm-gap', '100')
assert.equal(alarms.pivots_on_the_spot_frames, 0, 'pivots, one piece per alarm')
// Still open (docs/HOSTING.md §7.6): one event, VT-IIH at 54.7 s, 72 frames. Not to grow.
assert.ok(alarms.frames_backwards <= 72, `frames rolling backwards, one piece per alarm: ${alarms.frames_backwards}`)
console.log('ok')
