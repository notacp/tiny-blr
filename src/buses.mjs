// Real buses round the airport: BMTC's reported positions (feeds.buses), each followed as a track and drawn some
// minutes in the past, so that a bus is nearly always between two places it was reported at.
//
// A bus reports every few minutes at best, in batches, and a report reaches us a minute or more after it was made. So
// a track is a line of [t (s, the bus's own clock), x, y] points, and the page draws every bus DELAY_S behind now.
// Between two reports the bus goes along the map's roads that join them (a graph of the roads, joined where two roads
// share a point), on the left of the road, at an even speed. As with aircraft (src/world.mjs `splice`), what a page can
// already have drawn is never changed: a new leg starts no sooner than MARGIN_S ahead of the moment drawn.
// The registration a report carries is used only to tell buses apart here; a track goes out with a number of its own.
// Ground metres (x east, y north) and seconds.
import { laneOffset, BUS_STOPS, BUS_STOP_M } from '../public/traffic.js'
import { BUS_STATION } from '../public/shared/bus-station.js'

/** The roads' pieces are kept by squares this big (m), to find those near a place quickly. */
const GRID_M = 50
/** The page draws buses this far behind now, in s: a report's age when it reaches us (1 to 3 min) and the gap to the next (about 3 min). */
export const DELAY_S = 300
/** A new leg starts at least this far (s) ahead of the moment the page draws, for a page whose clock runs a little ahead. */
const MARGIN_S = 10
/** A report is put on the nearest road within this distance (m); one farther off is not taken. */
const SNAP_M = 40
/** A bus's half length (m, public/traffic.js SIZE.bus), the room kept between two standing buses (m), and how far (m) one stops short of another at most. */
const BUS_HALF_M = 6.05
const APART_M = 1.5
const QUEUE_M = 40
/** With no room behind, places to stand are looked for this far (m) round where it was reported, every ROOM_STEP_M (m) along the roads, the nearest ROOM_TRIES of them. */
const ROOM_M = 60
const ROOM_STEP_M = 5
const ROOM_TRIES = 60
/** A bus whose middle is within this (m) of a piece of road stands on it; a way through it counts AVOID_M (m) longer. */
const STANDS_ON_M = 4.5
const AVOID_M = 400
/**
 * Of the buses on a Vayu Vajra route, this share is drawn as the diesel Volvo 8400 and the rest as the electric Switch
 * EiV 12 (some 132 to 140 Volvos against 85 Switches for the airport, Deccan Herald, Aug 2025): nothing in the feed
 * tells them apart, so each bus is one or the other by a number made from its registration, the same every time.
 */
const VOLVO_SHARE = 0.6
/** A number from 0 to 1 made from `text`, the same every time (FNV-1a). */
const share = (text) => {
	let h = 2166136261
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
	return (h >>> 0) / 4294967296
}
/**
 * The corridor: roads of these classes (the access road and the trunk road), on which a bus's speed between two of its
 * reports says how fast the traffic goes (corridor()). Only pairs of reports this far apart in time (s) count, away from
 * the stops (BUS_STOPS), and none faster than CORRIDOR_MOST (m/s: a position that jumped). Kept for CORRIDOR_KEEP_MS.
 */
const CORRIDOR = new Set(['trunk', 'primary'])
const CORRIDOR_DT = [30, 600]
const CORRIDOR_MOST = 25
const CORRIDOR_KEEP_MS = 3 * 3600_000
/** No more buses than this are followed at once. */
const MAX_TRACKS = 500
/** The nearest this many roads to a report are tried, nearest first, for one the roads lead to from the last. */
const SNAPS = 3
/** A move shorter than this (m) is the position wandering: the bus stands. */
const STILL_M = 25
/** A leg is driven no faster than this (m/s, 58 km/h): later than its report says, if need be, and no slower than this (m/s; it stands first). */
const FASTEST = 16
const SLOWEST = 4
/** Turning back the way it came, a bus stands this long (s) first, turning round where it stands (public/traffic.js busAt). */
export const TURN_S = 4
/** A route along the roads longer than this times the straight distance, plus DETOUR_M, is not believed: it goes straight. */
const DETOUR = 3
const DETOUR_M = 300
/** A bus stands where it was last reported for this long (s, its own clock), then fades; a report older than this is not taken. */
export const HOLD_S = 600
/** With no answer from the feed for this long (ms), or one whose own time is this old, no bus is drawn. */
const FEED_STALE_MS = 10 * 60_000

