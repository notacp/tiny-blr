// Replays recorded bus positions (tools/trial/buses.mjs: data/buses.ndjson) through the server's tracks (src/buses.mjs)
// and the page's placing of them (public/traffic.js busAt), as the page would draw them, and counts what must not be:
//   off_road: bus-seconds drawn farther than OFF_ROAD_M from the middle of every road of the map;
//   reversing: frames where a moving bus goes backwards against the way it faces;
//   jumps: frames where a bus moves farther than its fastest (src/buses.mjs FASTEST) allows;
//   redrawn: frames where what a page had already drawn is moved by a later answer (the line changed behind it);
//   overlapping: bus-seconds two buses are drawn on each other (their rectangles overlap), both fully in; standing: of those, with
//   both standing (passing through each other is the rest).
// And, for choosing DELAY_S, how late reports reach us and how far apart they come, and how many legs had to be
// driven later than reported (the bus already stood beyond its last report when the next came).
// usage: node tools/replay-buses.mjs [--file data/buses.ndjson] [--hosted] [--delay s]
// --delay: draw buses this many seconds behind instead of src/buses.mjs DELAY_S, to choose it.
// --speeds: only the buses' speeds on the corridor (src/buses.mjs), by hour of the day in India: how many, and their
// quartiles (m/s); nothing is drawn. For the traffic's free-flow speed (src/pacing.mjs).
// --hosted: the page as hosted: answers up to 30 s old, fetched every 15 s, drawn that much further behind.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rest = process.argv.slice(2)
const { Buses, DELAY_S } = await import(path.join(project, 'src/buses.mjs'))
const { busAt, SIZE } = await import(path.join(project, 'public/traffic.js'))
const { overlap } = await import(path.join(project, 'public/shared/footprint.js'))
/** A drawn bus's rectangle, as public/shared/footprint.js has them. */
const rect = (q) => {
	const h = (q.hdg * Math.PI) / 180
	const f = [Math.sin(h), Math.cos(h)]
	return { o: [q.x, q.y], f, r: [f[1], -f[0]], a: SIZE.bus[0], b: SIZE.bus[1] }
}
const { toXY } = await import(path.join(project, 'public/shared/geo.js'))
const { BBOX } = await import(path.join(project, 'src/config.mjs'))
const airport = JSON.parse(readFileSync(path.join(project, 'tools/fixtures/airport.json'), 'utf8'))
const file = rest.includes('--file') ? rest[rest.indexOf('--file') + 1] : path.join(project, 'data/buses.ndjson')
const hosted = rest.includes('--hosted')
const DELAY = rest.includes('--delay') ? +rest[rest.indexOf('--delay') + 1] : DELAY_S

/** Farther than this (m) from every road's middle is off the road: the widest road's lane and a bus's half width, and some. */
const OFF_ROAD_M = 9
/** The fastest a bus is drawn (m/s), as src/buses.mjs, and a little for rounding. */
const FASTEST = 16.5
/** The page fetches this often (s), and draws its answer this much further behind (s), as public/app.js. */
const FETCH_S = hosted ? 15 : 2.5
const KEPT_S = hosted ? 30 : 0
const FRAME_S = 0.5

/** One recorded pull as feeds.buses gives it: the buses in the map's box, in local metres. */
const reports = (p) => p.buses.filter((b) => b.lon >= BBOX[0] && b.lon <= BBOX[2] && b.lat >= BBOX[1] && b.lat <= BBOX[3] && b.ts).map((b) => {
	const [x, y] = toXY(b.lat, b.lon)
	return { id: b.id, x, y, brg: b.brg, t: b.ts }
})
const pulls = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
if (pulls.length < 2) throw new Error(`${file}: ${pulls.length} pulls, too few to replay`)

// How late reports reach us, and how far apart a bus's reports are.
const seen = new Map()
const ages = []
const gaps = []
for (const p of pulls)
	for (const r of reports(p)) {
		const had = seen.get(r.id)
		if (had === r.t) continue
		ages.push((p.t - r.t) / 1000)
		if (had) gaps.push((r.t - had) / 1000)
		seen.set(r.id, r.t)
	}
const pct = (a, q) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))].toFixed(0) : '-')

// Distance to the nearest road's middle, on a grid of cells for speed.
const CELL = 50
const cells = new Map()
for (const r of airport.roads)
	for (let i = 1; i < r.line.length; i++) {
		const [a, b] = [r.line[i - 1], r.line[i]]
		for (let cx = Math.floor(Math.min(a[0], b[0]) / CELL) - 1; cx <= Math.floor(Math.max(a[0], b[0]) / CELL) + 1; cx++)
			for (let cy = Math.floor(Math.min(a[1], b[1]) / CELL) - 1; cy <= Math.floor(Math.max(a[1], b[1]) / CELL) + 1; cy++) {
				const k = cx + ',' + cy
				if (!cells.has(k)) cells.set(k, [])
				cells.get(k).push([a, b])
			}
	}
const offRoad = (x, y) => {
	let d = Infinity
	for (const [a, b] of cells.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)) ?? []) {
		const dx = b[0] - a[0]
		const dy = b[1] - a[1]
		const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
		d = Math.min(d, Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y))
	}
	return d > OFF_ROAD_M
}

