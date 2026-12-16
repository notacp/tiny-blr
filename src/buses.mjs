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
import { simulateSteps } from './drive.mjs'
import { overlap } from '../public/shared/footprint.js'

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
	const steps = graphSteps(roads)
	for (;;) {
		const { value, done } = steps.next()
		if (done) return value
	}
}

/** graphOf a part at a time: a generator yielding after each part (GRAPH_PART roads, or GRAPH_PART × 20 pieces), returning the graph. */
function* graphSteps(roads) {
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
		if (roadNo % GRAPH_PART === GRAPH_PART - 1) yield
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
	for (let i = 0; i < segs.length; i++) {
		if (i % (20 * GRAPH_PART) === 20 * GRAPH_PART - 1) yield
		const s = segs[i]
		const [a, b] = [pts[s.a], pts[s.b]]
		for (let cx = Math.floor(Math.min(a[0], b[0]) / GRID_M); cx <= Math.floor(Math.max(a[0], b[0]) / GRID_M); cx++)
			for (let cy = Math.floor(Math.min(a[1], b[1]) / GRID_M); cy <= Math.floor(Math.max(a[1], b[1]) / GRID_M); cy++) {
				const key = cx + ',' + cy
				if (!cells.has(key)) cells.set(key, [])
				cells.get(key).push(i)
			}
	}
	/** The pieces that may come within `r` (m) of (x, y). */
	const near = (x, y, r) => {
		const out = new Set()
		for (let cx = Math.floor((x - r) / GRID_M); cx <= Math.floor((x + r) / GRID_M); cx++)
			for (let cy = Math.floor((y - r) / GRID_M); cy <= Math.floor((y + r) / GRID_M); cy++) for (const i of cells.get(cx + ',' + cy) ?? []) out.add(i)
		return [...out].map((i) => segs[i])
	}
	// The bus station's lanes are one way, east, as OpenStreetMap maps them (each runs west to east): `n>m` for each
	// step west along one of them, which no bus takes.
	// (Only pieces within the lanes' box are measured against them.)
	const lanePts = BUS_STATION.lanes.flat()
	const laneBox = [Math.min(...lanePts.map((p) => p[0])) - 2, Math.min(...lanePts.map((p) => p[1])) - 2, Math.max(...lanePts.map((p) => p[0])) + 2, Math.max(...lanePts.map((p) => p[1])) + 2]
	const against = new Set()
	for (const s of segs) {
		const [a, b] = [pts[s.a], pts[s.b]]
		const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
		if (m[0] < laneBox[0] || m[0] > laneBox[2] || m[1] < laneBox[1] || m[1] > laneBox[3]) continue
		if (BUS_STATION.lanes.some((l) => toLine(m, l) < 1.5)) against.add(a[0] > b[0] ? `${s.a}>${s.b}` : `${s.b}>${s.a}`)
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

/**
 * A way from `from` ([x, y]) along `tail` (the rest of the way it was going, [[x, y]]) and on along `leg` (a new leg
 * from where that ended, its first point that end): { pts, turns: where it turns back on itself }.
 */
function withTail(from, tail, leg) {
	const pts = [from]
	for (const p of [...tail, ...leg.slice(1)]) if (Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) > 0.05) pts.push(p)
	const turns = new Set()
	for (let i = 1; i < pts.length - 1; i++) if (backs(pts[i - 1], pts[i], pts[i + 1])) turns.add(i)
	return { pts, turns }
}

/**
 * Cuts track `k`'s line at `freeze` (s) where it goes on past it: { v0: its speed there (m/s), tail: the rest of the way
 * it was going, [[x, y]] }, or v0 0 and no tail where the line ends before.
 */
function cutAt(k, freeze) {
	const L = k.line
	if (!(L.at(-1)[0] > freeze && L[0][0] < freeze)) return { v0: 0, tail: [] }
	let i = 0
	while (L[i + 1][0] <= freeze) i++
	const [ta, xa, ya] = L[i]
	const [tb, xb, yb] = L[i + 1]
	const f = (freeze - ta) / (tb - ta || 1)
	const v0 = Math.hypot(xb - xa, yb - ya) / (tb - ta || 1)
	const tail = L.slice(i + 1).map((q) => [q[1], q[2]])
	k.line = [...L.slice(0, i + 1), [freeze, xa + (xb - xa) * f, ya + (yb - ya) * f]]
	return { v0, tail }
}

/**
 * The way track `k` faces where its line ends, for a page sent only that place (its line before is trimmed away): the
 * way it came in.
 */
function faceAtEnd(k) {
	const stop = k.line.at(-1)
	const lane = laneWay([stop[1], stop[2]])
	if (lane !== undefined) return void (k.hdg = lane)
	const came = k.line.findLast((p) => Math.hypot(p[1] - stop[1], p[2] - stop[2]) > 1)
	if (came) k.hdg = (Math.atan2(stop[1] - came[1], stop[2] - came[2]) * 180) / Math.PI
}

/** The way (compass degrees) of the bus station's lane within 3 m of `p` (the nearest), or undefined: they are one way. */
function laneWay(p) {
	let best
	for (const l of BUS_STATION.lanes)
		for (let i = 1; i < l.length; i++) {
			const [a, b] = [l[i - 1], l[i]]
			const d = [b[0] - a[0], b[1] - a[1]]
			const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1)))
			const r = Math.hypot(a[0] + d[0] * u - p[0], a[1] + d[1] * u - p[1])
			if (r < 3 && (!best || r < best[0])) best = [r, (Math.atan2(d[0], d[1]) * 180) / Math.PI]
		}
	return best?.[1]
}

