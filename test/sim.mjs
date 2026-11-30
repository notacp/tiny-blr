// A dry run of the model on a made-up airfield: one landing heard only now and then, and one departure known only
// from its milestones. Run with `npm test`.
import assert from 'node:assert/strict'
import { convert } from '../src/osm.mjs'
import { World, DELAY_MS, calibrateStands, parkedUntil } from '../src/world.mjs'
import { at as on } from '../public/shared/line.js'
import { toLatLon, dist, angDiff } from '../public/shared/geo.js'

// A runway 09/27 along y = 0, a parallel taxiway A at y = 200 joined to it at five places, and six stands at y = 300.
let id = 1
const elements = []
const node = (x, y, tags) => {
	const [lat, lon] = toLatLon(x, y)
	elements.push({ type: 'node', id: id++, lat, lon, ...(tags ? { tags } : {}) })
	return id - 1
}
const way = (nodes, tags) => elements.push({ type: 'way', id: id++, nodes, tags })
const xs = [-1500, -750, 0, 750, 1500]
const rw = xs.map((x) => node(x, 0))
const tw = xs.map((x) => node(x, 200))
way(rw, { aeroway: 'runway', ref: '09/27', width: '45' })
way(tw, { aeroway: 'taxiway', ref: 'A' })
xs.forEach((x, i) => way([rw[i], tw[i]], { aeroway: 'taxiway', ref: `A${i + 1}` }))
for (let i = 0; i < 6; i++) node(-500 + i * 200, 300, { aeroway: 'parking_position', ref: `Bay ${i + 1}` })
const t1 = [node(-600, 340), node(600, 340), node(600, 400), node(-600, 400)]
way([...t1, t1[0]], { aeroway: 'terminal', building: 'yes', name: 'Terminal 1' })

const airport = convert({ elements })
assert.equal(airport.runways.length, 1)
assert.equal(airport.runways[0].ends[0].id, '09')
assert.equal(airport.stands.length, 6)
assert.ok(airport.stands.every((s) => s.node !== undefined && Math.abs(angDiff(s.hdg, 0)) < 30), 'stands face away from the taxiway')

const world = new World(airport)
const T0 = Date.UTC(2026, 10, 30, 3, 0)
world.setFlights([
	{ id: 'a1', kind: 'arr', flight: '6E478', reg: 'VTIXK', terminal: 'T1', gate: 'A7', sched: T0, est: T0, ms: {} },
	{ id: 'd1', kind: 'dep', flight: 'TG326', reg: 'HSTQB', terminal: 'T1', gate: 'C3', sched: T0, est: T0, ms: { aobt: T0 + 30_000, atot: T0 + 12 * 60_000 } },
])
// HS-TQB stands on bay 6 and is not heard.
const bay6 = airport.stands.find((s) => s.ref === '6')
world.parked.set('HSTQB', { reg: 'HSTQB', type: 'B788', stand: '6', x: bay6.pos[0], y: bay6.pos[1], hdg: bay6.hdg, since: T0 - 3600_000 })

const report = (t, x, y, altFt, gs, extra = {}) => ({ hex: '800abc', callsign: 'IGO478', reg: 'VTIXK', type: 'A20N', cat: 'A3', t, x, y, altFt, ground: altFt === undefined, gs, trk: 90, vs: altFt === undefined ? 0 : -3.5, src: 'test', ...extra })
/** What the page would be sent at `now`, and where aircraft `who` is on its path then. */
const at = (now, who) => {
	const ac = world.snapshot(now).aircraft.find((a) => a.id === who)
	if (!ac) return undefined
	const t = now / 1000
	const q = on(ac.path, t, 1)
	const phase = ac.phases.filter((ph) => ph[0] <= t).at(-1)?.[1]
	return { ac, pos: [q.p[0], q.p[1]], z: q.p[2], phase }
}

/**
 * Watches what the page would draw of `who`: the part of its line already drawn must never change, and what is drawn
 * must never jump, race or roll backwards.
 */
const drawn = new Map()
const watch = (now, who) => {
	const ac = world.snapshot(now).aircraft.find((a) => a.id === who)
	if (!ac) return
	const shown = (now - DELAY_MS) / 1000
	const had = drawn.get(who)
	if (had) {
		// (A track begun afresh, from where the aircraft stood, has no past to compare.)
		for (let t = Math.max(had.from, ac.path[0][0]); t <= shown; t += 0.25) {
			const a = on(had.path, t, 1).p
			const b = on(ac.path, t, 1).p
			assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.2, `what was drawn at +${(t - T0 / 1000).toFixed(1)}s was changed (now +${((now - T0) / 1000).toFixed(1)}s): ${a.map((v) => v.toFixed(1))} -> ${b.map((v) => v.toFixed(1))}`)
		}
	}
	drawn.set(who, { path: ac.path, from: shown })
}

