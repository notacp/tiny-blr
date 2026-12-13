// Service-road turnoffs and the two bends reported on recorded traffic.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyXplane, readXplane } from '../src/xplane.mjs'
import { makeGraph } from '../src/graph.mjs'
import { field, wheels } from '../public/shared/laws.js'
import { serviceWays, turnAtLane } from '../public/service.js'

const road = { a: [0, 0], b: [120, 0] }
const route = serviceWays({ parking: [{ pos: [0, 8] }, { pos: [120, 8] }], roads: [road] })
for (const vehicle of [0, 1]) {
	const pos = [56, 21]
	assert.equal(route(pos, vehicle).at(-1)[0], 56)
	assert.deepEqual(route(pos, vehicle, true)[0], [56, 0])
}
assert.equal(route([56, 105], 0), undefined)
assert.equal(route([5, 12], 0, true)[0][0], 0)

// A waiting place beside a long road joins it square off, not at the road's far junction: driven to a stand further
// along, it never doubles back past the stand beside it (VT-NOV's baggage train, from its depot between stands 77A and
// 78A, crossed in front of VT-IBB's nose at 77A to the junction and turned back: 86 s of contact, 13 Dec).
const depot = serviceWays({ parking: [{ pos: [80, 8] }], roads: [{ a: [0, 0], b: [60, 0] }, { a: [60, 0], b: [300, 0] }] })
for (const away of [false, true]) {
	const way = depot([200, 21], 0, away)
	const xs = (away ? way.slice().reverse() : way).map(([x]) => x)
	assert.ok(xs.every((x, i) => !i || x >= xs[i - 1] - 2), `${away ? 'away' : 'in'}: ${JSON.stringify(way)}`)
	assert.ok(Math.abs(xs[1] - 80) < 2, 'joined square off')
}

// A projected exit needs enough road for an approach in either direction.
const oneWay = serviceWays({ parking: [{ pos: [0, 8] }], roads: [{ ...road, oneway: true }] })
assert.deepEqual(oneWay([56, 21], 0, true)[0], [0, 0])
const vertical = serviceWays({ parking: [{ pos: [8, 120] }], roads: [{ a: [0, 120], b: [0, 0] }] })
assert.deepEqual(vertical([15, 60], 0, true)[0], [0, 60])

// A belt loader overshot this turn and met the following bus head-on.
for (const side of [-1, 1]) {
	const approach = [[12, 48 * side], [8, 2 * side]]
	turnAtLane(approach, 25)
	assert.deepEqual(approach, [[12, 48 * side], [10, 25 * side]])
}
for (const start of [[10, -40], [-10, 40], [10, 20]]) {
	const road = [start, [8, 2]]
	turnAtLane(road, 25)
	assert.deepEqual(road.at(-1), [8, 2])
}

const offset = [[31, 116], [16, 5]]
turnAtLane(offset, 26)
assert.deepEqual(offset.at(-1), [16, 5])

const xp = readXplane()
if (xp) {
	const airport = () => JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
	const a = airport()
	const bare = field(a)
	const wheelsAtBend = wheels({ x: -2193.9, y: 933.6, hdg: 90, type: 'B38M', cat: 'A3' })
	assert.equal(wheelsAtBend.filter(bare.onPavement).length, 1)
	applyXplane(a, xp)
	// Both roads must still meet at the same junction beside stand 87.
	const junctions = (map, x, y) => map.roads.filter((r) => r.line.some((p) => p[0] === x && p[1] === y)).length
	assert.equal(junctions(a, 499.6, 593.5), 2)
	assert.equal(junctions(a, 515.1, 599.2), 0)
	const changed = airport()
	changed.roads.find((r) => r.line.some(([x, y]) => x === 514.2 && y === 551.5)).line = []
	applyXplane(changed, xp)
	assert.equal(junctions(changed, 499.6, 593.5), 0)
	const checked = field(a)
	assert.ok(wheelsAtBend.every(checked.onPavement))
	assert.equal(checked.onPavement([-2240, 934]), false)
	assert.equal(checked.onRunway([-2194, 934]), false)
	const g = makeGraph(a.graph)
	const gate = a.stands.find((s) => s.ref === '26')
	const start = g.nearest([296, 501])
	const path = g.taxi(start, gate.node)
	assert.ok(path.len < 500)
	assert.ok(g.nodes[path.path.at(-2)][1] > 495)
	// Neither the apron name alone nor a straight bearing permits a shortcut.
	const blocked = airport()
	blocked.buildings.push({ poly: [[-40, 440], [-15, 440], [-15, 450], [-40, 450]] })
	applyXplane(blocked, xp)
	assert.ok(makeGraph(blocked.graph).taxi(start, gate.node).len > 900)
	const old = airport()
	applyXplane(old, { ...xp, pavements: [] })
	const original = makeGraph(old.graph)
	assert.ok(original.taxi(start, gate.node).len > 900)
	assert.deepEqual(a.graph.edges.filter((e) => e[2] !== 2), old.graph.edges.filter((e) => e[2] !== 2))
	assert.ok(!g.taxi(start, g.nearest([-34, 459])).path.includes(gate.node))
	console.log('A11 main wheels and L1 stand entry OK')
}
console.log('Service access OK')
