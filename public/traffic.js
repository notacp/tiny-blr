// Road traffic round the airport: cars, cabs and buses driving along the map's roads, on the left as in India. There
// is no live feed of road traffic, so it is made up, from fixed seeds: each vehicle runs along one lane of one road,
// its place a function of the time alone, so the traffic needs no state and every viewer sees the same. How many are
// out follows the hour (Bengaluru's airport traffic peaks early morning and evening).
//
// Kept apart by construction, with no state: every vehicle on a lane drives the lane's one pace (pace.js: the same
// speed, the same slowing in the same bends), so each is the lane's pace run some seconds behind the one in front.
// Those seconds, the headway, are a whole number of SLOT_S slots, the fewest that keep GAP_M between bumpers
// everywhere along the lane, in the bends too (headway below); each vehicle takes a slot of its own. Where lanes
// cross or touch (junctions, a road's end where the next begins), a vehicle on lane A is at a given spot only at
// times A's phase + its pace-time there, give or take whole slots; so whether two lanes' vehicles can ever meet
// depends only on the difference of their phases, mod SLOT_S. Each lane is given a phase none of the lanes it
// touches forbids (phases below); a lane left with none carries no traffic.
// The one thing that is not a function of the time is giving way to aircraft (giveWay): a vehicle that has had to
// stop is held back by `lag` seconds, and makes them up again, a little faster, once clear.
// Ground metres: x east, y north. Shared by the 3D layer (models.js), which draws them.
import { pace, reached, along, facing } from './pace.js'
import { field, cornersOf } from './shared/laws.js'
import { overlap } from './shared/footprint.js'
import { toXY } from './shared/geo.js'

/** Vehicles per km in each direction, and speed in m/s, by road class. */
const ROADS = {
	trunk: { perKm: 20, speed: 17 },
	primary: { perKm: 16, speed: 14 },
	secondary: { perKm: 9, speed: 11 },
	tertiary: { perKm: 6, speed: 10 },
	unclassified: { perKm: 2, speed: 8 },
	residential: { perKm: 1, speed: 6 },
	service: { perKm: 0.6, speed: 5 },
}
/** Road widths (m), as basemap.js paints them; each direction drives a quarter-width left of the middle, and at least LANE_MIN_M (an apron bus each way, 3.1 m wide, passes clear). */
const WIDTH = { motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 9, unclassified: 7, residential: 6, service: 5 }
const LANE_MIN_M = 1.7
/** Each kind's half length and half width (m), as modelled (tools/models/*.py), for keeping them apart. */
export const SIZE = { car: [2.4, 0.96], cab: [2.3, 0.91], bus: [6.05, 1.3], ops: [2.25, 0.92], tractor: [1.63, 0.71], apronbus: [7, 1.54], fuel: [3.78, 1.45] }
/** Each kind's height (m), as modelled (public/models/vehicles.json; a car the tallest of its kinds, the SUV). */
export const HEIGHT = { car: 1.81, cab: 1.59, bus: 3.3, ops: 1.7, tractor: 1.98, apronbus: 3.35, fuel: 2.57 }
/** Where a lane passes so close to a wall that its vehicle would sweep through it still (in a bend, say), a smaller one drives it. */
const SMALLER = { bus: 'car', apronbus: 'ops', fuel: 'ops' }
/** Headways and phases are counted in slots this long (s). */
const SLOT_S = 8
/** At least this much road (m) between one vehicle's back and the next one's front, at the slowest bend. */
const GAP_M = 2.5
/** Where two lanes meet, phases this much (s) either side of each meeting are forbidden besides the time between points of the lanes' paces; a vehicle is taken this much bigger all round (m). */
const PAD_S = 0.1
const CLEAR_M = 0.2
/** Phases are picked from SLOT_S in steps this long (s). */
const PHASE_STEP_S = 0.05
/** Roads shorter than this (m) carry no traffic: stubs and car park aisles. */
export const MIN_ROAD_M = 120
/** Each lane stops this short (m) of its road's ends, where it would run across the road it meets. */
const TRIM_M = 12
/** A vehicle out only just (its rank within this of the share out) is drawn faded, so that one going in or out fades. */
const SHARE_FADE = 0.02
/** Over a road's first and last metres a vehicle fades in and out (m), so that it does not jump from one end to the other. */
const FADE_M = 20
/** Where a lane's own way is read (its bend, a rectangle kept clear along it), it is the way to the road this far ahead (m). */
const AHEAD_M = 6
/** Share of vehicles out at each hour (IST, 0 to 23): night lows, the 5-8 am departures rush and the evening peak. */
const BY_HOUR = [0.35, 0.3, 0.3, 0.35, 0.55, 0.8, 0.95, 1, 0.9, 0.8, 0.75, 0.7, 0.7, 0.7, 0.7, 0.75, 0.85, 0.95, 1, 0.95, 0.85, 0.7, 0.55, 0.45]
/** Operations cars on the airside service roads: how many, their speed (m/s), and how far each goes before it turns back (m). */
const OPS = { count: 3, speed: 7, reach: 900, least: 250 }
/**
 * What a made-up vehicle is, with its share: car, airport cab. (The 6% that were city buses are cars now: the buses
 * drawn are BMTC's real ones, src/buses.mjs, and no made-up one may drive through a real one.)
 */
export const KINDS = [
	{ kind: 'car', share: 0.72 },
	{ kind: 'cab', share: 0.22 },
]

