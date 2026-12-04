// A live stretch replayed: IGO384L (VT-IIH) taxiing west on taxiway A near A11 slows and stops at x -2133, y 795
// behind DWC053 (T7-VIR), which stands at x -2202, y 862 on the link up to runway 09L, 13:34 to 13:38 IST on 4 Dec
// 2026 (tools/fixtures/igo384l.ndjson, cut from data/positions.ndjson). The model once drew IGO384L running on past
// where it stopped, circling and driving on past DWC053, and both swinging back along the runway and flipping round
// to line up. In the same minutes AXB23V (VT-BWW), third in the queue on A, was last heard at 13:38:02 creeping at
// x -2072, y 795; the model played it lining up and taking off from its plan alone, with no report. The recording ends
// at 13:38:08; the rounds after it, to 13:41, hear nothing. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, VOBL_STAND_RULES, DELAY_MS, footprint, overlap } from '../src/world.mjs'
import { at } from '../public/shared/line.js'
import { angDiff } from '../public/shared/geo.js'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const airport = JSON.parse(read('../tools/fixtures/airport.json'))
const polls = read('../tools/fixtures/igo384l.ndjson').split('\n').filter(Boolean).map((l) => JSON.parse(l))
while (polls.at(-1).now < Date.UTC(2026, 11, 4, 8, 11)) polls.push({ now: polls.at(-1).now + 12_000, reports: [] })
const world = new World(airport, {}, VOBL_STAND_RULES)
const T0 = Date.UTC(2026, 11, 4, 8, 4) // 13:34 IST
const IGO = 'VTIIH'
const DWC = 'T7VIR'
const AXB = 'VTBWW'

// What the page draws of each aircraft, every quarter second: from each round of reports to the next, along the
// line that round sent. Every line sent is also checked against the one before: what was drawn is never changed.
const drawn = new Map() // id -> [{ t (s from T0), p, v, dir, h, phase, type }]
const sent = new Map()
for (let i = 0; i < polls.length; i++) {
	const { now, reports } = polls[i]
	world.ingest(reports, now)
	const until = (polls[i + 1]?.now ?? now + 6000) - DELAY_MS
	for (const ac of world.snapshot(now).aircraft) {
		const had = sent.get(ac.id)
		// A line laid afresh where the aircraft was last heard, because it was nowhere near where it was drawn (World
		// splice), starts 25 s before that, in the air, or at it, on the ground: it has no past to compare.
		const afresh = [0, 25].some((s) => Math.abs(ac.path[0][0] - (ac.heard / 1000 - s)) < 0.02)
		if (had && !afresh) for (let t = Math.max(had.from, ac.path[0][0]); t <= (now - DELAY_MS) / 1000; t += 0.25) {
			const a = at(had.path, t, 1).p
			const b = at(ac.path, t, 1).p
			// (In the air the page is sent times to a hundredth of a second, a metre at flying speed: only the ground is held to this.)
			if (a[2] < 1) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.2, `${ac.id}: what was drawn at ${((t * 1000 - T0) / 1000).toFixed(1)} s was changed (now ${((now - T0) / 1000).toFixed(1)} s): ${a.map((v) => v.toFixed(1))} -> ${b.map((v) => v.toFixed(1))}, path from ${(ac.path[0][0] - T0 / 1000).toFixed(1)}`)
		}
		sent.set(ac.id, { path: ac.path, from: (now - DELAY_MS) / 1000 })
		if (ac.altFt !== undefined && !ac.ground) continue
		let s = drawn.get(ac.id)
		if (!s) drawn.set(ac.id, (s = []))
		for (let t = now - DELAY_MS; t < until; t += 250) {
			const q = at(ac.path, t / 1000, 1)
			const phase = ac.phases.filter((ph) => ph[0] <= t / 1000).at(-1)?.[1]
			s.push({ t: (t - T0) / 1000, p: q.p, v: q.v, dir: q.dir, h: q.h, phase, type: ac.type, cat: ac.cat })
		}
	}
}
const igo = drawn.get(IGO)
const dwc = drawn.get(DWC)
assert.ok(igo && dwc, 'both are drawn')
const deg = (d) => (Math.atan2(d[0], d[1]) * 180) / Math.PI
/** The heading drawn: the one the line states, else the way it last moved. */
const headings = (s) => {
	let last
	return s.map((q) => (last = q.h ?? (q.dir && q.v > 0.3 ? deg(q.dir) : last)))
}
const within = (s, a, b) => s.filter((q) => q.t >= a && q.t <= b)

