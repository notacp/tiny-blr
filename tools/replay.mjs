// Replays recorded position reports through the model and the page's motion code at 30 frames a second, and measures
// how each aircraft is drawn moving: speed changes, turn rates, sideways push, frames rolling backwards, jumps.
// usage: node tools/replay.mjs [--worst] [--dump out.json]
// --worst lists the moments with the most faults (aircraft, kind, 20 s window); compare totals before and after a change.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rest = process.argv.slice(2)
const { World, VOBL_STAND_RULES } = await import(path.join(project, 'src/world.mjs'))
const { makeMover } = await import(path.join(project, 'public/motion.js'))
const { dims } = await import(path.join(project, 'public/shared/types.js'))
const fixtures = path.join(project, 'tools/fixtures')
const airport = JSON.parse(readFileSync(path.join(fixtures, 'airport.json'), 'utf8'))
const polls = readFileSync(path.join(fixtures, 'positions.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const routes = JSON.parse(readFileSync(path.join(fixtures, 'routes.json'), 'utf8'))
const world = new World(airport, {}, VOBL_STAND_RULES)
for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
const FPS = 30, DT = 1 / FPS, DELAY = 12
const movers = new Map()
const series = new Map() // id -> [[t,x,y,z,hdg,phase,extra]]
let data
const phaseAt = (ac, t) => { let n; for (const [at, name] of ac.phases ?? []) if (at <= t) n = name; return n ?? '?' }
let pi = 0
let now = polls[0].now
const stepMs = 1000 * DT
while (pi < polls.length || now < polls.at(-1).now + 6000) {
	while (pi < polls.length && polls[pi].now <= now) {
		const p = polls[pi++]
		world.ingest(p.reports, p.now)
		data = world.snapshot(p.now)
		const seen = new Set()
		for (const ac of data.aircraft) { seen.add(ac.id); const had = movers.get(ac.id); if (had) had.ac = ac; else movers.set(ac.id, { ac, mover: makeMover() }) }
		for (const id of movers.keys()) if (!seen.has(id)) movers.delete(id)
	}
	const next = polls[pi]?.now
	if (next !== undefined && next - now > 20_000) { movers.clear(); now = next; continue } // the recording paused here
	if (next === undefined && now > polls.at(-1).now + 6000) break
	const t = now / 1000 - DELAY
	for (const { ac, mover } of movers.values()) {
		const [S, L] = dims(ac.type, ac.cat)
		const m = mover.step(ac, t, DT, { wheelbase: L * 0.34 })
		let s = series.get(ac.id); if (!s) series.set(ac.id, (s = []))
		s.push([now / 1000, m.pos[0], m.pos[1], m.pos[2], m.hdg, m.stated ? 'pushback' : phaseAt(ac, m.tau), m.pitch ?? 0, m.roll ?? 0])
	}
	now += stepMs
}
// Metrics over runs of consecutive frames
const pct = (a, q) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))] }
const wrap = (d) => ((d + 540) % 360) - 180
const G = { acc: [], lat: [], yaw: [], v: [], steps: 0, pivots: 0, frames: 0, stops: 0, back: 0, fast: 0 }
const A = { yaw: [], acc: [], vz: [], frames: 0, jumps: 0 }
const W = 6 // frames per measuring window (0.2 s)
const bad = new Map()
const t0all = polls[0].now / 1000
const note = (id, kind, t) => { const k = id + ' ' + kind + ' ' + Math.floor((t - t0all) / 20) * 20; bad.set(k, (bad.get(k) ?? 0) + 1) }
for (const [id, s] of series) {
	for (let i = W * 2; i < s.length; i++) {
		const a = s[i - 2 * W], b = s[i - W], c = s[i]
		if (c[0] - a[0] > 2 * W * DT + 0.05) continue
		const v1 = Math.hypot(b[1] - a[1], b[2] - a[2]) / (W * DT), v2 = Math.hypot(c[1] - b[1], c[2] - b[2]) / (W * DT)
		const yaw = wrap(c[4] - b[4]) / (W * DT)
		const acc = (v2 - v1) / (W * DT)
		const f1 = Math.hypot(c[1] - s[i - 1][1], c[2] - s[i - 1][2]) / DT, f0 = Math.hypot(s[i - 1][1] - s[i - 2][1], s[i - 1][2] - s[i - 2][2]) / DT
		if (c[3] < 0.5 && a[3] < 0.5) {
			if (v2 > 45 || ['take-off', 'landing', 'final', 'climb'].includes(c[5])) continue // runway roll
			G.frames++; G.acc.push(Math.abs(acc)); G.yaw.push(Math.abs(yaw)); G.lat.push(Math.abs(v2 * yaw * Math.PI / 180)); if (v2 > 0.5) G.v.push(v2)
			if (Math.abs(f1 - f0) > 1.5) { G.steps++; note(id, 'step', c[0]) }
			if (Math.abs(acc) > 4) note(id, 'acc', c[0])
			if (Math.abs(yaw) > 30) note(id, 'yaw', c[0]); if (Math.abs(yaw) > 200 || Math.abs(acc) > 100) note(id, 'HUGE:' + c[5] + ':' + (c[0] - t0all).toFixed(1), c[0])
			if (Math.abs(yaw) > 15 && v2 < 1.5) { G.pivots++; note(id, 'pivot', c[0]) }
			if (v2 > 13) G.fast++
			const rad = c[4] * Math.PI / 180
			if ((c[1] - s[i - 1][1]) * Math.sin(rad) + (c[2] - s[i - 1][2]) * Math.cos(rad) < -0.03 && c[5] !== 'pushback') { G.back++; note(id, 'back:' + c[5], c[0]) }
		} else if (c[3] > 30 && a[3] > 30) {
			A.frames++; A.yaw.push(Math.abs(yaw)); A.acc.push(Math.abs(acc)); A.vz.push(Math.abs((c[3] - b[3]) / (W * DT)))
			if (Math.abs(f1 - f0) > 25) { A.jumps++; note(id, 'airjump', c[0]) }
			if (Math.abs(acc) > 30) note(id, 'airacc', c[0])
			if (Math.abs(yaw) > 40) note(id, 'airyaw', c[0])
		}
	}
}
const r = (v, d = 1) => Number(v.toFixed(d))
console.log(JSON.stringify({
	aircraft: series.size,
	ground: { seconds: r(G.frames / FPS, 0), speed_p50: r(pct(G.v, 0.5)), speed_p95: r(pct(G.v, 0.95)), accel_p95: r(pct(G.acc, 0.95), 2), accel_p99: r(pct(G.acc, 0.99), 2), accel_max: r(pct(G.acc, 1), 1), yaw_p99: r(pct(G.yaw, 0.99)), yaw_max: r(pct(G.yaw, 1)), lateral_g_p99: r(pct(G.lat, 0.99), 2), frame_speed_steps: G.steps, pivots_on_the_spot_frames: G.pivots, frames_backwards: G.back, seconds_over_25kt: r(G.fast / FPS, 0) },
	air: { seconds: r(A.frames / FPS, 0), yaw_p99: r(pct(A.yaw, 0.99)), yaw_max: r(pct(A.yaw, 1)), accel_p99: r(pct(A.acc, 0.99), 1), speed_jumps: A.jumps },
}, null, 1))
if (rest.includes('--worst')) console.log([...bad].sort((a, b) => b[1] - a[1]).slice(0, 400).map(([k, n]) => k + ' x' + n).join('\n'))
const di = rest.indexOf('--dump')
if (di >= 0) writeFileSync(rest[di + 1], JSON.stringify([...series].map(([id, s]) => [id, s.filter((_, i) => i % 3 === 0).map((q) => [r(q[0], 2), r(q[1]), r(q[2]), r(q[3]), r(q[4]), q[5]])])))
