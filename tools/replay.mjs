// Replays recorded position reports through the model and the page's motion code at 30 frames a second, and measures
// how each aircraft is drawn moving: speed changes, turn rates, sideways push, frames rolling backwards, jumps, and how
// long aircraft on the ground are drawn overlapping each other (parked ones included).
// usage: node tools/replay.mjs [--worst] [--dump out.json] [--no-separate] [--polls file.ndjson] [--alarm-gap ms] [--instant]
// --polls replays another recording than tools/fixtures/positions.ndjson (e.g. tools/fixtures/igo384l.ndjson).
// --alarm-gap ms: as the Cloudflare port runs the model (docs/HOSTING.md §4): each poll only taken in, then one aircraft
// brought up to date per alarm, this many ms apart (World.updateNext), and the page fetching the lines every 2.5 s.
// --thin-ground s, --thin-air s: an aircraft's report is kept only s seconds or more after the last kept (on the
// ground, in the air), as thin as the hosted page's sources are (docs/POSITIONS.md §3.2).
// --hosted: the model as the hosted page has it (World.hosted: drawn further behind, only between heard places).
// seconds_ahead_of_report: how long aircraft are drawn beyond their last report: after it, moving away from where they
// were heard and more than 10 m past it (in the air, after a 20 s coast); 0 is what the hosted mode promises.
// The page is taken to fetch the lines every 2.5 s, as public/app.js does (HANDOFF.md §7.2's figures are so).
// --instant hands them over the moment they change instead, as this tool did before 4 Dec 2026.
// --worst lists the moments with the most faults (aircraft, kind, 20 s window); compare totals before and after a change.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rest = process.argv.slice(2)
const { World, VOBL_STAND_RULES, footprint, overlap } = await import(path.join(project, 'src/world.mjs'))
const { makeMover } = await import(path.join(project, 'public/motion.js'))
const { separate, clearOfLive } = await import(path.join(project, 'public/separation.js'))
const { size } = await import(path.join(project, 'public/shared/types.js'))
const { fadeAt, cameBack } = await import(path.join(project, 'public/shared/skips.js'))
const fixtures = path.join(project, 'tools/fixtures')
const airport = JSON.parse(readFileSync(path.join(fixtures, 'airport.json'), 'utf8'))
const pollsAt = rest.indexOf('--polls')
const polls = readFileSync(pollsAt >= 0 ? rest[pollsAt + 1] : path.join(fixtures, 'positions.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const routes = JSON.parse(readFileSync(path.join(fixtures, 'routes.json'), 'utf8'))
const thinAt = (flag) => (rest.includes(flag) ? Number(rest[rest.indexOf(flag) + 1]) * 1000 : 0)
const THIN = { ground: thinAt('--thin-ground'), air: thinAt('--thin-air') }
if (THIN.ground || THIN.air) {
	const kept = new Map() // hex -> time of the last report kept
	for (const p of polls) {
		p.reports = p.reports.filter((r) => {
			const gap = r.ground ? THIN.ground : THIN.air
			const had = kept.get(r.hex)
			if (gap && had !== undefined && r.t - had < gap && r.t !== had) return false
			kept.set(r.hex, r.t)
			return true
		})
	}
}
// XPLANE=1: with the X-Plane layout laid over the map, as the server has it (src/xplane.mjs). Off by default, so
// that the figures stay comparable with the baseline's.
if (process.env.XPLANE === '1') {
	const { readXplane, applyXplane } = await import('../src/xplane.mjs')
	console.error('X-Plane layout:', JSON.stringify(applyXplane(airport, readXplane())))
}
const world = new World(airport, {}, VOBL_STAND_RULES)
const gapAt = rest.indexOf('--alarm-gap')
const ALARM_GAP = gapAt >= 0 ? Number(rest[gapAt + 1]) : 0
const PAGE_POLL = rest.includes('--instant') && !ALARM_GAP ? 0 : 2500
// --page-every ms: how often the page fetches (the hosted page: 15 s); --kept ms: how long the host hands out one answer
// before asking the model again (the Worker keeps it until the next poll, at most 30 s; docs/POSITIONS.md §3.3).
const everyAt = rest.indexOf('--page-every')
const PAGE_EVERY = everyAt >= 0 ? Number(rest[everyAt + 1]) : PAGE_POLL
const keptAt = rest.indexOf('--kept')
const KEPT = keptAt >= 0 ? Number(rest[keptAt + 1]) : 0
let keptSince = -Infinity
if (ALARM_GAP) world.deferred = new Set()
if (rest.includes('--hosted')) {
	world.hosted = true
	// The gap a host would expect from its sources: here, the thinning asked for, else the recording's own pace.
	world.expectedGapMs = THIN.ground || 30_000
	// Handed out late and fetched only so often, the page draws that much further behind (World.lateMs).
	world.lateMs = KEPT ? KEPT + PAGE_EVERY : 0
}
for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
const FPS = 30, DT = 1 / FPS
let DELAY // s; what the model says it is (data.delay), which the hosted mode changes
let aheadFrames = 0
let fadedFrames = 0
const fadedBy = new Map() // id -> frames faded out
const movers = new Map()
const series = new Map() // id -> [[t,x,y,z,hdg,phase,extra]]
let data
const phaseAt = (ac, t) => { let n; for (const [at, name] of ac.phases ?? []) if (at <= t) n = name; return n ?? '?' }
let pi = 0
let now = polls[0].now
let nextAlarm = now
let nextPage = now
/** What the page is sent at `t`: each aircraft's line, as it stands then. */
const fetchLines = (t) => {
	data = world.snapshot(t)
	const seen = new Set()
	for (const ac of data.aircraft) { seen.add(ac.id); const had = movers.get(ac.id); if (had) had.ac = ac; else movers.set(ac.id, { ac, mover: makeMover() }) }
	for (const id of movers.keys()) if (!seen.has(id)) movers.delete(id)
}
const stepMs = 1000 * DT
/** Overlaps are looked for every this many frames; each found counts that long. */
const OVERLAP_EVERY = 6
let frame = 0
let overlapFrames = 0
let backingFrames = 0
const overlapping = new Map() // pair -> frames
while (pi < polls.length || now < polls.at(-1).now + 6000) {
	while (pi < polls.length && polls[pi].now <= now) {
		const p = polls[pi++]
		world.ingest(p.reports, p.now)
		if (!PAGE_POLL) fetchLines(p.now)
	}
	if (ALARM_GAP) for (; nextAlarm <= now; nextAlarm += ALARM_GAP) if (world.waiting()) world.updateNext(nextAlarm)
	if (PAGE_POLL) {
		if (now >= nextPage) {
			// An answer still kept by the host is handed out again as it was.
			if (now - keptSince >= KEPT) { fetchLines(now); keptSince = now; if (KEPT) data.kept = KEPT }
			nextPage += PAGE_EVERY
		}
	}
	const next = polls[pi]?.now
	if (next !== undefined && next - now > 20_000) { movers.clear(); now = next; nextAlarm = nextPage = now; keptSince = -Infinity; continue } // the recording paused here
	if (next === undefined && now > polls.at(-1).now + 6000) break
	// The page's delay follows the model's by at most 0.1 s a second (public/app.js followDelay).
	// (An answer handed out late by the host, and fetched only so often, is drawn that much further behind: public/app.js.)
	const LATE = data?.kept !== undefined ? (data.kept + PAGE_EVERY) / 1000 : 0
	if (data?.delay !== undefined) DELAY = DELAY === undefined ? data.delay + LATE : DELAY + Math.max(-0.1 * DT, Math.min(0.1 * DT, data.delay + LATE - DELAY))
	DELAY ??= 12
	const t = now / 1000 - DELAY
	const ground = []
	// Hosted, nothing is drawn before its line starts (public/app.js).
	// A skip (docs/LAWS.md §3) is not drawn while faded out, and the aircraft is drawn afresh where it comes back, as the
	// page does (public/app.js).
	const list = []
	for (const e of movers.values()) {
		if (world.hosted && t < e.ac.path[0][0]) continue
		const tv = t - (e.lag ?? 0)
		if (cameBack(e.ac.skips, e.drawnAt, tv)) Object.assign(e, { mover: makeMover(), rate: undefined, lag: undefined, tau: undefined, backed: undefined, yieldTo: undefined, lastPos: undefined })
		e.drawnAt = tv
		const fade = fadeAt(e.ac.skips, tv)
		if (fade < 1) {
			fadedFrames += 1 - fade
			fadedBy.set(e.ac.id, (fadedBy.get(e.ac.id) ?? 0) + 1 - fade)
		}
		if (fade > 0) list.push(e)
	}
	for (const e of list) e.id = e.ac.id
	if (!rest.includes('--no-separate')) separate(list, t, DT, phaseAt)
	for (const e of list) {
		const { ac, mover } = e
		// The wheelbase as the page has it (public/app.js, through size()).
		const m = mover.step(ac, e.tau ?? t, DT, { wheelbase: size(ac.type, ac.cat).wheelbase, rate: e.rate ?? 1 })
		e.pose = { p: m.pos, hdg: m.hdg }
		// Drawn beyond its last report: after it, moving away from where it was heard and more than 10 m past it (on the
		// ground; in the air after a 20 s coast).
		if (ac.heard && ac.last && m.speed > 0.5 && (e.tau ?? t) * 1000 > ac.heard + (m.pos[2] < 2 ? 1000 : 21_000)) {
			const away = Math.hypot(m.pos[0] - ac.last[0], m.pos[1] - ac.last[1])
			const was = e.lastPos ?? m.pos
			if (away > 10 && away > Math.hypot(was[0] - ac.last[0], was[1] - ac.last[1])) aheadFrames++
		}
		e.lastPos = m.pos
		if (m.pos[2] < 2) ground.push({ id: ac.id, p: m.pos, hdg: m.hdg, type: ac.type, cat: ac.cat })
		let s = series.get(ac.id); if (!s) series.set(ac.id, (s = []))
		// Backing off to give way (separation.js) is meant, as a pushback is: counted apart, not as rolling backwards.
		if ((e.rate ?? 1) < 0) backingFrames++
		s.push([now / 1000, m.pos[0], m.pos[1], m.pos[2], m.hdg, m.stated || (e.rate ?? 1) < 0 ? 'pushback' : phaseAt(ac, m.tau), m.pitch ?? 0, m.roll ?? 0])
	}
	if (frame++ % OVERLAP_EVERY === 0) {
		// Parked ones as the page draws them: left out where a live one is (clearOfLive).
		const shown = rest.includes('--no-separate') ? (data?.parked ?? []) : clearOfLive(data?.parked ?? [], ground)
		for (const p of shown) if (!movers.has(p.reg ?? p.hex)) ground.push({ id: p.reg ?? p.hex, p: [p.x, p.y], hdg: p.hdg, type: p.type, cat: p.cat })
		for (const g of ground) g.fp = footprint(g.p, g.hdg, g.type, g.cat)
		for (let i = 0; i < ground.length; i++)
			for (let j = i + 1; j < ground.length; j++) {
				const [a, b] = [ground[i], ground[j]]
				if (Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) > 160 || !overlap(a.fp, b.fp)) continue
				overlapFrames += OVERLAP_EVERY
				const k = [a.id, b.id].sort().join('+')
				overlapping.set(k, (overlapping.get(k) ?? 0) + OVERLAP_EVERY)
			}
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
	ground: { seconds: r(G.frames / FPS, 0), speed_p50: r(pct(G.v, 0.5)), speed_p95: r(pct(G.v, 0.95)), accel_p95: r(pct(G.acc, 0.95), 2), accel_p99: r(pct(G.acc, 0.99), 2), accel_max: r(pct(G.acc, 1), 1), yaw_p99: r(pct(G.yaw, 0.99)), yaw_max: r(pct(G.yaw, 1)), lateral_g_p99: r(pct(G.lat, 0.99), 2), frame_speed_steps: G.steps, pivots_on_the_spot_frames: G.pivots, frames_backwards: G.back, seconds_over_25kt: r(G.fast / FPS, 0), overlap_seconds: r(overlapFrames / FPS, 0), seconds_backing_off: r(backingFrames / FPS, 0), seconds_ahead_of_report: r(aheadFrames / FPS, 0), seconds_faded_out: r(fadedFrames / FPS, 0), delay_s: DELAY },
	air: { seconds: r(A.frames / FPS, 0), yaw_p99: r(pct(A.yaw, 0.99)), yaw_max: r(pct(A.yaw, 1)), accel_p99: r(pct(A.acc, 0.99), 1), speed_jumps: A.jumps },
}, null, 1))
if (rest.includes('--worst')) console.log([...fadedBy].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} faded out ${r(n / FPS, 0)} s`).join('\n'))
if (rest.includes('--worst')) console.log([...overlapping].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => `${k} overlap ${r(n / FPS, 0)} s`).join('\n'))
if (rest.includes('--worst')) console.log([...bad].sort((a, b) => b[1] - a[1]).slice(0, 400).map(([k, n]) => k + ' x' + n).join('\n'))
const di = rest.indexOf('--dump')
if (di >= 0) writeFileSync(rest[di + 1], JSON.stringify([...series].map(([id, s]) => [id, s.filter((_, i) => i % 3 === 0).map((q) => [r(q[0], 2), r(q[1]), r(q[2]), r(q[3]), r(q[4]), q[5]])])))
