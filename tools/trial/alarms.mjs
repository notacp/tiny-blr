// The port's schedule (docs/HOSTING.md §4), timed in Node: one alarm takes in a feed poll (World.ingest, with re-plans
// put off), then one alarm brings one aircraft up to date (its new plan, if due) (World.updateNext), GAP_MS apart, until none is waiting.
// usage: node tools/trial/alarms.mjs [--gap 100] [positions.ndjson ...]
// Reports CPU per alarm (the main thread's time, performance.now(); process CPU also counts the garbage collector's
// and compiler's threads), the longest queue, and how long after a poll the last aircraft was done.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { World, VOBL_STAND_RULES } = await import(path.join(root, 'src/world.mjs'))
const args = process.argv.slice(2)
const gi = args.indexOf('--gap')
const GAP_MS = gi >= 0 ? Number(args[gi + 1]) : 100
const files = args.filter((a, i) => !a.startsWith('--') && i !== gi + 1)
const built = JSON.parse(readFileSync(path.join(root, 'data/trial-airport.json'), 'utf8')) // tools/trial/build.mjs
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))]
const stats = (a) => ({ n: a.length, median: +pct(a, 0.5).toFixed(2), p99: +pct(a, 0.99).toFixed(2), p999: +pct(a, 0.999).toFixed(2), worst: +Math.max(...a).toFixed(2), over10: a.filter((x) => x > 10).length })

for (const f of files.length ? files : ['tools/fixtures/positions.ndjson', 'tools/fixtures/igo384l.ndjson', 'data/positions.ndjson']) {
	const world = new World(structuredClone(built), {}, VOBL_STAND_RULES)
	world.deferred = new Set()
	const lines = readFileSync(path.join(root, f), 'utf8').split('\n').filter(Boolean)
	const take = []
	const one = []
	const proc = []
	let longest = 0
	let drain = 0
	let late = 0
	for (let i = 0; i < lines.length; i++) {
		const p = JSON.parse(lines[i])
		const next = i + 1 < lines.length ? JSON.parse(lines[i + 1]).now : p.now + 6000
		const time = (fn) => {
			const c = process.cpuUsage()
			const t = performance.now()
			const r = fn()
			const ms = performance.now() - t
			const d = process.cpuUsage(c)
			proc.push((d.user + d.system) / 1000)
			return [ms, r]
		}
		take.push(time(() => world.ingest(p.reports, p.now))[0])
		longest = Math.max(longest, world.deferred.size + world.replanDue.size)
		let k = 0
		while (world.deferred.size + world.replanDue.size) {
			k++
			one.push(time(() => world.updateNext(p.now + k * GAP_MS))[0])
		}
		drain = Math.max(drain, k * GAP_MS)
		if (p.now + k * GAP_MS > next) late++
	}
	console.log(JSON.stringify({ file: f, gap_ms: GAP_MS, polls: lines.length, take_in_alarm_ms: stats(take), one_aircraft_alarm_ms: stats(one), all_alarms_process_cpu_ms: stats(proc), longest_queue: longest, longest_drain_ms: drain, polls_not_drained_before_next: late }))
}
