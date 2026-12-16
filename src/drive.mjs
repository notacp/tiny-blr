// How BMTC's buses drive, all at once, as real ones do: each pulls away gently, keeps a speed that gets it where it was
// heard on time, slows for bends and to stop, stands to turn round, keeps its distance behind the bus ahead (the
// intelligent driver model, Treiber and others 2000), pulls out round a bus standing in its way where its way goes on
// past it, and never moves onto another bus. They are stepped together, each seeing the others where they are at the
// same moment, so that no bus plans round another's plan that is then changed.
// Used by src/buses.mjs after each answer of the feed. Plain functions; times in s, distances in m, speeds in m/s.
import { overlap } from '../public/shared/footprint.js'

/** The buses' limits and manners. */
export const DRIVE = {
	/** The fastest a bus goes, and the slowest it keeps up between stops (it then stands at the end, early, rather than crawl). */
	VMAX: 16,
	VCRUISE_LEAST: 6,
	/** It means to be at the end this long (s) before it was heard there: the time lost pulling away and stopping. */
	EARLY_S: 10,
	/** Pulling away; braking as it means to; braking at the most. */
	ACCEL: 1,
	BRAKE: 1.5,
	BRAKE_MOST: 3.5,
	/** The most it is pulled sideways in a bend (m/s²): the speed it takes a bend at. */
	LAT: 2,
	/** A turn this sharp or more (radians) is at a junction: taken round a kerb of at least JUNCTION_R_M, whatever the map's points. */
	JUNCTION_TURN: 1,
	JUNCTION_R_M: 8,
	/** A bend is measured over this far (m) either side of a point. */
	BEND_M: 10,
	/** Behind the bus ahead: this far at a standstill (m), and this long a gap moving (s). */
	GAP_M: 2.5,
	GAP_S: 1.5,
	/** Each step (s). */
	STEP: 0.5,
	/** Out round a standing bus: at most this far to the side (m; to the right, where BMTC overtakes, unless the bus
	 * stands to the right of its way: then to the left, as far as clears it), moving sideways at most this much a metre
	 * it goes on (steering, not sliding), deciding from this far behind it (m), back in this far past it (m). */
	PASS_M: 3.6,
	PASS_PER_M: 0.15,
	PASS_FROM_M: 45,
	PASS_PAST_M: 9,
	/** Nor where its way bends more than this (radians) while it is out. */
	PASS_BEND: 0.35,
	/** A bus does not pull out round one standing this close before where it means to stop (m): it waits behind. */
	PASS_NOT_WITHIN_M: 20,
	/** Room kept from another bus's body (m). */
	CLEAR_M: 0.5,
	/** How far ahead it looks for buses and bends (m). */
	LOOK_M: 120,
	/** Its points are kept where leaving them out would move it by more than this (m). */
	KEEP_M: 0.15,
	/** The longest the buses are stepped (s). */
	MOST_S: 300,
	/** A bus held up this long (s) by others, not at a stop, gives up: its line ends there (buses.mjs fades it out). */
	HELD_MOST_S: 300,
}
/** A bus's half length and half width (m). */
const HALF_L = 6.05
const HALF_W = 1.3
const D = DRIVE

/** A rectangle (shared/footprint.js) for a bus's body at [x, y] facing unit `f` (east, north). */
const rect = (o, f) => ({ o, f, r: [f[1], -f[0]], a: HALF_L, b: HALF_W })

/**
 * A bus to drive: along `pts` ([[x, y]], its lane, m) from time `t0` at speed `v0`, not moving before `go`, standing
 * `turnS` at each of `turns` (indices into pts) and stopping at the end, meaning to be there by `due` (s).
 */