const buses = new Buses(airport.roads, { delay: DELAY })
if (rest.includes('--speeds')) {
	const byHour = new Map()
	for (const p of pulls) {
		const before = buses.speeds.length ? buses.speeds.at(-1) : undefined
		buses.take(reports(p), p.t, p.feed)
		for (const s of buses.speeds.slice(before ? buses.speeds.lastIndexOf(before) + 1 : 0)) {
			const h = Math.floor(((s.t / 3_600_000 + 5.5) % 24 + 24) % 24)
			if (!byHour.has(h)) byHour.set(h, [])
			byHour.get(h).push(s.v)
		}
	}
	const q = (a, f) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(f * a.length))].toFixed(1)
	console.log(`${file}: ${pulls.length} pulls, ${new Date(pulls[0].t).toISOString()} to ${new Date(pulls.at(-1).t).toISOString()}`)
	for (const h of [...byHour.keys()].sort((a, b) => a - b)) {
		const a = byHour.get(h)
		console.log(`${String(h).padStart(2, '0')}h IST: ${String(a.length).padStart(4)} speeds, quartiles ${q(a, 0.25)} / ${q(a, 0.5)} / ${q(a, 0.75)} m/s`)
	}
	process.exit(0)
}
const t0 = pulls[0].t
const t1 = pulls.at(-1).t
let next = 0
let answer
let answerAt = -Infinity
const out = { frames: 0, off_road: 0, reversing: 0, jumps: 0, redrawn: 0, overlapping: 0, standing: 0 }
const worst = []
/** Each bus's last drawn place: { T (its clock), x, y, hdg }. */
const drawn = new Map()
for (let now = t0; now <= t1 + (DELAY + KEPT_S + FETCH_S + 60) * 1000; now += FRAME_S * 1000) {
	while (next < pulls.length && pulls[next].t <= now) {
		buses.take(reports(pulls[next]), pulls[next].t, pulls[next].feed)
		next++
	}
	// Hosted, an answer is handed out up to KEPT_S after it was made and fetched every FETCH_S: the worst case, one as
	// old as both, is taken.
	if ((now - answerAt) / 1000 >= FETCH_S + KEPT_S) {
		answer = buses.snapshot(now)
		answerAt = now
	}
	const T = now / 1000 - answer.delay - (hosted ? KEPT_S + FETCH_S : 0)
	const shown = []
	for (const b of answer.list) {
		const q = busAt(b, T)
		if (!q) continue
		if (q.fade === 1) {
			const had = drawn.get(b.id)
			const still = had && Math.hypot(had.x - q.x, had.y - q.y) < 0.05
			const near = shown.find((o) => Math.hypot(o.q.x - q.x, o.q.y - q.y) < 14 && overlap([rect(o.q)], [rect(q)], 0))
			if (near) {
				out.overlapping += FRAME_S
				if (still && near.still) out.standing += FRAME_S
				const how = still && near.still ? ', both standing' : still || near.still ? ', one standing' : Math.cos(((q.hdg - near.q.hdg) * Math.PI) / 180) > 0 ? ', same way' : ', opposite ways'
				worst.push(`${new Date(now).toISOString()} ${b.id} over ${near.id} at ${q.x.toFixed(0)},${q.y.toFixed(0)}${how}`)
			}
			shown.push({ id: b.id, q, still })
		}
		out.frames++
		const was = drawn.get(b.id)
		if (offRoad(q.x, q.y)) {
			out.off_road += FRAME_S
			worst.push(`${new Date(now).toISOString()} ${b.id} off the road at ${q.x.toFixed(0)},${q.y.toFixed(0)}`)
		}
		if (was && T - was.T < 2 * FRAME_S) {
			const d = [q.x - was.x, q.y - was.y]
			const moved = Math.hypot(...d)
			const h = (was.hdg * Math.PI) / 180
			if (moved > 0.05 && d[0] * Math.sin(h) + d[1] * Math.cos(h) < -0.05) {
				out.reversing++
				worst.push(`${new Date(now).toISOString()} ${b.id} backwards ${moved.toFixed(2)} m`)
			}
			if (moved > FASTEST * (T - was.T) + 0.5) {
				out.jumps++
				worst.push(`${new Date(now).toISOString()} ${b.id} jumped ${moved.toFixed(1)} m`)
			}
			// What the line said for the last frame's moment, by this answer, against what was drawn then.
			const again = busAt(b, was.T)
			if (again && Math.hypot(again.x - was.x, again.y - was.y) > 0.5) {
				out.redrawn++
				worst.push(`${new Date(now).toISOString()} ${b.id} redrawn ${Math.hypot(again.x - was.x, again.y - was.y).toFixed(1)} m`)
			}
		}
		drawn.set(b.id, { T, x: q.x, y: q.y, hdg: q.hdg })
	}
}
console.log(`${file}: ${pulls.length} pulls over ${((t1 - t0) / 60_000).toFixed(0)} min, ${seen.size} buses in the map's box; drawn ${DELAY} s behind${hosted ? ', hosted' : ''}`)
console.log(`reports reach us after ${pct(ages, 0.5)} s (median), ${pct(ages, 0.9)} s (90%); a bus's reports ${pct(gaps, 0.5)} s apart (median), ${pct(gaps, 0.9)} s (90%)`)
console.log(`legs: ${buses.legs.n}, driven later than reported: ${buses.legs.late} (${buses.legs.n ? ((100 * buses.legs.late) / buses.legs.n).toFixed(0) : 0}%; ${buses.legs.tooFar} of them too far to drive in the time at the fastest), straight for want of a road: ${buses.legs.straight}`)
console.log(JSON.stringify({ ...out, off_road: +out.off_road.toFixed(1), overlapping: +out.overlapping.toFixed(1), standing: +out.standing.toFixed(1) }))
if (rest.includes('--worst')) for (const w of worst.filter((w) => !process.env.ONLY || w.includes(process.env.ONLY)).slice(0, process.env.ONLY ? Infinity : 40)) console.log('  ' + w)
