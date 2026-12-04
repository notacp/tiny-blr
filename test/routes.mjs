// The taxi graph keeps what it finds (src/graph.mjs): every route from one place comes from one search, kept. It must
// give exactly what a search for that one route gives, which is what a rule without a key still gets. Checked over
// the real airport's map, from 50 places to every stand and runway end, with and without a rule. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeGraph } from '../src/graph.mjs'

const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url), 'utf8'))
const g = makeGraph(airport.graph)
const targets = [...airport.stands.filter((s) => s.node !== undefined).map((s) => s.node), ...airport.runways.flatMap((r) => r.ends.map((e) => g.nearest(e.pos, 200)))]
// A rule like World.onward's: no turning back near the start.
const rule = (from) => {
	const here = g.nodes[from]
	const fn = (u, w) => Math.hypot(g.nodes[u][0] - here[0], g.nodes[u][1] - here[1]) > 120 || g.nodes[w][0] - g.nodes[u][0] > -8
	fn.key = `test ${from}`
	return fn
}
let n = 0
for (let i = 0; i < 50; i++) {
	const from = (i * 7919) % g.nodes.length
	for (const runwayCost of [1.5, 6]) {
		for (const to of targets) {
			const kept = rule(from)
			const plain = (u, w, kind) => kept(u, w, kind) // the same rule, no key: searched afresh
			for (const [a, b] of [[g.route(from, to, { runwayCost }), g.route(from, to, { runwayCost, allow: () => true })], [g.route(from, to, { runwayCost, allow: kept }), g.route(from, to, { runwayCost, allow: plain })]]) {
				assert.deepEqual(a && { path: [...a.path], len: a.len, via: [...a.via] }, b && { path: b.path, len: b.len, via: b.via }, `from ${from} to ${to} (${runwayCost})`)
				n++
			}
		}
	}
}
assert.ok(n > 30_000, `${n} routes compared`)
// Kept answers are shared: they cannot be changed.
const r = g.route(0, targets[0])
if (r) assert.throws(() => r.path.push(1))
console.log('ok')