function prepare({ pts, turns = new Set(), t0, v0 = 0, go = t0, due, turnS = 4, hdg, held = 0 }) {
	const P = []
	const turnAt = new Set([...turns].map((i) => pts[i] && pts[i][0].toFixed(2) + ',' + pts[i][1].toFixed(2)))
	for (const p of pts) if (!P.length || Math.hypot(p[0] - P.at(-1)[0], p[1] - P.at(-1)[1]) > 0.01) P.push(p)
	if (P.length < 2) P.push([P[0][0] + 0.001, P[0][1]])
	const S = [0]
	for (let i = 1; i < P.length; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))
	const stops = []
	for (let i = 1; i < P.length - 1; i++) if (turnAt.has(P[i][0].toFixed(2) + ',' + P[i][1].toFixed(2))) stops.push(S[i])
	stops.push(S.at(-1))
	// Each bend's speed: as fast as its sideways pull allows. The bend is measured over BEND_M either side of each
	// point (how far the way's direction turns there), not from the point's own pieces: the lanes' small zig-zags are
	// not bends. A turn at a junction is taken round a kerb of at least JUNCTION_R_M.
	const caps = []
	const bus0 = { P, S }
	for (let i = 1; i < P.length - 1; i++) {
		const back = at(bus0, Math.max(0, S[i] - D.BEND_M))
		const ahead = at(bus0, Math.min(S.at(-1), S[i] + D.BEND_M))
		const a = [P[i][0] - back[0], P[i][1] - back[1]]
		const b = [ahead[0] - P[i][0], ahead[1] - P[i][1]]
		const la = Math.hypot(...a)
		const lb = Math.hypot(...b)
		if (la < 0.5 || lb < 0.5) continue
		const turn = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb))))
		if (turn < 0.05) continue
		const r = (0.5 * Math.min(la, lb)) / Math.tan(turn / 2)
		caps.push([S[i], Math.sqrt(D.LAT * Math.max(r, turn >= D.JUNCTION_TURN ? D.JUNCTION_R_M : 2)), turn])
	}
	const bus = { P, S, L: S.at(-1), stops, caps, due, go, turnS, s: 0, v: Math.max(0, Math.min(v0, D.VMAX)), side: 0, next: 0, standUntil: undefined, done: false }
	bus.out = [[t0, ...at(bus, 0).slice(0, 2), true]]
	// (How long it has been held up already, in earlier drives: giving up counts across them.)
	bus.held = held
	// (Until it moves it faces as the page draws it standing: `hdg`, the way it came in.)
	if (hdg !== undefined && !(v0 > 0.1)) bus.f0 = [Math.sin((hdg * Math.PI) / 180), Math.cos((hdg * Math.PI) / 180)]
	return bus
}

/** Where along bus `b`'s way: [x, y, unit east, unit north]. */
function at(b, s) {
	const { P, S } = b
	let lo = 0
	let hi = P.length - 2
	let i = 0
	while (lo <= hi) {
		const m = (lo + hi) >> 1
		if (S[m] <= s) (i = m), (lo = m + 1)
		else hi = m - 1
	}
	const len = S[i + 1] - S[i] || 1
	const k = Math.max(0, Math.min(1, (s - S[i]) / len))
	const d = [(P[i + 1][0] - P[i][0]) / len, (P[i + 1][1] - P[i][1]) / len]
	return [P[i][0] + (P[i + 1][0] - P[i][0]) * k, P[i][1] + (P[i + 1][1] - P[i][1]) * k, d[0], d[1]]
}

/** Bus `b`'s body at s, `side` out (where it starts, before it has moved, facing as it stands). */
function bodyAt(b, s, side) {
	const [x, y, dx, dy] = at(b, s)
	if (s === 0 && side === 0 && b.f0 && !b.moved) return rect([x, y], b.f0)
	return rect([x + dy * side, y - dx * side], [dx, dy])
}