// 1. IGO384L was heard slowing at 58 and 71 s and seen stopped from 84 s until it was heard moving again at 215 s.
// Drawn in that time it never turns back or circles to reach where it stopped: all its turning adds up to less than a
// quarter turn, and it never travels east.
{
	const s = within(igo, 60, 205)
	const h = headings(s)
	let turned = 0
	for (let i = 1; i < s.length; i++) if (h[i] !== undefined && h[i - 1] !== undefined) turned += Math.abs(angDiff(h[i], h[i - 1]))
	assert.ok(turned < 90, `IGO384L turned ${turned.toFixed(0)} degrees in all while waiting`)
	for (const q of s) if (q.v > 0.5) assert.ok(q.dir[0] < 0.2, `IGO384L travels east at ${q.t.toFixed(1)} s`)
	// And it is drawn no more than a few metres past where it was seen to stop.
	const far = Math.min(...s.map((q) => q.p[0]))
	assert.ok(far > -2150, `IGO384L drawn as far as x ${far.toFixed(0)}, past where it stopped (-2133)`)
}

// 2. Not drawn past DWC053, which stood at x -2202, y 862 from 38 s to 156 s, and never on top of it.
{
	for (const q of within(igo, 38, 165)) assert.ok(q.p[1] < 830, `IGO384L drawn past DWC053 at ${q.t.toFixed(1)} s (y ${q.p[1].toFixed(0)})`)
	const hi = headings(igo)
	const hd = headings(dwc)
	const byT = new Map(dwc.map((q, i) => [q.t.toFixed(2), [q, hd[i]]]))
	igo.forEach((q, i) => {
		const o = byT.get(q.t.toFixed(2))
		if (!o || hi[i] === undefined || o[1] === undefined) return
		assert.ok(!overlap(footprint(q.p, hi[i], q.type, q.cat), footprint(o[0].p, o[1], o[0].type, o[0].cat)), `IGO384L on top of DWC053 at ${q.t.toFixed(1)} s`)
	})
}

// 3. Lining up on 09L (centreline y 986 here, 45 m wide): once on the runway it only ever goes east, the take-off
// way, and never swings round.
for (const [name, s] of [['DWC053', dwc], ['IGO384L', igo]]) {
	const on = s.filter((q) => q.p[1] > 963 && q.p[1] < 1009 && q.p[0] > -2260)
	const h = headings(on)
	on.forEach((q, i) => {
		if (q.v > 0.5) assert.ok(q.dir[0] > -0.2, `${name} goes back along 09L at ${q.t.toFixed(1)} s`)
		if (i > 0 && h[i] !== undefined && h[i - 1] !== undefined) assert.ok(Math.abs(angDiff(h[i], h[i - 1])) < 10, `${name} swings round on 09L at ${q.t.toFixed(1)} s`)
	})
}

// 4. DWC053, stopped from 38 s to 156 s, reported its heading as 0 degrees: once settled it is drawn facing that way,
// not the way it last moved.
{
	const s = within(dwc, 70, 156)
	const h = headings(s)
	s.forEach((q, i) => assert.ok(Math.abs(angDiff(h[i] ?? 999, 0)) < 15, `DWC053 drawn facing ${h[i]?.toFixed(0)} at ${q.t.toFixed(1)} s, not its reported 0`))
}

