// Road traffic round the airport: cars, cabs and buses driving along the map's roads, on the left as in India. There
// is no live feed of road traffic, so it is made up, from fixed seeds: each vehicle runs along one lane of one road
// at its own speed, its place a function of the time alone, so the traffic needs no state and every viewer sees the
// same. How many are out follows the hour (Bengaluru's airport traffic peaks early morning and evening).
// Ground metres: x east, y north. Shared by the 3D layer (models.js), which draws them.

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
/** Road widths (m), as basemap.js paints them; each direction drives a quarter-width left of the middle. */
const WIDTH = { motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 9, unclassified: 7, residential: 6, service: 5 }
/** Roads shorter than this (m) carry no traffic: stubs and car park aisles. */
const MIN_ROAD_M = 120
/** Near a road's ends a vehicle shrinks away (m), so that it does not jump from one end to the other. */
const FADE_M = 18
/** Share of vehicles out at each hour (IST, 0 to 23): night lows, the 5-8 am departures rush and the evening peak. */
const BY_HOUR = [0.35, 0.3, 0.3, 0.35, 0.55, 0.8, 0.95, 1, 0.9, 0.8, 0.75, 0.7, 0.7, 0.7, 0.7, 0.75, 0.85, 0.95, 1, 0.95, 0.85, 0.7, 0.55, 0.45]
/** What a vehicle is, with its share: car, airport cab, bus. */
export const KINDS = [
	{ kind: 'car', share: 0.72 },
	{ kind: 'cab', share: 0.22 },
	{ kind: 'bus', share: 0.06 },
]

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
 * polyline with its cumulative lengths, and vehicles: { lane, s0: start along it (m), v: speed (m/s), kind, rank: 0..1
 * (a vehicle is out when rank is below the hour's share) }.
 */
export function trafficFor(airport, near = () => true) {
	const lanes = []
	const vehicles = []
	airport.roads.forEach((road, n) => {
		const spec = ROADS[road.cls]
		if (!spec || road.line.length < 2) return
		const mid = road.line[road.line.length >> 1]
		if (!near(mid[0], mid[1])) return
		const half = (WIDTH[road.cls] ?? 6) / 4
		for (const way of [1, -1]) {
			// The road's line, driven one way, moved half a carriageway to the driver's left.
			const pts = way > 0 ? road.line : [...road.line].reverse()
			const line = pts.map((p, i) => {
				const a = pts[Math.max(0, i - 1)]
				const b = pts[Math.min(pts.length - 1, i + 1)]
				const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
				return [p[0] - ((b[1] - a[1]) / l) * half, p[1] + ((b[0] - a[0]) / l) * half]
			})
			const at = [0]
			for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
			const length = at.at(-1)
			if (length < MIN_ROAD_M) continue
			const lane = lanes.push({ line, at, length }) - 1
			const rnd = seeded(n * 7919 + (way > 0 ? 1 : 2))
			const count = Math.max(1, Math.round((length / 1000) * spec.perKm))
			for (let k = 0; k < count; k++) {
				const pick = rnd()
				let acc = 0
				const kind = KINDS.find((c) => (acc += c.share) >= pick)?.kind ?? 'car'
				vehicles.push({ lane, s0: rnd() * length, v: spec.speed * (kind === 'bus' ? 0.8 : 0.85 + rnd() * 0.3), kind, rank: rnd(), colour: rnd() })
			}
		}
	})
	return { lanes, vehicles }
}

/** The share of vehicles out at time `ms` (Unix ms), by the hour in India (UTC+5:30), eased between hours. */
export function outShare(ms) {
	const h = ((ms / 3_600_000 + 5.5) % 24 + 24) % 24
	const i = Math.floor(h)
	return BY_HOUR[i] + (BY_HOUR[(i + 1) % 24] - BY_HOUR[i]) * (h - i)
}

/**
 * Where vehicle `c` is at time `t` (seconds): { x, y, hdg (compass degrees), scale (0 to 1, smaller near a lane's
 * ends) }, or undefined when it is not out at this hour (`share`, from outShare).
 */
export function vehicleAt(traffic, c, t, share) {
	if (c.rank > share) return undefined
	const lane = traffic.lanes[c.lane]
	const s = (((c.s0 + c.v * t) % lane.length) + lane.length) % lane.length
	// The segment holding s: a binary search over the lane's cumulative lengths.
	let lo = 0
	let hi = lane.at.length - 1
	while (hi - lo > 1) {
		const m = (lo + hi) >> 1
		if (lane.at[m] <= s) lo = m
		else hi = m
	}
	const [a, b] = [lane.line[lo], lane.line[hi]]
	const k = (s - lane.at[lo]) / (lane.at[hi] - lane.at[lo] || 1)
	const scale = Math.min(1, s / FADE_M, (lane.length - s) / FADE_M)
	return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, hdg: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI, scale }
}
