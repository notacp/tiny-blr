// Where the small things stand that the map's data does not place: trees along the roads and in the green spaces,
// and lamp posts along the main roads. Laid out at random but from fixed seeds, so they stay put and every bake
// matches. Shared by the 3D layer (models.js, which draws them) and the base map (basemap.js, which paints their
// shadows). Ground metres throughout: x east, y north.
import { ROAD_WIDTH } from './shared/layout.js'
import { T2 } from './shared/landmarks.js'
import { TREE_KINDS } from './aircraft3d.js'
import { insideOf } from './polygon.js'
/** Terminal 2's garden: more palms and rain trees. */
const GARDEN_KINDS = [
	{ kind: 'palm', share: 0.45 },
	{ kind: 'rain', share: 0.3 },
	{ kind: 'gulmohar', share: 0.25 },
]

/** Trees stand this far from a road's edge (m), every so often along it (m, at random between). */
const TREE_OFF_M = 4
const TREE_EVERY_M = [9, 18]
/** In green spaces, one tree to this much ground (m²), and in woods. */
const TREE_GREEN_M2 = 900
const TREE_WOOD_M2 = 140
/** Terminal 2's garden: trees this far apart (m), in rows this far out from its landside front (m). */
const GARDEN_EVERY_M = 7
const GARDEN_ROWS_M = [9, 17]
/** Lamp posts along the main roads: this far apart (m), this far out from the edge (m). */
const LAMP_EVERY_M = 38
const LAMP_OFF_M = 1.5
/** Roads that get lamp posts, and how wide each class is (m), as basemap.js draws them. */
const LIT = new Set(['motorway', 'trunk', 'primary', 'secondary'])
export { ROAD_WIDTH }
/** With mapped trees (tools/ground/trees.py): a placed tree is kept if no mapped one is within this (m, to a cell either way). */
const MAPPED_NEAR_M = 10
/** ...at most this many trees in all (the 3D layer's budget, docs/SMOOTHNESS.md §3.4), and none taller than this (m). */
const TREES_MAX = 24500
const TREE_MAX_M = 22
/** How far round the airfield (m) trees and lamps are placed; further out the map is only seen from afar. */
const REACH_M = 1500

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
const boxOf = (pts) => pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity])
/** Airside ground is marked on a grid of this cell size (m): a runway's strip each side (m), a taxiway's clear way (m). */
const CELL_M = 20
const RUNWAY_STRIP_M = 140
const TAXIWAY_CLEAR_M = 25
/** Kept clear of trees beyond each runway end (m): the approach area. */
const APPROACH_CLEAR_M = 900

/**
 * A test for ground that is taken: airside (aprons, runway strips, taxiways' clear ways, on a coarse grid), under a
 * building, in a car park or water. The airfield's outline is not used: at BLR it takes in the landside too.
 */
function blockedBy(airport) {
	const cells = new Set()
	const cell = (x, y) => Math.floor(x / CELL_M) * 100_000 + Math.floor(y / CELL_M)
	const along = (line, reach) => {
		for (let i = 1; i < line.length; i++) {
			const [a, c] = [line[i - 1], line[i]]
			const len = Math.hypot(c[0] - a[0], c[1] - a[1])
			for (let t = 0; t <= len; t += CELL_M / 2)
				for (let dx = -reach; dx <= reach; dx += CELL_M / 2)
					for (let dy = -reach; dy <= reach; dy += CELL_M / 2) if (dx * dx + dy * dy <= reach * reach) cells.add(cell(a[0] + ((c[0] - a[0]) * t) / (len || 1) + dx, a[1] + ((c[1] - a[1]) * t) / (len || 1) + dy))
		}
	}
	for (const r of airport.runways) {
		// The strip, and the approach areas kept clear beyond each end.
		const [a, c] = [r.line[0], r.line.at(-1)]
		const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
		const d = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
		along([[a[0] - d[0] * APPROACH_CLEAR_M, a[1] - d[1] * APPROACH_CLEAR_M], ...r.line, [c[0] + d[0] * APPROACH_CLEAR_M, c[1] + d[1] * APPROACH_CLEAR_M]], r.width / 2 + RUNWAY_STRIP_M)
	}
	for (const t of airport.taxiways) along(t.line, (t.width ?? 23) / 2 + TAXIWAY_CLEAR_M)
	for (const ap of airport.aprons) {
		const box = boxOf(ap.poly)
		const on = insideOf(ap.poly)
		for (let x = box[0]; x <= box[2]; x += CELL_M / 2) for (let y = box[1]; y <= box[3]; y += CELL_M / 2) if (on(x, y)) cells.add(cell(x, y))
	}
	const polys = [...airport.buildings.map((b) => b.poly), ...airport.parking.map((p) => p.poly), ...airport.cover.filter((c) => c.kind === 'water').map((c) => c.poly)].map((poly) => ({ box: boxOf(poly), on: insideOf(poly) }))
	// Each polygon listed in the squares of POLY_CELL_M its box, grown by PAD_MAX_M, touches: only those of the square a
	// point is in can hold it. A wider pad than that tries them all.
	const near = new Map()
	const square = (x, y) => Math.floor(x / POLY_CELL_M) * 100_000 + Math.floor(y / POLY_CELL_M)
	for (const p of polys)
		for (let i = Math.floor((p.box[0] - PAD_MAX_M) / POLY_CELL_M); i <= Math.floor((p.box[2] + PAD_MAX_M) / POLY_CELL_M); i++)
			for (let j = Math.floor((p.box[1] - PAD_MAX_M) / POLY_CELL_M); j <= Math.floor((p.box[3] + PAD_MAX_M) / POLY_CELL_M); j++) (near.get(i * 100_000 + j) ?? near.set(i * 100_000 + j, []).get(i * 100_000 + j)).push(p)
	const none = []
	return (x, y, pad = 0) => cells.has(cell(x, y)) || (pad <= PAD_MAX_M ? near.get(square(x, y)) ?? none : polys).some(({ on, box }) => x > box[0] - pad && x < box[2] + pad && y > box[1] - pad && y < box[3] + pad && on(x, y))
}
/** blockedBy's polygons are found by squares of this size (m), for pads up to this (m). */
const POLY_CELL_M = 64
const PAD_MAX_M = 3