/** On a road that touches an apron only the airport's own vehicles drive: operations cars, baggage tractors, apron buses, fuel dispensers. */
const AIRSIDE = [
	{ kind: 'ops', share: 0.4 },
	{ kind: 'tractor', share: 0.35 },
	{ kind: 'apronbus', share: 0.1 },
	{ kind: 'fuel', share: 0.15 },
]

/**
 * `line` moved `d` metres to its left, each corner mitred so that the lane keeps `d` from the middle round it (at most
 * 3d out at the sharpest), and the two ways of a road never pinch together there.
 */
function offset(line, d) {
	const dir = (a, b) => {
		const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
		return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
	}
	return line.map((p, i) => {
		const u = dir(line[Math.max(0, i - 1)], line[Math.max(1, i)])
		const w = dir(line[Math.min(i, line.length - 2)], line[Math.min(line.length - 1, i + 1)])
		const n = [-(u[1] + w[1]), u[0] + w[0]]
		const l = Math.hypot(n[0], n[1])
		if (l < 1e-6) return [p[0] - u[1] * d, p[1] + u[0] * d]
		const k = Math.min(3 * d, d / ((n[0] * -u[1] + n[1] * u[0]) / l))
		return [p[0] + (n[0] / l) * k, p[1] + (n[1] / l) * k]
	})
}

/** `line` moved to the driver's left by half a carriageway of a road of class `cls`, as a lane is (laneLine): where a real bus drives (src/buses.mjs). */
export const laneOffset = (line, cls) => offset(line, Math.max(LANE_MIN_M, (WIDTH[cls] ?? 6) / 4))

/** `line` with `cut` metres taken off each end (as it is when not twice that long). */
function trim(line, cut) {
	const at = [0]
	for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
	const total = at.at(-1)
	if (total <= 2 * cut) return line
	const point = (s) => {
		let i = 1
		while (i < line.length - 1 && at[i] < s) i++
		const k = (s - at[i - 1]) / (at[i] - at[i - 1] || 1)
		return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k]
	}
	return [point(cut), ...line.filter((_, i) => at[i] > cut && at[i] < total - cut), point(total - cut)]
}

function seeded(seed) {
	let a = seed >>> 0 || 1
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/**
 * The traffic on `airport`'s roads that lie within `near(x, y)` (the part of the map that can be seen): lanes, each a
 * polyline with the pace a vehicle keeps along it (pace.js: slower in the bends), and vehicles: { lane, s0: start along it (m), v: speed (m/s), kind, rank: 0..1
 * (a vehicle is out when rank is below the hour's share) }.
 */
export function trafficFor(airport, near = () => true) {
	const lanes = []
	const vehicles = []
	/** Whether (x, y) is on an apron: a road there is airside, and no private car, cab or city bus drives it. */
	const onApron = ([x, y]) => (airport.aprons ?? []).some(({ poly }) => {
		let odd = false
		for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i][1] > y !== poly[j][1] > y && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) odd = !odd
		return odd
	})
	airport.roads.forEach((road, n) => {
		const spec = ROADS[road.cls]
		if (!spec || road.line.length < 2) return
		const mid = road.line[road.line.length >> 1]
		if (!near(mid[0], mid[1])) return
		const airside = road.line.some(onApron)
		for (const way of [1, -1]) {
			const line = laneLine(road, way)
			const rnd = seeded(n * 7919 + (way > 0 ? 1 : 2))
			// One speed for the lane: airside vehicles keep to a slower one, as on an apron.
			const v = spec.speed * (airside ? 0.8 : 0.85 + rnd() * 0.3)
			// Passing through at both ends: the road goes on beyond the part of it the map has.
			const kept = pace(line, { cruise: v, step: 2, stops: false })
			const length = kept.length
			if (length < MIN_ROAD_M) continue
			const lane = lanes.push({ line, length, speed: v, pace: kept, airside }) - 1
			const count = Math.max(1, Math.round((length / 1000) * spec.perKm))
			for (let k = 0; k < count; k++) {
				const pick = rnd()
				let acc = 0
				const kind = (airside ? AIRSIDE : KINDS).find((c) => (acc += c.share) >= pick)?.kind ?? (airside ? 'ops' : 'car')
				vehicles.push({ lane, v, kind, rank: rnd(), colour: rnd(), pick: rnd() })
			}
		}
	})
	// The operations cars: each drives out along the service roads (the map's `service`, from the X-Plane layout) by
	// a fixed made-up way and back again, for good. No follow-me: they lead nothing.
	const service = airport.service?.roads ?? []
	if (service.length) {
		const to = new Map()
		const join = (a, b) => to.set(a.join(','), [...(to.get(a.join(',')) ?? []), b])
		for (const r of service) {
			join(r.a, r.b)
			join(r.b, r.a)
		}
		const starts = [...to.keys()].sort()
		const rnd = seeded(4711)
		for (let tries = 0, made = 0; tries < 40 && made < OPS.count; tries++) {
			const out = [starts[Math.floor(rnd() * starts.length)].split(',').map(Number)]
			let length = 0
			while (length < OPS.reach) {
				const here = out.at(-1)
				const back = out.at(-2)
				const on = to.get(here.join(',')).filter((q) => !back || q[0] !== back[0] || q[1] !== back[1])
				if (!on.length) break
				const next = on[Math.floor(rnd() * on.length)]
				length += Math.hypot(next[0] - here[0], next[1] - here[1])
				out.push(next)
			}
			if (length < OPS.least) continue
			const line = [...out, ...out.slice(0, -1).reverse()]
			// It stops where it set out, having turned round at the far end.
			const lane = lanes.push({ line, length: 2 * length, speed: OPS.speed, pace: pace(line, { cruise: OPS.speed, step: 3 }), whole: true }) - 1
			vehicles.push({ lane, v: OPS.speed, kind: 'ops', rank: 0, colour: 0, pick: rnd() })
			made++
		}
	}
	const traffic = { lanes, vehicles }
	// The buildings no vehicle is drawn in: all but the terminals, which are coverTerminalRoads'.
	const walls = field({ buildings: (airport.buildings ?? []).filter((b) => !/^Terminal [12]$/.test(b.name)) })
	fitBetweenWalls(walls, lanes, vehicles)
	headway(traffic)
	phases(traffic)
	coverTerminalRoads(airport, lanes)
	coverBuildingRoads(walls, lanes)
	return traffic
}

