// Cases of the laws (docs/LAWS.md §2, §3) found on the standard recording, checked without a browser: the model, and the
// page's motion code (public/motion.js) as a freshly opened page would draw. Run with `npm test`.
// - VT-YBG (hosted, ground reports every 90 s): a page opened while it stood drew it facing north, two wheels on the
//   grass, where it was heard standing facing 284°. A line held at rest had lost which way it faced, and a fresh mover
//   took 0° (found by Codex, 13 Dec 2026). Every fresh page that draws it must draw all three wheels on pavement.
// - VT-IIW (npm start): no taxi route within reach joins where it was drawn to its truth, heading west for stand 79;
//   a route from a node just ahead was led into with a hook of about 120° in 5 m, and it slid backwards round it. Now
//   the model skips (fades out and in, §3) rather than draw it: it is never drawn rolling backwards.
// - 801970 (13 Dec hosted recording): left on a stand under its registration (VT-NOV) and heard again with no
//   registration, it was drawn twice, parked as VT-NOV and moving as 801970, for 20 minutes. One transponder address
//   is one aircraft (law 5).
// - VT-NHM and VT-IBB (13 Dec hosted recording): VT-NHM, heard rolling and then no more, stood where last heard on the
//   lane by stands 89 and 90, its fade set for when VT-IBB's line would first reach it. VT-IBB was then laid afresh to
//   come back (§3) where it was heard, standing 43 m away facing it, 124 s sooner; the fade, not yet drawn, was kept,
//   and the two were drawn overlapping for 32.5 s. A fade not yet begun is set again when the other comes sooner.
// - VT-TYC (13 Dec hosted recording): its line ended while it still rolled at 6.6 m/s; joined again after that, the
//   curve from there ran 43 m on and came back, drawn rolling backwards for 17 s. Here with made-up reports.
// - VT-TYC again: heard standing at 09L's holding point until 64 s before it was heard entering the runway, it was
//   drawn creeping off from long before, and lined up on 09L for 78 s while VT-IMR landed over it (law 5).
// - VT-BWQ (13 Dec hosted recording): held there in turn, it was rolling off when its take-off was learnt, and the
//   nearest runway entrance could not be driven into from where it was: it was faded out for 142 s.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, VOBL_STAND_RULES } from '../src/world.mjs'
import { makeMover } from '../public/motion.js'
import { field, wheels } from '../public/shared/laws.js'
import { fadeAt, cameBack } from '../public/shared/skips.js'
import { size } from '../public/shared/types.js'
import { unit } from '../public/shared/geo.js'
import { thin } from '../tools/harness/probe.mjs'
import { at } from '../public/shared/line.js'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const airport = JSON.parse(read('../tools/fixtures/airport.json'))
const polls = () => read('../tools/fixtures/positions.ndjson').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const f = field(airport)

// 1. VT-YBG: a fresh page at every poll, drawing the moment a hosted page would (the model's delay plus 45 s behind).
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	world.hosted = true
	world.expectedGapMs = 90_000
	world.lateMs = 45_000
	let drawn = 0
	for (const p of thin(polls(), { ground: 90_000 })) {
		world.ingest(p.reports, p.now)
		const ac = world.snapshot(p.now).aircraft.find((a) => a.id === 'VTYBG')
		if (!ac) continue
		const t = p.now / 1000 - world.delayMs / 1000 - 45
		if (t < ac.path[0][0] || fadeAt(ac.skips, t) < 1) continue
		const pose = makeMover().step(ac, t, 0, { wheelbase: size(ac.type, ac.cat).wheelbase })
		if (pose.pos[2] >= 1) continue
		drawn++
		const off = wheels({ x: pose.pos[0], y: pose.pos[1], hdg: pose.hdg, type: ac.type, cat: ac.cat }).filter((w) => !f.onPavement(w)).length
		assert.equal(off, 0, `VT-YBG, a page opened ${((p.now - polls()[0].now) / 1000).toFixed(0)} s in: drawn at ${pose.pos.map(Math.round).join(',')} facing ${Math.round(pose.hdg)}°, ${off} wheels off pavement`)
	}
	assert.ok(drawn > 40, `VT-YBG drawn by ${drawn} fresh pages`)
}

