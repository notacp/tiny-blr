// What a poll's model step spends its CPU on, in the polls over 10 ms (docs/HOSTING.md §3.1).
// usage: node tools/trial/profile.mjs [positions.ndjson]
// Times World methods (self time, nested calls subtracted) and the graph's route search, per poll.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { World, VOBL_STAND_RULES } = await import(path.join(root, 'src/world.mjs'))
const { readXplane, applyXplane } = await import(path.join(root, 'src/xplane.mjs'))
const file = process.argv[2] ?? 'data/positions.ndjson'
const airport = JSON.parse(readFileSync(path.join(root, 'data/airport.json'), 'utf8'))
applyXplane(airport, readXplane())
const w = new World(airport, {}, VOBL_STAND_RULES)

const self = new Map()
const calls = new Map()
const stack = []
const wrap = (obj, name, label = name) => {
	const f = obj[name]
	obj[name] = function (...a) {
		const t0 = performance.now()
		stack.push(0)
		try {
			return f.apply(this, a)
		} finally {
			const inner = stack.pop()
			const total = performance.now() - t0
			self.set(label, (self.get(label) ?? 0) + total - inner)
			calls.set(label, (calls.get(label) ?? 0) + 1)
			if (stack.length) stack[stack.length - 1] += total
		}
	}
}
for (const m of ['update', 'plan', 'splice', 'synthesise', 'prune', 'addFix', 'routeOn', 'targetStand', 'depEnd', 'connector', 'stopShort', 'inTurn', 'taxiIn', 'taxiOut', 'goFrom', 'closing', 'standFor', 'matchFlight', 'groundRole', 'nodeFor', 'onPavement']) wrap(World.prototype, m)
wrap(w.g, 'route', 'graph.route')

const lines = readFileSync(path.join(root, file), 'utf8').split('\n').filter(Boolean)
const total = new Map()
let heavy = 0
let heavyMs = 0
const worst = []
for (const line of lines) {
	const p = JSON.parse(line)
	self.clear()
	calls.clear()
	const t0 = performance.now()
	w.ingest(p.reports, p.now)
	const ms = performance.now() - t0
	if (ms <= 10) continue
	heavy++
	heavyMs += ms
	const parts = [...self].sort((a, b) => b[1] - a[1])
	for (const [k, v] of parts) total.set(k, (total.get(k) ?? 0) + v)
	worst.push({ ms: +ms.toFixed(1), tracks: w.tracks.size, plans: calls.get('plan') ?? 0, splices: calls.get('splice') ?? 0, routes: calls.get('graph.route') ?? 0, top: parts.slice(0, 4).map(([k, v]) => `${k} ${v.toFixed(1)}`) })
}
console.log(`${heavy} of ${lines.length} polls over 10 ms (${heavyMs.toFixed(0)} ms in all); self time in them:`)
for (const [k, v] of [...total].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${k.padEnd(14)} ${v.toFixed(0).padStart(6)} ms  ${((100 * v) / heavyMs).toFixed(0)} %`)
console.log('the worst five:')
for (const x of worst.sort((a, b) => b.ms - a.ms).slice(0, 5)) console.log('  ' + JSON.stringify(x))