/**
 * The line a vehicle drives along `road` one `way` (1 along its points, -1 back): the road's line moved half a
 * carriageway to the driver's left, `TRIM_M` short of each end. Also what parked cars keep clear of (parking.js).
 */
export function laneLine(road, way) {
	const half = Math.max(LANE_MIN_M, (WIDTH[road.cls] ?? 6) / 4)
	return trim(offset(way > 0 ? road.line : [...road.line].reverse(), half), TRIM_M)
}

/**
 * The rectangle (laws.js cornersOf's corners) of a vehicle `half` ([half length, half width], m) `s` m along lane `p`'s
 * pace: given its wheelbase `wb` (m), facing as vehicleAt has it (steered); without, along the lane's way AHEAD_M ahead
 * (what the car parks keep clear of, parking.js).
 */
export function rectAt(p, s, [a, b], wb) {
	const [x, y] = along(p, s)
	let u
	if (wb) u = steered(p, s, wb).u
	else {
		const f = facing(p, s, AHEAD_M)
		const l = Math.hypot(f[0], f[1]) || 1
		u = [f[0] / l, f[1] / l]
	}
	return cornersOf({ o: [x, y], f: u, r: [u[1], -u[0]], a, b })
}

/**
 * Where a vehicle would be drawn partly in a building its lane's middle stays out of (a wall beside the road, a long
 * vehicle's corner swinging over one in a bend), the next smaller kind drives that lane (SMALLER): a city bus on a
 * service road between buildings is a car there. What still touches a wall is hidden as coverBuildingRoads hides a road
 * through a building. (Moving such a lane towards its road's middle was tried: it brings the two ways' vehicles
 * together, and phases then takes whole lanes off.) Changes `vehicles` (kind).
 */
function fitBetweenWalls(walls, lanes, vehicles) {
	const fitted = new Map()
	const touches = (p, [a, b], top) => {
		for (let s = 0; s <= p.length; s += p.step) if (walls.building([rectAt(p, s, [a, b], a)], top) && !walls.building([rectAt(p, s, [0.05, 0.05])], top)) return true
		return false
	}
	for (const c of vehicles) {
		const lane = lanes[c.lane]
		if (lane.whole) continue
		const key = c.lane + '/' + c.kind
		if (!fitted.has(key)) {
			let kind = c.kind
			while (SMALLER[kind] && touches(lane.pace, SIZE[kind], HEIGHT[kind])) kind = SMALLER[kind]
			fitted.set(key, kind)
		}
		c.kind = fitted.get(key)
	}
}

/**
 * A road mapped through or into a building other than a terminal (a covered drive, a loading bay; the map does not say
 * which), or a lane still touching a wall (fitBetweenWalls): as in coverTerminalRoads, no part of a vehicle is drawn in the building, and it keeps its timing either side.
 * Each pace point is checked with the lane's biggest vehicle, half a pace step longer at each end for the way it moves
 * between points. A canopy is passed under, drawn, by what fits under it (`lane.top`, the tallest on the lane).
 */
function coverBuildingRoads(walls, lanes) {
	for (const lane of lanes) {
		if (lane.off || lane.whole || !lane.size) continue
		const { pace: p } = lane
		// Terminal spans can be farther down the road. Merge only this forward scan's spans.
		const spans = []
		const half = [lane.size[0] + p.step / 2, lane.size[1] + 0.1]
		for (let i = 0; i * p.step <= p.length; i++) {
			if (!walls.building([rectAt(p, i * p.step, half, lane.size[0])], lane.top)) continue
			const from = Math.max(0, (i - 1) * p.step)
			const to = (i + 1) * p.step
			const last = spans.at(-1)
			if (last && last[1] >= from) last[1] = Math.max(last[1], to)
			else spans.push([from, to])
		}
		if (spans.length) (lane.covered ??= []).push(...spans)
	}
}

// The flat road data includes covered stretches through T1. Keep the same timing on either
// side, but draw no part of a vehicle inside a terminal. Check the swept bounds of each
// pace segment once, allowing for the largest vehicle on that lane turning in any direction.
function coverTerminalRoads(airport, lanes) {
	const buildings = airport.buildings?.filter((b) => /^Terminal [12]$/.test(b.name))
	if (!buildings?.length) return
	const terminals = field({ buildings })
	const xs = buildings.flatMap((b) => b.poly.map(([x]) => x))
	const ys = buildings.flatMap((b) => b.poly.map(([, y]) => y))
	const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys)
	for (const lane of lanes) {
		if (lane.off || lane.whole) continue
		const r = Math.hypot(...lane.size)
		const { pts, step } = lane.pace
		for (let i = 1; i < pts.length; i++) {
			const [x, y] = pts[i - 1], [u, v] = pts[i]
			const x0 = Math.min(x, u) - r, x1 = Math.max(x, u) + r
			const y0 = Math.min(y, v) - r, y1 = Math.max(y, v) + r
			if (x1 < left || x0 > right || y1 < bottom || y0 > top) continue
			if (!terminals.building([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]])) continue
			const spans = lane.covered ??= []
			const last = spans.at(-1)
			if (last && last[1] === (i - 1) * step) last[1] = i * step
			else spans.push([(i - 1) * step, i * step])
		}
	}
}