/** Per map: what is placed from the map alone, and the trees once the mapped ones are known (by their list). */
const cache = new WeakMap()
const done = new WeakMap()
/**
 * The trees and lamp posts round `airport`: { trees: [{ x, y, h: height m, r: crown radius m, tone: 0..1 }],
 * lamps: [{ x, y, hdg: the way the arm points, degrees }] }. Worked out once per map, and the trees again when the
 * ground pictures' mapped trees (`airport.ground.trees`) come or change: the page starts before they have loaded
 * (app.js). The lamps come from the map alone, so they are the same before and after.
 */
export function propsFor(airport) {
	const mapped = airport.ground?.trees
	const was = done.get(airport)
	if (was && was.mapped === mapped) return was.out
	const { trees: placed, lamps, blocked, near, kindOf } = cache.get(airport) ?? cache.set(airport, place(airport)).get(airport)
	// Where the canopy height map has found the trees themselves (tools/ground/trees.py): outside the fence they
	// replace the scatter above; inside it the placed trees stay wherever the canopy map shows none within
	// MAPPED_NEAR_M (its picture is some years old: what was planted since is not in it). The shortest mapped trees
	// are left out beyond TREES_MAX in all.
	let trees = placed
	if (mapped?.length) {
		const fence = (airport.airfield ?? []).map(insideOf)
		const within = (x, y) => fence.some((on) => on(x, y))
		const cells = new Set(mapped.map((t) => Math.floor(t[0] / MAPPED_NEAR_M) * 100_000 + Math.floor(t[1] / MAPPED_NEAR_M)))
		const seen = (x, y) => [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => cells.has((Math.floor(x / MAPPED_NEAR_M) + a) * 100_000 + Math.floor(y / MAPPED_NEAR_M) + b)))
		trees = placed.filter((t) => within(t.x, t.y) && !seen(t.x, t.y))
		const rnd = seeded(4711)
		for (const [x, y, h, r] of mapped) {
			if (trees.length >= TREES_MAX) break
			if (!near(x, y) || blocked(x, y, 1)) continue
			const kind = kindOf(rnd, false)
			// (The canopy map also sees masts and roofs' edges as tall canopy: nothing here is drawn above TREE_MAX_M.)
			trees.push({ x, y, h: Math.min(h, TREE_MAX_M), r: Math.min(r, TREE_MAX_M * 0.45), tone: rnd(), kind })
		}
	}
	const out = { trees, lamps }
	done.set(airport, { mapped, out })
	return out
}

