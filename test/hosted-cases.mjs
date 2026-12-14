// Two aircraft the owner watched drawn wrongly by the hosted page under `wrangler dev`, 11 Dec 2026 about 13:40 to
// 13:50 IST (docs/POSITIONS.md §6.7). Their real reports could not be had (adsb.lol's history is closed to this
// network; the object keeps none), so both fixtures are synthetic, built from what was seen, at the hosted pace
// (polls every 13 to 20 s, FlyItalyADSB every 20 s in the air, adsb.lol about every 40 s):
// - tools/fixtures/vtifr.ndjson: IGO6035 (VT-IFR) first heard climbing off 09L, 18 s after lift-off, 105 m up. It was
//   drawn standing sideways on the runway at 0 kt, said to be climbing, before its line began: given a past of 25 s
//   back along its track, put at 0 m (the climb taken back that far goes below the ground), and the page drew that
//   past's first point, facing north, until it was reached.
// - tools/fixtures/vtyav.ndjson: VT-YAV heard on final to 09L, last 2.5 km before touching down, and next heard 110 s
//   later on the taxiway it left the runway by. It was drawn flying straight down onto the taxiway.
// Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, VOBL_STAND_RULES } from '../src/world.mjs'
import { at } from '../public/shared/line.js'
import { angDiff } from '../public/shared/geo.js'
import { aboveField } from '../src/feeds.mjs'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const airport = JSON.parse(read('../tools/fixtures/airport.json'))
const deg = (d) => (Math.atan2(d[0], d[1]) * 180) / Math.PI

/**
 * The polls of `file` taken in as the Worker's object does (World.hosted), each answer drawn by the page from when it
 * comes until the next, as far behind as the hosted page draws (the model's delay plus 45 s: kept up to 30 s, fetched
 * every 15 s). Returns every line sent of `id` and what was drawn of it every quarter second: { t (s), p, v, dir, phase }.
 */
function hosted(file, id) {
	const polls = read(file).split('\n').filter(Boolean).map((l) => JSON.parse(l))
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	world.hosted = true
	// As in that session: the model drawing 135 s behind (the panel said so), the page 45 s more.
	world.expectedGapMs = 90_000
	world.lateMs = 45_000
	const lines = []
	const drawn = []
	for (let i = 0; i < polls.length; i++) {
		const { now, reports } = polls[i]
		world.ingest(reports, now)
		const snap = world.snapshot(now)
		const ac = snap.aircraft.find((a) => a.id === id)
		if (!ac) continue
		lines.push(ac)
		const behind = (snap.delay + 45) * 1000
		for (let t = now - behind; t < (polls[i + 1]?.now ?? now + 15_000) - behind; t += 250) {
			// Nothing is drawn before its line starts (public/app.js).
			if (t / 1000 < ac.path[0][0]) continue
			const q = at(ac.path, t / 1000, 1)
			drawn.push({ t: t / 1000, p: q.p, v: q.v, dir: q.dir, phase: ac.phases.filter((ph) => ph[0] <= t / 1000).at(-1)?.[1] })
		}
	}
	return { polls, lines, drawn }
}

// 1. IGO6035, first heard flying: it appears there, at the height and heading heard, and nothing is drawn of it before.
{
	const { polls, lines, drawn } = hosted('../tools/fixtures/vtifr.ndjson', 'VTIFR')
	const first = polls.flatMap((p) => p.reports).find((r) => r.hex === '8007ce')
	assert.ok(lines.length > 3 && drawn.length > 100, 'VT-IFR is drawn')
	for (const ac of lines) {
		const [t, x, y, z, vx, vy] = ac.path[0]
		assert.ok(t >= first.t / 1000 - 0.01, `VT-IFR's line starts ${(first.t / 1000 - t).toFixed(1)} s before it was first heard`)
		if (ac === lines[0]) {
			assert.ok(Math.hypot(x - first.x, y - first.y) < 2 && Math.abs(z - aboveField(first.altFt)) < 2, `VT-IFR first appears at ${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)} m, not where it was heard`)
			assert.ok(Math.abs(angDiff(deg([vx, vy]), first.trk)) < 5 && Math.hypot(vx, vy) > 60, `VT-IFR first appears going ${deg([vx, vy]).toFixed(0)}° at ${Math.hypot(vx, vy).toFixed(0)} m/s`)
		}
	}
	for (const q of drawn) assert.ok(q.p[2] > 30 && q.v > 60, `VT-IFR drawn ${q.p[2].toFixed(0)} m up at ${q.v.toFixed(0)} m/s (${q.phase}) at ${q.t.toFixed(1)} s`)
}