/**
 * Each lane's headway `h` (s, whole slots), its round `P` (s: the pace's time `total` and the wait before the next
 * round, so a whole number of headways), and each vehicle's slot on it; vehicles beyond the lane's room are dropped.
 */
function headway({ lanes, vehicles }) {
	const on = lanes.map(() => [])
	for (const c of vehicles) on[c.lane].push(c)
	lanes.forEach((lane, i) => {
		const p = lane.pace
		const mine = on[i]
		lane.size = mine.reduce((m, c) => [Math.max(m[0], SIZE[c.kind][0]), Math.max(m[1], SIZE[c.kind][1])], [0, 0])
		lane.top = Math.max(0, ...mine.map((c) => HEIGHT[c.kind]))
		const gap = 2 * lane.size[0] + GAP_M
		// The fewest slots behind the one in front at which, wherever the front one is, the next is GAP_M behind its back.
		let m = 1
		const room = (h) => p.time.every((t, k) => t < h || p.step * k - reached(p, t - h) >= gap)
		if (lane.whole) m = Math.max(1, Math.ceil(p.total / SLOT_S))
		else while (m * SLOT_S < p.total && !room(m * SLOT_S)) m++
		lane.h = m * SLOT_S
		lane.P = Math.max(1, Math.ceil(p.total / lane.h)) * lane.h
		// Slots taken in a fixed shuffled order, one a vehicle.
		const slots = [...Array(Math.round(lane.P / lane.h)).keys()].sort((a, b) => ((a * 7919 + i * 31) % 101) - ((b * 7919 + i * 31) % 101))
		mine.forEach((c, k) => (c.slot = slots[k]))
	})
	for (let i = vehicles.length - 1; i >= 0; i--) if (vehicles[i].slot === undefined) vehicles.splice(i, 1)
}

/**
 * Each lane's phase `psi` (s, 0 to SLOT_S): where two lanes' vehicles, as big as their lane's biggest plus CLEAR_M,
 * would touch, one at pace-time a on its lane and the other at b on its own, their phases must not differ by b − a
 * (mod SLOT_S). Lanes are given phases busiest first; a lane every phase of which is forbidden is `off`.
 */
function phases({ lanes, vehicles }) {
	const N = Math.round(SLOT_S / PHASE_STEP_S)
	const count = lanes.map(() => 0)
	for (const c of vehicles) count[c.lane]++
	// Every lane with traffic at each point of its pace, with the time it is there and how far that time is from the
	// next point's (`pad`, s), in a grid of cells.
	const CELL = 16
	const cells = new Map()
	const samples = []
	lanes.forEach((lane, i) => {
		if (!count[i]) return
		const p = lane.pace
		const { pts, time } = p
		// (Half a step longer, for where it is between points.)
		const [a, b] = [lane.size[0] + CLEAR_M + p.step / 4, lane.size[1] + CLEAR_M]
		const put = (k, t, pad) => {
			const [x, y] = pts[k]
			const f = steered(p, Math.min(p.length, k * p.step), lane.size[0]).u
			const q = { lane: i, t, pad, o: [x, y], f, r: [f[1], -f[0]], a, b }
			const key = Math.floor(x / CELL) * 65536 + Math.floor(y / CELL)
			if (!cells.has(key)) cells.set(key, [])
			cells.get(key).push(q)
		}
		for (let k = 0; k < pts.length; k++) put(k, time[k], Math.max(time[k + 1] - time[k] || 0, time[k] - time[k - 1] || 0) / 2 + PAD_S)
		// An operations car standing where it set out, between rounds.
		if (lane.whole && lane.P > time.at(-1)) put(pts.length - 1, (time.at(-1) + lane.P) / 2, (lane.P - time.at(-1)) / 2 + PAD_S)
	})
	// Forbidden phase differences, by pair of lanes "i,j" (i < j): bins of psi_i − psi_j. Each cell is met with itself
	// and the four neighbours after it.
	const banned = new Map()
	const meet = (q, w) => {
		if (w.lane === q.lane) return
		if (w.lane < q.lane) [q, w] = [w, q]
		const reach = q.a + w.a
		if ((w.o[0] - q.o[0]) ** 2 + (w.o[1] - q.o[1]) ** 2 > reach * reach || !overlap([q], [w], 0)) return
		const key = q.lane * 100_000 + w.lane
		if (!banned.has(key)) banned.set(key, new Uint8Array(N))
		const bins = banned.get(key)
		const pad = q.pad + w.pad
		if (pad >= SLOT_S / 2) return bins.fill(1)
		for (let d = -pad; d <= pad + 1e-9; d += PHASE_STEP_S) bins[(((Math.round((w.t - q.t + d) / PHASE_STEP_S) % N) + N) % N)] = 1
	}
	for (const [key, here] of cells) {
		for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) meet(here[i], here[j])
		for (const step of [65536, -65536 + 1, 1, 65536 + 1]) for (const w of cells.get(key + step) ?? []) for (const q of here) meet(q, w)
	}
	const touching = lanes.map(() => [])
	for (const [key, bins] of banned) {
		const [i, j] = [Math.floor(key / 100_000), key % 100_000]
		touching[i].push({ other: j, bins, sign: 1 })
		touching[j].push({ other: i, bins, sign: -1 })
	}
	// The phases each lane may still take; the lane with the fewest left (the busiest of those) is given one next.
	const free = lanes.map(() => new Uint8Array(N).fill(1))
	const left = lanes.map(() => N)
	const todo = new Set(lanes.map((_, i) => i).filter((i) => count[i]))
	while (todo.size) {
		let i
		for (const j of todo) if (i === undefined || left[j] < left[i] || (left[j] === left[i] && (count[j] > count[i] || (count[j] === count[i] && j < i)))) i = j
		todo.delete(i)
		const start = (i * 37) % N
		let at
		for (let k = 0; k < N && at === undefined; k++) if (free[i][(start + k) % N]) at = (start + k) % N
		if (at === undefined) {
			lanes[i].off = true
			continue
		}
		lanes[i].psi = at * PHASE_STEP_S
		// sign 1: bins of psi_i − psi_other, so psi_other may not be psi_i − k; −1: of psi_other − psi_i.
		for (const { other, bins, sign } of touching[i]) {
			if (!todo.has(other)) continue
			for (let k = 0; k < N; k++) {
				const b = (((at - sign * k) % N) + N) % N
				if (bins[k] && free[other][b]) {
					free[other][b] = 0
					left[other]--
				}
			}
		}
	}
}