/** The roads as a graph: each distinct point a node, joined to the points before and after it on every road through it. */
function graphOf(roads) {
	const ids = new Map()
	const pts = []
	const next = []
	const node = (p) => {
		const key = p[0].toFixed(2) + ',' + p[1].toFixed(2)
		if (!ids.has(key)) {
			ids.set(key, pts.length)
			pts.push(p)
			next.push([])
		}
		return ids.get(key)
	}
	const segs = []
	let roadNo = 0
	for (const road of roads) {
		if (road.line.length < 2) continue
		roadNo++
		let a = node(road.line[0])
		for (let i = 1; i < road.line.length; i++) {
			const b = node(road.line[i])
			const len = Math.hypot(pts[b][0] - pts[a][0], pts[b][1] - pts[a][1])
			if (a !== b) {
				next[a].push([b, len])
				next[b].push([a, len])
				segs.push({ a, b, len, cls: road.cls, road: roadNo })
			}
			a = b
		}
	}
	// The pieces by GRID_M cells, for finding those near a place without looking at all of them.
	const cells = new Map()
	segs.forEach((s, i) => {
		const [a, b] = [pts[s.a], pts[s.b]]
		for (let cx = Math.floor(Math.min(a[0], b[0]) / GRID_M); cx <= Math.floor(Math.max(a[0], b[0]) / GRID_M); cx++)
			for (let cy = Math.floor(Math.min(a[1], b[1]) / GRID_M); cy <= Math.floor(Math.max(a[1], b[1]) / GRID_M); cy++) {
				const key = cx + ',' + cy
				if (!cells.has(key)) cells.set(key, [])
				cells.get(key).push(i)
			}
	})
	/** The pieces that may come within `r` (m) of (x, y). */
	const near = (x, y, r) => {
		const out = new Set()
		for (let cx = Math.floor((x - r) / GRID_M); cx <= Math.floor((x + r) / GRID_M); cx++)
			for (let cy = Math.floor((y - r) / GRID_M); cy <= Math.floor((y + r) / GRID_M); cy++) for (const i of cells.get(cx + ',' + cy) ?? []) out.add(i)
		return [...out].map((i) => segs[i])
	}
	// The bus station's lanes are one way, east, as OpenStreetMap maps them (each runs west to east): `n>m` for each
	// step west along one of them, which no bus takes.
	const against = new Set()
	for (const s of segs) {
		const [a, b] = [pts[s.a], pts[s.b]]
		if (BUS_STATION.lanes.some((l) => toLine([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], l) < 1.5)) against.add(a[0] > b[0] ? `${s.a}>${s.b}` : `${s.b}>${s.a}`)
	}
	return { pts, next, segs, near, against }
}

/**
 * The nearest points of the roads to (x, y) within SNAP_M, nearest first, one a road: [{ a, b (the segment's nodes),
 * u (0 to 1 along it), p, cls, d }], or [{ p }] off the roads.
 */
function snaps(g, x, y, among = g.near(x, y, SNAP_M)) {
	const best = new Map()
	for (const s of among) {
		const [p, q] = [g.pts[s.a], g.pts[s.b]]
		const dx = q[0] - p[0]
		const dy = q[1] - p[1]
		const u = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy)))
		const o = [p[0] + dx * u, p[1] + dy * u]
		const d = Math.hypot(o[0] - x, o[1] - y)
		if (d < SNAP_M && !(best.get(s.road)?.d <= d)) best.set(s.road, { ...s, u, p: o, d })
	}
	return best.size ? [...best.values()].sort((p, q) => p.d - q.d).slice(0, SNAPS) : [{ p: [x, y] }]
}

/** The way along the roads from snapped point A to B, as a line from A.p to B.p; straight where there is none or it goes far round. */
function route(g, A, B, avoid) {
	const straight = [A.p, B.p]
	if (A.a === undefined || B.a === undefined || (A.a === B.a && A.b === B.b)) return straight
	const far = DETOUR * Math.hypot(B.p[0] - A.p[0], B.p[1] - A.p[1]) + DETOUR_M
	// Dijkstra's search from both ends of A's segment, with a binary heap of [distance, node].
	// (On a one-way piece, only from the end ahead, and into B's only by the end behind.)
	const no = (n, m) => g.against.has(`${n}>${m}`)
	const dist = new Map([...(no(A.b, A.a) ? [] : [[A.a, A.u * A.len]]), ...(no(A.a, A.b) ? [] : [[A.b, (1 - A.u) * A.len]])])
	const from = new Map()
	const heap = [...dist].map(([n, d]) => [d, n]).sort((p, q) => p[0] - q[0])
	const push = (e) => {
		heap.push(e)
		for (let i = heap.length - 1; i > 0; ) {
			const up = (i - 1) >> 1
			if (heap[up][0] <= heap[i][0]) break
			;[heap[up], heap[i]] = [heap[i], heap[up]]
			i = up
		}
	}
	const pop = () => {
		const top = heap[0]
		const last = heap.pop()
		if (heap.length) {
			heap[0] = last
			for (let i = 0; ; ) {
				const [l, r] = [2 * i + 1, 2 * i + 2]
				let m = i
				if (l < heap.length && heap[l][0] < heap[m][0]) m = l
				if (r < heap.length && heap[r][0] < heap[m][0]) m = r
				if (m === i) break
				;[heap[m], heap[i]] = [heap[i], heap[m]]
				i = m
			}
		}
		return top
	}
	// The best way in at B's segment so far: [length, the node it comes in by].
	let best = [Infinity]
	const reach = (n, d) => {
		if (n === B.a && !no(B.a, B.b) && d + B.u * B.len < best[0]) best = [d + B.u * B.len, n]
		if (n === B.b && !no(B.b, B.a) && d + (1 - B.u) * B.len < best[0]) best = [d + (1 - B.u) * B.len, n]
	}
	for (const [n, d] of dist) reach(n, d)
	while (heap.length) {
		const [d, n] = pop()
		if (d > dist.get(n)) continue
		if (d >= best[0] || d > far) break
		for (const [m, real] of g.next[n]) {
			if (no(n, m)) continue
			// (Through a piece of road a bus stands on, the way counts AVOID_M longer.)
			const len = real + (avoid?.(n, m) ? AVOID_M : 0)
			if (d + len < (dist.get(m) ?? Infinity)) {
				dist.set(m, d + len)
				from.set(m, n)
				push([d + len, m])
				reach(m, d + len)
			}
		}
	}
	if (best[0] > far) return avoid ? route(g, A, B) : straight
	const way = []
	for (let n = best[1]; n !== undefined; n = from.get(n)) way.unshift(g.pts[n])
	return [A.p, ...way, B.p]
}

