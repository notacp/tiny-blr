// The parked cars and painted bays in the car parks, laid out once when the page starts (map metres: x east, y north).
// Every bay opens onto an aisle: first rows along the map's own roads through and round each car park, then, where the
// map has no road, rows along made-up aisles that reach one. No bay is painted over a road, over the ground a moving
// vehicle sweeps (traffic.js, the same lanes it drives), over a building, a railway or another bay, and every parked
// car stands in a bay. The road traffic is not changed: the parking keeps out of its way (docs/MODELS.md §5).
// Kept apart with a grid of oriented rectangles, so a layout costs some milliseconds, once.
import { laneLine, rectAt, SIZE, MIN_ROAD_M } from './traffic.js'
import { pace } from './pace.js'
import { ROAD_WIDTH } from './shared/layout.js'
import { field } from './shared/laws.js'

/** A bay: how wide along its row and how deep (m). A car (4.4 by 1.8 m) stands in its middle. */
export const BAY = { width: 2.6, depth: 5 }
/** A made-up aisle's width (m), where the map draws no road between two facing rows. */
const AISLE_M = 6.5
/** Clear ground (m) kept between a bay and a road's paint, and between a bay and a moving vehicle's side (traffic.js keeps its vehicles this far apart too). */
const KERB_M = 0.4
const SWEPT_M = 0.2
/** Clear ground (m) kept between a bay and a building. */
const WALL_M = 1
/** How much farther from a road (m) a row may stand, in steps of OFFSET_STEP_M, where a lane swings wide of its paint. */
const OFFSET_MAX_M = 2.5
const OFFSET_STEP_M = 0.25
/** A row takes the nearest offset that keeps at least this share of the most bays any offset would. */
const NEAREST_SHARE = 0.85
/** Fewer bays in a row than this are left out: lone stripes at bends and in slivers. */
const MIN_RUN = 3
/** A made-up aisle may cross this many bay widths of a road's row strip, or of ground off the car park, to reach the road. */
const ENTRY_STEPS = 5
/** Car parks smaller than this (m²) are left empty. */
const MIN_AREA_M2 = 300
/** Roads this far (m) from a car park's bounds are not looked at. */
const NEAR_M = 30
/** Road classes no row faces: through roads, where nobody parks across the kerb. */
const THROUGH = new Set(['motorway', 'trunk', 'primary'])
/** Every vehicle kind a lane could carry is kept clear of; the city bus is the biggest on public roads. */
const LANE_SIZE = SIZE.bus
/** Grid cell (m) for the rectangles. */
const CELL_M = 8

export const CAR_COLOURS = ['#f2f2f0', '#f2f2f0', '#d9dbde', '#a9aeb4', '#5d636b', '#2c3036', '#2c3036', '#8c1d1d', '#1d3d73', '#c9b48a', '#7a2f2f', '#3a5f3a']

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

