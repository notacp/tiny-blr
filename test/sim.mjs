// A dry run of the model on a made-up airfield: one landing heard only now and then, and one departure known only
// from its milestones. Run with `npm test`.
import assert from 'node:assert/strict'
import { convert } from '../src/osm.mjs'
import { World, DELAY_MS, calibrateStands, parkedUntil } from '../src/world.mjs'
import { slim } from '../src/live.mjs'
import { applyXplane } from '../src/xplane.mjs'
import { route, routeDue, ROUTE_AGAIN_MS } from '../src/feeds.mjs'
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
	const { trafficFor, vehicleAt, giveWay, SIZE } = await import('../public/traffic.js')
	const tr = trafficFor({ roads: [{ cls: 'primary', line: [[0, 0], [1000, 0]] }] })
	assert.equal(tr.lanes.length, 2, 'one lane each way')
	const east = tr.vehicles.find((v) => tr.lanes[v.lane].line[0][0] < tr.lanes[v.lane].line.at(-1)[0])
	let t = 0
	while (!vehicleAt(tr, east, t, 1) || !vehicleAt(tr, east, t + 2, 1)) t++
	const a = vehicleAt(tr, east, t, 1)
	const b = vehicleAt(tr, east, t + 2, 1)
	assert.ok(a.y > 0, 'driving east, it keeps left (north of the middle)')
	assert.ok(Math.abs(b.x - a.x - east.v * 2) < 1e-6, 'it moves on at its speed')
	assert.equal(a.hdg, 90, 'and points east')
	assert.equal(vehicleAt(tr, { ...east, rank: 0.9 }, t, 0.5), undefined, 'not out when the hour is quiet')
	// Kept apart by construction (traffic.js): at any moment, at any frame rate, every two on a lane are a gap apart.
	const mine = tr.vehicles.filter((v) => v.lane === east.lane)
	assert.ok(mine.length > 3, 'a busy lane')
	for (let t = 0; t < 600; t += 0.37) {
		const xs = mine.map((v) => vehicleAt(tr, v, t, 1)?.x).filter((x) => x !== undefined).sort((p, q) => p - q)
		for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 2 * SIZE.car[0] + 2, `two on a lane ${(xs[i] - xs[i - 1]).toFixed(1)} m apart at ${t.toFixed(2)} s`)
	}
	assert.deepEqual(vehicleAt(tr, east, 1234.5, 1), vehicleAt(tr, east, 1234.5, 1), 'the same place for the same time')
	// Giving way: an aircraft's way across the lane at x 500 stops the cars coming to it short of it; they queue, one
	// behind the other, and once it has gone they move off and make up the time they lost.
	const way = { id: 'X', box: [480, -30, 520, 30], rects: [{ o: [500, 0], f: [0, 1], r: [1, 0], a: 30, b: 20 }] }
	let now = 0
	const step = (ways, s) => {
		for (let k = 0; k < s * 10; k++, now += 0.1) giveWay(tr, now, 0.1, 1, ways)
	}
	step([way], 120)
	const held = mine.filter((v) => v.lag > 0)
	assert.ok(held.length >= 2, 'cars are held back')
	for (const v of mine) {
		const at = vehicleAt(tr, v, now, 1)
		if (at) assert.ok(at.x < 480 - 6 - SIZE.car[0] + 1 || at.x > 520, `none in the aircraft's way: one at x ${at.x.toFixed(1)}`)
	}
	const xs = held.map((v) => vehicleAt(tr, v, now, 1)?.x).filter((x) => x !== undefined).sort((p, q) => p - q)
	for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 2 * SIZE.car[0] + 2, `queued ${(xs[i] - xs[i - 1]).toFixed(1)} m apart`)
	step([], 600)
	assert.ok(mine.every((v) => !v.lag), 'once clear, all make up their time')
}

