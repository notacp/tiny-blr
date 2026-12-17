// The car parks (public/parking.js): no moving vehicle is ever drawn over a parked car, no two parked cars overlap, no
// bay is painted over a road or a building, and the road traffic is what it was. Before 14 Dec 2026 the bays were rows
// laid across each car park regardless of its roads: on the map pack of release 420e74b, 38 lanes ran through 1,295
// parked cars (40 lanes and 1,515 with the strict setting below; local/visual-audit). Every lane's every vehicle kind
// is driven once round its lane, sampled as the audit sampled it, at two settings:
// - audit: every 100 ms, vehicles drawn at least half faded in, parked cars 4.4 by 1.8 m;
// - strict: every 20 ms, any vehicle drawn at all, parked cars 4.8 by 1.92 m.
// On the committed map (tools/fixtures/airport.json), on the deployed map pack where it is here (worker/build/, not
// committed), and on a made-up car park with a straight aisle, a bend, a building and two car parks side by side.
// A control checks the test itself: a car put on a lane must be caught. Run with `npm test`.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { carsFor, BAY } from '../public/parking.js'
import { trafficFor, vehicleAt, SIZE } from '../public/traffic.js'
import { ROAD_WIDTH } from '../public/shared/layout.js'
import { field } from '../public/shared/laws.js'

const SETTINGS = {
	audit: { dt: 0.1, shown: (fade) => fade >= 0.5, parked: [2.2, 0.9] },
	strict: { dt: 0.02, shown: (fade) => fade > 0, parked: [2.4, 0.96] },
}
const box = (x, y, angle, [l, w]) => ({ x, y, c: Math.cos(angle), s: Math.sin(angle), l, w })
function overlap(a, b) {
	const dx = a.x - b.x, dy = a.y - b.y
	const c = Math.abs(a.c * b.c + a.s * b.s), s = Math.abs(a.s * b.c - a.c * b.s)
	return Math.abs(dx * a.c + dy * a.s) < a.l + b.l * c + b.w * s && Math.abs(dx * a.s - dy * a.c) < a.w + b.l * s + b.w * c &&
		Math.abs(dx * b.c + dy * b.s) < b.l + a.l * c + a.w * s && Math.abs(dx * b.s - dy * b.c) < b.w + a.l * s + a.w * c
}
/** Things in a grid of 12 m cells by their middle (none is longer than 24 m). */
function grid(items) {
	const cells = new Map()
	const key = (x, y) => Math.floor(x / 12) * 100_000 + Math.floor(y / 12)
	for (const it of items) (cells.get(key(it.x, it.y)) ?? cells.set(key(it.x, it.y), []).get(key(it.x, it.y))).push(it)
	return (x, y) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(key(x, y) + i * 100_000 + j) ?? []))
}

/** The parked cars some moving vehicle is drawn over, and the lanes it happens on, at `setting`; and what was driven. */
function crossings(traffic, cars, setting) {
	const { dt, shown, parked } = SETTINGS[setting]
	const near = grid(cars.map((car, i) => ({ ...box(car.x, car.y, car.angle, parked), i })))
	const hit = new Set(), lanes = new Set(), tested = new Set()
	let samples = 0
	for (const v of traffic.vehicles) {
		const lane = traffic.lanes[v.lane]
		const id = v.lane + '/' + v.kind
		if (lane.off || tested.has(id)) continue
		tested.add(id)
		for (let t = 0.001; t < lane.pace.total; t += dt) {
			const q = vehicleAt(traffic, v, lane.psi + v.slot * lane.h + t, 1)
			if (!q || !shown(q.fade)) continue
			samples++
			const me = box(q.x, q.y, ((90 - q.hdg) * Math.PI) / 180, SIZE[v.kind])
			for (const p of near(q.x, q.y)) if (overlap(me, p)) {
				hit.add(p.i)
				lanes.add(v.lane)
			}
		}
	}
	return { hit: hit.size, lanes: lanes.size, tested: tested.size, samples }
}

/** Pairs of parked cars that overlap (4.4 by 1.8 m each). */
function parkedOverlaps(cars) {
	const near = grid(cars.map((car, i) => ({ ...box(car.x, car.y, car.angle, [2.2, 0.9]), i })))
	let n = 0
	for (const [i, car] of cars.entries()) for (const p of near(car.x, car.y)) if (p.i > i && overlap(box(car.x, car.y, car.angle, [2.2, 0.9]), p)) n++
	return n
}

/** Bay lines with any point on a road's paint (ROAD_WIDTH, as basemap.js paints it), or in a building. */
function paintOnRoads(airport, cars) {
	const pieces = []
	for (const r of airport.roads) for (let i = 1; i < r.line.length; i++) pieces.push({ a: r.line[i - 1], b: r.line[i], half: (ROAD_WIDTH[r.cls] ?? 6) / 2, x: r.line[i][0], y: r.line[i][1] })
	const toPiece = ([x, y], { a, b }) => {
		const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1
		const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2))
		return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy)
	}
	// A road piece can be long: look at every piece whose box is near.
	const walls = field({ buildings: airport.buildings ?? [] })
	let roads = 0, buildings = 0
	for (const [x1, y1, x2, y2] of cars.bays) {
		const pts = [0, 0.25, 0.5, 0.75, 1].map((k) => [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k])
		const near = pieces.filter(({ a, b, half }) => Math.min(a[0], b[0]) - half - 6 < x1 && Math.max(a[0], b[0]) + half + 6 > x1 && Math.min(a[1], b[1]) - half - 6 < y1 && Math.max(a[1], b[1]) + half + 6 > y1)
		if (pts.some((p) => near.some((q) => toPiece(p, q) < q.half))) roads++
		if (walls.building([[[x1, y1], [x2, y2], [x2 + 0.01, y2], [x1 + 0.01, y1]]])) buildings++
	}
	return { roads, buildings }
}