/** A body's place on bus `b`'s way within LOOK_M ahead of s: { along, side (to the right +), dir }, or undefined. */
function onWay(b, [x, y], s) {
	const { P, S } = b
	let best
	// (From the piece 2 bus lengths back: a binary search, not a scan from the start.)
	let lo = 0
	let hi = P.length - 2
	while (lo < hi) {
		const m = (lo + hi) >> 1
		if (S[m + 1] < s - 2 * HALF_L) lo = m + 1
		else hi = m
	}
	for (let i = lo; i < P.length - 1 && S[i] < s + D.LOOK_M; i++) {
		if (S[i + 1] < s - 2 * HALF_L) continue
		const len = S[i + 1] - S[i] || 1
		const d = [(P[i + 1][0] - P[i][0]) / len, (P[i + 1][1] - P[i][1]) / len]
		const u = Math.max(0, Math.min(len, (x - P[i][0]) * d[0] + (y - P[i][1]) * d[1]))
		const q = [P[i][0] + d[0] * u, P[i][1] + d[1] * u]
		const off = Math.hypot(x - q[0], y - q[1])
		if (off > D.PASS_M + 2 * HALF_L) continue
		if (!best || off < best.off) best = { along: S[i] + u, side: (x - q[0]) * d[1] - (y - q[1]) * d[0], off, dir: d }
	}
	return best
}

/**
 * Drives `buses` (each as `prepare` takes it, with `id`) together from `t0` among `fixed` ([{ line: [[t, x, y]], hdg
 * (degrees, the way it faces standing), until (s, when it is no longer drawn) }]: buses whose lines are not driven
 * again, standing or fading in later), `placeAt(line, t)` giving where a line is at t. Returns, by id, { line: [[t, x,
 * y]] from t0 (its first point the start), end: when it stands at the end, rest: the way it did not get to drive by
 * MOST_S, from where it is, or undefined, stuck: true where it gave up, held up HELD_MOST_S }. `mayPass(x, y)`: whether
 * a bus may pull out round another there.
 */
export function simulate(buses, fixed, opts) {
	const steps = simulateSteps(buses, fixed, opts)
	for (;;) {
		const { value, done } = steps.next()
		if (done) return value
	}
}

/**
 * `simulate`, a step at a time: a generator that yields after each step how many buses it moved (the work it did), and
 * returns the result. So that a host with little time a turn (a Cloudflare Worker's alarms) can drive them over several.
 */
