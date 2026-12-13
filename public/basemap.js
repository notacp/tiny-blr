// Draws everything that does not move: ground, pavement, paint, buildings and, at night, the airfield's lights.
// It is drawn once for a view and kept; app.js moves and scales that picture while the view is dragged.
import { TILT } from './view.js'
import { groundPattern } from './textures.js'
import { propsFor } from './props.js'
import { addLandmarks, fireStand } from './shared/landmarks.js'
import { drawYard } from './yard.js'
import { FIELD } from './infield.js'
import { ROAD_WIDTH } from './shared/layout.js'
import { lightsFor, LIGHT } from './lights.js'

const C = {
	land: '#d5dcc0',
	farm: '#dbe0c2',
	green: '#9dbd86',
	wood: '#9fbf8c',
	urban: '#dedbd0',
	water: '#5d7766',
	airfield: '#93b47c',
	strip: '#b9b088',
	road: '#8d9096',
	roadEdge: '#d4d1c8',
	rail: '#8d8a84',
	apron: '#bfbbb3',
	taxiway: '#5a5d66',
	shoulder: '#767880',
	runway: '#4a4d55',
	runwayEdge: '#3e4148',
	white: '#f4f4ef',
	yellow: '#d6a536',
	red: '#b4665c',
	ink: '#2a3442',
}
const BUILDING = {
	terminal: ['#e6ebf0', '#aeb8c4'],
	'Terminal 2': ['#dccca3', '#ad9667'],
	tower: ['#f1f2f4', '#b9c0ca'],
	hangar: ['#d6dbe0', '#a4acb6'],
	roof: ['#e3e6e8', '#b9bec4'],
	building: ['#ebe5d9', '#bdb4a2'],
}
/** From this scale up (CSS px per metre) the ground is textured; below it the texture would only shimmer. */
const TEXTURE_FROM = 0.5
/** How strongly the grass texture's grain shows over the Sentinel-2 ground (0 to 1). */
const GROUND_GRAIN = 0.18
/** A runway strip reaches this far (m) either side of the runway's edge, and this far past each end. */
const STRIP_M = 140
/** Painted ambient occlusion: from this scale (CSS px per metre), a band this wide (m), this dark. */
const AO_FROM = 1.5
/** How dark a tree's shadow is at full sun (a building's is 0.2). */
const TREE_SHADOW = 0.1
const AO_M = 1.6
const AO_ALPHA = 0.32
const STRIP_END_M = 60
/** From this scale (CSS px per metre) the farmland is drawn as its plots; further out the plots blur into the picture. */
const PLOTS_FROM = 0.35
const bunds = new Map()
/** A plot's bund colour: its own, darker. */
const bund = (hex) => {
	if (!bunds.has(hex)) bunds.set(hex, `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.78)).join(' ')})`)
	return bunds.get(hex)
}
/** Touchdown zone marks: [metres from the threshold, bars each side] (ICAO Annex 14 pattern for a long runway). */
const TDZ = [[150, 3], [300, 3], [600, 2], [750, 2], [900, 1]]
/** Rubber streaks drawn at each runway end. */
const RUBBER_STREAKS = 60
/** The no-parking hatching at the head of each stand: width and depth (m), and how far ahead of the stop bar (m). */
const HATCH_M = [14, 7, 12]
/** Road lane lines: dash and gap in metres. */
const LANE_DASH_M = [3, 6]
/**
 * The richer ground of docs/SEAMS.md §3.5, close up (from these scales, CSS px/m; the bake is at 8): a thin ink line
 * along the edges of pavement and roads, as the painted buildings have; dry tufts and stones scattered on open
 * ground; and the patches of ground inside the fence run softly into each other rather than meeting at a cut edge.
 */
const INK = 'rgb(42 48 58 / 0.55)'
const INK_M = 0.3
const INK_FROM = 1.5
const SCATTER_FROM = 1.5
const SCATTER_ALPHA = 0.8
/** The patches are blurred by this (m, the blur's standard deviation). */
const SOFT_M = 1.5
const SOFT_FROM = 1.5
/** A stand's red equipment boxes: side (m), how far ahead of the nose wheel's stop (m) and out to each side (m). */
const EQUIPMENT_BOX_M = [3.5, 6, 9]

const box = (pts) => {
	let b = [Infinity, Infinity, -Infinity, -Infinity]
	for (const p of pts) b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])]
	return b
}
/** A random number generator giving the same numbers for the same seed. */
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
const hits = (a, b, pad = 0) => a[0] - pad < b[2] && a[2] + pad > b[0] && a[1] - pad < b[3] && a[3] + pad > b[1]

/** Works out once what drawing needs of the airport: boxes to cull by, and each stand's lead-in. */
export function prepare(airport) {
	addLandmarks(airport)
	const withBox = (list, key) => list.forEach((f) => (f.box = box(f[key] ?? f)))
	withBox(airport.cover, 'poly')
	withBox(airport.aprons, 'poly')
	withBox(airport.taxiPavements ?? [], 'poly')
	withBox(airport.buildings, 'poly')
	withBox(airport.taxiways, 'line')
	withBox(airport.roads, 'line')
	withBox(airport.parking ?? [], 'poly')
	for (const b of airport.buildings) b.mid = [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2]
	const lead = new Map()
	for (const [a, b, kind] of airport.graph.edges) if (kind === 2 && !lead.has(b)) lead.set(b, a)
	// A stand's link comes from `from`; where that is a lead-in point behind the stand (src/xplane.mjs), from `far`,
	// the taxiway node, through it.
	for (const s of airport.stands) if (s.node !== undefined) {
		s.from = airport.graph.nodes[lead.get(s.node)]
		s.far = airport.graph.nodes[lead.get(lead.get(s.node))]
	}
	airport.box = box(airport.airfield[0] ?? airport.runways.flatMap((r) => r.line))
	return airport
}

