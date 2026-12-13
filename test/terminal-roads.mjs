// Test every active lane for a full traversal, including the long roads passing through T1: no part of any vehicle is
// drawn in any building, a canopy (building=roof) excepted for what fits under it (laws.js CANOPY_M).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { trafficFor, SIZE, HEIGHT, vehicleAt } from '../public/traffic.js'
import { cornersOf, field } from '../public/shared/laws.js'

const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
const terminals = field({ buildings: airport.buildings.filter((b) => /^Terminal [12]$/.test(b.name)) })
const buildings = field(airport)
const canopies = airport.buildings.filter((b) => b.kind === 'roof')
let underCanopy = 0
const traffic = trafficFor(airport)
let hidden = 0, visible = 0, through = 0
const tested = new Set()
for (const c of traffic.vehicles) {
	const lane = traffic.lanes[c.lane]
	const key = c.lane + '/' + c.kind
	if (lane.off || tested.has(key)) continue
	tested.add(key)
	const [a, b] = SIZE[c.kind]
	let before = false, covered = false, after = false
	for (let t = 0.001; t < lane.pace.total; t += 0.1) {
		const at = vehicleAt(traffic, c, lane.psi + c.slot * lane.h + t, 1)
		if (!at) {
			hidden++
			if (before) covered = true
			continue
		}
		if (covered) after = true
		before = true
		visible++
		const angle = at.hdg * Math.PI / 180
		const f = [Math.sin(angle), Math.cos(angle)]
		const rect = cornersOf({ o: [at.x, at.y], f, r: [f[1], -f[0]], a, b })
		assert.equal(terminals.building([rect]), undefined, 'terminal crossing on lane ' + c.lane)
		const hit = buildings.building([rect], HEIGHT[c.kind])
		assert.equal(hit, undefined, `${c.kind} on lane ${c.lane} in ${hit?.name} at ${at.x.toFixed(0)},${at.y.toFixed(0)}`)
		if (field({ buildings: canopies }).building([rect])) underCanopy++
	}
	if (after) through++
}
assert.ok(through > 0 && hidden > 0 && visible > 50 * hidden)
// Vehicles still drive under the forecourt canopies, drawn: they are not hidden there.
assert.ok(underCanopy > 0)
console.log({ visible, hidden, through, underCanopy })

// A road passes through two buildings. In one direction the non-terminal comes first,
// so its interval must not be swallowed by a later, already recorded terminal interval.
{
	const building = (name, x) => ({ name, poly: [[x - 15, -15], [x + 15, -15], [x + 15, 15], [x - 15, 15]] })
	const mixed = trafficFor({
		roads: [{ cls: 'primary', line: [[0, 0], [600, 0]] }],
		buildings: [building('Warehouse', 150), building('Terminal 1', 450)],
	})
	const active = mixed.lanes.filter((lane) => !lane.off)
	assert.equal(active.length, 2)
	for (const lane of active) {
		const hiddenAt = (s) => lane.covered.some(([a, b]) => a <= s && s <= b)
		assert.ok(hiddenAt(138) && hiddenAt(438), 'both crossings covered in both directions')
		assert.ok(!hiddenAt(288), 'traffic visible between buildings')
	}
}
