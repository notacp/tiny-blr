// Ground joins, footprint checks and observed taxiway use. All distances in metres.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeGraph, TAXI, STAND } from '../src/graph.mjs'
import { taxiHistory } from '../src/taxi-history.mjs'
import { groundChecks } from '../src/ground.mjs'
import { World } from '../src/world.mjs'
import { at } from '../public/shared/line.js'

// VT-NHK stayed eastbound on H before turning north on Q. The shortest
// path turned early. No intermediate observations are supplied to the planner.
const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
const w = new World(airport)
const turn = w.connector([1570.52, -792.48], [1, 0], [2031.13, -310.91], 9)
assert.ok(turn.pts.some(([x, y]) => x > 1950 && y < -785))
assert.equal(w.connector([1570, -792], [1, 0], [10000, 10000], 8), undefined)

// A bad report cannot remove an existing track. Give a later valid join
// the time it needs, even when two reports are only seconds apart.
w.hosted = true
const first = { hex: '000001', type: 'A320', cat: 'A3', ground: true, x: 1570.52, y: -792.48, t: 1_000_000, trk: 90, gs: 8 }
w.ingest([first], first.t)
const live = w.tracks.get(first.hex)
w.ingest([{ ...first, t: first.t + 5000, x: 9000 }], first.t + 5000)
assert.equal(w.tracks.get(first.hex), live)
assert.equal(live.fixes.length, 1)
assert.equal(w.ground.stats.ignored, 1)
const next = { ...first, x: 2031.13, y: -310.91, t: first.t + 10000, trk: 0 }
w.ingest([next], next.t)
assert.ok(live.line.at(-1)[0] > next.t && w.ground.stats.late > 0)
assert.deepEqual(live.line.at(-1).slice(1, 3), [next.x, next.y])
assert.equal(w.ground.inspect(live, live.line, first.t), undefined)

// Equally good branches, with a shorter but forbidden cut through a stand.
const graph = {
	nodes: [[0, 0], [40, 20], [40, -20], [80, 0], [40, 0]],
	edges: [[0, 1, TAXI], [1, 3, TAXI], [0, 2, TAXI], [2, 3, TAXI], [0, 4, STAND], [4, 3, STAND]],
}
const g = makeGraph(graph)
const usage = taxiHistory(g)
const a = { ground: true, t: 0, x: 0, y: 0 }
const b = { ground: true, t: 7000, x: 40, y: -20 }
for (const bad of [{ t: 25000 }, { ground: false }, { snapped: true }, { t: 1000 }]) usage.observe(a, { ...b, ...bad })
assert.deepEqual(usage.dump(), [])
usage.observe(a, b)
usage.observe(a, b)
assert.equal(usage.penalty(0, 1), 0)
usage.observe(a, b)
assert.equal(usage.penalty(0, 1), 0.15)
assert.equal(usage.penalty(2, 0), 0)
assert.deepEqual(g.taxi(0, 3, { usage }).path, [0, 2, 3])
assert.deepEqual(g.taxi(0, 3, { usage, allow: (i, j) => j !== 2 }).path, [0, 1, 3])
assert.equal(g.taxi(0, 3, { usage, allow: () => false }), undefined)
const seeded = taxiHistory(g, usage.dump())
assert.deepEqual(seeded.dump(true), [])
seeded.observe(a, b)
const delta = seeded.dump(true)
seeded.restore(delta)
seeded.restore(delta)
assert.deepEqual(seeded.dump(), [[0, 0, 40, -20, 4]])

// The endpoints are legal, but the wing would clip a building midway along
// the interpolated line. Stop before it and leave the displayed past intact.
const map = {
	graph,
	taxiways: [{ line: [[-50, 0], [150, 0]], width: 24 }],
	buildings: [{ name: 'shed', poly: [[40, 6], [55, 6], [55, 18], [40, 18]] }],
}
const checks = groundChecks(map, g)
const line = [[0, 0, 0, 0, 5, 0, 0], [20000, 100, 0, 0, 5, 0, 0]]
const tr = { type: 'A320', line, phases: [[0, 'taxi-out']] }
assert.ok(checks.clear([0, 0], 90, tr) && checks.clear([100, 0], 90, tr))
checks.protect(tr, 2000)
assert.ok(tr.held)
assert.ok(Math.abs(at(tr.line, 1000).p[0] - at(line, 1000).p[0]) < 1e-6)
assert.equal(at(tr.line, 20000).v, 0)
assert.ok(at(tr.line, 20000).p[0] < 40)
assert.equal(checks.inspect(tr, tr.line, 0), undefined)
assert.equal(tr.phases.at(-1)[1], 'on the ground')
assert.equal(checks.position({ x: 500, y: 500, trk: 90 }, tr), false)
const stray = { x: 0, y: 19, trk: 90 }
assert.ok(checks.position(stray, tr) && stray.snapped)
assert.deepEqual([stray.x, stray.y], [0, 0])
console.log('ok')