/** Points closer than this (m) along a route are one. */
const CLOSE_M = 2
/** Whether going a → b → c turns by more than a right angle: a bus stands to turn round there (TURN_S). */
const backs = (a, b, c) => (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0
/**
 * The roads back from node `n` (coming to it from `from`'s side, so going away from `from`), QUEUE_M of them, the
 * straightest way at each join: a line [[x, y]] ending at n's point.
 */
function backFrom(g, n, from) {
	const out = [g.pts[n]]
	let [here, prev] = [n, from]
	for (let length = 0; length < QUEUE_M; ) {
		const d = [g.pts[here][0] - g.pts[prev][0], g.pts[here][1] - g.pts[prev][1]]
		let best
		for (const [m, len] of g.next[here]) {
			if (m === prev) continue
			const e = [g.pts[m][0] - g.pts[here][0], g.pts[m][1] - g.pts[here][1]]
			const straight = (d[0] * e[0] + d[1] * e[1]) / ((Math.hypot(...d) * len) || 1)
			if (!best || straight > best[1]) best = [m, straight, len]
		}
		if (!best || best[1] < 0.5) break
		;[prev, here] = [here, best[0]]
		length += best[2]
		out.unshift(g.pts[here])
	}
	return out
}

/**
 * The bus station (public/shared/bus-station.js). Its north canopy's north edge, from its west end `a` along `d` (a
 * unit vector) for `length` m, with `n` the unit vector away from the canopy: buses reported in the band north of it
 * (NORTH_BAND m out, as the recorded buses stand, y 108 to 111, where no lane is mapped) stand in a row along it,
 * NORTH_ROW m out, until the owner confirms what is there. And the station's lanes' box: a bus reported in it stands in
 * a lane (at its route's bay where it has one), never elsewhere on the station.
 */
const NORTH = (() => {
	const roof = BUS_STATION.canopies.reduce((m, c) => (c.reduce((s, p) => s + p[1], 0) > m.reduce((s, p) => s + p[1], 0) ? c : m))
	const [a, b] = [...roof].sort((p, q) => q[1] - p[1]).slice(0, 2).sort((p, q) => p[0] - q[0])
	const length = Math.hypot(b[0] - a[0], b[1] - a[1])
	const d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
	return { a, d, n: [-d[1], d[0]], length, hdg: (Math.atan2(d[0], d[1]) * 180) / Math.PI }
})()
const NORTH_BAND = [1.5, 11]
const STRAIGHTS_KEPT = 200
/** A bus whose turn round would meet another bus waits this long (s) and tries again, up to TURN_WAIT_MOST_S. */
const TURN_WAIT_S = 2
const TURN_WAIT_MOST_S = 30
/** In the station's lanes, which are one way, a report this far behind where a bus stands (m) is the positions' noise: it stays. */
const NOISE_BACK_M = 20
const NORTH_ROW = 1.8
const STATION_BOX = (() => {
	const pts = [...BUS_STATION.paved, ...BUS_STATION.bays.map((b) => b.stop)]
	return [Math.min(...pts.map((p) => p[0])) - 5, Math.min(...pts.map((p) => p[1])) - 5, Math.max(...pts.map((p) => p[0])) + 5, Math.max(...pts.map((p) => p[1]))]
})()
/** Where (x, y) is on the north canopy's edge: [along (m from its west end), out (m away from it)]. */
const onNorth = ([x, y]) => [(x - NORTH.a[0]) * NORTH.d[0] + (y - NORTH.a[1]) * NORTH.d[1], (x - NORTH.a[0]) * NORTH.n[0] + (y - NORTH.a[1]) * NORTH.n[1]]
/** Whether `p` is in the row along the north canopy (the one place a bus is drawn off the map's roads). */
export const inNorthRow = (p) => {
	const [along, out] = onNorth(p)
	return along > -1 && along < NORTH.length + 1 && Math.abs(out - NORTH_ROW) < 1
}
/** Whether a report at `p` is at the station: 'north' (the band north of its north canopy), 'lanes' (the rest of it), or undefined. */
function atStation(p) {
	const [along, out] = onNorth(p)
	if (along > -5 && along < NORTH.length + 5 && out > NORTH_BAND[0] && out < NORTH_BAND[1]) return 'north'
	return p[0] > STATION_BOX[0] && p[0] < STATION_BOX[2] && p[1] > STATION_BOX[1] && p[1] < STATION_BOX[3] ? 'lanes' : undefined
}
/** Distance (m) from p to a polyline. */
const toLine = (p, line) => Math.min(...line.slice(1).map((q, i) => {
	const a = line[i]
	const dx = q[0] - a[0]
	const dy = q[1] - a[1]
	const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
	return Math.hypot(a[0] + dx * u - p[0], a[1] + dy * u - p[1])
}))

/** Where a bus on `line` ([[t, x, y]]) is at `t` (s): [x, y], or undefined before its line starts. */
function placeAt(line, t) {
	if (t < line[0][0]) return undefined
	let i = 0
	while (i < line.length - 1 && line[i + 1][0] <= t) i++
	const q = line[i + 1]
	if (!q) return [line[i][1], line[i][2]]
	const k = (t - line[i][0]) / (q[0] - line[i][0] || 1)
	return [line[i][1] + (q[1] - line[i][1]) * k, line[i][2] + (q[2] - line[i][2]) * k]
}

/** Whether `way`, from snapped point A to B, is straight for want of a road between two roads. */
const straight = (way, A, B) => way.length === 2 && A.cls !== undefined && B.cls !== undefined && !(A.a === B.a && A.b === B.b)
const lengthOf = (line) => line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0)

