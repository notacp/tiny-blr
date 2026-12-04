// Road traffic round the airport: cars, cabs and buses driving along the map's roads, on the left as in India. There
// is no live feed of road traffic, so it is made up, from fixed seeds: each vehicle runs along one lane of one road
// at its own speed, its place a function of the time alone, so the traffic needs no state and every viewer sees the
// same. How many are out follows the hour (Bengaluru's airport traffic peaks early morning and evening).
// Ground metres: x east, y north. Shared by the 3D layer (models.js), which draws them.
import { pace, reached, along, facing } from './pace.js'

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
/** Over a road's first and last metres a vehicle fades in and out (m), so that it does not jump from one end to the other. */
const FADE_M = 20
/** A vehicle points at the road this far ahead of it (m). */
const AHEAD_M = 6
/** Share of vehicles out at each hour (IST, 0 to 23): night lows, the 5-8 am departures rush and the evening peak. */
const BY_HOUR = [0.35, 0.3, 0.3, 0.35, 0.55, 0.8, 0.95, 1, 0.9, 0.8, 0.75, 0.7, 0.7, 0.7, 0.7, 0.75, 0.85, 0.95, 1, 0.95, 0.85, 0.7, 0.55, 0.45]
/** Operations cars on the airside service roads: how many, their speed (m/s), and how far each goes before it turns back (m). */
const OPS = { count: 3, speed: 7, reach: 900, least: 250 }
/** What a vehicle is, with its share: car, airport cab, bus. */
export const KINDS = [
	{ kind: 'car', share: 0.72 },
	{ kind: 'cab', share: 0.22 },
	{ kind: 'bus', share: 0.06 },
]

/** On a road that touches an apron only the airport's own vehicles drive: operations cars, baggage tractors, apron buses, fuel dispensers. */
const AIRSIDE = [
	{ kind: 'ops', share: 0.4 },
	{ kind: 'tractor', share: 0.35 },
	{ kind: 'apronbus', share: 0.1 },
	{ kind: 'fuel', share: 0.15 },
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
		const half = (WIDTH[road.cls] ?? 6) / 4
		const airside = road.line.some(onApron)
		for (const way of [1, -1]) {
			// The road's line, driven one way, moved half a carriageway to the driver's left.
			const pts = way > 0 ? road.line : [...road.line].reverse()
			const line = pts.map((p, i) => {
				const a = pts[Math.max(0, i - 1)]
				const b = pts[Math.min(pts.length - 1, i + 1)]
				const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
				return [p[0] - ((b[1] - a[1]) / l) * half, p[1] + ((b[0] - a[0]) / l) * half]
			})
			// Passing through at both ends: the road goes on beyond the part of it the map has.
			const kept = pace(line, { cruise: spec.speed, step: 4, stops: false })
			const length = kept.length
			if (length < MIN_ROAD_M) continue
			const lane = lanes.push({ line, length, speed: spec.speed, pace: kept }) - 1
			const rnd = seeded(n * 7919 + (way > 0 ? 1 : 2))
			const count = Math.max(1, Math.round((length / 1000) * spec.perKm))
			for (let k = 0; k < count; k++) {
				const pick = rnd()
				let acc = 0
				const kind = (airside ? AIRSIDE : KINDS).find((c) => (acc += c.share) >= pick)?.kind ?? (airside ? 'ops' : 'car')
				vehicles.push({ lane, s0: rnd() * length, v: spec.speed * (kind === 'bus' || kind === 'apronbus' ? 0.8 : 0.85 + rnd() * 0.3), kind, rank: rnd(), colour: rnd() })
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
			vehicles.push({ lane, s0: rnd() * 2 * length, v: OPS.speed, kind: 'ops', rank: 0, colour: 0 })
			made++
		}
	}
	return { lanes, vehicles }
}

/** The share of vehicles out at time `ms` (Unix ms), by the hour in India (UTC+5:30), eased between hours. */
export function outShare(ms) {
	const h = ((ms / 3_600_000 + 5.5) % 24 + 24) % 24
	const i = Math.floor(h)
	return BY_HOUR[i] + (BY_HOUR[(i + 1) % 24] - BY_HOUR[i]) * (h - i)
}

/**
 * Where vehicle `c` is at time `t` (seconds): { x, y, hdg (compass degrees), fade (0 to 1, fainter near a lane's
 * ends) }, or undefined when it is not out at this hour (`share`, from outShare). A function of the time alone: the
 * lane's pace is run through again and again, faster or slower by the vehicle's own speed against the road's.
 */
export function vehicleAt(traffic, c, t, share) {
	if (c.rank > share) return undefined
	const lane = traffic.lanes[c.lane]
	const p = lane.pace
	const s = reached(p, ((((c.s0 + c.v * t) / lane.speed) % p.total) + p.total) % p.total)
	const [x, y] = along(p, s)
	const f = facing(p, s, AHEAD_M)
	return { x, y, hdg: (Math.atan2(f[0], f[1]) * 180) / Math.PI, fade: lane.whole ? 1 : Math.min(1, s / FADE_M, (lane.length - s) / FADE_M) }
}