// 5. AXB23V, unheard from 242 s on: it waits short of the runway (09L's edge is at y 963) to the end, at 13:41,
// never lining up or taking off on its plan alone.
{
	const s = within(drawn.get(AXB), 242, 420)
	assert.ok(s.length && s.at(-1).t > 400, 'AXB23V is still drawn at 13:41')
	for (const q of s) {
		assert.ok(q.p[2] < 0.5 && q.p[1] < 940, `AXB23V drawn at ${q.p.map((v) => v.toFixed(0))} at ${q.t.toFixed(1)} s`)
		assert.ok(!['lined up', 'take-off', 'climb'].includes(q.phase), `AXB23V "${q.phase}" at ${q.t.toFixed(1)} s`)
	}
}
// 6. Both as `npm start` runs the model and as the Cloudflare port does (one piece per alarm, World.updateNext), with
// the page fetching the lines every 2.5 s as public/app.js does: what was drawn is never changed, VT-BWW is not turned
// round on a hairpin through a junction, and VT-IBK, first heard lined up, faces down the runway while it waits. The
// replay's own counts of frames rolling backwards and pivots are held in test/replay-figures.mjs.
const smooth = (name, s) => {
	for (let i = 0; i < s.length; i++) {
		const q = s[i]
		// VT-BWW, turned round by a route through a junction, turned 87° in 5 m: no tighter than 15° a metre now.
		const b = s[i - 4]
		if (name.startsWith('VTBWW') && b && q.t - b.t < 1.1 && q.v > 0.5 && b.v > 0.5 && q.p[2] < 1) {
			const d = Math.hypot(q.p[0] - b.p[0], q.p[1] - b.p[1])
			if (d > 0.5) assert.ok(Math.abs(angDiff(deg(q.dir), deg(b.dir))) / d < 15, `${name} turns ${angDiff(deg(q.dir), deg(b.dir)).toFixed(0)}° in ${d.toFixed(1)} m at ${q.t.toFixed(2)} s`)
		}
	}
}
// A lined-up aircraft states the way it faces while it waits (VT-IBK, first heard lined up on 09L).
{
	const s = drawn.get('VTIBK').filter((q) => q.phase === 'lined up' && q.v < 0.3)
	assert.ok(s.length && s.every((q) => q.h !== undefined && Math.abs(angDiff(q.h, 90.5)) < 5), 'VT-IBK waits lined up facing 090')
}
const play = (alarms) => {
	const w = new World(airport, {}, VOBL_STAND_RULES)
	if (alarms) w.deferred = new Set()
	const out = new Map()
	const had = new Map()
	let page = polls[0].now
	let lines = []
	const sample = (from, to) => {
		for (const ac of lines) {
			let s = out.get(ac.id)
			if (!s) out.set(ac.id, (s = []))
			for (let t = from; t < to; t += 250) {
				const q = at(ac.path, t / 1000, 1)
				if (q.p[2] < 0.5) s.push({ t: (t - T0) / 1000, p: q.p, v: q.v, dir: q.dir })
			}
		}
	}
	for (let i = 0; i < polls.length; i++) {
		const { now, reports } = polls[i]
		w.ingest(reports, now)
		const end = polls[i + 1]?.now ?? now + 6000
		for (let a = now; a < end; a += 100) {
			if (alarms && w.deferred.size + w.replanDue.size) w.updateNext(a)
			if (a < page) continue
			lines = w.snapshot(a).aircraft
			// What the page has drawn is not changed by what it is sent next.
			for (const ac of lines) {
				const before = had.get(ac.id)
				const afresh = [0, 25].some((s) => Math.abs(ac.path[0][0] - (ac.heard / 1000 - s)) < 0.02)
				if (before && !afresh) for (let t = Math.max(before.from, ac.path[0][0]); t <= (a - DELAY_MS) / 1000; t += 0.25) {
					const x = at(before.path, t, 1).p
					const y = at(ac.path, t, 1).p
					if (x[2] < 1) assert.ok(Math.hypot(x[0] - y[0], x[1] - y[1]) < 0.2, `${ac.id}${alarms ? ' (alarms)' : ''}: what was drawn at ${(t - T0 / 1000).toFixed(1)} s was changed`)
				}
				had.set(ac.id, { path: ac.path, from: (a - DELAY_MS) / 1000 })
			}
			sample(a - DELAY_MS, a + 2500 - DELAY_MS)
			page = a + 2500
		}
	}
	return out
}
for (const alarms of [false, true]) for (const [id, s] of play(alarms)) smooth(`${id}${alarms ? ' (alarms)' : ''}`, s)
console.log('ok')
