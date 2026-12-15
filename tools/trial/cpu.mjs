// The Cloudflare trial (docs/HOSTING.md §3.1-2): CPU for each poll's model step, and the heap, in plain Node.
// usage: node --expose-gc tools/trial/cpu.mjs [--double] [positions.ndjson ...]
//        node tools/trial/cpu.mjs --buses data/buses-raw.json [data/buses.ndjson]
// --buses: one poll of BMTC's buses as the Worker makes it (worker/field.mjs): the city-wide answer parsed (a saved
// copy of the feed's JSON, as fetched), cut to the map's box (feeds.buses), taken in (src/buses.mjs take) and the
// snapshot made; then take and snapshot for each pull of a recording (tools/trial/buses.mjs), for the tracker's
// share with buses already followed.
// --double lays each recording over a later stretch of itself (transponder addresses renamed, times moved), about
// twice the aircraft at once, for the heap with 40 followed.
// Each poll's reports go through World.ingest as the server's `positions` job does (the feeds' answers already
// converted: their JSON parse is timed apart, below), then World.snapshot as /api/live would. CPU time is the
// process's user + system time (process.cpuUsage) around each call, in ms.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { World, VOBL_STAND_RULES, calibrateStands } = await import(path.join(root, 'src/world.mjs'))
const { readXplane, applyXplane } = await import(path.join(root, 'src/xplane.mjs'))
const args = process.argv.slice(2)
if (args.includes('--buses')) {
	const { buses: cut } = await import(path.join(root, 'src/feeds.mjs'))
	const { Buses } = await import(path.join(root, 'src/buses.mjs'))
	const { toXY } = await import(path.join(root, 'public/shared/geo.js'))
	const { BBOX } = await import(path.join(root, 'src/config.mjs'))
	const raw = readFileSync(args[args.indexOf('--buses') + 1], 'utf8')
	const airport = JSON.parse(readFileSync(path.join(root, 'tools/fixtures/airport.json'), 'utf8'))
	const cpu = (f) => {
		const c = process.cpuUsage()
		const out = f()
		const d = process.cpuUsage(c)
		return [(d.user + d.system) / 1000, out]
	}
	// (As `stats` below, which is not yet defined here.)
	const st = (a) => {
		const q = (f) => +a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(f * a.length))].toFixed(2)
		return { n: a.length, median: q(0.5), p99: q(0.99), worst: +Math.max(...a).toFixed(2) }
	}
	const parse = []
	const cutMs = []
	for (let i = 0; i < 30; i++) {
		const [p, j] = cpu(() => JSON.parse(raw))
		parse.push(p)
		// (feeds.buses as the Worker calls it, its fetch replaced by the parsed answer.)
		const c0 = process.cpuUsage()
		await cut(async () => j)
		const d = process.cpuUsage(c0)
		cutMs.push((d.user + d.system) / 1000)
	}
	const tracker = new Buses(airport.roads)
	const take = []
	const snap = []
	const rec = args.find((a) => a.endsWith('.ndjson'))
	if (rec)
		for (const line of readFileSync(rec, 'utf8').split('\n').filter(Boolean)) {
			const p = JSON.parse(line)
			const reports = p.buses.filter((b) => b.lon >= BBOX[0] && b.lon <= BBOX[2] && b.lat >= BBOX[1] && b.lat <= BBOX[3] && b.ts).map((b) => ({ id: b.id, ...Object.fromEntries(['x', 'y'].map((k, i) => [k, toXY(b.lat, b.lon)[i]])), brg: b.brg, t: b.ts }))
			take.push(cpu(() => tracker.take(reports, p.t, p.feed))[0])
			snap.push(cpu(() => JSON.stringify(tracker.snapshot(p.t)))[0])
		}
	const [graphMs] = cpu(() => new Buses(airport.roads))
	console.log(JSON.stringify({ answer_mb: +(raw.length / 1e6).toFixed(2), buses_city_wide: JSON.parse(raw).entity?.length, parse_ms: st(parse), cut_to_box_ms: st(cutMs), take_ms: take.length ? st(take) : null, snapshot_ms: snap.length ? st(snap) : null, road_graph_once_ms: +graphMs.toFixed(1) }))
	process.exit(0)
}
const double = args.includes('--double')
const named = args.filter((a) => !a.startsWith('--'))
const files = named.length ? named : ['tools/fixtures/positions.ndjson', 'tools/fixtures/igo384l.ndjson']