/** A colour taken `k` of the way to the night's dark blue. */
const dim = (hex, k) => `rgb(${[1, 3, 5].map((i, j) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + [14, 22, 48][j] * k)).join(' ')})`

const trace = (ctx, pts, close) => {
	ctx.moveTo(pts[0][0], pts[0][1])
	for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
	if (close) ctx.closePath()
}

/** One building as a solid: its walls from the far side to the near, then its roof. */
export function drawBuilding(ctx, v, b, night = 0) {
	const [roof, wall] = (BUILDING[b.name] ?? BUILDING[b.kind] ?? BUILDING.building).map((c) => dim(c, night * 0.6))
	const base = b.poly.map((p) => v.project(p[0], p[1], 0))
	const lift = b.h * v.scale * TILT
	if (lift > 1.2) {
		const walls = []
		for (let i = 1; i < base.length; i++) walls.push([base[i - 1], base[i], b.poly[i - 1], b.poly[i]])
		walls.sort((p, q) => v.depth(q[2][0] + q[3][0], q[2][1] + q[3][1]) - v.depth(p[2][0] + p[3][0], p[2][1] + p[3][1]))
		for (const [p, q] of walls) {
			const across = Math.abs(q[0] - p[0]) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1)
			ctx.fillStyle = wall
			ctx.beginPath()
			ctx.moveTo(p[0], p[1])
			ctx.lineTo(q[0], q[1])
			ctx.lineTo(q[0], q[1] - lift)
			ctx.lineTo(p[0], p[1] - lift)
			ctx.closePath()
			ctx.fill()
			// Walls seen edge-on are in shade.
			ctx.fillStyle = `rgb(20 30 45 / ${0.22 * (1 - across)})`
			ctx.fill()
		}
	}
	ctx.beginPath()
	base.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1] - lift) : ctx.moveTo(p[0], p[1] - lift)))
	ctx.closePath()
	ctx.fillStyle = roof
	ctx.fill()
	if (v.scale > 0.35) {
		ctx.strokeStyle = 'rgb(40 50 65 / 0.35)'
		ctx.lineWidth = 0.7
		ctx.stroke()
	}
	if (night > 0.3 && b.kind === 'terminal') {
		ctx.fillStyle = `rgb(255 214 140 / ${0.2 * night})`
		ctx.fill()
	}
}