// A vehicle's pace (docs/BLEND.md §3.5): from rest to rest, never over the cruise, slower in the bend, within the limits.
{
	const { pace, reached, along, facing } = await import('../public/pace.js')
	const p = pace([[0, 0], [100, 0], [100, 100]], { cruise: 8 })
	assert.ok(Math.abs(p.length - 200) < 1e-9 && p.total > 200 / 8, 'the whole line, in more time than at one speed')
	const speed = (t) => (reached(p, t + 0.05) - reached(p, t - 0.05)) / 0.1
	assert.ok(speed(0.5) < 2 && speed(p.total - 0.5) < 2.5, 'slow just after the start and just before the stop')
	const corner = p.time[50]
	assert.ok(speed(corner) < 4 && speed(corner / 2) > 7, 'slower in the bend than on the straight')
	for (let t = 1; t < p.total - 1; t += 0.5) assert.ok(speed(t) <= 8 + 1e-6 && speed(t + 0.5) - speed(t) < 1.5 * 0.5 + 0.6, `speeding up within the limit at ${t} s`)
	assert.deepEqual(along(p, 1e9), [100, 100], 'it ends on the spot')
	assert.equal(reached(p, 1e9), 200)
	const f = facing(p, 98)
	assert.ok(f[0] > 0 && f[1] > 0, 'turning into the bend before it')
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
// Departures take turns: three heard taxiing west on A together queue for the runway, the first at the holding point
// and the others behind it, are never drawn on top of each other, and none lines up or takes off on its plan alone.
{
	const w = new World(airport)
	const T = Date.UTC(2026, 10, 30, 6, 0)
	const ids = ['801001', '801002', '801003']
	ids.forEach((hex, i) => w.routes.set(`IGO${i + 1}`, { from: { code: 'BLR' }, to: { code: 'DEL' } }))
	const heard = (now) => ids.map((hex, i) => ({ hex, callsign: `IGO${i + 1}`, reg: `VTQ${i}`, type: 'A20N', cat: 'A3', t: now, x: 300 + i * 220, y: 200, ground: true, gs: 6, trk: 270, vs: 0, src: 'test' }))
	for (let k = 0; k < 3; k++) w.ingest(heard(T + k * 1000), T + k * 1000)
	const tracks = ids.map((h) => w.tracks.get(h))
	assert.ok(tracks.every((t) => t.plan.info.rw === '09'), 'all leave from 09')
	assert.ok(tracks.every((t) => t.plan.info.go === undefined && t.plan.phases.at(-1)[1] === 'holding'), 'all wait, none takes off')
	const ends = tracks.map((t) => t.line.at(-1))
	assert.ok(ends.every((q) => q[3] === 0 && q[2] > 50), 'all stop short of the runway')
	for (let t = T + 15_000; t < T + 300_000; t += 2000) {
		const ps = tracks.map((tr) => on(tr.line, t).p)
		for (let i = 0; i < ps.length; i++)
			for (let j = i + 1; j < ps.length; j++) if (ps[i][2] < 1 && ps[j][2] < 1) assert.ok(Math.hypot(ps[i][0] - ps[j][0], ps[i][1] - ps[j][1]) > 38, `apart at +${((t - T) / 1000).toFixed(0)} s`)
	}
}
// A stand holds one aircraft: one heard standing on a stand, or left there by its plan, takes off it whatever was
// thought to be parked there before.
{
	const w = new World(airport)
	const T = Date.UTC(2026, 10, 30, 6, 0)
	const bay = airport.stands[2]
	w.settle({ hex: 'aaa001', reg: 'VTOLD', type: 'A20N', cat: 'A3' }, bay.ref, bay.pos, bay.hdg, false, T)
	w.settle({ hex: 'aaa003', reg: 'VTNXT', type: 'A20N', cat: 'A3' }, airport.stands[3].ref, airport.stands[3].pos, airport.stands[3].hdg, true, T)
	w.settle({ hex: 'aaa002', reg: 'VTNEW', type: 'A21N', cat: 'A3' }, bay.ref, bay.pos, bay.hdg, true, T + 3600_000)
	assert.ok(!w.parked.has('VTOLD'), 'the older one on the same stand is gone')
	assert.ok(w.parked.has('VTNEW') && w.parked.has('VTNXT'), 'the newer one, and the one next door, stay')
}
// The separation guard: one taxiing up behind another standing on its line slows, stops short of it, never rolls
// backwards, and once the other has gone on, moves off again behind it.
{
	const { separate } = await import('../public/separation.js')
	const { makeMover } = await import('../public/motion.js')
	const { footprint, overlap } = await import('../public/shared/footprint.js')
	const phases = [[0, 'taxi-in']]
	// Seconds, metres, m/s: the one ahead stands at x = 0 facing east until 60 s, then taxis on east; the other taxis
	// east from x = -300 at 8 m/s and would reach x = 0 at 37.5 s.
	const lead = { id: 'A', type: 'A20N', cat: 'A3', phases, path: [[0, 0, 0, 0, 0, 0, 0, 90], [60, 0, 0, 0, 0, 0, 0, 90], [80, 80, 0, 0, 8, 0, 0], [200, 1040, 0, 0, 8, 0, 0]] }
	const back = { id: 'B', type: 'A20N', cat: 'A3', phases, path: [[0, -300, 0, 0, 8, 0, 0], [37.5, 0, 0, 0, 8, 0, 0], [200, 1300, 0, 0, 8, 0, 0]] }
	const list = [lead, back].map((ac) => ({ id: ac.id, ac, mover: makeMover() }))
	const phaseOf = (ac, t) => phases[0][1]
	let wasX = -Infinity
	let touched = false
	let waited = false
	const dt = 1 / 30
	for (let t = 0; t < 160; t += dt) {
		separate(list, t, dt, phaseOf)
		for (const e of list) {
			const m = e.mover.step(e.ac, e.tau, dt, { wheelbase: 12.6, rate: e.rate })
			e.pose = { p: m.pos, hdg: m.hdg }
		}
		const [a, b] = list
		if (t > 1 && overlap(footprint(a.pose.p, a.pose.hdg, 'A20N'), footprint(b.pose.p, b.pose.hdg, 'A20N'))) touched = true
		assert.ok(b.pose.p[0] >= wasX - 0.01, `never backwards (at ${t.toFixed(1)} s)`)
		wasX = b.pose.p[0]
		if (b.rate === 0) waited = true
	}
	assert.ok(waited, 'it stopped and waited')
	assert.ok(!touched, 'the two never overlap')
	assert.ok(list[1].pose.p[0] > 500 && list[1].lag < 60, `it moved off again and follows (x ${list[1].pose.p[0].toFixed(0)} m, ${list[1].lag.toFixed(0)} s behind its line)`)
}
// Head-on: one taxis east along y = 0; the other comes south down x = 100, turns west onto y = 0 and meets it. The
// second (later by name, of equal rank) gives way: it backs off up the side taxiway, the first goes by, then it goes on.
{
	const { separate } = await import('../public/separation.js')
	const { makeMover } = await import('../public/motion.js')
	const { footprint, overlap } = await import('../public/shared/footprint.js')
	const phases = [[0, 'taxi-in']]
	const east = { id: 'A', type: 'A20N', cat: 'A3', phases, path: [[0, -400, 0, 0, 8, 0, 0], [125, 600, 0, 0, 8, 0, 0], [300, 2000, 0, 0, 8, 0, 0]] }
	const west = { id: 'B', type: 'A20N', cat: 'A3', phases, path: [[0, 100, 300, 0, 0, -8, 0], [33, 100, 36, 0, 0, -8, 0], [40, 64, 0, 0, -8, 0, 0], [125, -616, 0, 0, -8, 0, 0], [300, -2016, 0, 0, -8, 0, 0]] }
	const list = [east, west].map((ac) => ({ id: ac.id, ac, mover: makeMover() }))
	let touched
	let backed = false
	const dt = 1 / 30
	for (let t = 0; t < 260; t += dt) {
		separate(list, t, dt, () => 'taxi-in')
		for (const e of list) {
			const m = e.mover.step(e.ac, e.tau, dt, { wheelbase: 12.6, rate: e.rate })
			e.pose = { p: m.pos, hdg: m.hdg }
		}
		if (list[1].rate < 0) backed = true
		if (t > 1 && !touched && overlap(footprint(list[0].pose.p, list[0].pose.hdg, 'A20N'), footprint(list[1].pose.p, list[1].pose.hdg, 'A20N'))) touched = t
	}
	assert.ok(backed, 'the one giving way backed off')
	assert.equal(touched, undefined, `the two never overlap (they did at ${touched?.toFixed(1)} s)`)
	assert.ok(list[0].pose.p[0] > 400 && list[1].pose.p[0] < -300, `both went on their way (${list.map((e) => e.pose.p[0].toFixed(0)).join(', ')})`)
}

// A page opened before an aircraft's line begins draws it facing the way the line first goes, not north (VT-NHR, drawn
// facing north on 09L for 80 s, then swung to 100°, 13 Dec hosted recording).
{
	const { makeMover } = await import('../public/motion.js')
	const ac = { path: [[100, 560, -975, 0, 0, 0, 0], [110, 560, -975, 0, 0, 0, 0], [140, 860, -1027, 0, 10, -1.7, 0]] }
	const hdg = makeMover().step(ac, 20, 0, { wheelbase: 12 }).hdg
	assert.ok(Math.abs(hdg - 100) < 2, `drawn facing ${hdg.toFixed(0)}° before its line begins`)
}
// Catching up after a wait, it is never drawn faster than law 3 allows for taxiing (VT-IMR, its line at 53 km/h, was
// drawn catching up at 62 km/h on the 13 Dec hosted recording).
{
	const { separate } = await import('../public/separation.js')
	const { makeMover } = await import('../public/motion.js')
	const { LIMITS } = await import('../public/shared/laws.js')
	const ac = { id: 'C', type: 'A20N', cat: 'A3', phases: [[0, 'taxi-in']], path: [[0, 0, 0, 0, 14.7, 0, 0], [200, 2940, 0, 0, 14.7, 0, 0]] }
	const e = { id: 'C', ac, mover: makeMover(), lag: 30, rate: 1 }
	const dt = 1 / 30
	let fastest = 0
	let was
	for (let t = 0; t < 120; t += dt) {
		separate([e], t, dt, () => 'taxi-in')
		const m = e.mover.step(e.ac, e.tau, dt, { wheelbase: 12.6, rate: e.rate })
		if (was && t > 1) fastest = Math.max(fastest, Math.hypot(m.pos[0] - was[0], m.pos[1] - was[1]) / dt)
		was = m.pos
		e.pose = { p: m.pos, hdg: m.hdg }
	}
	assert.ok(fastest <= LIMITS.taxi, `drawn catching up at ${(fastest * 3.6).toFixed(1)} km/h`)
	assert.ok(e.lag < 30, `it still makes up time (${e.lag.toFixed(1)} s behind)`)
}

// A line the page already has is not sent again; one it has not, or has an older one of, is.
{
	const snap = () => ({ aircraft: [{ id: 'A', path: [[0, 1, 2]] }, { id: 'B', path: [[0, 5, 6]] }] })
	const first = slim(snap())
	assert.ok(first.aircraft.every((a) => a.path && a.pv), 'a page with nothing is sent every line')
	const again = slim(snap(), `A:${first.aircraft[0].pv},B:older`)
	assert.equal(again.aircraft[0].path, undefined, 'a line already held is left out')
	assert.ok(again.aircraft[1].path, 'a line that has changed is sent')
}
// The X-Plane layout over the map: an unnamed stand takes the nearest unclaimed name and the nose wheel's point, a
// stand whose heading is off is turned and entered along its axis, and a stand the map lacks is added and linked in.
{
	const map = {
		stands: [{ ref: '1', pos: [0, 0], hdg: 90, node: 2 }, { ref: '#2', pos: [50, 5], hdg: 0, node: 3 }],
		taxiways: [{ ref: '', line: [[-100, -100], [200, -100]] }],
		graph: { nodes: [[-100, -100], [200, -100], [0, 0], [50, 5]], edges: [[0, 1, 0, -1], [0, 2, 2, -1], [1, 3, 2, -1]], refs: [] },
	}
	const did = applyXplane(map, {
		stands: [{ ref: '01', pos: [0, 10], hdg: 0, size: 'C' }, { ref: '2A', pos: [50, 20], hdg: 0, size: 'E', airlines: ['igo'] }, { ref: '9', pos: [100, 20], hdg: 0, size: 'B' }],
		taxi: { edges: [{ a: [0, -100], b: [40, -100], kind: 'taxiway_E', name: 'Z' }] }, roads: [], vehicleParking: [], vehicleDestinations: [],
	})
	assert.deepEqual([did.named, did.added, did.turned, did.unnamed.length, did.taxiways], [1, 1, 1, 0, ['Z']])
	const [one, two, nine] = ['1', '2A', '9'].map((r) => map.stands.find((s) => s.ref === r))
	assert.deepEqual([one.pos, one.hdg, two.size, two.airlines], [[0, 10], 0, 'E', ['igo']], 'named stands take the layout\'s point, heading and size')
	assert.deepEqual(map.graph.nodes[one.node], [0, 10], 'its node in the graph moves with it')
	for (const s of [one, nine]) {
		const into = map.graph.edges.find((e) => e[2] === 2 && e[1] === s.node)
		assert.deepEqual(map.graph.nodes[into[0]], [s.pos[0], s.pos[1] - 30], `stand ${s.ref} is entered along its heading`)
	}
	assert.equal(map.graph.edges[0][3], map.graph.refs.indexOf('Z'), 'the graph\'s edge takes the new taxiway name')
}
// Routes (docs/ROUTES.md): made-up answers (no route from adsbdb is kept in this repository). VRS's does not touch
// Bengaluru, so adsbdb, when switched on, is asked and gives Bengaluru to Testpur; off (the default), it is not asked;
// a route that VRS has is not asked of adsbdb; one neither has is null.
{
	const vrs = { callsign: 'TST508', number: '508', airline_code: 'IGO', _airports: [{ iata: 'DEL', location: 'New Delhi', countryiso2: 'IN' }, { iata: 'BBI', location: 'Bhubaneswar', countryiso2: 'IN' }] }
	const port = (iata, city) => ({ iata_code: iata, municipality: city, name: city, country_iso_name: 'IN' })
	const adsbdb = { response: { flightroute: { callsign: 'TST508', callsign_iata: '6E508', airline: { name: 'IndiGo', icao: 'IGO', iata: '6E' }, origin: port('BLR', 'Bangalore'), destination: port('ZZT', 'Testpur') } } }
	const asked = []
	const ask = (answers) => async (url) => {
		asked.push(url)
		return answers[url.includes('adsbdb') ? 1 : 0]
	}
	const r = await route('TST508', ask([vrs, adsbdb]), true)
	assert.deepEqual([r.from.code, r.to.code, r.to.city, r.flight, r.src], ['BLR', 'ZZT', 'Testpur', '6E508', 'adsbdb'])
	asked.length = 0
	assert.equal(await route('TST508', ask([vrs, adsbdb])), null, 'adsbdb is off by default')
	assert.equal(asked.some((u) => u.includes('adsbdb')), false, 'adsbdb not asked while off')
	asked.length = 0
	const here = await route('IGO1', ask([{ ...vrs, _airports: [{ iata: 'BLR', countryiso2: 'IN' }, { iata: 'BOM', countryiso2: 'IN' }] }, adsbdb]), true)
	assert.deepEqual([here.to.code, here.src, asked.length], ['BOM', 'vrs', 1], 'adsbdb is asked only when VRS has nothing usable')
	assert.equal(await route('IGO2', ask([vrs, undefined]), true), null, 'unknown to both is null')
	// A departure whose route ends at Bengaluru is shown none, and its callsign is noted to be looked up again.
	const w = new World(airport)
	w.routes.set('IGO9', { from: { code: 'GOX' }, to: { code: 'BLR' }, src: 'vrs' })
	const flying = [{ ground: false }]
	assert.equal(w.routeFor({ callsign: 'IGO9', role: 'dep', obs: { atot: 1 }, fixes: flying }), undefined)
	assert.ok(w.wrongWay.has('IGO9'))
	assert.equal(w.routeFor({ callsign: 'IGO9', role: 'arr', obs: {}, fixes: flying }).from.code, 'GOX', 'the same route fits an arrival')
	// One only guessed to be leaving (first heard climbing, far out) is not judged.
	assert.equal(w.routeFor({ callsign: 'IGO9', role: 'dep', obs: {}, fixes: flying }).to.code, 'BLR')
	// On its stand after landing, an aircraft may already show its next flight's callsign: that route is shown.
	w.routes.set('IGO10', { from: { code: 'BLR' }, to: { code: 'DEL' }, src: 'vrs' })
	assert.equal(w.routeFor({ callsign: 'IGO10', role: 'arr', obs: { lan: 1, onb: 2 }, fixes: [{ ground: true }] }).to.code, 'DEL')
	// ...and one pushing back still under its inbound callsign is shown none, but the callsign is not given up.
	w.wrongWay.clear()
	assert.equal(w.routeFor({ callsign: 'IGO9', role: 'dep', obs: { aobt: 1 }, fixes: [{ ground: true }] }), undefined)
	assert.equal(w.wrongWay.size, 0)
	// An unknown is asked about again after a week; a found route never.
	const now = Date.now()
	assert.deepEqual([routeDue(undefined, now), routeDue(null, now), routeDue({ none: true, at: now - ROUTE_AGAIN_MS - 1 }, now), routeDue({ none: true, at: now - 1000 }, now), routeDue(r, now)], [true, true, true, false, false])
}
console.log('ok')