function check(name, airport, expect = {}) {
	const t = performance.now()
	const cars = carsFor(airport)
	const layoutMs = performance.now() - t
	const traffic = trafficFor(airport)
	const audit = crossings(traffic, cars, 'audit')
	const strict = crossings(traffic, cars, 'strict')
	const bays = cars.lots.reduce((s, l) => s + l.bays, 0)
	console.log(`${name}: ${bays} bays, ${cars.length} parked, ${cars.bays.length} lines, laid out in ${layoutMs.toFixed(0)} ms; ${traffic.lanes.length} lanes, ${audit.tested} lane and kind pairs driven`)
	console.log(`  audit: ${audit.lanes} lanes over ${audit.hit} parked cars (${audit.samples} samples); strict: ${strict.lanes} over ${strict.hit} (${strict.samples})`)
	assert.equal(audit.hit, 0, `${name}: parked cars a moving vehicle is drawn over (audit)`)
	assert.equal(strict.hit, 0, `${name}: parked cars a moving vehicle is drawn over (strict)`)
	assert.equal(parkedOverlaps(cars), 0, `${name}: parked cars overlapping`)
	const paint = paintOnRoads(airport, cars)
	assert.equal(paint.roads, 0, `${name}: bay lines painted on a road`)
	assert.equal(paint.buildings, 0, `${name}: bay lines painted in a building`)
	// Every car stands in a bay: at a bay's middle, along its depth.
	for (const lot of cars.lots) assert.ok(lot.cars <= lot.bays, `${name}: more cars than bays in ${lot.osm}`)
	if (expect.bays) assert.ok(bays >= expect.bays, `${name}: ${bays} bays, fewer than ${expect.bays}`)
	if (expect.lanes) assert.equal(traffic.lanes.length, expect.lanes, `${name}: road traffic lanes`)
	if (expect.tested) assert.equal(audit.tested, expect.tested, `${name}: lane and kind pairs`)
	// The test catches what it is for: a car parked across the first lane with traffic, where a vehicle passes.
	const lane = traffic.lanes.findIndex((l) => !l.off && !l.whole)
	const p = traffic.lanes[lane].pace.pts[traffic.lanes[lane].pace.pts.length >> 1]
	const planted = Object.assign([...cars, { x: p[0], y: p[1], angle: 0 }], { bays: cars.bays })
	assert.ok(crossings({ ...traffic, vehicles: traffic.vehicles.filter((v) => v.lane === lane) }, planted, 'audit').hit >= 1, `${name}: a car planted on lane ${lane} was not caught`)
	return { cars, traffic }
}

// The committed map: the same roads and car parks as the deployed pack, but two airside roads.
const fixture = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
const { cars } = check('tools/fixtures/airport.json', fixture, { bays: 5800, lanes: 780, tested: 868 })
// The western car park (P7) and the central one (P4), where the audit found most crossings, keep their rows.
for (const [osm, least] of [[839927611, 600], [691961197, 1150]]) {
	const lot = cars.lots.find((l) => l.osm === osm)
	assert.ok(lot.bays >= least, `${lot.name}: ${lot.bays} bays, fewer than ${least}`)
}
// (49 fewer pairs than before e9fe6c8 in both: the made-up buses no longer drive the bus roads.)
// (And 61 and 62 more since vehicles are steered by their front wheels, traffic.js steered: 59 lanes that had no time
// clear of the lanes they touch have one, each vehicle pointing along where its rear axle is, not AHEAD_M ahead.)
const pack = new URL('../worker/build/airport.json', import.meta.url)
if (existsSync(pack)) check('worker/build/airport.json', JSON.parse(readFileSync(pack)), { bays: 5800, lanes: 783, tested: 868 })
else console.log('worker/build/airport.json: not here (node tools/deploy/map.mjs makes it); skipped')

// A made-up airfield: a 160 by 90 m car park with a straight two-way aisle through it long enough to carry traffic, a
// road bending round its east end, a kiosk in it, and a second car park sharing its south edge.
const made = {
	roads: [
		{ cls: 'service', line: [[-120, 0], [120, 0]] },
		{ cls: 'service', line: [[120, 0], [140, 20], [140, 120], [-120, 120]] },
		{ cls: 'tertiary', line: [[-150, -200], [-150, 200]] },
	],
	parking: [
		{ osm: 1, use: 'cars', poly: [[-80, -45], [80, -45], [80, 45], [-80, 45]] },
		{ osm: 2, use: 'cars', poly: [[-80, -45], [80, -45], [80, -100], [-80, -100]] },
	],
	buildings: [{ name: 'kiosk', h: 4, poly: [[10, 15], [30, 15], [30, 30], [10, 30]] }],
	rail: [],
	runways: [],
	taxiways: [],
	aprons: [],
	stands: [],
}
const small = check('made-up car parks', made)
// Rows face the straight aisle on both sides along nearly all of it (160 m: 61 bays a side less the kiosk's corner),
// and the car park with no road of its own still gets rows, reached from its edge.
const one = small.cars.lots.find((l) => l.osm === 1), two = small.cars.lots.find((l) => l.osm === 2)
assert.ok(one.aisle >= 2 * Math.floor(160 / BAY.width) - 12, `rows along the straight aisle: ${one.aisle}`)
assert.ok(two.bays >= 150, `the car park without a road: ${two.bays} bays`)
console.log('ok')
