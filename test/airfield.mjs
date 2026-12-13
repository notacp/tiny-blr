// Service-road turnoffs and the two bends reported on recorded traffic.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyXplane, readXplane } from '../src/xplane.mjs'
import { makeGraph } from '../src/graph.mjs'
import { field, wheels } from '../public/shared/laws.js'
import { serviceWays } from '../public/service.js'

const road = { a: [0, 0], b: [120, 0] }
const route = serviceWays({ parking: [{ pos: [0, 8] }, { pos: [120, 8] }], roads: [road] })
for (const vehicle of [0, 1]) {
	const pos = [56, 21]
	assert.equal(route(pos, vehicle).at(-1)[0], 56)
	assert.deepEqual(route(pos, vehicle, true)[0], [56, 0])
}
assert.equal(route([56, 105], 0), undefined)
assert.equal(route([5, 12], 0, true)[0][0], 0)

// A projected exit needs enough road for an approach in either direction.
const oneWay = serviceWays({ parking: [{ pos: [0, 8] }], roads: [{ ...road, oneway: true }] })
assert.deepEqual(oneWay([56, 21], 0, true)[0], [0, 0])
const vertical = serviceWays({ parking: [{ pos: [8, 120] }], roads: [{ a: [0, 120], b: [0, 0] }] })
assert.deepEqual(vertical([15, 60], 0, true)[0], [0, 60])

const xp = readXplane()
if (xp) {
	const airport = () => JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
	const a = airport()
	const bare = field(a)
	const wheelsAtBend = wheels({ x: -2193.9, y: 933.6, hdg: 90, type: 'B38M', cat: 'A3' })
	assert.equal(wheelsAtBend.filter(bare.onPavement).length, 1)
	applyXplane(a, xp)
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