export function* simulateSteps(buses, fixed, { t0, placeAt, mayPass = () => true }) {
	const all = buses.map((b) => ({ id: b.id, order: b.order ?? 0, ...prepare({ ...b, t0 }) }))
	// Two already on each other at the start (each as its own earlier drive left it): the newer gives up at once.
	for (const a of all)
		for (const b of all) {
			if (a === b || a.done || b.done || a.order <= b.order) continue
			if (overlap([bodyAt(a, 0, 0)], [bodyAt(b, 0, 0)], 0)) Object.assign(a, { done: true, stuck: true, end: t0 })
		}
	for (const b of all) b.mayPass = mayPass
	// And one already on a bus not driven again (as it stands, or as its line goes): it gives up at once.
	for (const a of all) {
		if (a.done) continue
		const mine = bodyAt(a, 0, 0)
		for (const o of fixed) {
			const p = t0 <= o.until ? placeAt(o.line, t0) : undefined
			if (!p || Math.hypot(p[0] - mine.o[0], p[1] - mine.o[1]) > 2 * HALF_L + 1) continue
			const q = placeAt(o.line, t0 + D.STEP)
			const h = q && Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05 ? Math.atan2(q[0] - p[0], q[1] - p[1]) : (o.hdg * Math.PI) / 180
			if (overlap([mine], [rect(p, [Math.sin(h), Math.cos(h)])], 0)) {
				Object.assign(a, { done: true, stuck: true, end: t0 })
				break
			}
		}
	}
	const fixedAt = (o, t) => {
		if (t > o.until) return
		const p = placeAt(o.line, t)
		if (!p) return
		const q = placeAt(o.line, t + D.STEP)
		const moving = q && Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05
		const h = moving ? Math.atan2(q[0] - p[0], q[1] - p[1]) : (o.hdg * Math.PI) / 180
		const later = placeAt(o.line, t + 10)
		return { body: rect(p, [Math.sin(h), Math.cos(h)]), v: moving ? Math.hypot(q[0] - p[0], q[1] - p[1]) / D.STEP : 0, stands: !moving && (!later || Math.hypot(later[0] - p[0], later[1] - p[1]) < 0.3) }
	}
	// (Only the fixed buses that come near a driven way at all.)
	const box = [Infinity, Infinity, -Infinity, -Infinity]
	for (const b of all)
		for (const [x, y] of b.P) {
			box[0] = Math.min(box[0], x)
			box[1] = Math.min(box[1], y)
			box[2] = Math.max(box[2], x)
			box[3] = Math.max(box[3], y)
		}
	const nearWay = (p) => p && all.some((b) => b.P.some(([x, y]) => Math.abs(x - p[0]) < D.LOOK_M && Math.abs(y - p[1]) < D.LOOK_M))
	fixed = fixed.filter((o) => o.line.some((p) => p[1] > box[0] - D.LOOK_M && p[1] < box[2] + D.LOOK_M && p[2] > box[1] - D.LOOK_M && p[2] < box[3] + D.LOOK_M) && (o.line.length < 50 ? o.line.some((p) => nearWay([p[1], p[2]])) : true))
	// Each driven bus's own box (its way, and LOOK_M round it): the buses it ever looks at are those that come into it.
	for (const b of all) {
		const xs = b.P.map((p) => p[0])
		const ys = b.P.map((p) => p[1])
		b.box = [Math.min(...xs) - D.LOOK_M, Math.min(...ys) - D.LOOK_M, Math.max(...xs) + D.LOOK_M, Math.max(...ys) + D.LOOK_M]
	}
	const inBox = (bx, x, y) => x > bx[0] && x < bx[2] && y > bx[1] && y < bx[3]
	for (const b of all) {
		b.cand = new Set()
		for (const o of all) if (o !== b && !(o.box[0] > b.box[2] || b.box[0] > o.box[2] || o.box[1] > b.box[3] || b.box[1] > o.box[3])) b.cand.add(o)
		for (const o of fixed) if (o.line.some((p) => p[0] >= t0 - 1 && inBox(b.box, p[1], p[2])) || inBox(b.box, ...(placeAt(o.line, t0) ?? [Infinity, Infinity]))) b.cand.add(o)
	}
	// (Those that stand the whole time, worked out once.)
	const still = new Map()
	for (const o of fixed) if (o.line.at(-1)[0] <= t0) still.set(o, fixedAt(o, t0))
	let t = t0
	for (let n = 0; n < D.MOST_S / D.STEP && all.some((b) => !b.done); n++) {
		// Every body at t, the moving ones as they are now.
		const bodies = []
		for (const b of all) bodies.push({ who: b, body: bodyAt(b, b.s, b.side), v: b.v, stands: b.done || (b.v < 0.1 && t < b.go) })
		for (const o of fixed) {
			const f = still.has(o) ? (t > o.until ? undefined : still.get(o)) : fixedAt(o, t)
			if (f) bodies.push({ who: o, ...f })
		}
		for (const b of all) {
			if (b.done) continue
			step(b, t, bodies)
			// (Where it now is, for the rest stepped after it.)
			const mine = bodies.find((o) => o.who === b)
			mine.body = bodyAt(b, b.s, b.side)
			mine.v = b.v
		}
		t += D.STEP
		yield all.reduce((n, b) => n + (b.done ? 0 : 1), 0)
		// Its points: not one a step while it stands (where a stand begins and ends is kept, marked).
		for (const b of all) {
			if (b.done && b.end !== t) continue
			const p = bodyAt(b, b.s, b.side).o
			const last = b.out.at(-1)
			if (!b.mark && !(b.done && b.end === t) && Math.hypot(p[0] - last[1], p[1] - last[2]) < 1e-6) {
				last[3] = true
				b.standTo = t
				continue
			}
			if (b.standTo !== undefined) b.out.push([b.standTo, last[1], last[2], true])
			b.standTo = undefined
			b.out.push([t, ...p, ...(b.mark ? [true] : [])])
			b.mark = false
		}
	}
	for (const b of all) if (b.standTo !== undefined) b.out.push([b.standTo, b.out.at(-1)[1], b.out.at(-1)[2], true])
	const result = new Map()
	for (const b of all) {
		const rest = b.done ? undefined : [bodyAt(b, b.s, 0).o, ...b.P.filter((_, i) => b.S[i] > b.s + 0.05)]
		result.set(b.id, { line: keep(b.out), end: b.end ?? t, rest: b.stuck ? undefined : rest, stuck: b.stuck, held: b.done ? 0 : b.held })
	}
	return result
}