/** The trees and lamps placed from the map alone (no mapped trees), with the tests propsFor goes on to use. */
function place(airport) {
	const blocked = blockedBy(airport)
	const b = airport.box
	const near = (x, y) => x > b[0] - REACH_M && x < b[2] + REACH_M && y > b[1] - REACH_M && y < b[3] + REACH_M
	const trees = []
	const lamps = []
	// Each tree one of TREE_KINDS, by its share (palms more often in Terminal 2's garden); palms and eucalyptus taller.
	const kindOf = (rnd, garden) => {
		const pick = rnd()
		let acc = 0
		const kinds = garden ? GARDEN_KINDS : TREE_KINDS
		return (kinds.find((k) => (acc += k.share) >= pick) ?? kinds[0]).kind
	}
	const tree = (rnd, x, y, garden = false) => {
		const kind = kindOf(rnd, garden)
		const h = (kind === 'palm' ? 9 : kind === 'eucalyptus' ? 12 : 6) + rnd() * 5
		trees.push({ x, y, h, r: h * (TREE_KINDS.find((k) => k.kind === kind)?.crown ?? 0.35), tone: rnd(), kind })
	}
	airport.roads.forEach((road, n) => {
		const rnd = seeded(n * 7919 + 101)
		const w = ROAD_WIDTH[road.cls] ?? 6
		const line = road.line
		let toTree = TREE_EVERY_M[0] + rnd() * (TREE_EVERY_M[1] - TREE_EVERY_M[0])
		let toLamp = LAMP_EVERY_M / 2
		for (let i = 1; i < line.length; i++) {
			const [a, c] = [line[i - 1], line[i]]
			const len = Math.hypot(c[0] - a[0], c[1] - a[1])
			if (!len) continue
			const d = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
			const nrm = [-d[1], d[0]]
			for (let t = 0; t < len; ) {
				const step = Math.min(toTree, toLamp, len - t)
				t += step
				toTree -= step
				toLamp -= step
				const p = [a[0] + d[0] * t, a[1] + d[1] * t]
				// Counters are reset whether or not anything is placed, so that every step moves on.
				const treeDue = toTree <= 0
				const lampDue = toLamp <= 0
				if (treeDue) toTree = TREE_EVERY_M[0] + rnd() * (TREE_EVERY_M[1] - TREE_EVERY_M[0])
				if (lampDue) toLamp = LAMP_EVERY_M
				if (!near(p[0], p[1])) continue
				if (treeDue) {
					if (road.cls !== 'service' && !road.bridge)
						for (const side of [-1, 1]) {
							const off = w / 2 + TREE_OFF_M + rnd() * 3
							const q = [p[0] + nrm[0] * side * off, p[1] + nrm[1] * side * off]
							if (rnd() < 0.75 && !blocked(q[0], q[1], 2)) tree(rnd, q[0], q[1])
						}
				}
				if (lampDue) {
					if (LIT.has(road.cls) && !road.bridge) {
						const side = (Math.round(t / LAMP_EVERY_M) % 2) * 2 - 1
						const off = w / 2 + LAMP_OFF_M
						const q = [p[0] + nrm[0] * side * off, p[1] + nrm[1] * side * off]
						// The arm reaches back over the road.
						if (!blocked(q[0], q[1])) lamps.push({ x: q[0], y: q[1], hdg: (Math.atan2(-nrm[0] * side, -nrm[1] * side) * 180) / Math.PI })
					}
				}
			}
		}
	})
	// Terminal 2 is "the terminal in a garden": rows of trees along its landside (south-facing) front.
	for (const b of airport.buildings.filter((b) => b.name === T2)) {
		const ring = b.poly
		const rnd = seeded(2002)
		const signed = ring.reduce((sum, p, i) => sum + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0)
		for (let i = 0; i < ring.length; i++) {
			const [a, c] = [ring[i], ring[(i + 1) % ring.length]]
			const len = Math.hypot(c[0] - a[0], c[1] - a[1])
			if (len < 5) continue
			const d = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
			const out = signed > 0 ? [d[1], -d[0]] : [-d[1], d[0]]
			if (out[1] > -0.5) continue
			for (let t = 3; t < len - 3; t += GARDEN_EVERY_M)
				for (const off of GARDEN_ROWS_M) {
					const q = [a[0] + d[0] * t + out[0] * off, a[1] + d[1] * t + out[1] * off]
					if (!blocked(q[0], q[1], 1)) tree(rnd, q[0], q[1], true)
				}
		}
	}
	airport.cover.forEach((c, n) => {
		if (c.kind !== 'green' && c.kind !== 'wood') return
		const box = boxOf(c.poly)
		if (!near((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)) return
		const rnd = seeded(n * 104729 + 3)
		const per = c.kind === 'wood' ? TREE_WOOD_M2 : TREE_GREEN_M2
		const count = Math.min(4000, Math.round(((box[2] - box[0]) * (box[3] - box[1])) / per))
		const on = insideOf(c.poly)
		for (let k = 0; k < count; k++) {
			const x = box[0] + rnd() * (box[2] - box[0])
			const y = box[1] + rnd() * (box[3] - box[1])
			if (on(x, y) && !blocked(x, y, 3) && near(x, y)) tree(rnd, x, y)
		}
	})
	return { trees, lamps, blocked, near, kindOf }
}