export class Buses {
	/**
	 * `delay`: how far behind now (s) buses are drawn; DELAY_S unless a replay tries another. `airport`: the route_ids of
	 * the Vayu Vajra service (tools/data/bmtc-routes.mjs), for which type of bus to draw (typeOf).
	 */
	constructor(roads, { delay = DELAY_S, airport = [], names = {} } = {}) {
		this.delay = delay
		this.airport = new Set(airport)
		/** Each route's name (KIA-8C), for its bay at the bus station. */
		this.names = new Map(Object.entries(names))
		this.g = graphOf(roads)
		/** The pieces of road that are the bus station's lanes. */
		this.lanes = this.g.segs.filter((s) => this.g.against.has(`${s.a}>${s.b}`) || this.g.against.has(`${s.b}>${s.a}`))
		/** By registration: { n, line: [[t, x, y]], at (the last report's snapped place), ts (its time, ms), hdg (degrees: as first reported, then the way it came to where it stands) }. */
		this.tracks = new Map()
		this.count = 0
		/** When the feed last answered, and its own time then (ms). */
		this.heard = 0
		this.feedAt = 0
		/** Legs driven, those driven later than reported (DELAY_S too short for them), and those gone straight for want of a road. */
		this.legs = { n: 0, late: 0, tooFar: 0, straight: 0 }
		/** The last STRAIGHTS_KEPT legs with no road between, for finding where the map lacks one: { t (ms), from, to: [x, y], cls: [from's, to's] }. */
		this.straights = []
		/** Buses' speeds on the corridor: [{ t (the later report, ms), v (m/s) }], oldest first. */
		this.speeds = []
	}