/** The share of vehicles out at time `ms` (Unix ms), by the hour in India (UTC+5:30), eased between hours. */
export function outShare(ms) {
	const h = ((ms / 3_600_000 + 5.5) % 24 + 24) % 24
	const i = Math.floor(h)
	return BY_HOUR[i] + (BY_HOUR[(i + 1) % 24] - BY_HOUR[i]) * (h - i)
}

/**
 * The time (s) a lane's vehicles keep at real time `t` (s): on a public road the traffic's clock when the page has one
 * (`traffic.clock`, from src/pacing.mjs: slower than real time while the roads are busy), else `t`. Airside roads keep
 * real time: the pace of the city's roads is not theirs.
 */
const laneClock = (traffic, lane, t) => (lane.airside || lane.whole || !traffic.clock ? t : traffic.clock(t))
/** The traffic clock's rate on a lane (1 airside or without one). */
const laneRate = (traffic, lane) => (lane.airside || lane.whole || !traffic.clock ? 1 : traffic.rate ?? 1)

/** The most a page's road clock closes on the server's reading, a second a second (followClock). */
const CLOCK_CATCH_UP = 0.1

/**
 * The road traffic's clock as a page runs it, `dt` s after it read `tau` (s; undefined at first), given the server's
 * latest `clock` ({ t (ms), tau (s), rate }; src/pacing.mjs) and the server's time now (`ms`). It runs at the server's
 * rate and closes any gap to the server's reading by at most CLOCK_CATCH_UP of a second a second, so that an answer
 * that comes late never moves a vehicle; after a long gap (a hidden tab) it takes the server's reading.
 */
export function followClock(tau, clock, ms, dt) {
	const want = clock.tau + ((ms - clock.t) / 1000) * clock.rate
	if (tau === undefined || dt >= 3 || Math.abs(want - tau) > 60) return want
	return tau + dt * clock.rate + Math.max(-CLOCK_CATCH_UP * dt, Math.min(CLOCK_CATCH_UP * dt, want - tau))
}

/**
 * A vehicle steered by its front wheels, `s` m along pace `p`: { x, y: its middle, on the line, u: the way it points
 * (a unit [dx, dy]) }. `wb` is its wheelbase (m), about half its length. It points along the line where its rear axle
 * is: from the line a wheelbase behind that axle to the line at its front axle. So it turns only once its front is in
 * a bend, the front swinging wide as a bus driver takes it, and its rear axle goes the way the vehicle points, sliding
 * sideways hardly at all: the no-slip rear axle of the kinematic bicycle model (yaw rate = speed × tan(steer) /
 * wheelbase, about the rear axle). Before 17 Dec 2026 it pointed AHEAD_M ahead of its middle, so it turned about its
 * middle before it reached a bend and its tail swung out. Needs no state, and reads the line three times, as that did.
 */
function steered(p, s, wb) {
	const [x, y] = along(p, s)
	const [fx, fy] = along(p, s + wb / 2)
	const [bx, by] = along(p, s - 1.5 * wb)
	let u = [fx - bx, fy - by]
	let l = Math.hypot(u[0], u[1])
	// (A line shorter than this has no such chord: the way the line itself goes.)
	if (l < 1e-6) {
		u = facing(p, s, AHEAD_M)
		l = Math.hypot(u[0], u[1]) || 1
	}
	return { x, y, u: [u[0] / l, u[1] / l] }
}

/** How far along its lane's pace (s) vehicle `c` is at time `t` (s): its slot's place in the lane's round, `lag` behind. */
const paceTime = (lane, c, t) => ((((t - (c.lag ?? 0) - lane.psi - c.slot * lane.h) % lane.P) + lane.P) % lane.P)

/**
 * Where vehicle `c` is at time `t` (seconds), steered by its front wheels (steered): { x, y, hdg (compass degrees), fade (0 to 1, fainter near a lane's
 * ends), s (m along its lane) }, or undefined when it is not out at this hour (`share`, from outShare) or between
 * rounds of its lane. A function of the time alone (and of `lag`, giveWay's): the lane's pace run round and round.
 */