const inside = (poly, x, y) => {
	let hit = false
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i]
		const [xj, yj] = poly[j]
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
	}
	return hit
}
const area = (poly) => Math.abs(poly.reduce((s, p, i) => s + p[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * p[1], 0)) / 2

/** A rectangle: middle (x, y), its length's direction (c, s), half length l and half width w (m), and what it is. */
const rect = (x, y, c, s, l, w, kind) => ({ x, y, c, s, l, w, kind })
/** The rectangle laws.js cornersOf's four corners make. */
function fromCorners(q, kind) {
	const [a, b, , d] = q
	const fx = a[0] - d[0], fy = a[1] - d[1]
	const l = Math.hypot(fx, fy) || 1e-6
	return rect((q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2, fx / l, fy / l, l / 2, Math.hypot(a[0] - b[0], a[1] - b[1]) / 2, kind)
}
const corners = (r) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [r.x + r.c * r.l * i - r.s * r.w * j, r.y + r.s * r.l * i + r.c * r.w * j])
/** Whether two rectangles overlap by more than TOUCH_M (separating axes): bays side by side and back to back only touch. */
const TOUCH_M = 0.01
function overlap(a, b) {
	const dx = a.x - b.x, dy = a.y - b.y
	const c = Math.abs(a.c * b.c + a.s * b.s), s = Math.abs(a.s * b.c - a.c * b.s)
	return Math.abs(dx * a.c + dy * a.s) < a.l + b.l * c + b.w * s - TOUCH_M && Math.abs(dx * a.s - dy * a.c) < a.w + b.l * s + b.w * c - TOUCH_M &&
		Math.abs(dx * b.c + dy * b.s) < b.l + a.l * c + a.w * s - TOUCH_M && Math.abs(dx * b.s - dy * b.c) < b.w + a.l * s + a.w * c - TOUCH_M
}

/** Rectangles in a grid of CELL_M squares: `add` one, `hits(r, kinds)` the first of those kinds it overlaps. */
function grid() {
	const cells = new Map()
	const keys = (r) => {
		const ex = Math.abs(r.c) * r.l + Math.abs(r.s) * r.w, ey = Math.abs(r.s) * r.l + Math.abs(r.c) * r.w
		const out = []
		for (let i = Math.floor((r.x - ex) / CELL_M); i <= Math.floor((r.x + ex) / CELL_M); i++)
			for (let j = Math.floor((r.y - ey) / CELL_M); j <= Math.floor((r.y + ey) / CELL_M); j++) out.push(i * 100_000 + j)
		return out
	}
	return {
		add(r) {
			for (const k of keys(r)) (cells.get(k) ?? cells.set(k, []).get(k)).push(r)
		},
		hits(r, kinds) {
			for (const k of keys(r)) for (const q of cells.get(k) ?? []) if (kinds.has(q.kind) && overlap(q, r)) return q
		},
	}
}

/** `line`'s straight pieces as rectangles `half` m either side, with a square at each bend so a corner is covered too. */
function strip(line, half, kind, add) {
	for (let i = 1; i < line.length; i++) {
		const [x, y] = line[i - 1]
		const dx = line[i][0] - x, dy = line[i][1] - y, d = Math.hypot(dx, dy)
		if (d < 0.01) continue
		const c = dx / d, s = dy / d
		add(rect(x + dx / 2, y + dy / 2, c, s, d / 2, half, kind))
		add(rect(line[i][0], line[i][1], c, s, half, half, kind))
		if (i === 1) add(rect(x, y, c, s, half, half, kind))
	}
}

const ROAD = new Set(['road'])
const SOLID = new Set(['road', 'hard', 'bay', 'aisle'])
const NOT_ROAD = new Set(['hard', 'bay', 'aisle'])
const ZONE = new Set(['zone'])
const CLEAR_OF_ROWS = new Set([...SOLID, 'zone'])

/**
 * The car parks' bays and the cars in them, from the map (`airport`: parking, roads, buildings, rail, service).
 * Returns the cars, [{ x, y, angle (radians, its length's direction), colour }], with `bays`, the painted lines
 * ([x1, y1, x2, y2], m), `rows`, each row's back edge { a, b: [x, y], bays }, and `lots`, per car park { osm, name,
 * area (m²), bays, cars, aisle (bays on the map's roads) }. Worked out once per map.
 */
export function carsFor(airport) {
	if (!cache.has(airport)) cache.set(airport, layout(airport))
	return cache.get(airport)
}
/** One layout per map: the 3D layer draws it, the night's lights stand along its rows (lights.js). */
const cache = new WeakMap()

function layout(airport) {
	const lots = (airport.parking ?? []).map((lot, n) => ({ lot, n }))
		.filter(({ lot }) => lot.use !== 'ground-service' && area(lot.poly) >= MIN_AREA_M2)
		.map((it) => {
			const xs = it.lot.poly.map((p) => p[0]), ys = it.lot.poly.map((p) => p[1])
			return { ...it, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], bays: [], aisle: 0 }
		})
	const near = (pts, m = NEAR_M) => lots.some(({ box }) => pts.some(([x, y]) => x > box[0] - m && x < box[2] + m && y > box[1] - m && y < box[3] + m))
	const g = grid()
	const add = (r) => g.add(r)
	const walls = field({ buildings: airport.buildings ?? [] })
	const roads = (airport.roads ?? []).filter((r) => r.line.length > 1 && near(r.line, NEAR_M + 200))
	// What no bay may cover: each road's paint, and the ground each of its lanes' biggest vehicle sweeps, both ways,
	// rectangle by rectangle as traffic.js draws it (a lane's corners swing wider than its paint).
	for (const road of roads) {
		strip(road.line, (ROAD_WIDTH[road.cls] ?? 6) / 2 + KERB_M, 'road', add)
		for (const way of [1, -1]) {
			const p = pace(laneLine(road, way), { cruise: 5, step: 1, stops: false })
			// A lane this short carries no traffic (traffic.js): an aisle, kept clear by its paint alone.
			if (p.length < MIN_ROAD_M) continue
			for (let s = 0; s <= p.length; s += p.step) add(fromCorners(rectAt(p, s, [LANE_SIZE[0] + p.step, LANE_SIZE[1] + SWEPT_M]), 'road'))
		}
	}
	for (const r of airport.service?.roads ?? []) if (near([r.a, r.b])) strip([r.a, r.b], 4, 'road', add)
	for (const line of airport.rail ?? []) if (near(line)) strip(line, 3, 'hard', add)
	// The ground-service yard's edge: its own layout (shared/layout.js) is kept, no bay reaches into it.
	for (const lot of airport.parking ?? []) if (lot.use === 'ground-service') strip(lot.poly, 1, 'hard', add)

	const boxes = new Map(lots.map((l) => [l.lot.poly, l.box]))
	const insideLot = (poly, r) => {
		const [x0, y0, x1, y1] = boxes.get(poly)
		return r.x > x0 && r.x < x1 && r.y > y0 && r.y < y1 && inside(poly, r.x, r.y) && corners(r).every(([x, y]) => inside(poly, x, y))
	}
	const clearOfWalls = (r) => !walls.building([corners({ ...r, l: r.l + WALL_M, w: r.w + WALL_M })])
	/** A bay `along` m down a row from (x, y), the row running (c, s), the bay opening onto the aisle on its `side`'s far side `o` m out. */
	const bayAt = (x, y, c, s, along, side, o) => {
		// The bay's depth runs from the aisle (n) into the bay.
		const nx = -s * side, ny = c * side
		const mx = x + c * along + nx * (o + BAY.depth / 2), my = y + s * along + ny * (o + BAY.depth / 2)
		return { box: rect(mx, my, nx, ny, BAY.depth / 2, BAY.width / 2, 'bay'), into: [nx, ny] }
	}
	/** The bays of a row that fit: candidates in order, those that fit kept in runs of MIN_RUN or more. */
	const fit = (poly, candidates, kinds) => {
		const runs = [[]]
		for (const b of candidates) {
			if (insideLot(poly, b.box) && !g.hits(b.box, kinds) && clearOfWalls(b.box)) runs.at(-1).push(b)
			else if (runs.at(-1).length) runs.push([])
		}
		return runs.filter((run) => run.length >= MIN_RUN)
	}
	const commit = (lot, runs, aisle) => {
		for (const run of runs) {
			for (const b of run) add(b.box)
			lot.bays.push(run)
			if (aisle) lot.aisle += run.length
		}
	}

	// The map's roads a row may face (not through roads), piece by piece, and a strip each side kept for those rows.
	const pieces = []
	for (const road of roads) {
		if (THROUGH.has(road.cls)) continue
		for (let i = 1; i < road.line.length; i++) {
			const a = road.line[i - 1], b = road.line[i]
			const d = Math.hypot(b[0] - a[0], b[1] - a[1])
			if (d < 0.5) continue
			const half = (ROAD_WIDTH[road.cls] ?? 6) / 2 + KERB_M
			const c = (b[0] - a[0]) / d, s = (b[1] - a[1]) / d
			const out = half + BAY.depth / 2
			for (const side of [1, -1]) add(rect((a[0] + b[0]) / 2 - s * side * out, (a[1] + b[1]) / 2 + c * side * out, c, s, d / 2, BAY.depth / 2, 'zone'))
			if (d >= MIN_RUN * BAY.width) pieces.push({ a, b, d, half })
		}
	}
	pieces.sort((p, q) => q.d - p.d || p.a[0] - q.a[0] || p.a[1] - q.a[1])

	// 1. Made-up aisles, in the ground the roads' own rows do not reach: lines across each car park along its main
	//    road (else its longest side), two rows and an aisle apart. An aisle is kept where it is clear (no building,
	//    bay or railway) and joins a road, across at most ENTRY_STEPS of a road's row strip (an entrance, left free of
	//    bays); in a car park the map gives no road near at all it may open at the car park's edge instead.
	const spacing = 2 * BAY.depth + AISLE_M
	for (const lot of lots) {
		const poly = lot.lot.poly
		const [x0, y0, x1, y1] = lot.box
		const mine = pieces.filter(({ a, b }) => [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]].some(([x, y]) => inside(poly, x, y)))
		let u, origin
		if (mine.length) {
			const { a, b, d } = mine[0]
			u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
			origin = a
		} else {
			let most = 0
			for (let i = 0; i < poly.length; i++) {
				const a = poly[i], b = poly[(i + 1) % poly.length], l = Math.hypot(b[0] - a[0], b[1] - a[1])
				if (l > most) [most, u, origin] = [l, [(b[0] - a[0]) / l, (b[1] - a[1]) / l], a]
			}
			// The first aisle a row's depth in from that side.
			const inward = inside(poly, origin[0] + (u[0] / 2) * most - u[1], origin[1] + (u[1] / 2) * most + u[0]) ? 1 : -1
			origin = [origin[0] - u[1] * inward * (BAY.depth + AISLE_M / 2), origin[1] + u[0] * inward * (BAY.depth + AISLE_M / 2)]
		}
		// No road of its own: it is reached by a way the map does not draw, so an aisle may open at its edge.
		const roadless = !mine.length
		const v = [-u[1], u[0]]
		const span = (p) => [(p[0] - origin[0]) * u[0] + (p[1] - origin[1]) * u[1], (p[0] - origin[0]) * v[0] + (p[1] - origin[1]) * v[1]]
		const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(span)
		const [t0, t1] = [Math.min(...box.map((p) => p[0])) - ENTRY_STEPS * BAY.width, Math.max(...box.map((p) => p[0])) + ENTRY_STEPS * BAY.width]
		const [w0, w1] = [Math.min(...box.map((p) => p[1])), Math.max(...box.map((p) => p[1]))]
		for (let k = Math.ceil((w0 - BAY.depth) / spacing); k * spacing <= w1 + BAY.depth; k++) {
			const w = k * spacing
			const ox = origin[0] + v[0] * w, oy = origin[1] + v[1] * w
			// Each step of the aisle: on a road, blocked, crossing a road's row strip or off the car park (a gap an
			// entrance may cross), or open.
			const steps = []
			for (let t = t0 + BAY.width / 2; t < t1; t += BAY.width) {
				const r = rect(ox + u[0] * t, oy + u[1] * t, u[0], u[1], BAY.width / 2, AISLE_M / 2, 'aisle')
				const onLot = inside(poly, r.x, r.y)
				const state = g.hits(r, ROAD) ? 'road' : g.hits(r, NOT_ROAD) || !clearOfWalls({ ...r, l: r.l - WALL_M / 2, w: r.w - WALL_M }) ? 'blocked' : !onLot || g.hits(r, ZONE) ? 'gap' : 'open'
				steps.push({ t, r, state, onLot })
			}
			/** The steps from the end of a run at `i` outward (`dir`) to a road, if there is one within ENTRY_STEPS. */
			const entrance = (i, dir) => {
				const way = []
				for (let k = 1; k <= ENTRY_STEPS; k++) {
					const st = steps[i + dir * k]
					if (!st || st.state === 'blocked') return
					if (st.state === 'road') return way
					way.push(st)
				}
			}
			for (let i = 0; i < steps.length; ) {
				if (steps[i].state !== 'open') {
					i++
					continue
				}
				let j = i
				while (j < steps.length && steps[j].state === 'open') j++
				const run = steps.slice(i, j)
				const ways = [entrance(i, -1), entrance(j - 1, 1)].filter(Boolean)
				const edge = roadless && (!steps[i - 1]?.onLot || !steps[j]?.onLot)
				if (ways.length || edge) {
					let used = 0
					for (const side of [1, -1]) {
						const runs = fit(poly, run.map((st) => bayAt(ox, oy, u[0], u[1], st.t, side, AISLE_M / 2)), CLEAR_OF_ROWS)
						commit(lot, runs, false)
						used += runs.length
					}
					if (used) for (const st of [...run, ...ways.flat()]) add(st.r)
				}
				i = j
			}
		}
	}

	// 2. Rows along the map's roads, both sides, longest stretches first, each as close to its road as the road's
	//    lanes allow, leaving the made-up aisles' entrances free.
	for (const { a, b, d, half } of pieces) {
		const c = (b[0] - a[0]) / d, s = (b[1] - a[1]) / d
		const n = Math.floor(d / BAY.width)
		const first = (d - n * BAY.width) / 2 + BAY.width / 2
		for (const lot of lots) {
			const [x0, y0, x1, y1] = lot.box
			if (Math.max(a[0], b[0]) < x0 - 10 || Math.min(a[0], b[0]) > x1 + 10 || Math.max(a[1], b[1]) < y0 - 10 || Math.min(a[1], b[1]) > y1 + 10) continue
			for (const side of [1, -1]) {
				// The nearest that keeps nearly all the bays any offset would: a row pushed out for one more bay at an
				// end would take the whole row facing it across the way.
				const tries = []
				for (let o = half; o <= half + OFFSET_MAX_M + 1e-9; o += OFFSET_STEP_M) {
					tries.push(fit(lot.lot.poly, Array.from({ length: n }, (_, k) => bayAt(a[0], a[1], c, s, first + k * BAY.width, side, o)), SOLID))
					// Every bay fits: no offset farther out can do better.
					if (tries.at(-1).flat().length === n) break
				}
				const most = Math.max(...tries.map((runs) => runs.flat().length))
				commit(lot, tries.find((runs) => runs.flat().length >= most * NEAREST_SHARE), true)
			}
		}
	}

	// 3. Paint and cars: a line each side of every bay, shared between neighbours; each car park filled to its own
	//    share, nose in, from a fixed seed.
	const out = []
	out.bays = []
	out.rows = []
	out.lots = []
	const painted = new Set()
	for (const lot of lots) {
		const rnd = seeded(lot.n * 104729 + 7)
		const full = 0.55 + rnd() * 0.35
		let cars = 0
		for (const run of lot.bays) {
			// The row's back edge, end to end, and the way out of the bays towards it.
			const [f, l] = [run[0].box, run.at(-1).box]
			out.rows.push({ a: [f.x + f.c * f.l, f.y + f.s * f.l], b: [l.x + l.c * l.l, l.y + l.s * l.l], bays: run.length })
			for (const { box: b } of run) {
				for (const e of [-1, 1]) {
					const sx = b.x - b.s * b.w * e, sy = b.y + b.c * b.w * e
					const key = `${Math.round(sx * 10)},${Math.round(sy * 10)}`
					if (painted.has(key)) continue
					painted.add(key)
					out.bays.push([sx - b.c * b.l, sy - b.s * b.l, sx + b.c * b.l, sy + b.s * b.l])
				}
			}
			for (const { box: b } of run) {
				if (rnd() >= full) continue
				out.push({ x: b.x, y: b.y, angle: Math.atan2(b.s, b.c) + (rnd() - 0.5) * 0.04, colour: CAR_COLOURS[Math.floor(rnd() * CAR_COLOURS.length)] })
				cars++
			}
		}
		out.lots.push({ osm: lot.lot.osm, name: lot.lot.name, area: Math.round(area(lot.lot.poly)), bays: lot.bays.flat().length, cars, aisle: lot.aisle })
	}
	return out
}