/** One step of bus `b` at t among `bodies` ([{ who, body, v, stands }]: every bus's body now). */
function step(b, t, bodies) {
	// Standing to turn round, or not yet to go.
	if (b.standUntil !== undefined) {
		if (t + D.STEP >= b.standUntil) {
			b.standUntil = undefined
			b.mark = true
		}
		return
	}
	if (t + D.STEP <= b.go) return
	const stop = b.stops[b.next]
	const { s, v, side } = b
	// The speed it means to keep: enough to be at the end by `due` (EARLY_S before), within VCRUISE_LEAST to VMAX.
	const left = b.due - D.EARLY_S - t
	const vWant = left > 1 ? Math.max(D.VCRUISE_LEAST, Math.min(D.VMAX, (b.L - s) / left)) : D.VMAX
	let a = D.ACCEL * (1 - (v / vWant) ** 4)
	// To stop at the next stop (a turn, or the end): as behind one standing just past it (so that it gets there).
	const toStop = stop + 0.5 - s
	a -= D.ACCEL * ((0.3 + v * 0.5 + (v * v) / (2 * Math.sqrt(D.ACCEL * D.BRAKE))) / Math.max(toStop, 0.05)) ** 2
	// The bends ahead, as fast as each allows: braking in time for each.
	for (const [cs, cap] of b.caps) {
		if (cs <= s || cs > s + D.LOOK_M || cs > stop) continue
		if (v > cap) a = Math.min(a, (cap * cap - v * v) / (2 * Math.max(cs - s, 0.5)))
	}
	// The buses on its way ahead (not one coming the other way): keep its distance from the nearest whose body is in its
	// path; pull out round one standing, where its way goes on past it.
	let lead
	const [mx, my] = at(b, s)
	for (const o of bodies) {
		if (o.who === b || !b.cand.has(o.who)) continue
		const p = o.body.o
		if (Math.abs(p[0] - mx) > D.LOOK_M + 15 || Math.abs(p[1] - my) > D.LOOK_M + 15) continue
		const w = onWay(b, p, s)
		if (!w || w.along <= s - HALF_L) continue
		const facing = o.body.f[0] * w.dir[0] + o.body.f[1] * w.dir[1]
		if (o.v > 0.5 && facing < -0.3) continue
		const cos = Math.abs(facing)
		const sin = Math.sqrt(Math.max(0, 1 - cos * cos))
		const across = sin * HALF_L + cos * HALF_W
		const lengthwise = cos * HALF_L + sin * HALF_W
		const reach = across + HALF_W + D.CLEAR_M
		if (o.stands && b.mayPass(mx, my) && Math.abs(w.side) < reach && w.along - s < D.PASS_FROM_M && w.along > s && w.along < stop - D.PASS_NOT_WITHIN_M && (b.passing === undefined || w.along + lengthwise > b.passing.until)) {
			// To the side away from it, as far as clears it; not where the way bends while it is out.
			const bends = b.caps.some(([cs, , turn]) => cs > s && cs < w.along + lengthwise + D.PASS_PAST_M && turn > D.PASS_BEND)
			const by = w.side > 0.5 ? -1 : 1
			// (Its own side then clears it by `reach`: to the left of one standing right of the way, less far.)
			const need = reach + by * w.side + 0.2
			if (!bends && need <= D.PASS_M) b.passing = { until: w.along + lengthwise, side: by * need }
		}
		if (Math.abs(w.side - side) >= reach) continue
		const gap = w.along - lengthwise - (s + HALF_L)
		if (!lead || gap < lead.gap) lead = { gap, v: o.stands ? 0 : Math.max(0, o.v * facing) }
	}
	const wantSide = b.passing !== undefined && s < b.passing.until + D.PASS_PAST_M ? b.passing.side : 0
	if (b.passing !== undefined && s >= b.passing.until + D.PASS_PAST_M) b.passing = undefined
	if (lead) {
		const want = D.GAP_M + v * D.GAP_S + (v * (v - lead.v)) / (2 * Math.sqrt(D.ACCEL * D.BRAKE))
		a -= D.ACCEL * (Math.max(want, 0) / Math.max(lead.gap, 0.1)) ** 2
	}
	a = Math.max(-D.BRAKE_MOST, Math.min(D.ACCEL, a))
	let v2 = Math.max(0, v + a * D.STEP)
	let s2 = s + ((v + v2) / 2) * D.STEP
	// (Never past a stop, nor into the bus ahead.)
	if (s2 >= stop - 0.05 || (stop - s2 < 0.6 && v2 < 0.5)) {
		s2 = stop
		v2 = 0
	}
	if (lead && s2 - s > lead.gap - 1) {
		s2 = s + Math.max(0, lead.gap - 1)
		v2 = Math.min(v2, lead.v)
	}
	// Sideways only as it goes on, as a steered bus does.
	const reach = D.PASS_PER_M * (s2 - s)
	let side2 = side + Math.max(-reach, Math.min(reach, wantSide - side))
	// Never onto another bus, whatever way it comes: it waits where it is (unless they are on each other already and
	// this takes it away, which only moving can mend).
	if (s2 > s || side2 !== side) {
		const mine = bodyAt(b, s2, side2)
		const now = bodyAt(b, s, side)
		for (const o of bodies) {
			if (o.who === b || !b.cand.has(o.who) || Math.hypot(o.body.o[0] - mine.o[0], o.body.o[1] - mine.o[1]) > 2 * HALF_L + 1) continue
			const away = Math.hypot(mine.o[0] - o.body.o[0], mine.o[1] - o.body.o[1]) > Math.hypot(now.o[0] - o.body.o[0], now.o[1] - o.body.o[1]) + 0.01
			if (overlap([mine], [o.body], -D.CLEAR_M) && !(overlap([now], [o.body], -D.CLEAR_M) && away)) {
				s2 = s
				v2 = 0
				side2 = side
				break
			}
		}
	}
	if (s2 > 0) b.moved = true
	b.s = s2
	b.v = v2
	b.side = side2
	// Held up by others (not standing at a stop, nor yet to go): after HELD_MOST_S it gives up.
	b.held = v2 < 0.1 && s2 < stop - 0.5 ? (b.held ?? 0) + D.STEP : 0
	if (b.held > D.HELD_MOST_S) {
		Object.assign(b, { done: true, stuck: true, end: t + D.STEP })
		return
	}
	if (s2 >= stop) {
		if (b.next === b.stops.length - 1) {
			b.done = true
			b.end = t + D.STEP
			return
		}
		// It stands to turn round: kept as two points at one place.
		b.mark = true
		b.standUntil = t + D.STEP + b.turnS
		b.next++
		b.side = 0
		b.passing = undefined
	}
}

/**
 * The points of `line` ([[t, x, y, keep?]]) that are needed: those marked (where a stand starts and ends), and those
 * where leaving them out would move the bus by more than KEEP_M. Returned as [[t, x, y]].
 */
function keep(line) {
	const out = [line[0]]
	let a = 0
	for (let b = 2; b < line.length; b++) {
		const [ta, xa, ya] = line[a]
		const [tb, xb, yb] = line[b]
		// (A window of at most 60 points: a long, even run is kept as pieces, not checked whole each time.)
		let fits = !line[b - 1][3] && b - a < 60
		for (let i = a + 1; i < b && fits; i++) {
			const k = (line[i][0] - ta) / (tb - ta || 1)
			fits = Math.hypot(xa + (xb - xa) * k - line[i][1], ya + (yb - ya) * k - line[i][2]) <= D.KEEP_M
		}
		if (!fits) {
			out.push(line[b - 1])
			a = b - 1
		}
	}
	if (line.length > 1) out.push(line.at(-1))
	return out.map(([t, x, y]) => [t, x, y])
}