export function vehicleAt(traffic, c, t, share) {
	if (c.rank > share) return undefined
	const lane = traffic.lanes[c.lane]
	if (lane.off) return undefined
	const p = lane.pace
	let tau = paceTime(lane, c, laneClock(traffic, lane, t))
	// Between rounds: an operations car waits where it set out from; any other is gone beyond the road's end.
	if (tau > p.total) {
		if (!lane.whole) return undefined
		tau = p.total
	}
	const s = reached(p, tau)
	// (And as the share out passes its rank, it fades rather than pops: over SHARE_FADE of the share, about a minute as
	// src/pacing.mjs eases it.)
	let fade = lane.whole ? 1 : Math.min(1, s / FADE_M, (lane.length - s) / FADE_M, (share - c.rank) / SHARE_FADE)
	if (lane.covered) for (const [start, end] of lane.covered) {
		const gap = Math.max(start - s, s - end)
		if (gap <= 0) return undefined
		fade = Math.min(fade, gap / FADE_M)
	}
	const { x, y, u } = steered(p, s, SIZE[c.kind][0])
	return { x, y, hdg: (Math.atan2(u[0], u[1]) * 180) / Math.PI, fade, s }
}

/** How far ahead (m) a vehicle looks for a bend to signal, and how sharp a bend there must be (rad) for its indicator. */
const SIGNAL_M = 25
const SIGNAL_RAD = 0.4
/** The signed turn (rad) from way `f` to way `g`, both [dx, dy]: positive to the left. */
const turnOf = (f, g) => Math.atan2(f[0] * g[1] - f[1] * g[0], f[0] * g[0] + f[1] * g[1])

/**
 * How vehicle `c`, at `at` (vehicleAt's), is moving, for drawing its wheels, body and lamps (public/models.js): { s:
 * distance along its lane (m), v: speed (m/s), a: change of speed (m/s²), bend: the turn of its lane at it (rad a metre,
 * positive to the left), signal: 1 left or -1 right if its lane turns sharply within SIGNAL_M ahead, else 0, braking:
 * whether it is slowing or held standing (giveWay) }.
 */
export function motionAt(traffic, c, at) {
	const p = traffic.lanes[c.lane].pace
	const k = Math.min(p.speed.length - 2, Math.round(at.s / p.step))
	const rate = c.rate ?? 1
	const v = p.speed[k] * Math.max(0, rate) * laneRate(traffic, traffic.lanes[c.lane])
	const a = (v * (p.speed[k + 1] - p.speed[k])) / p.step
	const f = facing(p, at.s, AHEAD_M)
	const bend = turnOf(f, facing(p, at.s + AHEAD_M, AHEAD_M)) / AHEAD_M
	const ahead = at.s + SIGNAL_M < p.length ? turnOf(f, facing(p, at.s + SIGNAL_M, AHEAD_M)) : 0
	return { s: at.s, v, a, bend, signal: ahead > SIGNAL_RAD ? 1 : ahead < -SIGNAL_RAD ? -1 : 0, braking: rate < 0.95 || a < -0.3 }
}

/** Giving way: vehicles brake at up to this (m/s²) for what is ahead, pull away at this (m/s²), and make up lost time at up to this share over their speed. */
const BRAKE_MS2 = 2.5
const GAIN_MS2 = 1.2
const CATCH_UP = 1.25
/** Caught in an aircraft's way, it backs off at this share of its speed. */
const BACK = 0.3
/** They stop this far short (m) of an aircraft's way, and look this far along their lane (m) beyond what it takes to stop. */
const SHORT_M = 6
const LOOK_M = 12

/**
 * Holds back the vehicles that must give way, over `dt` seconds to time `t` (s): one that would drive into an
 * aircraft's way (`ways`: [{ box: [x0, y0, x1, y1], rects, short }], public/shared/footprint.js rectangles, the aircraft
 * where it is and where it will be over the next seconds) stops SHORT_M short of it (or −`short`: a turnaround vehicle
 * is given as a way too, kept only a little clear of) and waits; those behind it on its
 * lane queue; each moves off with weight (GAIN_MS2) when clear, and makes up the time it lost. What it lost is its
 * `lag` (s), and `rate` its speed against its pace's (0 standing, 1 on time). Only lanes near a way, or with a vehicle
 * still behind its time, are looked at. Returns whether any vehicle is held back.
 */