const ms = (f) => {
	const c = process.cpuUsage()
	const out = f()
	const d = process.cpuUsage(c)
	return [(d.user + d.system) / 1000, out]
}
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))]
const stats = (a) => ({ n: a.length, median: +pct(a, 0.5).toFixed(2), p99: +pct(a, 0.99).toFixed(2), worst: +Math.max(...a).toFixed(2) })
const heap = () => {
	globalThis.gc?.()
	return +(process.memoryUsage().heapUsed / 2 ** 20).toFixed(1)
}

const before = heap()
// The map as the server builds it: data/airport.json with the X-Plane layout over it, stands calibrated.
const [mapMs, world] = ms(() => {
	const airport = JSON.parse(readFileSync(path.join(root, 'data/airport.json'), 'utf8'))
	applyXplane(airport, readXplane())
	let fixes = {}
	try { fixes = JSON.parse(readFileSync(path.join(root, 'data/stand-fixes.json'), 'utf8')) } catch {}
	calibrateStands(airport, fixes)
	return new World(airport, {}, VOBL_STAND_RULES)
})
const withMap = heap()
// What a waking Durable Object would do with the map built once, at deploy (tools/trial/build.mjs): parse it, make
// the World. (Parsing an imported JSON module happens as the code loads, not in a request.)
let wake
try {
	const built = readFileSync(path.join(root, 'data/trial-airport.json'), 'utf8')
	const [parseMs, a] = ms(() => JSON.parse(built))
	const [worldMs] = ms(() => new World(a, {}, VOBL_STAND_RULES))
	wake = { parse_built_map_ms: +parseMs.toFixed(1), make_world_ms: +worldMs.toFixed(1) }
} catch {
	wake = 'run tools/trial/build.mjs first'
}
console.log(JSON.stringify({ build_map_and_world_ms: +mapMs.toFixed(1), wake_with_built_map: wake, heap_mb: { empty: before, with_map: withMap } }))

for (const f of files) {
	// A fresh World over the same map for each recording, so that one does not carry the other's aircraft.
	const airport = JSON.parse(readFileSync(path.join(root, 'data/airport.json'), 'utf8'))
	applyXplane(airport, readXplane())
	const w = new World(airport, {}, VOBL_STAND_RULES)
	let lines = readFileSync(path.join(root, f), 'utf8').split('\n').filter(Boolean)
	if (double) {
		const half = lines.length >> 1
		lines = lines.slice(0, half).map((l, i) => {
			const a = JSON.parse(l)
			const b = JSON.parse(lines[half + i])
			const shift = a.now - b.now
			const more = b.reports.map((r) => ({ ...r, hex: 'x' + r.hex, reg: r.reg && 'X' + r.reg, t: r.t + shift }))
			return JSON.stringify({ now: a.now, reports: [...a.reports, ...more] })
		})
	}
	const step = []
	const snap = []
	const parse = []
	let most = 0
	let heapAt40
	for (const line of lines) {
		const [p, poll] = ms(() => JSON.parse(line))
		parse.push(p)
		const [s] = ms(() => w.ingest(poll.reports, poll.now))
		step.push(s)
		const [v] = ms(() => JSON.stringify(w.snapshot(poll.now)))
		snap.push(v)
		most = Math.max(most, w.tracks.size)
		if (heapAt40 === undefined && w.tracks.size >= 40) heapAt40 = { tracks: w.tracks.size, heap_mb: heap() }
	}
	console.log(JSON.stringify({ file: f, polls: lines.length, most_tracks: most, step_ms: stats(step), step_ms_without_first: stats(step.slice(1)), snapshot_ms: stats(snap), parse_ms: stats(parse), heap_at_40: heapAt40 ?? null, heap_end_mb: heap() }))
}