/** Until when (s) track `k` is drawn: HOLD_S after its last report or the end of its line, whichever is later. */
const untilOf = (k) => k.gone ?? Math.max(k.ts / 1000, k.line.at(-1)[0]) + HOLD_S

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
/** What taking in one report counts as in work()'s units (a drive step is one a bus moved). */
const WORK_PER_REPORT = 20
/** How far ahead of the moment drawn (s) a page may draw: an answer 30 s old, fetched every 15, and a little. */
const PAGE_AHEAD_S = 50
/** Late (PAGE_AHEAD_S), one call of work() may do this many times its budget. */
const LATE_TIMES = 5
/** The road graph is built GRAPH_PART roads at a time where built lazily, each part WORK_PER_GRAPH_PART units of work(). */
const GRAPH_PART = 50
const WORK_PER_GRAPH_PART = 100
/** A bus fading in is kept clear of buses whose lines come within this far (m) of where it is heard (ROOM_M and more). */
const TAKEN_M = 150

/**
 * A line is final only this far (s) ahead of the moment drawn: past it, it is planned again when the bus is next heard,
 * so that it drives on through the places it was heard at, rather than stopping at each. More than a page can draw
 * ahead of the answer it holds (hosted: 30 s old, fetched every 15 s), so that nothing a page has drawn is changed.
 */