export function giveWay(traffic, t, dt, share, ways) {
	const { lanes, vehicles } = traffic
	dt = Math.min(Math.max(dt, 0), 0.5)
	const reach = 120
	const near = (box) => ways.filter((w) => box[0] < w.box[2] + reach && box[2] > w.box[0] - reach && box[1] < w.box[3] + reach && box[3] > w.box[1] - reach)
	traffic.boxes ??= lanes.map((l) => l.line.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]))
	traffic.late ??= new Set()
	const hot = new Map()
	lanes.forEach((lane, i) => {
		if (lane.off) return
		const w = ways.length ? near(traffic.boxes[i]) : []
		if (w.length || traffic.late.has(i)) hot.set(i, w)
	})
	if (!hot.size) return false
	const on = new Map()
	for (const c of vehicles) if (hot.has(c.lane) && c.rank <= share) (on.get(c.lane) ?? on.set(c.lane, []).get(c.lane)).push(c)
	let held = false
	for (const [i, list] of on) {
		const lane = lanes[i]
		const p = lane.pace
		const [a, b] = lane.size
		// Each one's place now (m along the lane, or undefined between rounds), front first.
		const now = list.map((c) => {
			const tau = paceTime(lane, c, laneClock(traffic, lane, t))
			return { c, s: tau > p.total ? undefined : reached(p, tau), v: p.speed[Math.min(p.speed.length - 1, Math.round(reached(p, Math.min(tau, p.total)) / p.step))] }
		})
		now.sort((x, y) => (y.s ?? -1) - (x.s ?? -1))
		let late = false
		now.forEach((q, k) => {
			const { c } = q
			c.rate ??= 1
			let room = Infinity
			if (q.s !== undefined) {
				const look = (q.v * q.v) / (2 * BRAKE_MS2) + SHORT_M + LOOK_M
				// Only the ways' rectangles within reach of where it can get to before it stops.
				const [hx, hy] = along(p, q.s)
				const far = look + a + b + SHORT_M
				const w = hot.get(i).map((way) => ({ ...way, rects: way.rects.filter((r) => Math.hypot(r.o[0] - hx, r.o[1] - hy) < far + r.a + r.b) })).filter((way) => way.rects.length)
				// The first place ahead where it would be in an aircraft's way (or within SHORT_M of it): it stops short of
				// that. Already in it, it drives on out of it if it can be out before the aircraft comes (each rectangle of
				// a way says when, `t`, s ahead); if not, it backs off the way it came.
				const at = (d) => {
					// (As it is drawn: vehicleAt.)
					const { x, y, u } = steered(p, q.s + d, SIZE[c.kind][0])
					return [{ o: [x, y], f: u, r: [u[1], -u[0]], a, b }]
				}
				const hit = (me) => w.some((way) => overlap(me, way.rects, way.short ?? -SHORT_M))
				if (w.length && hit(at(0))) {
					// When the first of the ways it is in comes to where it is, and how far it has to go to be out of them.
					let comes = Infinity
					for (const way of w) for (const r of way.rects) if (overlap(at(0), [r], way.short ?? -SHORT_M)) comes = Math.min(comes, r.t ?? 0)
					// (Pulling away at GAIN_MS2 from the speed it has.)
					let out = 0
					while (out < 200 && q.s + out < p.length && hit(at(out))) out += 2
					const u = Math.max(0, c.rate) * q.v
					const takes = (out + 2 * a) / Math.max(q.v, 1) + Math.max(0, q.v - u) / GAIN_MS2
					room = takes < comes - 1 ? Infinity : -1
				} else
					for (let d = 2; d <= look && w.length && q.s + d <= p.length; d += 2)
						if (hit(at(d))) {
							room = d - 2
							break
						}
				// The one in front on its lane, if it has fallen behind its time: no closer than the lane's gap.
				// (Its own stopping distance counted in: one on its time, ahead, is never closer than the gap, by construction.)
				const ahead = now[k - 1]
				if (ahead?.s !== undefined && (ahead.c.lag ?? 0) > (c.lag ?? 0)) {
					const gap = ahead.s - q.s - (2 * a + GAP_M)
					// (Closer than that, with the one in front backing off, it backs off too.)
					room = gap < 0 && ahead.c.rate < 0 ? -1 : Math.min(room, gap + (ahead.v * Math.max(0, ahead.c.rate)) ** 2 / (2 * BRAKE_MS2))
				}
			}
			// The speed that stops it in the room it has, as its share of its pace's.
			const want = room === Infinity ? ((c.lag ?? 0) > 0 ? CATCH_UP : 1) : room < 0 ? -BACK : Math.min(CATCH_UP, Math.sqrt(2 * BRAKE_MS2 * Math.max(0, room - 0.5)) / Math.max(q.v, 0.5))
			const step = (GAIN_MS2 / Math.max(q.v, 0.5)) * dt
			c.rate = want < c.rate ? Math.max(want, c.rate - 3 * step) : Math.min(want, c.rate + step)
			// (Its lag is in its lane's time, which on a public road runs at the traffic clock's rate.)
			c.lag = Math.max(0, (c.lag ?? 0) + (1 - c.rate) * dt * laneRate(traffic, lane))
			if (!c.lag && c.rate > 1) c.rate = 1
			if (c.lag > 0 || c.rate < 1) late = held = true
		})
		if (late) traffic.late.add(i)
		else traffic.late.delete(i)
	}
	return held
}

/**
 * Where BMTC's buses stop to take people on, as ground metres: the bus station by Terminal 1 (13.1992, 77.7083) and
 * Terminal 2's bus platform (13.1986, 77.7136), as live-buses-handoff.md has them. A real bus standing within
 * BUS_STOP_M of one has its doors open (public/models.js).
 */
export const BUS_STOPS = [toXY(13.1992, 77.7083), toXY(13.1986, 77.7136)]
export const BUS_STOP_M = 90

/** A real bus fades in and out over this long (s), and turns round where it stands over this long (s, as src/buses.mjs TURN_S). */
const BUS_FADE_S = 3
const TURN_S = 4

/**
 * Where real bus `b` (src/buses.mjs: { line: [[t, x, y]], hdg, until }) is at time `t` (s, its own clock, which the
 * page draws behind now by the delay the server gives): { x, y, hdg (compass degrees), fade (0 to 1), s (m come along
 * its line), v (m/s) }, or undefined
 * before its line starts or once it has faded out. Between two points of its line it goes at an even speed; past the
 * last it stands there. It is steered by its front wheels along its line, as the made-up vehicles are (steered).
 */