// The landing: heard every 5 s down final from 8 km out, then only three times on the ground.
const FIELD_FT = 3002
let now = T0
for (let s = 0; s <= 100; s += 5) {
	now = T0 + s * 1000
	const x = -9500 + 75 * s
	world.ingest([report(now, x, 0, FIELD_FT + Math.max(0, (-1100 - x) * 0.0524) / 0.3048, 75)], now)
	watch(now, 'VTIXK')
}
let a = at(now, 'VTIXK')
assert.equal(a.ac.role, 'arr')
assert.equal(a.ac.flight.flight, '6E478')
assert.equal(a.ac.rw, '09')
assert.ok(a.ac.stand, 'a stand is planned while still on final')
console.log(`on final: plan lands on ${a.ac.rw}, taxis via ${a.ac.via?.join(' ')} to bay ${a.ac.stand}`)

const ground = [[125, -700, 0, 45], [200, 760, 150, 8], [330, 100, 200, 8]]
for (const [s, x, y, kt] of ground) {
	for (let q = now + 5000; q < T0 + s * 1000; q += 5000) {
		world.ingest([], (now = q))
		watch(now, 'VTIXK')
	}
	now = T0 + s * 1000
	world.ingest([report(now, x, y, undefined, kt * 0.5144, { trk: y ? 270 : 90 })], now)
	watch(now, 'VTIXK')
	a = at(now, 'VTIXK')
	assert.ok(a, 'still tracked')
	console.log(`+${s}s heard at ${x},${y}: ${a.phase}, bay ${a.ac.stand}, ${a.ac.path.length} path points`)
}
// Between the last two reports it went along the taxiway, not across the grass.
// Between the last two reports it kept to the taxiways and stands, never crossing the grass.
{
	const nodes = world.g.nodes
	const edges = []
	nodes.forEach((p, i) => world.g.adj[i].forEach((e) => i < e.to && edges.push([p, nodes[e.to]])))
	const off = (p) => Math.min(...edges.map(([a, b]) => {
		const d = [b[0] - a[0], b[1] - a[1]]
		const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)))
		return Math.hypot(p[0] - a[0] - d[0] * k, p[1] - a[1] - d[1] * k)
	}))
	for (let s = 200; s <= 330; s += 2) {
		const q = at(T0 + s * 1000, 'VTIXK')
		assert.ok(off(q.pos) < 25, `on the paved way at +${s}s (${off(q.pos).toFixed(0)} m off, at ${q.pos.map((v) => v.toFixed(0))})`)
	}
}
// Then nothing more is heard: it must reach its stand and be left parked there.
const stand = airport.stands.find((s) => s.ref === a.ac.stand)
let reached = false
for (let s = 335; s < 900; s += 5) {
	now = T0 + s * 1000
	world.ingest([], now)
	watch(now, 'VTIXK')
	const q = at(now, 'VTIXK')
	if (q && dist(q.pos, stand.pos) < 3) reached = true
}
// Everything the page drew of the landing, from first sight to the stand: on the ground, no faster than a hurried
// taxi once it had slowed, never rolling backwards, never jumping.
{
	const path = drawn.get('VTIXK').path
	let prev
	let slowed = false
	for (let t = path[0][0]; t <= path.at(-1)[0]; t += 0.1) {
		const q = on(path, t, 1)
		if (prev) {
			const step = Math.hypot(q.p[0] - prev.p[0], q.p[1] - prev.p[1]) / 0.1
			assert.ok(step < 95, `no jump (${step.toFixed(0)} m/s at ${(t - T0 / 1000).toFixed(1)} s)`)
			if (q.p[2] === 0 && q.v < 15) slowed = true
			if (slowed && q.p[2] === 0) assert.ok(q.v < 25, `taxis no faster than 25 m/s (${q.v.toFixed(1)})`)
			if (prev.dir && q.dir && prev.v > 1 && q.v > 1) assert.ok(prev.dir[0] * q.dir[0] + prev.dir[1] * q.dir[1] > 0.5, `no sudden reversal at ${(t - T0 / 1000).toFixed(1)} s`)
		}
		prev = q
	}
}
assert.ok(reached, 'taxied to its stand by plan')
assert.ok(world.parked.has('VTIXK'), 'left parked once silent')
assert.equal(world.parked.get('VTIXK').stand, stand.ref)
console.log(`arrival parked on bay ${stand.ref}; landings seen on ${world.rwUse.arr?.id}`)