/** Text lying on the ground at (x, y), reading along compass bearing `along`, `size` metres tall. */
function painted(ctx, v, text, x, y, along, size, colour) {
	// Keep it the right way up for whoever is looking.
	if (Math.cos(((along - v.up - 90) * Math.PI) / 180) < 0) along += 180
	const m = v.matrix(v.k ?? 1)
	const a = (along * Math.PI) / 180
	ctx.save()
	ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])
	// Local axes: text runs along `along`, with its top to the left of that.
	ctx.transform(Math.sin(a), Math.cos(a), Math.cos(a), -Math.sin(a), x, y)
	ctx.font = `700 ${size}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.fillStyle = colour
	ctx.fillText(text, 0, 0)
	ctx.restore()
}

/**
 * Draws the map for view `v` into `ctx`, whose pixels are `k` times CSS pixels. `night` is 0 by day to 1.
 */
export function drawBase(ctx, v, airport, { k = 1, night = 0, shadow, bridges = true, solids = true, text = true } = {}) {
	v.k = k
	const s = v.scale
	const seen = v.bounds(40)
	const m = v.matrix(k)
	const px = (n) => n / s // n CSS pixels, in metres
	ctx.setTransform(1, 0, 0, 1, 0, 0)
	ctx.fillStyle = C.land
	ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
	ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])
	ctx.lineJoin = 'round'
	ctx.lineCap = 'round'

	// The ground's grain (concrete slabs, mown stripes) runs with the runways.
	const along = airport.runways[0]?.ends[0].hdg ?? 0
	/** Ground of `kind` in `colour`: textured close up, flat further out. */
	const ground = (kind, colour) => (s >= TEXTURE_FROM ? groundPattern(ctx, kind, colour, along) : colour)
	const fillAll = (list, colour, test = () => true) => {
		ctx.fillStyle = colour
		ctx.beginPath()
		for (const f of list) if (test(f) && hits(f.box, seen)) trace(ctx, f.poly, true)
		ctx.fill()
	}
	const strokeAll = (list, colour, width, test = () => true) => {
		ctx.strokeStyle = colour
		ctx.lineWidth = width
		ctx.beginPath()
		for (const f of list) if (test(f) && hits(f.box, seen, width)) trace(ctx, f.line)
		ctx.stroke()
	}

	if (airport.ground?.extent) {
		// The ground as Sentinel-2 saw it, 10 m a pixel, north up (its rows run north to south, so flip it onto the map).
		const [x0, y0, x1, y1] = airport.ground.extent
		ctx.save()
		ctx.translate(x0, y1)
		ctx.scale(1, -1)
		ctx.imageSmoothingQuality = 'high'
		if (airport.ground.img) ctx.drawImage(airport.ground.img, 0, 0, x1 - x0, y1 - y0)
		ctx.restore()
		// Close enough to tell one plot from the next, the farmland as its plots: each flat in its colour, with a darker
		// bund (the earth bank between plots) round it.
		const plots = airport.ground.plots
		if (plots && s >= PLOTS_FROM) {
			const size = plots.cell
			if (!plots.paths) plots.paths = new Map()
			ctx.lineWidth = Math.max(px(0.5), 0.6)
			// A region's plots reach up to about half a cell beyond it.
			const pad = size / 2
			for (let i = Math.floor((seen[0] - pad) / size); i <= Math.floor((seen[2] + pad) / size); i++)
				for (let j = Math.floor((seen[1] - pad) / size); j <= Math.floor((seen[3] + pad) / size); j++) {
					const list = plots.cells[`${i},${j}`]
					if (!list) continue
					for (const p of list) {
						ctx.beginPath()
						ctx.moveTo(p[1], p[2])
						for (let k = 3; k < p.length; k += 2) ctx.lineTo(p[k], p[k + 1])
						ctx.closePath()
						ctx.fillStyle = plots.palette[p[0]]
						ctx.fill()
						ctx.strokeStyle = bund(plots.palette[p[0]])
						ctx.stroke()
					}
				}
			// Inside the fence: ground zones, a class each, with no line between them, so that one class reads as one
			// patch. Each zone is stroked in its own colour to close the hairline gaps antialiasing leaves.
			if (plots.infield) {
				const grassFill = ground('grass', C.green)
				// Close up the zones are drawn on a canvas of their own, a margin wider than this one all round, and
				// laid back blurred: patches then run softly into each other, and alike on both sides of a tile's
				// edge (the margin holds what the blur reaches for beyond it).
				const soft = s >= SOFT_FROM ? SOFT_M * s * k : 0
				const margin = Math.ceil(soft * 3)
				const main = ctx
				if (soft) {
					const off = Object.assign(document.createElement('canvas'), { width: main.canvas.width + 2 * margin, height: main.canvas.height + 2 * margin })
					ctx = off.getContext('2d')
					ctx.setTransform(m[0], m[1], m[2], m[3], m[4] + margin, m[5] + margin)
					ctx.lineJoin = 'round'
				}
				ctx.lineWidth = Math.max(px(0.6), 0.5)
				for (let i = Math.floor((seen[0] - pad) / size); i <= Math.floor((seen[2] + pad) / size); i++)
					for (let j = Math.floor((seen[1] - pad) / size); j <= Math.floor((seen[3] + pad) / size); j++)
						for (const p of plots.infield[`${i},${j}`] ?? []) {
							ctx.beginPath()
							ctx.moveTo(p[1], p[2])
							for (let k = 3; k < p.length; k += 2) ctx.lineTo(p[k], p[k + 1])
							ctx.closePath()
							// Grass (by the map, or by how green Sentinel-2 sees it: tools/ground/plots.py) is drawn as mapped grass is.
							ctx.fillStyle = ctx.strokeStyle = p[0] === plots.infieldGrass ? grassFill : plots.infieldPalette[p[0]]
							ctx.fill()
							ctx.stroke()
						}
				if (soft) {
					main.save()
					main.setTransform(1, 0, 0, 1, 0, 0)
					main.filter = `blur(${soft}px)`
					main.drawImage(ctx.canvas, -margin, -margin)
					main.restore()
					ctx = main
				}
			}
		}
		if (airport.ground.field && hits(FIELD, seen)) {
			ctx.save()
			ctx.translate(FIELD[0], FIELD[3])
			ctx.scale(1, -1)
			ctx.drawImage(airport.ground.field, 0, 0)
			ctx.restore()
		}
		// Close up, a fine grain of grass and earth over it, so that it reads as ground and not as a blurred photograph.
		if (s >= TEXTURE_FROM) {
			ctx.globalAlpha = GROUND_GRAIN
			ctx.fillStyle = ground('grass', '#8a8060')
			ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
			ctx.globalAlpha = 1
			// Closer still, what lies on open ground: dry tufts, low scrub and stones (pavement is drawn over it).
			if (s >= SCATTER_FROM) {
				// (Not in the car parks: everything but them is the clip, by the even-odd rule.)
				ctx.save()
				ctx.beginPath()
				ctx.rect(x0, y0, x1 - x0, y1 - y0)
				for (const f of airport.parking ?? []) if (hits(f.box, seen)) trace(ctx, f.poly, true)
				ctx.clip('evenodd')
				ctx.globalAlpha = SCATTER_ALPHA
				ctx.fillStyle = groundPattern(ctx, 'scatter', '#6f6a4a', along)
				ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
				ctx.restore()
			}
		}
		// The runway strips: level, evenly mown grass either side of each runway and past its ends, as a strip is kept
		// (no ditches, mounds or bare patches near a runway).
		ctx.fillStyle = ground('grass', C.strip)
		ctx.lineCap = 'butt'
		for (const r of airport.runways) {
			const [a, b] = [r.line[0], r.line.at(-1)]
			const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
			const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
			const n = [-d[1], d[0]]
			const w = r.width / 2 + STRIP_M
			const at = (t, o) => [a[0] + d[0] * t + n[0] * o, a[1] + d[1] * t + n[1] * o]
			ctx.beginPath()
			trace(ctx, [at(-STRIP_END_M, -w), at(len + STRIP_END_M, -w), at(len + STRIP_END_M, w), at(-STRIP_END_M, w)], true)
			ctx.fill()
		}
		ctx.lineCap = 'round'
		// Water's edges as the map draws them, sharper than 10 m pixels, in the lakes' own olive.
		ctx.globalAlpha = 0.6
		fillAll(airport.cover, C.water, (f) => f.kind === 'water')
		ctx.globalAlpha = 1
	} else {
		for (const kind of ['urban', 'farm']) fillAll(airport.cover, C[kind], (f) => f.kind === kind)
		ctx.fillStyle = ground('grass', C.airfield)
		ctx.beginPath()
		for (const poly of airport.airfield) trace(ctx, poly, true)
		ctx.fill()
		fillAll(airport.cover, ground('grass', C.green), (f) => f.kind === 'green')
		for (const kind of ['wood', 'water']) fillAll(airport.cover, C[kind], (f) => f.kind === kind)
	}

	// Roads and the railway.
	if (s > 0.05) {
		// An ink line along every road's edge, under them all, so that it does not cross a junction.
		if (s >= INK_FROM) for (const cls of Object.keys(ROAD_WIDTH)) strokeAll(airport.roads, INK, ROAD_WIDTH[cls] + px(1.2) + 2 * INK_M, (f) => f.cls === cls)
		for (const cls of ['service', 'residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway']) {
			if (s < 0.12 && (cls === 'service' || cls === 'residential')) continue
			const w = Math.max(ROAD_WIDTH[cls], px(cls === 'service' ? 0.8 : 1.4))
			if (s > 0.25) strokeAll(airport.roads, C.roadEdge, w + px(1.2), (f) => f.cls === cls)
			strokeAll(airport.roads, ground('asphalt', C.road), w, (f) => f.cls === cls)
		}
		// Lane markings close up: a dashed line down the middle of every road but a service road, and on the widest a
		// dashed line between the lanes each way. Lines are offset per segment, which is close enough for dashes.
		if (s > 0.8) {
			ctx.strokeStyle = 'rgb(255 255 255 / 0.85)'
			ctx.lineWidth = 0.25
			ctx.setLineDash(LANE_DASH_M)
			ctx.beginPath()
			for (const r of airport.roads) {
				if (r.cls === 'service' || r.cls === 'residential' || !hits(r.box, seen)) continue
				const w = ROAD_WIDTH[r.cls] ?? 6
				for (const off of w >= 12 ? [0, -w / 4, w / 4] : [0])
					for (let i = 1; i < r.line.length; i++) {
						const [a, c] = [r.line[i - 1], r.line[i]]
						const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
						const n = [(-(c[1] - a[1]) / len) * off, ((c[0] - a[0]) / len) * off]
						ctx.moveTo(a[0] + n[0], a[1] + n[1])
						ctx.lineTo(c[0] + n[0], c[1] + n[1])
					}
			}
			ctx.stroke()
			ctx.setLineDash([])
		}
		ctx.strokeStyle = C.rail
		ctx.lineWidth = Math.max(3, px(1.2))
		ctx.setLineDash([12, 8])
		ctx.beginPath()
		for (const l of airport.rail) trace(ctx, l)
		ctx.stroke()
		ctx.setLineDash([])
	}

	// Pavement: aprons, a pad round every stand, and the taxiways with their shoulders.
	const concrete = ground('concrete', C.apron)
	fillAll(airport.aprons, concrete)
	// The fire tenders' pad before the fire station (the tenders themselves are live models).
	const firePad = fireStand(airport)?.pad
	if (firePad) {
		ctx.fillStyle = concrete
		ctx.beginPath()
		trace(ctx, firePad, true)
		ctx.fill()
	}
	// An ink line round the aprons (the taxiways and stand pads drawn after cover it where they cross).
	if (s >= INK_FROM) {
		ctx.strokeStyle = INK
		ctx.lineWidth = INK_M
		ctx.beginPath()
		for (const f of airport.aprons) if (hits(f.box, seen)) trace(ctx, f.poly, true)
		ctx.stroke()
	}
	ctx.strokeStyle = concrete
	ctx.lineWidth = 78
	// Square-ended: round ends left a row of half-discs along the apron's edge.
	ctx.lineCap = 'butt'
	ctx.beginPath()
	for (const st of airport.stands) if (st.from) {
		const back = [st.pos[0] + (st.pos[0] - st.from[0]) * 0.25, st.pos[1] + (st.pos[1] - st.from[1]) * 0.25]
		if (st.far) ctx.moveTo(st.far[0], st.far[1])
		ctx[st.far ? 'lineTo' : 'moveTo'](st.from[0], st.from[1])
		ctx.lineTo(back[0], back[1])
	}
	ctx.stroke()
	ctx.lineCap = 'round'
	// The generic stand pads extend beyond the apron. Paint the surveyed
	// service yard over their ends so its cross lanes stay connected.
	for (const lot of airport.parking ?? []) {
		if (lot.use === 'ground-service' && hits(lot.box, seen)) drawYard(ctx, lot, ground('concrete', '#ada99e'), ground('asphalt', '#848382'), s)
	}
	// Extra paved width at turns, behind the shoulder and centreline paint.
	fillAll(airport.taxiPavements ?? [], ground('asphalt', C.taxiway))
	// Shoulders, then the taxiways; close up, an ink line outside the shoulders first.
	for (const [extra, colour] of s >= INK_FROM ? [[9 + 2 * INK_M, INK], [9, C.shoulder], [0, C.taxiway]] : s > 0.2 ? [[9, C.shoulder], [0, C.taxiway]] : [[0, C.taxiway]]) {
		ctx.strokeStyle = colour === INK ? INK : ground('asphalt', colour)
		for (const t of airport.taxiways) if (hits(t.box, seen, 40)) {
			ctx.lineWidth = t.width + extra
			ctx.beginPath()
			trace(ctx, t.line)
			ctx.stroke()
		}
	}
	for (const sw of airport.stopways) {
		ctx.fillStyle = ctx.strokeStyle = '#6b6f76'
		ctx.lineWidth = 45
		ctx.lineCap = 'butt'
		ctx.beginPath()
		trace(ctx, sw.poly ?? sw.line, !!sw.poly)
		sw.poly ? ctx.fill() : ctx.stroke()
		ctx.lineCap = 'round'
	}

	// Runways and their paint.
	ctx.lineCap = 'butt'
	for (const r of airport.runways) {
		ctx.beginPath()
		trace(ctx, r.line)
		if (s >= INK_FROM) {
			ctx.strokeStyle = INK
			ctx.lineWidth = r.width + 15 + 2 * INK_M
			ctx.stroke()
		}
		ctx.strokeStyle = C.runwayEdge
		ctx.lineWidth = r.width + 15
		ctx.stroke()
		ctx.strokeStyle = ground('asphalt', C.runway)
		ctx.lineWidth = r.width
		ctx.stroke()
		if (s < 0.06) continue
		const [a, b] = [r.ends[0].pos, r.ends[1].pos]
		const len = Math.hypot(b[0] - a[0], b[1] - a[1])
		const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
		const n = [-d[1], d[0]]
		const at = (along, across) => [a[0] + d[0] * along + n[0] * across, a[1] + d[1] * along + n[1] * across]
		ctx.strokeStyle = C.white
		// Edge lines and the dashed centreline.
		ctx.lineWidth = Math.max(0.9, px(0.6))
		ctx.beginPath()
		for (const side of [-1, 1]) {
			ctx.moveTo(...at(0, (side * r.width) / 2 - side * 1.5))
			ctx.lineTo(...at(len, (side * r.width) / 2 - side * 1.5))
		}
		ctx.stroke()
		ctx.setLineDash([30, 20])
		ctx.beginPath()
		ctx.moveTo(...at(160, 0))
		ctx.lineTo(...at(len - 160, 0))
		ctx.stroke()
		ctx.setLineDash([])
		if (s > 0.12) {
			for (const [end, sign, from] of [[r.ends[0], 1, 0], [r.ends[1], -1, len]]) {
				// Threshold bars, the aiming point, and the runway's name.
				ctx.lineWidth = 1.8
				ctx.beginPath()
				const bars = Math.max(4, Math.round(r.width / 7.5))
				for (let i = 0; i < bars; i++) {
					const across = -r.width / 2 + 4 + ((r.width - 8) * (i + 0.5)) / bars
					if (Math.abs(across) < 2.5) continue
					ctx.moveTo(...at(from + sign * 8, across))
					ctx.lineTo(...at(from + sign * 38, across))
				}
				ctx.stroke()
				ctx.lineWidth = 8
				ctx.beginPath()
				for (const side of [-1, 1]) {
					ctx.moveTo(...at(from + sign * 400, side * 9))
					ctx.lineTo(...at(from + sign * 450, side * 9))
				}
				ctx.stroke()
				const c = at(from + sign * 70, 0)
				const number = /^\d+/.exec(end.id)?.[0] ?? ''
				const letter = end.id.slice(number.length)
				painted(ctx, v, number, ...at(from + sign * (letter ? 84 : 66), 0), end.hdg + 90, 18, C.white)
				if (letter) painted(ctx, v, letter, c[0] - d[0] * sign * 16, c[1] - d[1] * sign * 16, end.hdg + 90, 14, C.white)
				// Touchdown zone: pairs of bar groups every 150 m, fewer bars further in (the aiming point stands in for
				// the pair at 450 m).
				ctx.lineWidth = 1.8
				ctx.beginPath()
				for (const [along, bars] of TDZ) {
					if (along > len / 2 - 100) continue
					for (const side of [-1, 1])
						for (let b = 0; b < bars; b++) {
							const across = side * (6 + b * 3)
							ctx.moveTo(...at(from + sign * along, across))
							ctx.lineTo(...at(from + sign * (along + 22.5), across))
						}
				}
				ctx.stroke()
				if (s > 0.5) {
					// Rubber laid down where wheels touch: dark streaks along the main gears' tracks, thickest at the
					// aiming point and fading either side.
					const rnd = seeded(end.id.charCodeAt(0) * 97 + end.id.length)
					ctx.lineCap = 'butt'
					for (let k = 0; k < RUBBER_STREAKS; k++) {
						const track = (rnd() < 0.5 ? -1 : 1) * (2.5 + rnd() * 5)
						const start = 180 + rnd() * 380
						const length = 60 + rnd() * 320
						ctx.strokeStyle = `rgb(22 22 26 / ${0.05 + rnd() * 0.1})`
						ctx.lineWidth = 0.6 + rnd() * 1.6
						ctx.beginPath()
						ctx.moveTo(...at(from + sign * start, track))
						ctx.lineTo(...at(from + sign * (start + length), track + (rnd() - 0.5) * 1.5))
						ctx.stroke()
					}
					ctx.strokeStyle = C.white
				}
			}
		}
	}
	ctx.lineCap = 'round'

	// Taxi lines, stand lines and holding positions.
	if (s > 0.16) {
		strokeAll(airport.taxiways, C.yellow, Math.max(0.35, px(0.8)))
		ctx.beginPath()
		for (const st of airport.stands) if (st.from) {
			if (st.far) ctx.moveTo(st.far[0], st.far[1])
			ctx[st.far ? 'lineTo' : 'moveTo'](st.from[0], st.from[1])
			ctx.lineTo(st.pos[0], st.pos[1])
		}
		ctx.stroke()
		if (s > 0.6) {
			ctx.strokeStyle = C.yellow
			ctx.lineWidth = 1.2
			ctx.beginPath()
			for (const h of airport.holds) {
				ctx.moveTo(h.pos[0] - 9, h.pos[1])
				ctx.arc(h.pos[0], h.pos[1], 9, Math.PI, -Math.PI)
			}
			ctx.stroke()
		}
	}
	// At each stand, a stop bar across the lead-in line where the nose wheel stops, and red boxes either side of the
	// nose: the equipment areas ground vehicles wait in, clear of the aircraft as it comes in.
	if (s > 0.6) {
		ctx.lineWidth = 0.5
		for (const st of airport.stands) if (st.from && hits([st.pos[0], st.pos[1], st.pos[0], st.pos[1]], seen, 40)) {
			const len = Math.hypot(st.pos[0] - st.from[0], st.pos[1] - st.from[1]) || 1
			const d = [(st.pos[0] - st.from[0]) / len, (st.pos[1] - st.from[1]) / len]
			const n = [-d[1], d[0]]
			const at = (a, b) => [st.pos[0] + d[0] * a + n[0] * b, st.pos[1] + d[1] * a + n[1] * b]
			ctx.strokeStyle = C.white
			ctx.beginPath()
			ctx.moveTo(...at(0, -2))
			ctx.lineTo(...at(0, 2))
			ctx.stroke()
			// Ahead of the stop bar, under where the bridge's cab swings: a white-edged box hatched across, kept clear.
			const [hw, hd, ahead] = HATCH_M
			const corner = [at(ahead, -hw / 2), at(ahead, hw / 2), at(ahead + hd, hw / 2), at(ahead + hd, -hw / 2)]
			ctx.strokeStyle = 'rgb(244 244 239 / 0.85)'
			ctx.lineWidth = 0.3
			ctx.beginPath()
			ctx.moveTo(...corner[0])
			for (const p of corner.slice(1)) ctx.lineTo(...p)
			ctx.closePath()
			for (let t = -hw / 2 + 1.5; t < hw / 2 + hd; t += 2) {
				// Diagonals at 45°, each cut to the box.
				const a0 = Math.max(0, t - hw / 2)
				const b0 = Math.min(hd, t + hw / 2)
				if (a0 > b0) continue
				ctx.moveTo(...at(ahead + a0, t - a0))
				ctx.lineTo(...at(ahead + b0, t - b0))
			}
			ctx.stroke()
			for (const side of [-1, 1]) {
				const c = at(EQUIPMENT_BOX_M[1], side * EQUIPMENT_BOX_M[2])
				const h = EQUIPMENT_BOX_M[0] / 2
				ctx.fillStyle = C.red
				ctx.fillRect(c[0] - h, c[1] - h, 2 * h, 2 * h)
				ctx.fillStyle = 'rgb(30 24 20 / 0.55)'
				ctx.fillRect(c[0] - h / 2, c[1] - h / 2, h, h)
			}
		}
	}
	// (A stand with no number in the map has a made-up name, '#…': nothing is painted on it.)
	if (s > 0.9) for (const st of airport.stands) if (st.from && !st.ref.startsWith('#') && hits([st.pos[0], st.pos[1], st.pos[0], st.pos[1]], seen)) painted(ctx, v, st.ref, st.pos[0] + (st.pos[0] - st.from[0]) * 0.08, st.pos[1] + (st.pos[1] - st.from[1]) * 0.08, st.hdg + 90, 5, C.yellow)

	// Lights, under the buildings so that a terminal hides those behind it.
	drawLights(ctx, v, airport, { k, night, seen })
	ctx.setTransform(k, 0, 0, k, 0, 0)

	// Jet bridges and buildings, from the far side of the view to the near.
	if (s > 0.2 && bridges) {
		ctx.strokeStyle = night > 0.5 ? '#7d8796' : '#c9ced6'
		ctx.lineWidth = Math.max(1.2, 4 * s)
		ctx.beginPath()
		for (const jb of airport.jetBridges) jb.forEach((p, i) => {
			const q = v.project(p[0], p[1], 4.5)
			if (i) ctx.lineTo(q[0], q[1])
			else ctx.moveTo(q[0], q[1])
		})
		ctx.stroke()
	}
	const shown = airport.buildings.filter((b) => hits(b.box, seen, b.h + 20) && (s > 0.1 || b.h > 12 || b.kind === 'terminal'))
	shown.sort((p, q) => v.depth(q.mid[0], q.mid[1]) - v.depth(p.mid[0], p.mid[1]))
	// Their shadows on the ground, cast away from the sun: each wall swept along the shadow, and the roof's outline.
	if (shadow?.k > 0.02 && s > 0.06) {
		ctx.fillStyle = `rgb(24 32 46 / ${0.2 * shadow.k})`
		ctx.beginPath()
		for (const b of shown) {
			const off = [shadow.v[0] * b.h, shadow.v[1] * b.h]
			const poly = b.poly
			for (let i = 0; i < poly.length; i++) {
				const a = poly[i]
				const c = poly[(i + 1) % poly.length]
				const q = [v.project(a[0], a[1]), v.project(c[0], c[1]), v.project(c[0] + off[0], c[1] + off[1]), v.project(a[0] + off[0], a[1] + off[1])]
				// Wound the same way every time, so that overlapping pieces fill as one.
				const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])
				const order = area >= 0 ? q : q.slice().reverse()
				ctx.moveTo(order[0][0], order[0][1])
				for (const r of order.slice(1)) ctx.lineTo(r[0], r[1])
				ctx.closePath()
			}
			const top = poly.map((a) => v.project(a[0] + off[0], a[1] + off[1]))
			const area = top.reduce((sum, a, i) => sum + a[0] * top[(i + 1) % top.length][1] - top[(i + 1) % top.length][0] * a[1], 0)
			const ring = area >= 0 ? top : top.slice().reverse()
			ctx.moveTo(ring[0][0], ring[0][1])
			for (const r of ring.slice(1)) ctx.lineTo(r[0], r[1])
			ctx.closePath()
		}
		ctx.fill('nonzero')
		// Soft contact shading where walls meet the ground and under each tree (ambient occlusion, painted): a blurred
		// dark band round every building's foot, and a dark pool at each trunk. Close up only, where it shows.
		if (s >= AO_FROM) {
			ctx.save()
			ctx.filter = `blur(${Math.max(1, AO_M * s * k)}px)`
			ctx.strokeStyle = `rgb(20 24 32 / ${AO_ALPHA})`
			ctx.lineWidth = AO_M * s
			ctx.lineJoin = 'round'
			ctx.beginPath()
			for (const b of shown) {
				const q = b.poly.map((a) => v.project(a[0], a[1]))
				ctx.moveTo(q[0][0], q[0][1])
				for (const r of q.slice(1)) ctx.lineTo(r[0], r[1])
				ctx.closePath()
			}
			ctx.stroke()
			ctx.fillStyle = `rgb(20 24 32 / ${AO_ALPHA})`
			ctx.beginPath()
			for (const t of propsFor(airport).trees) {
				const c = v.project(t.x, t.y)
				if (c[0] < -40 || c[1] < -40 || c[0] > v.W + 40 || c[1] > v.H + 40) continue
				const rx = t.r * 0.3 * s
				ctx.moveTo(c[0] + rx, c[1])
				ctx.ellipse(c[0], c[1], rx, rx * TILT, 0, 0, Math.PI * 2)
			}
			ctx.fill()
			ctx.restore()
		}
		// The trees' shadows: each crown's, cast along the ground from where it hangs, lighter than a building's.
		if (s > 0.15) {
			ctx.fillStyle = `rgb(24 32 46 / ${TREE_SHADOW * shadow.k})`
			ctx.beginPath()
			for (const t of propsFor(airport).trees) {
				const lift = t.h * 0.62
				const c = v.project(t.x + shadow.v[0] * lift, t.y + shadow.v[1] * lift)
				if (c[0] < -40 || c[1] < -40 || c[0] > v.W + 40 || c[1] > v.H + 40) continue
				const rx = t.r * s
				ctx.moveTo(c[0] + rx, c[1])
				ctx.ellipse(c[0], c[1], rx, rx * TILT, 0, 0, Math.PI * 2)
			}
			ctx.fill()
		}
	}
	// (With the 3D layer the buildings are models there, and only their shadows and names are painted here.)
	if (solids) for (const b of shown) drawBuilding(ctx, v, b, night)

	// Names: taxiways as their signs show them, terminals, and runway ends from far out.
	if (text) drawSigns(ctx, v, airport, seen)
	if (solids && text) drawNames(ctx, v, airport, night, seen)
	if (s <= 0.12 && text) {
		ctx.font = '700 11px system-ui, sans-serif'
		for (const r of airport.runways) for (const e of r.ends) {
			const d = [Math.sin((e.hdg * Math.PI) / 180), Math.cos((e.hdg * Math.PI) / 180)]
			const q = v.project(e.pos[0] - d[0] * 260, e.pos[1] - d[1] * 260, 0)
			ctx.lineWidth = 3
			ctx.strokeStyle = night > 0.5 ? 'rgb(10 16 32 / 0.8)' : 'rgb(255 255 255 / 0.85)'
			ctx.fillStyle = night > 0.5 ? '#e8edf5' : C.ink
			ctx.strokeText(e.id, q[0], q[1])
			ctx.fillText(e.id, q[0], q[1])
		}
	}
	ctx.setTransform(1, 0, 0, 1, 0, 0)
}

/**
 * The night over the map: the ground darkened, and the airfield's lights (runway edges, thresholds, approach lights,
 * taxiway centrelines, floodlit stands) on it. Drawn by drawBase, and over the baked tiles at night (with `dark`
 * false: tiles.js darkens them itself).
 */
/** The canvas the pools are drawn on before they are laid on the picture, kept between paintings. */
let poolCanvas
const sprites = new Map()
/** A pool of light of `kind` (lights.js LIGHT), as a picture to scale: its colour at full strength in the middle, none at the rim. */
function poolSprite(kind) {
	if (sprites.has(kind)) return sprites.get(kind)
	const c = document.createElement('canvas')
	c.width = c.height = 128
	const g = c.getContext('2d')
	const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
	grad.addColorStop(0, `rgb(${LIGHT[kind].rgb} / 1)`)
	grad.addColorStop(0.45, `rgb(${LIGHT[kind].rgb} / 0.5)`)
	grad.addColorStop(1, `rgb(${LIGHT[kind].rgb} / 0)`)
	g.fillStyle = grad
	g.fillRect(0, 0, 128, 128)
	sprites.set(kind, c)
	return c
}

export function drawLights(ctx, v, airport, { k = 1, night = 0, seen = v.bounds(40), dark = true } = {}) {
	const s = v.scale
	ctx.setTransform(k, 0, 0, k, 0, 0)
	if (night > 0.05) {
		if (dark) {
			ctx.fillStyle = `rgb(10 17 40 / ${0.72 * night})`
			ctx.fillRect(0, 0, ctx.canvas.width / k, ctx.canvas.height / k)
		}
		const lamp = (x, y, colour, size, glow = 2.6) => {
			const q = v.project(x, y, 0)
			ctx.fillStyle = colour
			ctx.globalAlpha = 0.16 * night
			ctx.beginPath()
			ctx.arc(q[0], q[1], size * glow, 0, 7)
			ctx.fill()
			ctx.globalAlpha = night
			ctx.beginPath()
			ctx.arc(q[0], q[1], size, 0, 7)
			ctx.fill()
		}
		const size = Math.max(0.8, Math.min(2.2, s * 5))
		for (const r of airport.runways) {
			const [a, b] = [r.ends[0].pos, r.ends[1].pos]
			const len = Math.hypot(b[0] - a[0], b[1] - a[1])
			const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
			const n = [-d[1], d[0]]
			const step = s > 0.3 ? 60 : 120
			for (let along = 0; along <= len; along += step) for (const side of [-1, 1]) lamp(a[0] + d[0] * along + (n[0] * side * r.width) / 2, a[1] + d[1] * along + (n[1] * side * r.width) / 2, '#fff6dc', size)
			for (let across = -r.width / 2; across <= r.width / 2; across += r.width / 8) {
				lamp(a[0] + n[0] * across, a[1] + n[1] * across, '#5df090', size)
				lamp(b[0] + n[0] * across, b[1] + n[1] * across, '#5df090', size)
			}
			// Approach lights running out from each end.
			for (let out = 60; out <= 720; out += 60) {
				lamp(a[0] - d[0] * out, a[1] - d[1] * out, '#fff6dc', size)
				lamp(b[0] + d[0] * out, b[1] + d[1] * out, '#fff6dc', size)
			}
		}
		if (s > 0.25) {
			const nodes = airport.graph.nodes
			for (const [a, , kind] of airport.graph.edges) if (kind === 0 && hits([nodes[a][0], nodes[a][1], nodes[a][0], nodes[a][1]], seen)) lamp(nodes[a][0], nodes[a][1], '#6bf0a0', size * 0.6, 2)
		}
		// The pools of light under the lamps (lights.js), on a canvas of their own: over the baked tiles (`dark` off)
		// the buildings are in the picture beneath, so their silhouettes are cut out of the pools before they are laid
		// on, and no light falls on a roof or a wall in front of it.
		const pc = (poolCanvas ??= document.createElement('canvas'))
		if (pc.width !== ctx.canvas.width || pc.height !== ctx.canvas.height) [pc.width, pc.height] = [ctx.canvas.width, ctx.canvas.height]
		const pctx = pc.getContext('2d')
		pctx.setTransform(1, 0, 0, 1, 0, 0)
		pctx.clearRect(0, 0, pc.width, pc.height)
		// Foreshorten the pool with the ground, so it fades to nothing on the north and south edges too.
		pctx.setTransform(k, 0, 0, k * TILT, 0, 0)
		let drawn = 0
		for (const l of lightsFor(airport)) {
			const { r, a } = LIGHT[l.kind]
			const rad = r * s
			if (rad < 3 || !hits([l.x, l.y, l.x, l.y], seen, r)) continue
			const [u, h] = v.project(l.x, l.y, 0)
			pctx.globalAlpha = a * night
			pctx.drawImage(poolSprite(l.kind), u - rad, h / TILT - rad, 2 * rad, 2 * rad)
			drawn++
		}
		if (drawn && !dark) {
			pctx.setTransform(k, 0, 0, k, 0, 0)
			pctx.globalAlpha = 1
			pctx.globalCompositeOperation = 'destination-out'
			pctx.fillStyle = '#000'
			for (const b of airport.buildings) {
				if (!hits(b.box, seen, b.h + 20)) continue
				// Its silhouette in the picture: the footprint, the roof and each wall between them.
				const ring = b.poly.map(([x, y]) => [v.project(x, y, 0), v.project(x, y, b.h)])
				for (const level of [0, 1]) {
					pctx.beginPath()
					ring.forEach((q, i) => pctx[i ? 'lineTo' : 'moveTo'](q[level][0], q[level][1]))
					pctx.fill()
				}
				pctx.beginPath()
				for (let i = 0; i < ring.length; i++) {
					const [p0, p1] = ring[i]
					const [q0, q1] = ring[(i + 1) % ring.length]
					pctx.moveTo(p0[0], p0[1])
					pctx.lineTo(q0[0], q0[1])
					pctx.lineTo(q1[0], q1[1])
					pctx.lineTo(p1[0], p1[1])
					pctx.closePath()
				}
				// Each wall on its own: walls facing opposite ways wind opposite ways.
				pctx.fill('evenodd')
			}
			pctx.globalCompositeOperation = 'source-over'
		}
		if (drawn) {
			ctx.setTransform(1, 0, 0, 1, 0, 0)
			ctx.globalAlpha = 1
			ctx.drawImage(pc, 0, 0)
			ctx.setTransform(k, 0, 0, k, 0, 0)
		}
		ctx.globalAlpha = 1
	}
}

/** Taxiway names as their signs show them: black boxes with yellow letters, once per stretch. */
export function drawSigns(ctx, v, airport, seen = v.bounds(40)) {
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	if (v.scale > 0.3) {
		ctx.font = '700 10px system-ui, sans-serif'
		const placed = []
		for (const t of airport.taxiways) {
			if (!t.ref || !hits(t.box, seen)) continue
			const mid = t.line[t.line.length >> 1]
			const q = v.project(mid[0], mid[1], 0)
			if (placed.some((o) => o[2] === t.ref && Math.hypot(o[0] - q[0], o[1] - q[1]) < 260)) continue
			placed.push([q[0], q[1], t.ref])
			const w = ctx.measureText(t.ref).width + 8
			ctx.fillStyle = '#20252c'
			ctx.fillRect(q[0] - w / 2, q[1] - 7, w, 14)
			ctx.fillStyle = C.yellow
			ctx.fillText(t.ref, q[0], q[1] + 0.5)
		}
	}
}

/** The names of the terminals and the tower, over their roofs. */
export function drawNames(ctx, v, airport, night = 0, seen = v.bounds(40)) {
	const s = v.scale
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	// The terminals first, then the rest; a name that would overlap one already drawn is left out.
	const main = (b) => /^Terminal \d/.test(b.name)
	const named = airport.buildings.filter((b) => b.name && (b.kind === 'terminal' || b.kind === 'tower') && hits(b.box, seen)).sort((a, b) => main(b) - main(a))
	const placed = []
	for (const b of named) {
		if (s < 0.12 && !main(b)) continue
		const q = v.project(b.mid[0], b.mid[1], b.h)
		ctx.font = `600 ${main(b) ? 12 : 10}px system-ui, sans-serif`
		const w = ctx.measureText(b.name).width / 2 + 4
		const box = [q[0] - w, q[1] - 9, q[0] + w, q[1] + 9]
		if (placed.some((p) => p[0] < box[2] && p[2] > box[0] && p[1] < box[3] && p[3] > box[1])) continue
		placed.push(box)
		ctx.lineWidth = 3
		ctx.strokeStyle = night > 0.5 ? 'rgb(10 16 32 / 0.8)' : 'rgb(255 255 255 / 0.85)'
		ctx.fillStyle = night > 0.5 ? '#e8edf5' : C.ink
		const label = b.name.replace('Bangalore Air Traffic Control Tower', 'Tower').replace(/ Terminal$/, '')
		ctx.strokeText(label, q[0], q[1])
		ctx.fillText(label, q[0], q[1])
	}
}