export function busAt(b, t) {
	const L = b.line
	if (!L?.length || t < L[0][0]) return undefined
	const fade = Math.min(1, (t - L[0][0]) / BUS_FADE_S, (b.until - t) / BUS_FADE_S)
	if (fade <= 0) return undefined
	let i = 0
	while (i < L.length - 1 && L[i + 1][0] <= t) i++
	const q = L[i + 1]
	const k = q ? (t - L[i][0]) / (q[0] - L[i][0] || 1) : 0
	const x = q ? L[i][1] + (q[1] - L[i][1]) * k : L[i][1]
	const y = q ? L[i][2] + (q[2] - L[i][2]) * k : L[i][2]
	// The way it faces, as a made-up vehicle's (steered): moving, from its line a wheelbase and a half behind its middle
	// to its line at its front axle, half a wheelbase on; standing, the way it came, turning over the last TURN_S
	// of a stand towards where it goes next. (Looking no farther on than where it next stands, beyond which it may turn
	// back, and when moving no farther back than where it last stood.)
	const wb = SIZE.bus[0]
	const standing = !q || (q[1] === L[i][1] && q[2] === L[i][2])
	/** The point up to `d` m on along its line from where it is, and how far on that is (m). */
	const on = (d) => {
		let p = [x, y]
		let went = 0
		for (let j = i + 1; j < L.length; j++) {
			const len = Math.hypot(L[j][1] - p[0], L[j][2] - p[1])
			if (went + len >= d && len > 0) return [[p[0] + ((L[j][1] - p[0]) * (d - went)) / len, p[1] + ((L[j][2] - p[1]) * (d - went)) / len], d]
			went += len
			p = [L[j][1], L[j][2]]
			if (j === L.length - 1 || (L[j + 1][1] === p[0] && L[j + 1][2] === p[1])) break
		}
		return [p, went]
	}
	/** The point up to `d` m back along its line from where it is, no farther than where it last stood. */
	const back = (d) => {
		let p = [x, y]
		let went = 0
		for (let j = i; j >= 0; j--) {
			const len = Math.hypot(L[j][1] - p[0], L[j][2] - p[1])
			if (j < i && len === 0) break
			if (went + len >= d && len > 0) return [p[0] + ((L[j][1] - p[0]) * (d - went)) / len, p[1] + ((L[j][2] - p[1]) * (d - went)) / len]
			went += len
			p = [L[j][1], L[j][2]]
		}
		return p
	}
	/** The way it came (compass degrees): from the last point of its line 1 m or more behind it. */
	const behind = () => {
		for (let j = i; j >= 0; j--) if (Math.hypot(L[j][1] - x, L[j][2] - y) >= 1) return way([L[j][1], L[j][2]], [x, y])
	}
	/** The way from `a` to `b` (compass degrees), if they are apart. */
	const way = (a, b) => (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.5 ? (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI : undefined)
	let hdg
	if (!standing) {
		// (Stopping, its front has less and less line before the stand, and it looks less far back to match, down to
		// 1 m: it straightens along the last of its line as it stops, and stands as `behind` has it.)
		const [front, reach] = on(wb / 2)
		hdg = way(back(Math.max(1, 3 * reach)), front)
	}
	if (hdg === undefined) {
		const was = behind()
		const next = q ? way([x, y], on(AHEAD_M)[0]) : undefined
		// (It turns where it stands only to turn round, back the way it came: a bus waiting, then going on round a corner,
		// faces the way it came till it moves.)
		const turn = was !== undefined && next !== undefined ? ((((next - was) % 360) + 540) % 360) - 180 : 0
		const k = q && Math.abs(turn) > 90 ? Math.max(0, Math.min(1, (t - (q[0] - TURN_S)) / TURN_S)) : 0
		hdg = was === undefined ? next : next === undefined ? was : was + turn * k
	}
	// How far it has come along its line (m), for its wheels, and its speed on this stretch (m/s; 0 standing).
	let along = 0
	for (let j = 1; j <= i; j++) along += Math.hypot(L[j][1] - L[j - 1][1], L[j][2] - L[j - 1][2])
	along += Math.hypot(x - L[i][1], y - L[i][2])
	const v = q ? Math.hypot(q[1] - L[i][1], q[2] - L[i][2]) / (q[0] - L[i][0] || 1) : 0
	return { x, y, hdg: hdg ?? b.hdg, fade, s: along, v }
}

/** How far ahead (s) a real bus's way is looked along, for the cars to give way to it. */
const BUS_WAY_S = 4

/**
 * A real bus as a way the made-up traffic gives way to (giveWay's `ways`), as an aircraft on the ground is: its
 * rectangle now and each second of its line over the next BUS_WAY_S, each saying how many seconds ahead it is (`t`).
 */
export function busWay(b, t) {
	const rects = []
	for (let s = 0; s <= BUS_WAY_S; s++) {
		const q = busAt(b, t + s)
		if (!q) continue
		const h = (q.hdg * Math.PI) / 180
		const f = [Math.sin(h), Math.cos(h)]
		rects.push({ o: [q.x, q.y], f, r: [f[1], -f[0]], a: SIZE.bus[0], b: SIZE.bus[1], t: s })
	}
	if (!rects.length) return undefined
	const box = [Infinity, Infinity, -Infinity, -Infinity]
	for (const r of rects) {
		const e = r.a + r.b
		box[0] = Math.min(box[0], r.o[0] - e)
		box[1] = Math.min(box[1], r.o[1] - e)
		box[2] = Math.max(box[2], r.o[0] + e)
		box[3] = Math.max(box[3], r.o[1] + e)
	}
	return { id: b.id, box, rects }
}
