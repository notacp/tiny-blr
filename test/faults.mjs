// The faults tools/replay.mjs found in its 66 minutes of recorded traffic (tools/fixtures/positions.ndjson), each
// checked on the lines the model sends, as the page would draw them. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, VOBL_STAND_RULES, DELAY_MS } from '../src/world.mjs'
import { fadeAt } from '../public/shared/skips.js'
import { at } from '../public/shared/line.js'
import { angDiff } from '../public/shared/geo.js'
import { LIMITS } from '../public/shared/laws.js'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const fixtures = '../tools/fixtures/'
const airport = JSON.parse(read(fixtures + 'airport.json'))
const polls = read(fixtures + 'positions.ndjson').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const world = new World(airport, {}, VOBL_STAND_RULES)
for (const [k, v] of Object.entries(JSON.parse(read(fixtures + 'routes.json')))) world.routes.set(k, v)
const T0 = polls[0].now / 1000 // what tools/replay.mjs --worst counts its times from, in s

// What the page draws of each aircraft on the ground, every quarter second, and the first line each was sent.
const drawn = new Map() // id -> [{ t (s from T0), p, v, dir }]
const flown = new Map() // the same, in the air
const first = new Map() // id -> { path, gs }
for (let i = 0; i < polls.length; i++) {
	const { now, reports } = polls[i]
	world.ingest(reports, now)
	const next = polls[i + 1]?.now ?? now + 6000
	// (Where the recording pauses the page has nothing to draw.)
	const until = Math.min(next, now + 20_000) - DELAY_MS
	for (const ac of world.snapshot(now).aircraft) {
		if (!first.has(ac.id)) first.set(ac.id, { path: ac.path, gs: ac.gs, ground: ac.ground, cat: ac.cat })
		let s = drawn.get(ac.id)
		if (!s) drawn.set(ac.id, (s = []))
		for (let t = now - DELAY_MS; t < until; t += 250) {
			// (Faded out or in by a skip, docs/LAWS.md §3, it is not drawn whole: what the line does then is not seen.)
			if (fadeAt(ac.skips, t / 1000) < 1) continue
			const q = at(ac.path, t / 1000, 1)
			const sample = { t: t / 1000 - T0, p: q.p, v: q.v, dir: q.dir, climb: q.vel[2] }
			if (q.p[2] < 0.5) s.push(sample)
			else if (q.p[2] > 30) {
				if (!flown.has(ac.id)) flown.set(ac.id, [])
				flown.get(ac.id).push(sample)
			}
		}
	}
}
const deg = (d) => (Math.atan2(d[0], d[1]) * 180) / Math.PI

// Following the full runway roll left too little time on two joins to
// the first climb report. Check the interpolated speed between reports.
for (const id of ['VTYAI', 'VTEXV']) {
	const rising = flown.get(id).filter((q) => q.t < 480 && q.p[2] < 300)
	assert.ok(rising.length > 10, `${id} climbs after its roll`)
	for (const q of rising) assert.ok(q.climb <= LIMITS.climb, `${id} climbs at ${q.climb} m/s at ${q.t} s`)
}

// 1. Pivots and the 900 °/s yaw: VT-ILY, VT-IFZ, VT-EXV, VT-YBD and VT-BXG were first heard on the ground and drawn
// standing there, facing nowhere (0°), then swung round in a frame when their line moved off. A line laid on first
// sight on the ground states which way the aircraft faces from its first point (unless it is on a take-off or
// landing run), and that is the way it then goes.
for (const id of ['VTILY', 'VTIFZ', 'VTEXV', 'VTYBD', 'VTBXG']) {
	const f = first.get(id)
	assert.ok(f, `${id} is drawn`)
	assert.ok(f.path[0][7] !== undefined, `${id} is first drawn facing a way`)
	const go = f.path.find((q) => Math.hypot(q[1] - f.path[0][1], q[2] - f.path[0][2]) > 5)
	if (go) assert.ok(Math.abs(angDiff(f.path[0][7], deg([go[1] - f.path[0][1], go[2] - f.path[0][2]]))) < 45, `${id} first faces ${f.path[0][7]}, the way it goes`)
}
for (const [id, f] of first) if (f.ground && f.gs < 20 && f.path.length > 1) assert.ok(f.path[0][7] !== undefined, `${id}, first heard on the ground, is first drawn facing a way`)

// 2. Rolling backwards. VT-IIW and VT-YBG were joined to their truth where it was coming at them head-on, and rolled
// straight back; VT-NCH, last heard over 09R well past where it would touch down, was planned back to touch down
// there, and later rolled to the runway's end to leave it by an exit angled back the other way. Drawn on the ground
// at walking pace or more, no aircraft in the recording turns round in less than 3 s.
for (const [id, s] of drawn) {
	for (let i = 12; i < s.length; i++) {
		const a = s[i - 12]
		const b = s[i]
		if (b.t - a.t > 3.1 || a.v < 1 || b.v < 1) continue
		assert.ok(Math.abs(angDiff(deg(a.dir), deg(b.dir))) < 120, `${id} turns round from ${deg(a.dir).toFixed(0)} to ${deg(b.dir).toFixed(0)} in 3 s at ${b.t.toFixed(1)} s`)
	}
}