	/**
	 * `line` cut back from its end, a metre at a time and by QUEUE_M at most, until its end is a bus's length and APART_M
	 * clear of every other bus (not `id`): where it is at `t` (s), when this one stops there, and where it stands at the
	 * end of its line. Where a bus arriving stops, behind those already there. Undefined where no cut is clear.
	 */
	clear(line, id, t) {
		const others = [...this.tracks].filter(([key, k]) => key !== id && k.gone === undefined).map(([, k]) => k.line)
		const ends = [...others.map((l) => l.at(-1).slice(1)), ...others.map((l) => placeAt(l, t)).filter(Boolean)]
		const clearOf = (p) => ends.every((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) >= 2 * BUS_HALF_M + APART_M)
		const total = lengthOf(line)
		for (let back = 0; back <= Math.min(QUEUE_M, total); back++) {
			// The line `back` metres short of its end.
			let left = total - back
			const out = [line[0]]
			for (let i = 1; i < line.length; i++) {
				const d = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
				if (d < left) {
					out.push(line[i])
					left -= d
					continue
				}
				const k = left / (d || 1)
				out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k])
				break
			}
			if (clearOf(out.at(-1))) return out
		}
		return undefined
	}

	/**
	 * Other places on the roads within ROOM_M of `p` for a bus to stand, every ROOM_STEP_M along each, nearest first, as
	 * snaps() gives them: where a stand is full behind, the bus goes on to another aisle or along the road.
	 */
	room(p, lanes = false) {
		const out = []
		for (const s of lanes ? this.lanes : this.g.near(p[0], p[1], ROOM_M)) {
			const [a, b] = [this.g.pts[s.a], this.g.pts[s.b]]
			if (Math.min(a[0], b[0]) > p[0] + ROOM_M || Math.max(a[0], b[0]) < p[0] - ROOM_M || Math.min(a[1], b[1]) > p[1] + ROOM_M || Math.max(a[1], b[1]) < p[1] - ROOM_M) continue
			for (let d = 0; d <= s.len; d += ROOM_STEP_M) {
				const u = d / s.len
				const q = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
				const far = Math.hypot(q[0] - p[0], q[1] - p[1])
				if (far <= ROOM_M) out.push({ ...s, u, p: q, d: far })
			}
		}
		return out.sort((x, y) => x.d - y.d).slice(0, ROOM_TRIES)
	}

	/**
	 * The way from where `k` was last drawn (`last`: [t, x, y]) to snapped point `at` along `way` (route's), cut where it
	 * turns back on itself (a U-turn): each part on its own left, each starting from where the last ended. { pts: the
	 * points to drive through, turns: after which of them it stands TURN_S to turn round }.
	 */
	leg(way, at, k, last) {
		const cls = at.cls ?? k.at.cls
		const parts = [[way[0]]]
		for (let i = 1; i < way.length; i++) {
			const part = parts.at(-1)
			// (Points closer than CLOSE_M to the last kept give no way to face; the last, so close, takes its place: a bay's
			// stop is a node of its lane, and the way there ends on it twice.)
			if (Math.hypot(way[i][0] - part.at(-1)[0], way[i][1] - part.at(-1)[1]) < CLOSE_M) {
				if (i < way.length - 1) continue
				if (part.length > 1) {
					part[part.length - 1] = way[i]
					continue
				}
			}
			if (part.length > 1 && backs(part.at(-2), part.at(-1), way[i])) parts.push([part.at(-1)])
			parts.at(-1).push(way[i])
		}
		const pts = [[last[1], last[2]]]
		const turns = new Set()
		for (const part of parts) {
			if (pts.length > 1) turns.add(pts.length - 1)
			pts.push(...(cls && part.length > 1 ? laneOffset(part, cls) : part).slice(1))
		}
		// (And where starting from where it was drawn, not from its lane, makes it turn back.)
		for (let i = 1; i < pts.length - 1; i++) if (backs(pts[i - 1], pts[i], pts[i + 1])) turns.add(i)
		return { pts, turns }
	}

	/**
	 * Which pieces of road (pairs of nodes) a bus other than `id` stands on, where its line ends: a way through one counts
	 * AVOID_M longer (route), so that a bus goes round a standing one where the roads let it. As (n, m) => boolean.
	 */
	avoiding(id) {
		const near = new Map()
		for (const [key, k] of this.tracks) {
			if (key === id || k.gone !== undefined) continue
			const [, x, y] = k.line.at(-1)
			for (const s of this.g.near(x, y, STANDS_ON_M)) {
				const [a, b] = [this.g.pts[s.a], this.g.pts[s.b]]
				if (Math.min(a[0], b[0]) > x + STANDS_ON_M || Math.max(a[0], b[0]) < x - STANDS_ON_M || Math.min(a[1], b[1]) > y + STANDS_ON_M || Math.max(a[1], b[1]) < y - STANDS_ON_M) continue
				const u = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / (s.len * s.len)))
				if (Math.hypot(a[0] + (b[0] - a[0]) * u - x, a[1] + (b[1] - a[1]) * u - y) < STANDS_ON_M) near.set(Math.min(s.a, s.b) + ',' + Math.max(s.a, s.b), true)
			}
		}
		return (n, m) => near.has(Math.min(n, m) + ',' + Math.max(n, m))
	}

	/** The place in the north row nearest `p` that has room at `t` (s), the whole bus within the canopy's length. */
	northSlot(p, id, t) {
		const half = BUS_HALF_M + 0.3
		const at = (s) => [NORTH.a[0] + NORTH.d[0] * s + NORTH.n[0] * NORTH_ROW, NORTH.a[1] + NORTH.d[1] * s + NORTH.n[1] * NORTH_ROW]
		const want = Math.max(half, Math.min(NORTH.length - half, onNorth(p)[0]))
		for (let k = 0; k < NORTH.length; k++)
			for (const s of [want + k, want - k])
				if (s >= half && s <= NORTH.length - half && this.clear([at(s - 0.001), at(s)], id, t)) return at(s)
		return at(want)
	}

	/** The bus station's bay for route `route` (its stop position on the lane), or undefined. */
	bayOf(route) {
		const name = this.names.get(route)?.replace(/[-\s]/g, '')
		return name && BUS_STATION.bays.find((b) => b.code === name)
	}

	/** Takes in one answer of the feed (feeds.buses: [{ id, x, y, brg, t (ms) }]) at `now` (ms). */
	take(reports, now, feedAt = now) {
		this.heard = now
		this.feedAt = feedAt
		const shown = now / 1000 - this.delay
		for (const r of reports) {
			if (!(r.t >= now - HOLD_S * 1000 && r.t <= now + 60_000)) continue
			// (A few dozen are in the map's box at a time; this many is a feed gone wrong.)
			if (!this.tracks.has(r.id) && this.tracks.size >= MAX_TRACKS) continue
			const ts = r.t / 1000
			let k = this.tracks.get(r.id)
			const faded = k && shown + MARGIN_S > k.ts / 1000 + HOLD_S - 5
			// A bus going where the roads do not lead (or from there) fades out where it was drawn, to come in again.
			const retire = () => {
				k.gone = Math.max(k.line.at(-1)[0], shown + MARGIN_S) + 3
				this.tracks.set(r.id + '#' + k.n, k)
				this.tracks.delete(r.id)
				k = undefined
			}
			// At the bus station: north of its north canopy, in the row along it (it fades out and in there, as no lane
			// leads to it, rather than drive across the canopy); else in a lane, at its route's bay where it has one.
			const station = atStation([r.x, r.y])
			if (station === 'north') {
				if (k && !faded && k.at.north) {
					k.ts = Math.max(k.ts, r.t)
					continue
				}
				if (k && !faded) retire()
				const t0 = Math.max(ts, shown + MARGIN_S)
				const p = this.northSlot([r.x, r.y], r.id, t0)
				this.tracks.set(r.id, { n: ++this.count, reg: r.id, line: [[t0, ...p]], at: { p, north: true }, ts: r.t, hdg: NORTH.hdg, route: r.route })
				continue
			}
			if (k && !faded && k.at.north && r.t > k.ts) retire()
			const bay = station === 'lanes' && this.bayOf(r.route ?? k?.route)
			const near = station === 'lanes' ? snaps(this.g, ...(bay ? bay.stop : [r.x, r.y]), this.lanes) : snaps(this.g, r.x, r.y)
			// Off every road of the map (near its edge, on a road it does not have, or in a yard): not drawn there.
			if (near[0].cls === undefined) continue
			let at = near[0]
			const inLane = station === 'lanes'
			// Where it is first heard, on its side of the road for the way it faces: drawn from then, or from just ahead
			// of the moment drawn if that is later (it fades in there).
			const begin = () => {
				// Along its road the way it faces, and behind any bus already standing there (no farther back than the road's
				// point behind it).
				// Full there, at the nearest place with room (this.room).
				const h = ((r.brg ?? 0) * Math.PI) / 180
				const t0 = Math.max(ts, shown + MARGIN_S)
				const lane = (c) => {
					const [A, B] = [this.g.pts[c.a], this.g.pts[c.b]]
					// (In the station's lanes, which are one way, the way they go: east.)
					const ahead = inLane ? B[0] >= A[0] : (B[0] - A[0]) * Math.sin(h) + (B[1] - A[1]) * Math.cos(h) >= 0
					// (Where it is is the node itself, as a bay's stop is, that node once.)
					const back = backFrom(this.g, ahead ? c.a : c.b, ahead ? c.b : c.a)
					const near = Math.hypot(back.at(-1)[0] - c.p[0], back.at(-1)[1] - c.p[1]) < CLOSE_M
					return laneOffset(near && back.length > 1 ? back : [...back, c.p], c.cls)
				}
				let line = this.clear(lane(at), r.id, t0)
				if (!line)
					for (const c of this.room(at.p, inLane))
						if ((line = this.clear(lane(c), r.id, t0))) {
							at = c
							break
						}
				const drawn = line ?? lane(at)
				const p = drawn.at(-1)
				// (In the station's lanes it faces along its lane, whatever way it was reported facing.)
				const q = drawn.at(-2)
				const hdg = inLane && q ? (Math.atan2(p[0] - q[0], p[1] - q[1]) * 180) / Math.PI : (r.brg ?? 0)
				this.tracks.set(r.id, { n: ++this.count, reg: r.id, line: [[t0, ...p]], at, ts: r.t, hdg, route: r.route })
			}
			// (One that has faded out, or is about to, comes back as a new bus, fading in.)
			if (!k || faded) {
				begin()
				continue
			}
			if (r.t <= k.ts) continue
			const dt = (r.t - k.ts) / 1000
			k.ts = r.t
			k.route = r.route ?? k.route
			const last = k.line.at(-1)
			// Its speed since its last report, for the corridor's: only while it moved (a bus standing may be laid over
			// anywhere, not held up; one held up still moves, slowly), and not at a stop.
			const onCorridor = CORRIDOR.has(k.at.cls) && CORRIDOR.has(at.cls) && ![k.at.p, at.p].some(([x, y]) => BUS_STOPS.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < BUS_STOP_M))
			// (In the station's lanes, which go east, a little west of where it stands is where it stands.)
			const back = inLane && k.at.cls && at.p[0] < k.at.p[0] && at.p[0] > k.at.p[0] - NOISE_BACK_M && Math.abs(at.p[1] - k.at.p[1]) < 3
			const still = back || Math.hypot(at.p[0] - k.at.p[0], at.p[1] - k.at.p[1]) < STILL_M
			if (onCorridor && !still && dt >= CORRIDOR_DT[0] && dt <= CORRIDOR_DT[1]) {
				const v = lengthOf(route(this.g, k.at, at)) / dt
				if (v < CORRIDOR_MOST) this.speeds.push({ t: r.t, v })
			}
			while (this.speeds.length && this.speeds[0].t < now - CORRIDOR_KEEP_MS) this.speeds.shift()
			if (still) continue
			// The roads from the last place to this one, cut where they turn back on themselves (a U-turn): each part on
			// its own left, each starting from where the last ended (the first from where it was last drawn).
			// (On the nearest road the roads lead to: a road mapped on its own, not joined at its ends, leads nowhere.)
			let way
			let avoid
			for (const n of near) {
				way = route(this.g, k.at, n, (avoid ??= this.avoiding(r.id)))
				at = n
				if (!straight(way, k.at, n)) break
			}
			this.legs.n++
			// With no road between (one the map does not have), it fades out where it is and in where it now is.
			if (straight(way, k.at, at)) {
				this.legs.straight++
				this.straights.push({ t: r.t, from: k.at.p, to: at.p, cls: [k.at.cls, at.cls] })
				if (this.straights.length > STRAIGHTS_KEPT) this.straights.shift()
				k.gone = Math.max(last[0], shown + MARGIN_S) + 3
				this.tracks.set(r.id + '#' + k.n, k)
				at = near[0]
				begin()
				continue
			}
			// It stops behind any bus already standing where it is going (when it would get there, roughly); with no room
			// there, at the nearest place that has room (this.room), by the roads.
			let { pts, turns } = this.leg(way, at, k, last)
			const arrives = Math.max(ts, Math.max(last[0], shown + MARGIN_S) + lengthOf(pts) / FASTEST)
			let cut = this.clear(pts, r.id, arrives)
			if (!cut)
				for (const c of this.room(at.p, inLane)) {
					const w = route(this.g, k.at, c, avoid)
					if (straight(w, k.at, c)) continue
					const l = this.leg(w, c, k, last)
					if ((cut = this.clear(l.pts, r.id, arrives))) {
						;({ pts, turns } = l)
						at = c
						break
					}
				}
			if (cut) {
				pts.length = cut.length
				pts[pts.length - 1] = cut.at(-1)
			}
			const length = lengthOf(pts)
			const stands = turns.size * TURN_S
			const start = Math.max(last[0], shown + MARGIN_S)
			let end = Math.max(ts, start + length / FASTEST + stands)
			// Standing first, where the time is longer than a slow drive takes; and TURN_S at least, going back the way it came.
			let go = Math.max(start, end - length / SLOWEST - stands)
			const before = k.line.findLast((p) => Math.hypot(p[1] - last[1], p[2] - last[2]) > 1)
			const out = pts.find((p) => Math.hypot(p[0] - last[1], p[1] - last[2]) > 1)
			if (before && out && backs([before[1], before[2]], pts[0], out)) go = Math.max(go, last[0] + TURN_S)
			end = Math.max(end, go + length / FASTEST + stands)
			if (end > ts + 1) {
				this.legs.late++
				// (Late because even from where it last stood it could not have made it at FASTEST: a long way round, or a
				// position that jumped; else because the report came after the moment drawn had passed its last place.)
				if (last[0] + length / FASTEST + stands > ts + 1) this.legs.tooFar++
			}
			// Where a bus stands still where it would turn round (one laid over at a road's end), it turns short of it,
			// back along the way it came, as far as that way allows.
			const laid = [...this.tracks].filter(([key, o]) => key !== r.id && o.gone === undefined).map(([, o]) => o.line.at(-1))
			// (Only the turns still on the way: cut short, it may stop before some.)
			for (const i of turns) {
				if (i >= pts.length - 1) continue
				const [a, p] = [pts[i - 1], pts[i]]
				const room = 2 * BUS_HALF_M + APART_M
				const there = laid.find((e) => Math.hypot(e[1] - p[0], e[2] - p[1]) < room)
				if (!there) continue
				const back = Math.hypot(p[0] - a[0], p[1] - a[1])
				const need = Math.min(back - 0.5, room - Math.hypot(there[1] - p[0], there[2] - p[1]) + 0.5)
				if (need > 0) pts[i] = [p[0] + ((a[0] - p[0]) * need) / back, p[1] + ((a[1] - p[1]) * need) / back]
			}
			const speed = length / Math.max(1e-3, end - go - stands)
			/** The points of the leg starting at `from` (s): [t, x, y], a turn's stand as two at one place. */
			const timed = (from) => {
				const out = []
				let t = from
				for (let i = 1; i < pts.length; i++) {
					t += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / speed
					out.push([t, ...pts[i]])
					if (turns.has(i)) out.push([(t += TURN_S), ...pts[i]])
				}
				return out
			}
			// Where it stands to turn round, another bus may be standing or turning: it sets off later, by TURN_WAIT_S at a
			// time (up to TURN_WAIT_MOST_S), till its turns are clear of the others.
			const others = [...this.tracks].filter(([key, o]) => key !== r.id && o.gone === undefined).map(([, o]) => o.line)
			const clash = (line) => line.some((p, j) => {
				const q = line[j + 1]
				if (!q || q[1] !== p[1] || q[2] !== p[2]) return false
				for (let tm = p[0]; tm <= q[0] + 1; tm += 1)
					for (const o of others) {
						const at = placeAt(o, tm)
						if (at && Math.hypot(at[0] - p[1], at[1] - p[2]) < 2 * BUS_HALF_M + APART_M) return true
					}
				return false
			})
			let from = go
			let leg = timed(from)
			if (turns.size && clash(leg)) {
				// (And if it never clears, it does not wait at all.)
				let wait = TURN_WAIT_S
				while (wait <= TURN_WAIT_MOST_S && clash(timed(go + wait))) wait += TURN_WAIT_S
				if (wait <= TURN_WAIT_MOST_S) leg = timed((from = go + wait))
			}
			// (Waiting may make it late where it was not.)
			if (from > go && end <= ts + 1 && end + from - go > ts + 1) this.legs.late++
			if (from > last[0]) k.line.push([from, last[1], last[2]])
			k.line.push(...leg)
			// The way it faces when it stands there, for a page sent only that place (its line before is trimmed away):
			// the way it came in.
			const stop = k.line.at(-1)
			const came = k.line.findLast((p) => Math.hypot(p[1] - stop[1], p[2] - stop[2]) > 1)
			if (came) k.hdg = (Math.atan2(stop[1] - came[1], stop[2] - came[2]) * 180) / Math.PI
			k.at = at
		}
	}

	/**
	 * Which bus a track is drawn as: on a Vayu Vajra route the Volvo 8400 or the Switch EiV 12 (VOLVO_SHARE); on any other
	 * route, or none, BMTC's commonest electric city bus, the Tata Starbus EV. Without the list of routes, the Switch.
	 */
	typeOf(k) {
		if (!this.airport.size) return 'switch'
		if (!this.airport.has(k.route)) return 'tata'
		return share(k.reg) < VOLVO_SHARE ? 'volvo' : 'switch'
	}

	/** What the page is sent at `now` (ms): { delay (s), list: [{ id, line: [[t, x, y]], hdg, until (s), type }] }, no bus when the feed has gone quiet. */
	snapshot(now) {
		const shown = now / 1000 - this.delay
		for (const [id, k] of this.tracks) if (shown > (k.gone ?? k.ts / 1000 + HOLD_S) + 60) this.tracks.delete(id)
		if (now - this.heard > FEED_STALE_MS || now - this.feedAt > FEED_STALE_MS) return { delay: this.delay, list: [] }
		const list = []
		for (const k of this.tracks.values()) {
			// Only what is left to draw, from the last point before the moment drawn (a page may be a minute further behind).
			let i = 0
			while (i < k.line.length - 1 && k.line[i + 1][0] < shown - 120) i++
			if (i) k.line.splice(0, i)
			list.push({ id: 'bus' + k.n, line: k.line.map(([t, x, y]) => [Math.round(t * 100) / 100, Math.round(x * 10) / 10, Math.round(y * 10) / 10]), hdg: k.hdg, until: k.gone ?? Math.max(k.ts / 1000, k.line.at(-1)[0]) + HOLD_S, type: this.typeOf(k) })
		}
		// (`routes`: BMTC's route list was used, for the page's credits.)
		return { delay: this.delay, list, ...(this.airport.size ? { routes: true } : {}) }
	}
}