// 2. VT-IIW: as the page draws it, frame by frame at 10 a second, never rolling backwards on the ground (law 6).
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	const all = polls()
	let mover = makeMover()
	let ac
	let lastT
	let was
	let pi = 0
	let frames = 0
	for (let now = all[0].now; now < all.at(-1).now; now += 100) {
		while (pi < all.length && all[pi].now <= now) world.ingest(all[pi++].reports, all[pi - 1].now)
		if (pi && (now - all[0].now) % 2500 < 100) ac = world.snapshot(now).aircraft.find((a) => a.id === 'VTIIW') ?? ac
		if (!ac) continue
		const t = now / 1000 - world.delayMs / 1000
		// Back from a skip, it is drawn afresh, as the page does (public/app.js).
		if (cameBack(ac.skips, lastT, t)) mover = makeMover()
		lastT = t
		if (fadeAt(ac.skips, t) < 1 || t < ac.path[0][0]) {
			was = undefined
			continue
		}
		const pose = mover.step(ac, t, 0.1, { wheelbase: size(ac.type, ac.cat).wheelbase })
		if (was && pose.pos[2] < 1 && was.pos[2] < 1 && !pose.stated) {
			const u = unit(pose.hdg)
			const along = ((pose.pos[0] - was.pos[0]) * u[0] + (pose.pos[1] - was.pos[1]) * u[1]) / 0.1
			assert.ok(along > -0.9, `VT-IIW rolling backwards at ${along.toFixed(1)} m/s at ${(now - all[0].now) / 1000} s, facing ${Math.round(pose.hdg)}°`)
			frames++
		}
		was = pose
	}
	assert.ok(frames > 1000, `VT-IIW drawn on the ground for ${frames} frames`)
}
// 3. 801970: parked as VT-NOV, then heard by its address alone, it is one aircraft.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	const stand = airport.stands.find((s) => s.node !== undefined)
	const now = Date.UTC(2026, 11, 13, 9, 30)
	world.parked.set('VTNOV', { reg: 'VTNOV', hex: '801970', type: 'A20N', cat: 'A3', stand: stand.ref, x: stand.pos[0], y: stand.pos[1], hdg: stand.hdg, since: now - 600_000, until: now + 3_600_000 })
	world.ingest([{ hex: '801970', ground: true, x: stand.pos[0], y: stand.pos[1], gs: 0, t: now - 1000, src: 'adsbLol' }], now)
	world.ingest([{ hex: '801970', ground: true, x: stand.pos[0] + 1, y: stand.pos[1], gs: 0, t: now + 5000, src: 'adsbLol' }], now + 6000)
	const snap = world.snapshot(now + 6000)
	const drawn = [...snap.aircraft.map((a) => a.hex), ...snap.parked.map((q) => q.hex)].filter((h) => h === '801970')
	assert.equal(drawn.length, 1, `801970 drawn ${drawn.length} times: ${JSON.stringify([...snap.aircraft.map((a) => a.id), ...snap.parked.map((q) => q.reg ?? q.hex)])}`)
}
// 4. VT-NHM and VT-IBB: built as the model held them (hosted, page 150 s behind), without the recording.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	world.hosted = true
	world.delayMs = 150_000
	const now = Date.UTC(2026, 11, 13, 9, 30)
	const lane = [677.5, 684.1]
	assert.ok(world.standNear(lane, 20) === undefined || world.standNear(lane, 20) === null || !world.standNear(lane, 20), 'the lane is clear of stands')
	const plan = { pts: [], info: {}, phases: [] }
	const fix = (x, y, t, gs, dir) => ({ x, y, t, gs, dir, ground: true, z: 0 })
	// VT-NHM: heard rolling south at 5.8 m/s 248 s ago, at rest where heard from 130 s ago (its line's end).
	const nhm = { hex: 'aaaaa1', reg: 'VTNHM', type: 'A21N', cat: 'A3', role: 'arr', plan, heard: now - 248_000, fixes: [fix(...lane, now - 248_000, 5.8, 182.8)], line: [[now - 160_000, lane[0], lane[1] - 60, 0, 0, 5.8, 0], [now - 130_000, ...lane, 0, 0, 0, 0]] }
	// Its fade set for when VT-IBB's first line reached it, 110 s from now on the page: not yet begun.
	nhm.skips = [[now + 10_000, null, nhm.heard]]
	// VT-IBB: faded out far away, and coming back where it was heard 112 s ago, facing south at VT-NHM, 43 m short.
	const ibb = { hex: 'aaaaa2', reg: 'VTIBB', type: 'A21N', cat: 'A3', role: 'arr', plan, heard: now - 112_000, fixes: [fix(677.5, 640.8, now - 112_000, 7.6, 180)], facing: [-1, 0], skips: [[now - 144_000, now - 112_000]], line: [[now - 145_000, 1971.4, 381.1, 0, 0, 0, 0], [now - 112_000, 677.5, 640.8, 0, 0, 0, 0, 180]] }
	world.tracks.set(nhm.hex, nhm)
	world.tracks.set(ibb.hex, ibb)
	world.prune(now)
	// VT-NHM is faded out before VT-IBB comes back: from the page's frozen past (150 s behind, 3.5 s frozen) at the soonest.
	assert.ok(nhm.skips.at(-1)[0] <= ibb.line.at(-1)[0] - 4000, `VT-NHM fades at ${(nhm.skips.at(-1)[0] - now) / 1000} s, VT-IBB is back at ${(ibb.line.at(-1)[0] - now) / 1000} s`)
	assert.ok(nhm.skips.at(-1)[0] >= now - 150_000 + 3500, 'never in what the page has drawn')
}
// 5. A line ending while still rolling (6.6 m/s west), joined again after the page has held it there: held, then on.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	Object.assign(world, { hosted: true, expectedGapMs: 30_000, lateMs: 45_000, delayMs: 150_000 })
	const now = Date.UTC(2026, 11, 13, 10, 0)
	const end = now - 195_000
	const fix = (x, y, t, gs) => ({ x, y, t, gs, dir: 270, trk: 270, ground: true, z: 0, src: 'adsbLol' })
	// Made-up reports along the taxiway south of Terminal 1: [x, y] in metres, as VT-TYC was heard.
	const tr = { hex: 'aaaaa3', reg: 'VTTST', type: 'A20N', cat: 'A3', role: 'dep', heard: now - 90_000, firstGround: end - 40_000, fixes: [fix(1774, -702, end - 38_000, 5.6), fix(1532, -700, end, 6.6), fix(722, -693, now - 90_000, 8.5)], line: [[end - 38_000, 1774, -702, 0, -5.6, 0, 0], [end, 1532, -700, 0, -6.6, 0, 0]] }
	tr.plan = { start: [now - 90_000, 722, -693, 0, -8.5, 0, 0], pts: [[now - 60_000, 467, -691, 0, -8.5, 0, 0]], phases: [[end - 38_000, 'taxi-out']], info: {} }
	world.tracks.set(tr.hex, tr)
	world.splice(tr, now)
	let east = 0
	for (let t = end; t < now - 100_000; t += 250) east = Math.max(east, (at(tr.line, t + 250).p[0] - at(tr.line, t).p[0]) / 0.25)
	assert.ok(east < 0.05, `drawn rolling east, backwards, at ${east.toFixed(1)} m/s`)
}
// 6. Heard standing at a holding point until 75 s past F, it stays there until then, and still meets its next report.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	Object.assign(world, { hosted: true, expectedGapMs: 30_000, lateMs: 45_000, delayMs: 150_000 })
	const now = Date.UTC(2026, 11, 13, 10, 0)
	const F = now - 146_500
	const hold = [-1139, -831]
	const fix = (x, y, t, gs, trk) => ({ x, y, t, gs, dir: trk, trk, ground: true, z: 0, src: 'adsbLol' })
	// Made-up reports, as VT-TYC was heard at 09L's holding point and then entering the runway.
	const first = Object.assign(fix(...hold, F - 200_000, 0, 180), { until: F + 75_000 })
	const tr = { hex: 'aaaaa4', reg: 'VTTSU', type: 'A20N', cat: 'A3', role: 'dep', heard: F + 140_000, firstGround: F - 300_000, fixes: [first, fix(-1134, -931, F + 140_000, 5.2, 166)], line: [[F - 200_000, ...hold, 0, 0, 0, 0, 180], [F - 2000, ...hold, 0, 0, 0, 0, 180]] }
	tr.plan = { start: [F + 140_000, -1134, -931, 0, 1.3, -5, 0], pts: [[F + 150_000, -1131, -945, 0, 1.3, -5, 0]], phases: [[F - 200_000, 'holding']], info: {} }
	world.tracks.set(tr.hex, tr)
	world.splice(tr, now)
	let moved = 0
	for (let t = F; t <= F + 75_000; t += 500) moved = Math.max(moved, Math.hypot(at(tr.line, t).p[0] - hold[0], at(tr.line, t).p[1] - hold[1]))
	assert.ok(moved < 0.5, `moved ${moved.toFixed(1)} m off the holding point while still heard standing there`)
	const next = at(tr.line, F + 140_000).p
	assert.ok(Math.hypot(next[0] + 1134, next[1] + 931) < 2, `not at its next report on time: ${next}`)
}
// 6a. The new line starts within 20 m and passes the holding point. Heard standing at a holding point until 75 s past F, it stays there until then, and still meets its next report.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	Object.assign(world, { hosted: true, expectedGapMs: 30_000, lateMs: 45_000, delayMs: 150_000 })
	const now = Date.UTC(2026, 11, 13, 10, 0)
	const F = now - 146_500
	const hold = [-1139, -831]
	const fix = (x, y, t, gs, trk) => ({ x, y, t, gs, dir: trk, trk, ground: true, z: 0, src: 'adsbLol' })
	// Made-up reports, as VT-TYC was heard at 09L's holding point and then entering the runway.
	const first = Object.assign(fix(...hold, F - 200_000, 0, 180), { until: F + 75_000 })
	const tr = { hex: 'aaaaa4', reg: 'VTTSU', type: 'A20N', cat: 'A3', role: 'dep', heard: F + 140_000, firstGround: F - 300_000, fixes: [first, fix(-1139, -839, F + 140_000, 5.2, 166)], line: [[F - 200_000, ...hold, 0, 0, 0, 0, 180], [F - 2000, ...hold, 0, 0, 0, 0, 180]] }
	tr.plan = { start: [F + 140_000, -1139, -839, 0, 0, -2, 0], pts: [[F + 150_000, -1139, -859, 0, 0, -2, 0]], phases: [[F - 200_000, 'holding']], info: {} }
	world.tracks.set(tr.hex, tr)
	world.splice(tr, now)
	let moved = 0
	for (let t = F; t <= F + 75_000; t += 500) moved = Math.max(moved, Math.hypot(at(tr.line, t).p[0] - hold[0], at(tr.line, t).p[1] - hold[1]))
	assert.ok(moved < 0.5, `moved ${moved.toFixed(1)} m off the holding point while still heard standing there`)
	const next = at(tr.line, F + 200_000).p
	assert.ok(Math.hypot(next[0] + 1139, next[1] + 859) < 2, `did not rejoin the moving aircraft: ${next}`)
}
// 6b. Heard standing again and again in one place, the model remembers until when (the reports are merged into one fix).
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	const t0 = Date.UTC(2026, 11, 13, 10, 0)
	for (const [s, dx, gs] of [[0, 0, 0], [40, 1, 0.1], [120, 0, 0], [200, 2, 0]]) world.ingest([{ hex: 'aaaaa6', reg: 'VTTSW', type: 'A20N', cat: 'A3', ground: true, x: -1139 + dx, y: -831, gs, trk: 180, t: t0 + s * 1000, src: 'adsbLol' }], t0 + s * 1000 + 500)
	const fixes = world.tracks.get('aaaaa6').fixes
	assert.equal(fixes.length, 1, 'one fix for one place')
	assert.equal(fixes[0].until, t0 + 200_000, 'until when it was heard standing there')
}
// 7. Rolling south from 09L's holding point when its take-off is learnt: it lines up through an entrance it can drive
// into, not the nearest one (down the west link to the runway's end, a turn back of 155°), and is not faded out.
{
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	Object.assign(world, { hosted: true, expectedGapMs: 30_000, lateMs: 45_000, delayMs: 150_000 })
	const now = Date.UTC(2026, 11, 13, 10, 0)
	const F = now - 146_500
	const fix = (x, y, t, gs, trk, ground = true, z = 0) => ({ x, y, t, gs, dir: trk, trk, ground, z, src: 'adsbLol' })
	// Made-up reports, as VT-BWQ was heard: standing at the holding point, rolling on 09L, then climbing away.
	const tr = { hex: 'aaaaa5', reg: 'VTTSV', type: 'A20N', cat: 'A3', role: 'dep', heard: F + 140_000, firstGround: F - 300_000, fixes: [Object.assign(fix(-1138, -822, F - 80_000, 0, 180), { until: F - 13_000 }), fix(-990, -959, F + 72_000, 15.2, 90), fix(4699, -943, F + 146_000, 100.8, 90, false, 1189)], line: [[F - 80_000, -1138, -822, 0, 0, 0, 0, 180], [F - 13_000, -1138, -822, 0, 0, 0, 0, 180], [F, -1147, -845, 0, -0.4, -2.6, 0]] }
	tr.plan = { start: [F + 72_000, -990, -959, 0, 15.2, 0, 0], pts: [[F + 146_000, 4699, -943, 1189, 100.8, 0, 0]], phases: [[F - 80_000, 'holding']], info: { go: F + 71_400 } }
	world.tracks.set(tr.hex, tr)
	world.splice(tr, now)
	assert.ok(!tr.skips?.length, `faded out from ${(tr.skips?.[0]?.[0] - F) / 1000} s`)
	assert.ok(tr.phases.some(([, p]) => p === 'lined up') && tr.phases.some(([, p]) => p === 'take-off'), JSON.stringify(tr.phases))
}
// 8. VT-IFZ (npm start, standard recording, 30 Nov 04:39:08): rolling west at 9 m/s, drawn 4 m south of the middle of
// its taxiway, heard turning north up a link. Every join was led square onto the taxiway's nearest node beside it,
// none could be driven, and it was faded out for 2 s with its departing vehicles. A node at its side is passed by.
{
	const polls = readFileSync(new URL('../tools/fixtures/positions.ndjson', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
	const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
	for (const p of polls) if (p.now <= Date.parse('2026-11-30T04:39:21Z')) world.ingest(p.reports, p.now)
	const tr = [...world.tracks.values()].find((t) => t.reg === 'VTIFZ')
	assert.ok(tr?.line?.length, 'VT-IFZ is drawn')
	assert.ok(!tr.skips?.length, `VT-IFZ faded out: ${JSON.stringify(tr.skips)}`)
}
console.log('laws cases: ok')
