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
// At any pace of alarms: a fix that held at 100 ms apart came undone at another (a truth stopping 1 m behind).
for (const gap of ['50', '150', '250']) {
	const g = run('--alarm-gap', gap)
	assert.deepEqual([g.frames_backwards, g.pivots_on_the_spot_frames], [0, 0], `frames rolling backwards and pivots, alarms ${gap} ms apart`)
}
const alarms = run('--alarm-gap', '100')
assert.equal(alarms.pivots_on_the_spot_frames, 0, 'pivots, one piece per alarm')
// VT-IIH at 54.7 s raced 32 m back to where it was heard: with no road left to roll on along, it was joined to its
// truth at a moment before the truth's report began (fixed 4 Dec 2026).
assert.equal(alarms.frames_backwards, 0, 'frames rolling backwards, one piece per alarm')
// The hosted mode (docs/POSITIONS.md §3.2): drawn further behind and only between heard places, on the 4 Dec stretch
// as recorded and thinned as the hosted page's sources would give it. Nothing is drawn beyond its last report; with
// the ground every 30 s nothing overlaps (18 s did before the hosted mode), nothing rolls back or pivots.
const zero = (name, g) => assert.deepEqual([g.seconds_ahead_of_report, g.overlap_seconds, g.frames_backwards, g.pivots_on_the_spot_frames], [0, 0, 0, 0], `${name}: ahead of its report, overlap, rolling backwards, pivots`)
zero('hosted', run('--hosted'))
zero('hosted, ground every 30 s', run('--hosted', '--thin-ground', '30'))
zero('hosted, ground every 30 s, alarms', run('--hosted', '--thin-ground', '30', '--alarm-gap', '100'))
zero('hosted, ground every 90 s, air every 10 s', run('--hosted', '--thin-ground', '90', '--thin-air', '10'))
// VT-IBK, heard once on the runway and then flying, rolled back 37 frames: drawn from a past invented behind the
// runway's end, it was lined up from there round a loop (fixed 11 Dec 2026, docs/POSITIONS.md §6.3).
zero('hosted, ground every 90 s', run('--hosted', '--thin-ground', '90'))
// As the Worker delivers it (docs/POSITIONS.md §3.3): the page fetching every 15 s, each answer handed out for up to
// 30 s. Drawn no further behind, the lines ran out between answers (frame speed steps 0 to 66, air accel p99 36 to 89
// m/s², one frame rolling backwards); drawn 45 s further behind (public/app.js delay), none of that.
const late = ['--page-every', '15000', '--kept', '30000']
const steady = (name, g) => { zero(name, g); assert.ok(g.frame_speed_steps <= 18, `${name}: frame speed steps ${g.frame_speed_steps}`) }
steady('hosted, delivered late', run('--hosted', ...late))
steady('hosted, ground every 30 s, delivered late', run('--hosted', '--thin-ground', '30', ...late))
steady('hosted, ground every 90 s, delivered late', run('--hosted', '--thin-ground', '90', ...late))
// IGO6035 (VT-IFR), first heard climbing, was drawn standing on the runway facing north and then swung round (air yaw
// 453 °/s); VT-YAV, heard on final and next on a taxiway, was flown straight down to it (air yaw 453 °/s, 100 s drawn
// beyond its report). Synthetic fixtures (test/hosted-cases.mjs; fixed 11 Dec 2026, docs/POSITIONS.md §6.7).
for (const f of ['vtifr', 'vtyav']) {
	const all = JSON.parse(execFileSync(process.execPath, [replay, '--polls', fileURLToPath(new URL(`../tools/fixtures/${f}.ndjson`, import.meta.url)), '--hosted', ...late], { encoding: 'utf8' }))
	zero(`${f}, hosted, delivered late`, all.ground)
	assert.ok(all.air.yaw_max < 10, `${f}: air yaw ${all.air.yaw_max} °/s`)
}
console.log('ok')
