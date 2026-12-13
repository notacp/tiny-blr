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
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, VOBL_STAND_RULES } from '../src/world.mjs'
import { makeMover } from '../public/motion.js'
import { field, wheels } from '../public/shared/laws.js'
import { fadeAt, cameBack } from '../public/shared/skips.js'
import { size } from '../public/shared/types.js'
import { unit } from '../public/shared/geo.js'
import { thin } from '../tools/harness/probe.mjs'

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
console.log('laws cases: ok')
