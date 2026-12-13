import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { convert, MAP_VERSION } from '../src/osm.mjs'
import { readXplane } from '../src/xplane.mjs'
import { inside } from '../public/shared/laws.js'
import { YARD, yardFrame, yardEquipment, boundaryRuns } from '../public/shared/layout.js'

const points = [[13.2, 77.7], [13.2, 77.71], [13.21, 77.71], [13.21, 77.7]]
const way = (id, tags) => ({ type: 'way', id, nodes: [1, 2, 3, 4, 1], tags })
const restricted = { amenity: 'parking', access: 'no' }
const sample = convert({ elements: [
	...points.map(([lat, lon], i) => ({ type: 'node', id: i + 1, lat, lon })),
	way(YARD, restricted), way(6, restricted), way(7, { ...restricted, name: 'Ground Vehicle Parking' }),
	way(8, { barrier: 'wall', aeroway: 'aerodrome' }),
] })
assert.deepEqual(sample.parking.map((lot) => lot.use), ['ground-service', 'cars', 'ground-service'])
assert.deepEqual(sample.barriers[0].line, sample.airfield[0])

const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
assert.equal(airport.version, MAP_VERSION)
const yards = airport.parking.filter((lot) => lot.use === 'ground-service')
assert.deepEqual(yards.map((lot) => lot.osm), [YARD])
assert.equal(airport.parking.find((lot) => lot.osm === 1112470903).use, 'cars')
const [yard] = yards
const frame = yardFrame(yard)
assert.ok(frame)

// Load the same vehicle pack the page would fetch in a browser.
const fetch = globalThis.fetch
globalThis.fetch = async (url) => ({ json: async () => JSON.parse(readFileSync(url)) })
const { storedVehicles } = await import('../public/aircraft3d.js')
globalThis.fetch = fetch
// The ground-service yard keeps its own layout: no parked car and no bay line in it (public/parking.js).
const { carsFor } = await import('../public/parking.js')
const cars = carsFor(airport)
assert.ok(cars.length > 3000)
assert.deepEqual(cars.filter(({ x, y }) => inside([x, y], yard.poly)), [])
assert.deepEqual(cars.bays.filter(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2], [(x1 + x2) / 2, (y1 + y2) / 2]].some((p) => inside(p, yard.poly))), [])

// The installed X-Plane pack adds the roads and departure paths from the
// working bays. Check the full parked models against those paths when present.
const xp = readXplane()
const roads = xp?.roads ?? []
const nodes = roads.flatMap(({ a, b }) => [a, b])
const paths = [...roads]
for (const { pos } of xp?.vehicleParking ?? []) {
	const distance = ([x, y]) => Math.hypot(x - pos[0], y - pos[1])
	const nearest = nodes.reduce((a, b) => distance(a) < distance(b) ? a : b)
	if (distance(nearest) <= 90) paths.push({ a: pos, b: nearest })
}
const nearby = paths.filter(({ a, b }) => Math.max(a[0], b[0]) >= frame.x - 10 && Math.min(a[0], b[0]) <= frame.x + 200 &&
	Math.max(a[1], b[1]) >= frame.y - 10 && Math.min(a[1], b[1]) <= frame.y + 62)
const vertices = storedVehicles(yardEquipment(frame)).getAttribute('position')
assert.ok(vertices.count > 0)
let clearance = Infinity
for (let i = 0; i < vertices.count; i++) {
	const x = vertices.getX(i), y = -vertices.getZ(i)
	assert.ok(inside([x, y], yard.poly))
	for (const { a, b } of nearby) {
		const dx = b[0] - a[0], dy = b[1] - a[1]
		const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
		clearance = Math.min(clearance, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy))
	}
}
if (xp) assert.ok(Number.isFinite(clearance) && clearance >= 4, 'yard clearance ' + clearance)

const barriers = [{ kind: 'wall', line: [[0, 0], [100, 0]] }]
const line = [[50, -20], [50, 20]]
for (const crossing of [{ roads: [{ cls: 'primary', line }] }, { service: { roads: [{ a: line[0], b: line[1] }] } }, { rail: [line] }]) {
	const runs = boundaryRuns({ barriers, ...crossing })
	assert.equal(runs.length, 2)
	assert.ok(runs[0].len <= (crossing.roads ? 43 : 45))
	assert.ok(runs[1].x >= (crossing.roads ? 57 : 55))
	assert.equal(runs[1].x + runs[1].len, 100)
}
assert.deepEqual(boundaryRuns({}), [])
assert.deepEqual(airport.barriers.map((b) => b.osm).sort(), [1389717032, 251882750, 252746837])
assert.ok(boundaryRuns(airport).some((r) => r.kind === 'verge'))
console.log('Layout OK, no parked car or bay in the yard, road openings clear.', xp ? 'Equipment clearance ' + clearance.toFixed(1) + ' m.' : 'No X-Plane pack.')

await import('./terminal-roads.mjs')

await import('./airfield.mjs')