// 3. VT-IBW, taxiing, was joined to its truth by a way that set off 60° from the way it was going, a kink where the
// line was cut (counted as rolling backwards). Taxiing at 3 m/s or more, it never turns more than 30° in a quarter second.
{
	const s = drawn.get('VTIBW')
	for (let i = 1; i < s.length; i++) {
		const [a, b] = [s[i - 1], s[i]]
		if (b.t - a.t > 0.3 || a.v < 3 || b.v < 3) continue
		assert.ok(Math.abs(angDiff(deg(a.dir), deg(b.dir))) < 30, `VTIBW turns ${angDiff(deg(a.dir), deg(b.dir)).toFixed(0)}° in a quarter second at ${b.t.toFixed(1)} s`)
	}
}
// 4. VT-NCH, at the end of its roll-out on 09R (x 713), was routed to its stand from the runway's nearest node, a
// metre or two behind it, and stepped back to it. Once down on 09R (heading 090, y about -970), it never moves west
// along it.
{
	const s = drawn.get('VTNCH').filter((q) => q.t > 80 && q.t < 200 && Math.abs(q.p[1] + 970) < 25)
	for (let i = 1; i < s.length; i++) if (s[i].t - s[i - 1].t < 0.3) assert.ok(s[i].p[0] >= s[i - 1].p[0] - 0.05, `VTNCH moves west along 09R at ${s[i].t.toFixed(2)} s (x ${s[i - 1].p[0].toFixed(1)} -> ${s[i].p[0].toFixed(1)})`)
}
// 5. Air yaw 392 °/s: VU-MPZ, climbing out, was heard at 380 s at a place and time (324 s) it had long since left,
// with no speed or track. Its truth, laid 45 s on from that report, ended before what was being drawn, and the line
// turned round to it and stopped in mid-air. In the air it never stops nor turns more than 10° in a quarter second.
{
	const s = flown.get('VUMPZ').filter((q) => q.t > 330 && q.t < 420)
	assert.ok(s.length > 100, 'VU-MPZ is drawn flying')
	for (let i = 1; i < s.length; i++) {
		assert.ok(s[i].v > 40, `VU-MPZ flies at ${s[i].v.toFixed(0)} m/s at ${s[i].t.toFixed(2)} s`)
		if (s[i].t - s[i - 1].t < 0.3) assert.ok(Math.abs(angDiff(deg(s[i - 1].dir), deg(s[i].dir))) < 10, `VU-MPZ turns ${angDiff(deg(s[i - 1].dir), deg(s[i].dir)).toFixed(0)}° in a quarter second at ${s[i].t.toFixed(2)} s`)
	}
}
// 6. Air speed jumps: VT-IKS, VT-IOT, 9V-SFP, VT-NHL, VT-CIE (and KD718, its line laid on 46 s from a guessed speed,
// then redrawn 9 km away) were unheard in the air until their lines ran out, and stopped dead there, hanging until
// they had been quiet 70 s. In the air nothing but a helicopter is drawn slower than 30 m/s, nor moves further in a
// quarter second than it could fly.
for (const [id, s] of flown) {
	if (first.get(id)?.cat === 'A7') continue
	for (let i = 1; i < s.length; i++) {
		if (s[i].t - s[i - 1].t > 0.3) continue
		assert.ok(s[i].v > 30, `${id} hangs in the air (${s[i].v.toFixed(0)} m/s) at ${s[i].t.toFixed(2)} s`)
		if (id === 'KD718') assert.ok(Math.hypot(s[i].p[0] - s[i - 1].p[0], s[i].p[1] - s[i - 1].p[1]) < 100, `KD718 jumps at ${s[i].t.toFixed(2)} s`)
	}
}
// 7. Drawn on the ground short of the runway: VT-IRO (an ATR on final), VT-NCH, VT-BXS, VT-IZD and VT-TQH were heard
// in the air on final with a pressure altitude at or below the field's (QNH taken as standard), so put at 0 m and
// drawn rolling along the ground up to 1.3 km short of 09R, over the highway. Nothing is drawn on the ground on a
// runway's approach more than 100 m short of its threshold.
for (const e of airport.runways.flatMap((r) => r.ends)) {
	const d = [Math.sin((e.hdg * Math.PI) / 180), Math.cos((e.hdg * Math.PI) / 180)]
	for (const [id, s] of drawn)
		for (const q of s) {
			const rel = [q.p[0] - e.pos[0], q.p[1] - e.pos[1]]
			const along = rel[0] * d[0] + rel[1] * d[1]
			assert.ok(!(along < -100 && along > -6000 && Math.abs(rel[0] * d[1] - rel[1] * d[0]) < 60), `${id} is drawn on the ground ${(-along).toFixed(0)} m short of ${e.id} at ${q.t.toFixed(1)} s`)
		}
}
console.log('ok')