// 2. VT-YAV, heard on final and next on a taxiway: drawn down the approach, touching down on 09L, rolling out, leaving it
// by an exit and taxiing to where it was heard. Never a straight line from the air to the ground.
{
	const { polls, drawn } = hosted('../tools/fixtures/vtyav.ndjson', 'VTYAV')
	const reports = polls.flatMap((p) => p.reports).filter((r) => r.hex === '8015ab')
	const air = reports.findLast((r) => !r.ground)
	const ground = reports.find((r) => r.ground)
	const end = airport.runways.flatMap((r) => r.ends).find((e) => e.id === '09L')
	const u = [Math.sin((end.hdg * Math.PI) / 180), Math.cos((end.hdg * Math.PI) / 180)]
	const along = (p) => (p[0] - end.pos[0]) * u[0] + (p[1] - end.pos[1]) * u[1]
	const across = (p) => Math.abs((p[0] - end.pos[0]) * u[1] - (p[1] - end.pos[1]) * u[0])
	const s = drawn.filter((q) => q.t >= air.t / 1000 && q.t <= ground.t / 1000 + 60)
	assert.ok(s.length > 100, 'VT-YAV is drawn between its last report on final and its first on the ground')
	const down = s.findIndex((q) => q.p[2] < 0.5)
	assert.ok(down > 0, 'VT-YAV touches down')
	// In the air, on the approach to 09L: over its centreline, short of where it touches down.
	for (const q of s.slice(0, down)) assert.ok(across(q.p) < 60 && along(q.p) < 1000, `VT-YAV flies ${across(q.p).toFixed(0)} m off 09L's centreline, ${along(q.p).toFixed(0)} m along it, ${q.p[2].toFixed(0)} m up at ${q.t.toFixed(1)} s`)
	const td = s[down]
	assert.ok(across(td.p) < 25 && along(td.p) > 100 && along(td.p) < 1500, `VT-YAV touches down ${across(td.p).toFixed(0)} m off 09L's centreline, ${along(td.p).toFixed(0)} m along it`)
	// It leaves the runway slowed to taxiing speed, and comes to where it was heard.
	const off = s.slice(down).find((q) => across(q.p) > 40)
	assert.ok(off && off.v < 20, `VT-YAV leaves the runway at ${off?.v.toFixed(0)} m/s`)
	for (const q of s.slice(down)) assert.ok(q.p[2] < 0.5, `VT-YAV is back in the air at ${q.t.toFixed(1)} s`)
	const near = Math.min(...s.filter((q) => q.t >= ground.t / 1000 - 1).map((q) => Math.hypot(q.p[0] - ground.x, q.p[1] - ground.y)))
	assert.ok(near < 15, `VT-YAV comes no nearer than ${near.toFixed(0)} m to where it was heard on the taxiway`)
}
// 3. VT-ILY rolling to the holding point (positions fixture, 30 Nov 04:28): heard 10.7 m ahead of where it was drawn,
// 0.1 s after the time its line was re-laid from, it was joined to that place in 0.8 s and stopped dead (13 m/s from
// 3.2 m/s). A join on the ground covers its way no faster than a steady change of speed between the two.
{
	const polls = read('../tools/fixtures/positions.ndjson').split('\n').filter(Boolean).map((l) => JSON.parse(l))
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	Object.assign(world, { hosted: true, expectedGapMs: 30_000, lateMs: 45_000 })
	const from = Date.parse('2026-11-30T04:27:55Z')
	let worst = 0
	for (const { now, reports } of polls.filter((p) => p.now >= from && p.now <= from + 120_000)) {
		world.ingest(reports, now)
		const line = [...world.tracks.values()].find((t) => t.reg === 'VTILY')?.line ?? []
		for (let i = 1; i < line.length; i++) {
			const [a, b] = [line[i - 1], line[i]]
			if (a[3] > 0.5 || b[3] > 0.5 || b[0] - a[0] < 50) continue
			const avg = Math.hypot(b[1] - a[1], b[2] - a[2]) / ((b[0] - a[0]) / 1000)
			if (avg < 25) worst = Math.max(worst, avg - Math.max(Math.hypot(a[4], a[5]), Math.hypot(b[4], b[5])))
		}
	}
	assert.ok(worst < 1, `VT-ILY's line runs ${worst.toFixed(1)} m/s faster than at either end of a stretch on the ground`)
}
console.log('ok')