// The departure, never heard: pushed back at its off-block time and airborne near its take-off time.
const first = world
const world2 = new World(airport)
world2.setFlights([...first.flights.values()])
world2.parked.set('HSTQB', { reg: 'HSTQB', type: 'B788', stand: '6', x: bay6.pos[0], y: bay6.pos[1], hdg: bay6.hdg, since: T0 - 3600_000 })
const at2 = (t) => {
	const ac = world2.snapshot(t).aircraft.find((x) => x.id === 'HSTQB')
	if (!ac) return undefined
	return { z: on(ac.path, t / 1000, 1).p[2], phase: ac.phases.filter((ph) => ph[0] <= t / 1000).at(-1)?.[1], via: ac.via, rw: ac.rw }
}
const seen = []
for (let s = 0; s <= 14 * 60; s += 5) {
	const t = T0 + s * 1000
	world2.ingest([], t)
	const q = at2(t)
	if (s === 60) console.log(`departure plan: via ${q.via?.join(' ')} to runway ${q.rw}`)
	if (q && q.phase !== seen.at(-1)?.[1]) seen.push([s, q.phase])
	if (s === 12 * 60 + 30) assert.ok(q && q.z > 20, `airborne after its take-off time (z=${q?.z.toFixed(0)})`)
}
console.log('departure:', seen.map(([s, p]) => `${p}@${s}s`).join(' -> '))
assert.deepEqual(seen.map((x) => x[1]), ['pushback', 'taxi-out', 'lined up', 'take-off', 'climb'])
assert.ok(!world2.parked.has('HSTQB'), 'gone from its stand')

// The field is busy while something taxis or is low and close, not while all stands still or flies high and far.
{
	const w = new World(airport)
	const T = 1e12
	const put = (fix) => w.tracks.set('x', { fixes: [{ t: T - 5000, x: 0, y: 0, z: 0, gs: 0, ground: true, ...fix }] })
	put({})
	assert.equal(w.busy(T), false, 'a standing aircraft is not busy')
	put({ gs: 6 })
	assert.equal(w.busy(T), true, 'a taxiing aircraft is busy')
	put({ ground: false, z: 400, x: 8000 })
	assert.equal(w.busy(T), true, 'one low and close is busy')
	put({ ground: false, z: 9000, x: 60_000 })
	assert.equal(w.busy(T), false, 'one high and far is not')
}

// Road traffic: vehicles drive on the left, move along their lane with time, and stay on it.
{
	const { trafficFor, vehicleAt } = await import('../public/traffic.js')
	const tr = trafficFor({ roads: [{ cls: 'primary', line: [[0, 0], [1000, 0]] }] })
	assert.equal(tr.lanes.length, 2, 'one lane each way')
	const east = tr.vehicles.find((v) => tr.lanes[v.lane].line[0][0] === 0)
	const a = vehicleAt(tr, east, 0, 1)
	const b = vehicleAt(tr, east, 2, 1)
	assert.ok(a.y > 0, 'driving east, it keeps left (north of the middle)')
	assert.ok(Math.abs(b.x - a.x - east.v * 2) < 1e-6 || b.x < a.x, 'it moves on at its speed (or wraps round)')
	assert.equal(vehicleAt(tr, { ...east, rank: 0.9 }, 0, 0.5), undefined, 'not out when the hour is quiet')
}

// How long a parked aircraft is kept: seen to stop 16 h; assumed 3 h (narrowbody) or 6 h (widebody), or until 9 am
// India time when it arrived for the night.
{
	const at = (h) => Date.UTC(2026, 10, 30, h) - 5.5 * 3600_000 // h o'clock in India on 30 Nov
	const H = 3600_000
	assert.equal(parkedUntil(at(12), false, 'A20N') - at(12), 16 * H, 'seen to stop: 16 h')
	assert.equal(parkedUntil(at(12), true, 'A20N') - at(12), 3 * H, 'assumed narrowbody at noon: 3 h')
	assert.equal(parkedUntil(at(12), true, 'B77W') - at(12), 6 * H, 'assumed widebody at noon: 6 h')
	assert.equal(parkedUntil(at(23), true, 'A20N'), at(33), 'assumed at 11 pm: until 9 am next day')
	assert.equal(parkedUntil(at(2), true, 'A20N'), at(9), 'assumed at 2 am: until 9 am')
}

// Stand calibration: three aircraft standing about 10 m east of a stand move it (and its graph node) there; two do
// not, and nor do three that disagree.
{
	const map = { stands: [{ ref: 'A', pos: [0, 0], node: 0 }, { ref: 'B', pos: [100, 0], node: 1 }, { ref: 'C', pos: [200, 0], node: 2 }], graph: { nodes: [[0, 0], [100, 0], [200, 0]] } }
	const fixes = { A: { a: [10, 1], b: [11, -1], c: [9, 0] }, B: { a: [110, 0], b: [111, 0] }, C: { a: [210, 0], b: [240, 30], c: [180, -40] } }
	assert.equal(calibrateStands(map, fixes), 1, 'only the stand three aircraft agree on moves')
	assert.deepEqual(map.stands[0].pos, [10, 0], 'stand A moved to where aircraft stand')
	assert.deepEqual(map.graph.nodes[0], [10, 0], 'its graph node moved with it')
	assert.deepEqual(map.stands[1].pos, [100, 0], 'two aircraft are not enough')
	assert.deepEqual(map.stands[2].pos, [200, 0], 'aircraft that disagree do not move it')
}
console.log('ok')