const FREEZE_S = 60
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
	// (The last point at or before t, by halving.)
	let i = 0
	let hi = line.length - 1
	while (i < hi) {
		const m = (i + hi + 1) >> 1
		if (line[m][0] <= t) i = m
		else hi = m - 1
	}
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
	constructor(roads, { delay = DELAY_S, airport = [], names = {}, lazy = false } = {}) {
		this.delay = delay
		this.airport = new Set(airport)
		/** Each route's name (KIA-8C), for its bay at the bus station. */
		this.names = new Map(Object.entries(names))
		// The road graph: built now, or (`lazy`, for a Worker whose turns are short) a part at a time by work().
		if (lazy) this.building = graphSteps(roads)
		else this.built(graphOf(roads))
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
		/** Answers received and not yet worked through (receive, work), and the drive under way. */
		this.queue = []
		this.run = undefined
		/** Counted: drives finished early, past the budget, lest a page draw to where they cut the lines; new buses placed (tried). */
		this.lateRuns = 0
		this.placesTried = 0
		/** Buses' speeds on the corridor: [{ t (the later report, ms), v (m/s) }], oldest first. */
		this.speeds = []
	}

	/**
	 * `line` cut back from its end, a metre at a time and by QUEUE_M at most, until its end is a bus's length and APART_M
	 * clear of every other bus (not `id`): where it is at `t` (s), when this one stops there, and where it stands at the
	 * end of its line. Where a bus arriving stops, behind those already there. Undefined where no cut is clear.
	 */
	clear(line, id, t, ends = this.taken(id, t, line.at(-1))) {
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
	 * Where the buses other than `id` are kept from (clear): where their lines end, and where they are from t (s) on while
	 * lines are final, FREEZE_S and a little (a bus fading in may not be put where another is already on its way to),
	 * those within TAKEN_M of `p` only. A bus fading out counts till it has gone (one given up, held up, may be heard
	 * again where it stands).
	 */
	taken(id, t, p) {
		const ends = []
		for (const [key, k] of this.tracks) {
			if (key === id || !(k.gone === undefined || k.gone > t)) continue
			const l = k.line
			const end = l.at(-1)
			const near = Math.hypot(end[1] - p[0], end[2] - p[1]) < TAKEN_M || l.some((q) => q[0] >= t - 5 && Math.hypot(q[1] - p[0], q[2] - p[1]) < TAKEN_M)
			if (!near) continue
			ends.push(end.slice(1))
			for (let tm = t; tm <= t + FREEZE_S + 30; tm += 5) {
				const q = placeAt(l, tm)
				if (q) ends.push(q)
			}
		}
		return ends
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

	/**
	 * Drives every bus whose line goes on past FREEZE_S ahead of the moment drawn (or that was held up short of where it
	 * was going), from there, together (src/drive.mjs simulate): those heard again along their new way, the rest along
	 * the way they were going, so that each keeps clear of where the others now are. The buses that stand, or fade in
	 * later, are kept clear of as they are; one fading in where a bus will then stand is taken away (its next report
	 * places it again).
	 */
	startDrive(shown) {
		const freeze = shown + FREEZE_S
		const driving = []
		for (const k of this.tracks.values()) {
			if (k.gone !== undefined || k.north) continue
			if (!k.plan) {
				if (!(k.line.at(-1)[0] > freeze && k.line[0][0] < freeze) && !k.rest) continue
				const { v0, tail } = cutAt(k, freeze)
				if (k.rest) tail.push(...k.rest.slice(1))
				if (!tail.length) continue
				const from = k.line.at(-1)
				const { pts, turns } = withTail([from[1], from[2]], tail, [tail.at(-1)])
				k.plan = { pts, turns: new Set([...turns].filter((i) => i < pts.length - 1)), v0, go: from[0], due: k.ts / 1000, again: true }
			}
			driving.push(k)
		}
		if (!driving.length) return undefined
		const fixed = [...this.tracks.values()].filter((k) => !driving.includes(k)).map((k) => ({ line: k.line, hdg: k.hdg, until: untilOf(k), k }))
		// (All from `freeze`: one standing since before sets off from there at the soonest.)
		const steps = simulateSteps(driving.map((k) => ({ id: k, pts: k.plan.pts, turns: k.plan.turns, v0: k.line.at(-1)[0] === freeze ? k.plan.v0 : 0, go: Math.max(k.plan.go, freeze), due: k.plan.due, turnS: TURN_S, order: k.n, hdg: k.hdg, held: k.held ?? 0 })), fixed, { t0: freeze, placeAt, mayPass: (x, y) => !atStation([x, y]) })
		return { steps, driving, fixed, freeze, shown }
	}

	/** Puts the buses' drive (startDrive's `run`) into their lines, once it is done (`driven`, by track). */
	finishDrive({ driving, fixed, freeze, shown }, driven) {
		for (const k of driving) {
			const d = driven.get(k)
			const startT = k.line.at(-1)[0]
			// (Its own line from where it now ends: standing till `freeze`, if it ended before.)
			k.line.push(...d.line.filter((p) => p[0] > startT + 1e-6))
			k.rest = d.rest
			k.held = d.held
			faceAtEnd(k)
			// (Given up, held up too long: it fades out there; its next report brings it in again where it was heard.)
			if (d.stuck) {
				k.gone = Math.max(k.line.at(-1)[0], freeze) + 3
				for (const [key, v] of this.tracks) if (v === k && !key.includes('#')) {
					this.tracks.delete(key)
					this.tracks.set(key + '#' + k.n, k)
				}
			}
			if (!k.plan.again && d.end > k.plan.due + 1) {
				this.legs.late++
				// (Late because even from where it was it could not have made it at FASTEST: a long way round, or a position
				// that jumped; else because the report came after the moment drawn had passed its last place.)
				if (k.plan.from + k.plan.length / FASTEST + k.plan.stands > k.plan.due + 1) this.legs.tooFar++
			}
			k.plan = undefined
		}
		// One fading in later where a bus now stands or drives: taken away.
		for (const f of fixed) {
			const k = f.k
			if (k.line.length !== 1 || k.line[0][0] <= freeze) continue
			const [t, x, y] = k.line[0]
			const h = (k.hdg * Math.PI) / 180
			const me = { o: [x, y], f: [Math.sin(h), Math.cos(h)], r: [Math.cos(h), -Math.sin(h)], a: BUS_HALF_M, b: 1.3 }
			for (const o of driving) {
				const p = placeAt(o.line, t)
				if (!p || Math.hypot(p[0] - x, p[1] - y) > 2 * BUS_HALF_M + 1) continue
				const q = placeAt(o.line, t + 0.5)
				const oh = q && Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05 ? Math.atan2(q[0] - p[0], q[1] - p[1]) : (o.hdg * Math.PI) / 180
				if (overlap([me], [{ o: p, f: [Math.sin(oh), Math.cos(oh)], r: [Math.cos(oh), -Math.sin(oh)], a: BUS_HALF_M, b: 1.3 }], -0.5)) {
					for (const [key, v] of this.tracks) if (v === k) this.tracks.delete(key)
					break
				}
			}
		}
	}

	/** The place in the north row nearest `p` that has room at `t` (s), the whole bus within the canopy's length. */
	northSlot(p, id, t) {
		const half = BUS_HALF_M + 0.3
		const at = (s) => [NORTH.a[0] + NORTH.d[0] * s + NORTH.n[0] * NORTH_ROW, NORTH.a[1] + NORTH.d[1] * s + NORTH.n[1] * NORTH_ROW]
		const want = Math.max(half, Math.min(NORTH.length - half, onNorth(p)[0]))
		for (let k = 0; k < NORTH.length; k++)
			for (const s of [want + k, want - k])
				if (s >= half && s <= NORTH.length - half && this.clear([at(s - 0.001), at(s)], id, t)) return at(s)
		// (No room in the row: not drawn there.)
		return undefined
	}

	/** The bus station's bay for route `route` (its stop position on the lane), or undefined. */
	bayOf(route) {
		const name = this.names.get(route)?.replace(/[-\s]/g, '')
		return name && BUS_STATION.bays.find((b) => b.code === name)
	}

	/** Takes in one answer of the feed (feeds.buses: [{ id, x, y, brg, t (ms) }]) at `now` (ms). */
	/** The road graph `g`, once built, and the bus station's lanes in it. */
	built(g) {
		this.g = g
		/** The pieces of road that are the bus station's lanes. */
		this.lanes = g.segs.filter((s) => g.against.has(`${s.a}>${s.b}`) || g.against.has(`${s.b}>${s.a}`))
		this.building = undefined
	}

	/** Takes in one answer of the feed and does all that follows from it: the local server's way (see receive and work). */
	take(reports, now, feedAt = now) {
		this.receive(reports, now, feedAt)
		this.work()
	}

	/** Takes in one answer of the feed (`reports`, at `now` ms, the feed's own time `feedAt`), to be worked through by work(). */
	receive(reports, now, feedAt = now, { slack = 0 } = {}) {
		this.heard = now
		this.feedAt = feedAt
		// (One moment for all it leads to, the reports and the drive: `slack` s later than the answer, for the time its work
		// may take, so that the lines are cut where the drive starts.)
		this.queue.push({ reports: [...reports], now, i: 0, shown: now / 1000 - this.delay + slack })
	}

	/**
	 * Works through what has been received, at most `budget` units: a report is WORK_PER_REPORT, a step of the drive one a
	 * bus it moves (so that a Worker's alarm, whose clock does not move while it runs, can do a bounded part); `now` (ms)
	 * when that is later than the answer came. Returns whether anything is left.
	 */
	work(budget = Infinity, now) {
		const budget0 = budget
		let spent = 0
		while (spent < budget) {
			// (The road graph first, a part at a time, where it is built lazily.)
			if (this.building) {
				const { value, done } = this.building.next()
				if (done) this.built(value)
				spent += WORK_PER_GRAPH_PART
				continue
			}
			// (Late, where a page may soon draw to where the lines are cut, PAGE_AHEAD_S ahead of the moment drawn now: all
			// that is left is done now, whatever the budget, so that no drawn line changes.)
			// (At most LATE_TIMES the budget, in one call: a later pull waits for the next.)
			const late = now !== undefined && (this.run ?? this.queue[0]) && now / 1000 - this.delay + PAGE_AHEAD_S > (this.run?.freeze ?? this.queue[0].shown + FREEZE_S)
			if (late && budget < LATE_TIMES * budget0) {
				budget = LATE_TIMES * budget0
				this.lateRuns++
			}
			if (this.run) {
				const { value, done } = this.run.steps.next()
				if (done) {
					this.finishDrive(this.run, value)
					spent += this.run.driving.length
					this.run = undefined
				} else spent += Math.max(1, value)
				continue
			}
			const pull = this.queue[0]
			if (!pull) return false
			if (pull.i < pull.reports.length) {
				// (A report that leads to no new way, most of them, costs a unit; one that is routed, WORK_PER_REPORT.)
				const legs = this.legs.n + this.count + this.placesTried
				this.takeOne(pull.reports[pull.i++], pull.now, pull.shown)
				spent += this.legs.n + this.count + this.placesTried > legs ? WORK_PER_REPORT : 1
				continue
			}
			this.queue.shift()
			this.run = this.startDrive(pull.shown)
			spent += this.run ? this.run.driving.length : 1
		}
		return this.busy()
	}

	/** Whether work() has anything left to do. */
	busy() {
		return !!(this.building || this.run || this.queue.length)
	}

	/** Takes in report `r` of an answer that came at `now` (ms), the moment drawn then being `shown` (s). */
	takeOne(r, now, shown) {
		if (!(r.t >= now - HOLD_S * 1000 && r.t <= now + 60_000)) return
		// (A few dozen are in the map's box at a time; this many is a feed gone wrong.)
		if (!this.tracks.has(r.id) && this.tracks.size >= MAX_TRACKS) return
		const ts = r.t / 1000
		let k = this.tracks.get(r.id)
		const faded = k && shown + MARGIN_S > k.ts / 1000 + HOLD_S - 5
		// A bus going where the roads do not lead (or from there) fades out where it was drawn, to come in again.
		const retire = () => {
			// (Stopping where its line is final, FREEZE_S ahead: nothing drives it on from there.)
			cutAt(k, shown + FREEZE_S)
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
				return
			}
			if (k && !faded) retire()
			const t0 = Math.max(ts, shown + MARGIN_S)
			const p = this.northSlot([r.x, r.y], r.id, t0)
			if (!p) return
			this.tracks.set(r.id, { n: ++this.count, reg: r.id, line: [[t0, ...p]], at: { p, north: true }, ts: r.t, hdg: NORTH.hdg, route: r.route })
			return
		}
		if (k && !faded && k.at.north && r.t > k.ts) retire()
		const bay = station === 'lanes' && this.bayOf(r.route ?? k?.route)
		const near = station === 'lanes' ? snaps(this.g, ...(bay ? bay.stop : [r.x, r.y]), this.lanes) : snaps(this.g, r.x, r.y)
		// Off every road of the map (near its edge, on a road it does not have, or in a yard): not drawn there.
		if (near[0].cls === undefined) return
		let at = near[0]
		const inLane = station === 'lanes'
		// Where it is first heard, on its side of the road for the way it faces: drawn from then, or from just ahead
		// of the moment drawn if that is later (it fades in there).
		const begin = () => {
			// Along its road the way it faces, and behind any bus already standing there (no farther back than the road's
			// point behind it).
			// Full there, at the nearest place with room (this.room).
			const h = ((r.brg ?? 0) * Math.PI) / 180
			// (Not before the lines are open, FREEZE_S ahead: then the buses already on their way keep clear of it.)
			const t0 = Math.max(ts, shown + FREEZE_S)
			const lane = (c) => {
				const [A, B] = [this.g.pts[c.a], this.g.pts[c.b]]
				// (On a road one way, as the station's lanes are, the way it goes.)
				const oneWay = this.g.against.has(`${c.a}>${c.b}`) || this.g.against.has(`${c.b}>${c.a}`)
				const ahead = oneWay ? !this.g.against.has(`${c.a}>${c.b}`) : (B[0] - A[0]) * Math.sin(h) + (B[1] - A[1]) * Math.cos(h) >= 0
				// (Where it is is the node itself, as a bay's stop is, that node once.)
				const back = backFrom(this.g, ahead ? c.a : c.b, ahead ? c.b : c.a)
				const near = Math.hypot(back.at(-1)[0] - c.p[0], back.at(-1)[1] - c.p[1]) < CLOSE_M
				return laneOffset(near && back.length > 1 ? back : [...back, c.p], c.cls)
			}
			// (Where the others are, worked out once for every place tried.)
			this.placesTried++
			const taken = this.taken(r.id, t0, at.p)
			let line = this.clear(lane(at), r.id, t0, taken)
			if (!line)
				for (const c of this.room(at.p, inLane))
					if ((line = this.clear(lane(c), r.id, t0, taken))) {
						at = c
						break
					}
			// (With no room anywhere near, not drawn yet: a later report may find some.)
			if (!line) return
			const drawn = line
			const p = drawn.at(-1)
			// (In the station's lanes it faces along its lane, whatever way it was reported facing.)
			const q = drawn.at(-2)
			// (Along its lane, which runs the way it was reported facing, or the way a one-way road goes: never across it.)
			const hdg = laneWay(p) ?? (q && Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.1 ? (Math.atan2(p[0] - q[0], p[1] - q[1]) * 180) / Math.PI : (r.brg ?? 0))
			this.tracks.set(r.id, { n: ++this.count, reg: r.id, line: [[t0, ...p]], at, ts: r.t, hdg, route: r.route })
		}
		// (One that has faded out, or is about to, comes back as a new bus, fading in.)
		if (!k || faded) {
			begin()
			return
		}
		if (r.t <= k.ts) return
		const dt = (r.t - k.ts) / 1000
		k.ts = r.t
		k.route = r.route ?? k.route
		const lastDrawn = k.line.at(-1)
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
		if (still) return
		// Its line past FREEZE_S ahead of the moment drawn is planned again: cut there, at the speed it had there; the way
		// it was going from there (`tail`) comes first in the new way.
		let { v0, tail } = cutAt(k, shown + FREEZE_S)
		// (And the way its last drive did not get to, held up: its line ends short of where it was going. Heard twice in
		// one answer, the new way from the first comes first.)
		if (k.rest) tail.push(...k.rest.slice(1))
		if (k.plan) {
			tail = k.plan.pts.slice(1)
			v0 = k.plan.v0
		}
		const from = k.line.at(-1)
		const last = tail.length ? [k.line.at(-1)[0], ...tail.at(-1)] : lastDrawn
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
			cutAt(k, shown + FREEZE_S)
			k.gone = Math.max(k.line.at(-1)[0], shown + MARGIN_S) + 3
			this.tracks.set(r.id + '#' + k.n, k)
			at = near[0]
			begin()
			return
		}
		// It stops behind any bus already standing where it is going (when it would get there, roughly); with no room
		// there, at the nearest place that has room (this.room), by the roads.
		const legFrom = (w, c) => withTail([from[1], from[2]], tail, this.leg(w, c, k, last).pts)
		// (Where a bus stands there, it stops behind it, as it drives: startDrive.)
		const { pts, turns } = legFrom(way, at)
		const length = lengthOf(pts)
		const stands = turns.size * TURN_S
		// Setting off from standing back the way it came, it stands TURN_S to turn round first.
		let start = Math.max(from[0], shown + MARGIN_S)
		const before = k.line.findLast((p) => Math.hypot(p[1] - from[1], p[2] - from[2]) > 1)
		const out = pts.find((p) => Math.hypot(p[0] - from[1], p[1] - from[2]) > 1)
		if (!tail.length && before && out && backs([before[1], before[2]], pts[0], out)) start = Math.max(start, from[0] + TURN_S)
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
		// Driven with all the others once every report is in (startDrive).
		k.plan = { pts, turns: new Set([...turns].filter((i) => i < pts.length - 1)), v0: start === from[0] ? v0 : 0, go: start, due: ts, length, stands, from: from[0] }

		k.at = at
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
			// (And the last point a metre or more back from there, for the way it came in: a bus standing a long while faces
			// that way.)
			const p = k.line[i]
			let j = i
			while (j > 0 && Math.hypot(k.line[j][1] - p[1], k.line[j][2] - p[2]) < 1) j--
			if (j) k.line.splice(0, j)
			list.push({ id: 'bus' + k.n, line: k.line.map(([t, x, y]) => [Math.round(t * 100) / 100, Math.round(x * 10) / 10, Math.round(y * 10) / 10]), hdg: k.hdg, until: untilOf(k), type: this.typeOf(k) })
		}
		// (`routes`: BMTC's route list was used, for the page's credits.)
		return { delay: this.delay, list, ...(this.airport.size ? { routes: true } : {}) }
	}
}
