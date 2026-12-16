// The page: keeps the picture of the map, asks the server what is where, and draws the aircraft over it.
import { activeFlights, nextFlight, visitState } from './shared/visit.js'
import { makeView, sunPosition, shadowOf, nightness, TILT } from './view.js'
import { prepare, drawBase, drawBuilding, drawNames, drawSigns, drawLights } from './basemap.js'
import { drawPlane, wheelbase } from './plane.js'
import { separate, clearOfLive } from './separation.js'
import { makeMover } from './motion.js'
import { at } from './shared/line.js'
import { fadeAt, cameBack, FADE_S } from './shared/skips.js'
import { field as lawField, breaches as lawBreaches, pairs as lawPairs } from './shared/laws.js'
import { footprint } from './shared/footprint.js'
import { createModels, shapeOf } from './models.js'
import { busAt, busWay, BUS_STOPS, BUS_STOP_M, followClock } from './traffic.js'
import { livery } from './shared/types.js'
import { ORIGIN, FT } from './shared/geo.js'
import { weatherFrom, drawWeather, weatherStep } from './weather.js'
import { createTiles } from './tiles.js'
import { loadGround } from './ground.js'
import { loadField } from './infield.js'
import { MAP_VERSION } from './shared/layout.js'
import { flightCard, welcome, liveLine, weatherLine, troubleLine, linkLine, waitingFor, thingCard, thingKind } from './shared/cards.js'
import { getJson, createPoller } from './shared/net.js'
import { ATC_TOWER, FIRE_STATION } from './shared/landmarks.js'

/**
 * Aircraft are drawn this many seconds behind real time (the server says how many). The server never changes what
 * has been drawn, so a position a few seconds old can still be fitted in smoothly ahead of what is on screen.
 */
/**
 * The delay asked for, in s. A hosted answer (worker/index.mjs) may be handed out up to `kept` ms after it was made,
 * and is fetched only every HOSTED_POLL_MS: drawn that much further behind, the lines never run out between answers.
 */
const delay = () => (data?.delay ?? 12) + (data?.kept !== undefined ? (data.kept + HOSTED_POLL_MS) / 1000 : 0)
/**
 * The delay drawn at: it follows the server's (which, for the hosted page, follows how far apart reports are,
 * docs/POSITIONS.md §3.2) by at most a tenth of a second a second, so the clock drawn only ever runs a little slower
 * or faster, never back.
 */
let shownDelay
const followDelay = (dt) => {
	// (Taken whole the first time: nothing has been drawn yet.)
	if (!data) return delay()
	shownDelay = shownDelay === undefined || dt >= 3 ? delay() : shownDelay + Math.max(-0.1 * dt, Math.min(0.1 * dt, delay() - shownDelay))
	return shownDelay
}
const POLL_MS = 2500
/** Each real bus's doors, 0 shut to 1 open, by its id; they take this long (s) to open or shut. */
const busDoors = new Map()
/** The road traffic's clock as this page runs it (s; traffic.js followClock). */
let roadTau
const BUS_DOORS_S = 2
/** How often the hosted page fetches, in ms: it is drawn a minute or more behind (docs/POSITIONS.md §3.3). */
const HOSTED_POLL_MS = 15_000
/** The map is drawn this much larger than the window on every side, as a share of it, so that a drag rarely leaves it. */
const params = new URLSearchParams(location.search)
/** `?bake=1`: the page draws only the static map, one tile at a time, for tools/bake (HANDOFF §5, Phase 3). */
const bake = params.get('bake') === '1'
/** For looking at the pushback tug (docs/MODELS.md): ?tug=1 hooks one to every parked aircraft. ?turnaround=1 plays every parked aircraft's turnaround from when it is first in view. ?probe=1 (tools/harness/overlaps.mjs) lays out what the 3D layer places each frame (models.js createModels). */
const showTug = params.get('tug') === '1'
const PAD = bake ? 0 : 0.3
/** Baked tiles: this many pixels square, at this many pixels per metre (HANDOFF §4.1). */
const TILE_PX = 1024
const BAKE_PPM = 8
/** A tile's extent in view metres: across, and up the view (ground depth and height together). */
const TILE_M = [TILE_PX / BAKE_PPM, TILE_PX / (BAKE_PPM * TILT)]
/** The bake's sun: a fixed morning, so that every tile is lit alike (30 Nov 2026, 10:30 IST). */
const BAKE_AT = Date.UTC(2026, 10, 30, 5, 0)

let countVisit
// A missing or blocked analytics module must never prevent the airport from loading.
if (location.hostname === 'tiny-blr.notacp.workers.dev') {
	import('./shared/measure.js').then(({ measure }) => { countVisit = measure() }).catch(() => {})
}

const $ = (id) => document.getElementById(id)
// A faint grain over ground and models alike, so that they share one surface (docs/BLEND.md §3.4): one small picture
// repeated, fixed to the map. It is a layer of the page's own, moved only when the view moves: it asks for no frames.
/** The ground one repeat of the grain covers (m): 128 px at the tiles' 8 px/m. */
const GRAIN_M = 16
/** How much the grain lightens or darkens at most (0 to 1); about half of it on average. */
const GRAIN = 0.06
/** Below this many px/m a repeat is too small to see; the layer is hidden. */
const GRAIN_FROM = 1.5
{
	const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 })
	const g = c.getContext('2d')
	const d = g.createImageData(128, 128)
	// The same grain every time (a screenshot can be taken again and compared): a small generator, not Math.random.
	let seed = 12345
	for (let i = 0; i < d.data.length; i += 4) {
		seed = (seed * 1664525 + 1013904223) >>> 0
		const v = seed / 2 ** 31 - 1
		d.data[i] = d.data[i + 1] = d.data[i + 2] = v > 0 ? 255 : 0
		d.data[i + 3] = Math.abs(v) * GRAIN * 255
	}
	g.putImageData(d, 0, 0)
	$('grain').style.backgroundImage = `url(${c.toDataURL()})`
}
/** Lays the grain where the view now shows its ground. shortcut: it does not turn with the map, so it slides a little while the view is turned; draw it in the tile and model shaders if that shows. */
function placeGrain() {
	const s = $('grain').style
	s.display = view.scale < GRAIN_FROM || bake ? 'none' : ''
	s.backgroundSize = `${GRAIN_M * view.scale}px ${GRAIN_M * view.scale * TILT}px`
	s.backgroundPosition = `${W / 2 - view.cx * view.scale}px ${H / 2 + view.cy * view.scale * TILT}px`
}
const stage = $('stage')
const base = $('base')
const live = $('live')
const bctx = base.getContext('2d')
/** What lies on the map but under the aircraft: taxiway signs, and the airfield's lights at night. */
const over = $('over')
const octx = over.getContext('2d')
const ctx = live.getContext('2d')
const view = makeView()

let airport
let dpr = 1
let W = 0
let H = 0
let night = 0
let shadow = { v: [0, 0], k: 0 }
/** Tyre smoke where wheels have met the runway, and contrails behind aircraft flying high. */
let puffs = []
const trails = new Map()
/**
 * Where each moving aircraft was last drawn ({ x, y, t }, t in server seconds), and when one left on a stand away from
 * there began to fade in (s): an aircraft no longer followed is left parked on the stand its plan was going to, and
 * drawn there at once it jumped from where it was last drawn (VT-NOV, 1.1 km to stand 80A; 13 Dec hosted recording).
 */
const lastDrawn = new Map()
const parkedIn = new Map()
/** Parked this far (m) from where it was last drawn moving, within LEFT_S (s), it fades in rather than jumps there. */
const PARKED_JUMP_M = 20
const LEFT_S = 60
let follow = false
/** The 3D layer, where WebGL is to be had (`?flat=1` draws the flat aircraft instead). */
let models
let sun = { el: 45, az: 120 }
/** Server time minus this computer's, in ms. */
let offset = 0
const offsets = []
let data
/** id -> { ac: the server's latest word on it, mover } */
const movers = new Map()
let items = []
/** Aircraft faded out by a skip this frame (docs/LAWS.md §3): not drawn, but there, for the harness. */
let faded = []
/**
 * The laws checked on what this page draws (docs/LAWS.md §4.3), LAW_CHECK_S apart: the map's pavement and buildings
 * (public/shared/laws.js field), each aircraft as it was at the last check, and the seconds each law has been broken
 * since the page opened, summed over the aircraft, for About the data. An aircraft off the paving or in a building
 * (laws 1, 2) is not shown: it fades out while it does (§3), and back when it no longer does.
 */
const LAW_CHECK_S = 0.25
const laws = { map: undefined, was: new Map(), at: 0, broken: {} }
let selected
/** The kind of thing whose card is open (public/shared/cards.js THINGS), when it is not an aircraft's. */
let thing
let hovered
let labels = params.get('labels') === '1'
let baseDrawn
/** How the painted map's canvas was last painted: { cx, cy, scale, night, shadow, whole: the whole area at once }. */
let vectorDrawn
let baseDue = 0
let viewChangedAt = 0
let fly
/** A double tap's or two-finger tap's zoom under way: { t0: when it began (ms), from, to: scales, at: the window point held still }. */
let easing
/** The map thrown by a finger lifted while moving: { v: [x, y] speed in px/ms, dying away; at: when it was last moved (ms) }. */
let glide
/** A zoom by tap takes this long (ms), and a thrown map loses 63% of its speed in this long (ms). */
const EASE_MS = 250
const GLIDE_MS = 325
/** With `?fps=1`, a corner meter: frames a second, and the 3D layer's draw calls and redraws a second. */
const meter = params.get('fps') === '1' && document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;right:8px;bottom:8px;font:12px ui-monospace,monospace;background:#000a;color:#fff;padding:3px 7px;border-radius:6px;z-index:9' }))
let meterFrom = 0
let meterFrames = 0
let meterRenders = 0

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })
const hm = (ms) => (ms ? time.format(ms) : '—')
const serverNow = () => Date.now() + offset

// The map picture

function resize() {
	dpr = Math.min(2, window.devicePixelRatio || 1)
	W = view.W = window.innerWidth
	H = view.H = window.innerHeight
	live.width = W * dpr
	live.height = H * dpr
	models?.resize(W, H, dpr)
	baseDrawn = vectorDrawn = undefined
}

/** The painted map under the tiles is kept as one picture of the whole area, at most this many device pixels a side. */
const VECTOR_PX = 4096
/** Whether a kept picture was painted for a different night or sun than now. */
const stale = (d) => !d || Math.abs(d.night - night) > 0.03 || Math.hypot(d.shadow.v[0] - shadow.v[0], d.shadow.v[1] - shadow.v[1]) > 0.04
/** Makes canvas `c` w × h CSS px, centred on the window. */
function fit(c, w, h) {
	if (c.width !== w * dpr || c.height !== h * dpr) {
		c.width = w * dpr
		c.height = h * dpr
	}
	Object.assign(c.style, { left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`, width: `${w}px`, height: `${h}px` })
}
/** Moves and scales canvas `c`, painted as `d` records ({ cx, cy, scale }), to where the view now shows that ground. */
function place(c, d) {
	const k = view.scale / d.scale
	const dx = (d.cx - view.cx) * view.scale
	const dy = -(d.cy - view.cy) * view.scale * TILT
	c.style.transform = dx || dy || k !== 1 ? `translate(${dx}px, ${dy}px) scale(${k})` : ''
}

/**
 * Paints the kept pictures for the view as it is now: the painted map (only where the baked tiles do not cover the
 * view, `covered`), and over the tiles the signs and the night's lights. The tiles themselves are drawn by tiles.js.
 */
function paintBase(covered) {
	const padX = Math.round(W * PAD)
	const padY = Math.round(H * PAD)
	const bw = W + 2 * padX
	const bh = H + 2 * padY
	const v = view.clone({ W: bw, H: bh })
	const tileable = tilesOn()
	const look = { k: dpr, night, shadow, bridges: !models, solids: !models, text: !bake && !tileable }
	if (!covered && !tileable) {
		fit(base, bw, bh)
		drawBase(bctx, v, airport, look)
		vectorDrawn = { cx: view.cx, cy: view.cy, scale: view.scale, night, shadow }
	} else if (!covered && (!vectorDrawn?.whole || stale(vectorDrawn))) {
		// Beyond the tiles' edge (mostly under the clouds) the painted map shows. It is painted once, the whole area
		// in one picture, and only moved after that: painting it for every view was the slowest thing the page did.
		const [r0, r1, u0, u1] = areaOnView()
		const scale = Math.min(VECTOR_PX / dpr / (r1 - r0), VECTOR_PX / dpr / ((u1 - u0) * TILT))
		const [w, h] = [Math.ceil((r1 - r0) * scale), Math.ceil((u1 - u0) * TILT * scale)]
		fit(base, w, h)
		vectorDrawn = { cx: (r0 + r1) / 2, cy: (u0 + u1) / 2, scale, night, shadow, whole: true }
		drawBase(bctx, view.clone({ ...vectorDrawn, W: w, H: h }), airport, look)
	}
	base.style.visibility = covered ? 'hidden' : ''
	if (vectorDrawn) place(base, vectorDrawn)
	fit(over, bw, bh)
	octx.setTransform(1, 0, 0, 1, 0, 0)
	octx.clearRect(0, 0, over.width, over.height)
	if (tileable) {
		// At night the daytime tiles are darkened (tiles.js) and the airfield's lights laid over them (the 3D layer
		// lights the windows), rather than giving up the painting for the plain map.
		if (night > 0.05) drawLights(octx, v, airport, { k: dpr, night, dark: false })
		octx.setTransform(dpr, 0, 0, dpr, 0, 0)
		drawSigns(octx, v, airport)
		octx.setTransform(1, 0, 0, 1, 0, 0)
	}
	baseDrawn = { cx: view.cx, cy: view.cy, scale: view.scale, up: view.up, padX, padY, night, shadow, covered }
	over.style.transform = ''
}

/** The baked tiles: their manifest (tools/bake), which exist, and the layer that draws them (tiles.js). */
const tiles = { manifest: undefined, sets: [], layer: undefined, settled: Promise.resolve() }
/** Whether the tiles are drawn: they are pictures of the view from one side only. */
const tilesOn = () => !!tiles.layer && tiles.manifest.up === view.up
// Tile by tile, the restyled picture where there is one, else the plain bake; `?paint=bake` asks for the plain bake
// alone, `?paint=vector` for none (the painted map alone).
const tileDirs = { bake: ['tiles'], vector: [] }[params.get('paint')] ?? ['tiles-styled', 'tiles']
if (!bake)
	tiles.settled = Promise.all(tileDirs.map((dir) => fetch(`/${dir}/manifest.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined)))
		.then((found) => {
			tiles.sets = found.flatMap((m, i) => (m ? [{ dir: tileDirs[i], m, have: new Set(m.tiles.flatMap((list, z) => list.map((t) => `${z}/${t}`))) }] : []))
			// The levels and camera come from the fullest set (the plain bake).
			tiles.manifest = tiles.sets.at(-1)?.m
			if (tiles.manifest) tiles.layer = createTiles($('tiles'), tiles.sets)
			baseDrawn = undefined
		})
		.catch(() => {})

/** The intro shows at least this long (ms), and at most this long while pictures still load (ms). */
const INTRO_MIN_MS = 2200
const INTRO_MAX_MS = 9000
/** How many zoom levels above the first view's tiles are loaded from the start (each twice as sharp). */
const PRELOAD_LEVELS = 2

/** The first view's tiles, at its scale, and those of PRELOAD_LEVELS closer levels round its middle: per zoom level n, the keys of the tiles the sets have. */
function firstTiles() {
	const m = tiles.manifest
	const levels = []
	const b = view.bounds(80)
	const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
	for (let n = 0; n <= PRELOAD_LEVELS; n++) {
		const scale = view.scale * 2 ** n * dpr
		let z = 0
		while (z + 1 < m.tiles.length && m.ppm / 2 ** (z + 1) >= scale) z++
		const [mx, my] = [m.tileM[0] * 2 ** z, m.tileM[1] * 2 ** z]
		// The whole view at the first level; around its middle at the closer ones.
		const half = 2 ** -n
		const box = [c[0] + (b[0] - c[0]) * half, c[1] + (b[1] - c[1]) * half, c[0] + (b[2] - c[0]) * half, c[1] + (b[3] - c[1]) * half]
		const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]
		const vx = corners.map((p) => p[0] * view.r[0] + p[1] * view.r[1])
		const vy = corners.map((p) => p[0] * view.u[0] + p[1] * view.u[1])
		for (let i = Math.floor(Math.min(...vx) / mx); i <= Math.floor(Math.max(...vx) / mx); i++)
			for (let j = Math.floor(Math.min(...vy) / my); j <= Math.floor(Math.max(...vy) / my); j++) {
				const key = `${z}/${i}_${j}`
				if (tiles.sets.some((t) => t.have.has(key))) (levels[n] ??= []).push(key)
			}
	}
	return levels
}

/**
 * Keeps the intro (an aircraft over the clouds) up while the ground pictures come (`ground`: they are in the first
 * view, beyond the tiles' edge and as houses and trees there), the first view's tiles at its scale are fetched and
 * decoded (`first`: their keys by level, and `ready`; asked for before the 3D layer was built, so that they download
 * while it builds; a couple of zoom levels closer follow, after it), and the 3D layer builds the aircraft in view; then
 * lets it fade. Once the tiled view can draw, a stalled ground download must not keep the intro up indefinitely.
 */
async function introUntilReady(first, ground) {
	const intro = $('intro')
	if (!intro) return
	const t0 = performance.now()
	const step = (text) => ($('intro-step').textContent = text)
	const deadline = new Promise((r) => setTimeout(r, INTRO_MAX_MS))
	const tilesReady = (async () => {
		if (!first) return
		step('Painting the ground…')
		await ground
		await first.ready
		// The closer levels are not waited for (they load from here on, while the intro fades): on a slow phone they were
		// about 2.3 of its 14 MB before the map could be used (docs/LAUNCH.md §4), for a zoom not yet asked for.
		for (const key of new Set(first.levels.slice(1).flat())) tiles.layer?.load(key).catch(() => {})
	})()
	const modelsReady = (async () => {
		for (let k = 0; k < 90; k++) {
			if (data && (!models || models.stats().building === 0)) return
			await new Promise((r) => setTimeout(r, 100))
		}
	})()
	await Promise.race([Promise.all([tilesReady, modelsReady]), deadline])
	step('Clearing the clouds…')
	await new Promise((r) => setTimeout(r, Math.max(0, INTRO_MIN_MS - (performance.now() - t0))))
	baseDrawn = undefined
	intro.classList.add('gone')
	renderHud()
	setTimeout(() => intro.remove(), 1200)
}

/** Moves and scales the kept picture to fit the view, and says whether it must be drawn again. */
function placeBase(now) {
	// The tiles follow the view by themselves; they say whether the painted map is needed under them.
	const on = tilesOn()
	$('tiles').style.visibility = on ? '' : 'hidden'
	const covered = on && tiles.layer.draw(view, W, H, dpr, night)
	models?.tiled(on)
	if (!baseDrawn || baseDrawn.up !== view.up || baseDrawn.covered !== covered) return paintBase(covered)
	const k = view.scale / baseDrawn.scale
	const dx = (baseDrawn.cx - view.cx) * view.scale
	const dy = -(baseDrawn.cy - view.cy) * view.scale * TILT
	place(over, baseDrawn)
	if (vectorDrawn) place(base, vectorDrawn)
	const uncovered = Math.abs(dx) > (W / 2 + baseDrawn.padX) * k - W / 2 - 2 || Math.abs(dy) > (H / 2 + baseDrawn.padY) * k - H / 2 - 2
	const moved = dx || dy || k !== 1
	const settled = now - viewChangedAt > 140
	if (moved && (settled || ((uncovered || k > 1.7) && now > baseDue))) {
		paintBase(covered)
		baseDue = now + 220
	} else if (stale(baseDrawn) && settled) paintBase(covered)
}

function home() {
	fly = easing = glide = undefined
	$('visit-home').hidden = true
	// Framed on the runways and aprons, the airport itself, rather than all of its fenced land.
	const core = [...airport.runways.flatMap((r) => r.line), ...airport.aprons.flatMap((a) => a.poly)]
	const b = core.length ? [Math.min(...core.map((p) => p[0])), Math.min(...core.map((p) => p[1])), Math.max(...core.map((p) => p[0])), Math.max(...core.map((p) => p[1]))] : airport.box
	const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
	const corners = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]
	const rx = corners.map((p) => p[0] * view.r[0] + p[1] * view.r[1])
	const ry = corners.map((p) => p[0] * view.u[0] + p[1] * view.u[1])
	const left = W > 720 ? 300 : 0
	view.scale = Math.min((W - left - 40) / (Math.max(...rx) - Math.min(...rx)), (H - 80) / ((Math.max(...ry) - Math.min(...ry)) * TILT))
	view.cx = c[0] * view.r[0] + c[1] * view.r[1] - left / 2 / view.scale
	view.cy = c[0] * view.u[0] + c[1] * view.u[1]
	touch()
}
const touch = () => {
	viewChangedAt = performance.now()
	wake()
}

// Drawing on demand: while the view moves, a frame for every one the display shows; with the view still, the model
// is stepped STILL_FPS times a second, and each layer draws again only when what it shows has changed.
/** Steps a second with the view still: zoomed in (from STILL_NEAR px/m), and zoomed out. */
const STILL_FPS = [30, 20]
const STILL_NEAR = 1
/** The view counts as moving for this long (ms) after it last changed. */
const MOVING_MS = 200
let frameTimer = 0
let frameAsked = false
/** Asks for the next frame: the display's next while the view moves, else after the still view's interval. */
function next() {
	if (frameAsked || frameTimer) return
	if (performance.now() - viewChangedAt < MOVING_MS) {
		frameAsked = true
		requestAnimationFrame(frame)
	} else
		frameTimer = setTimeout(() => {
			frameTimer = 0
			frameAsked = true
			requestAnimationFrame(frame)
		}, 1000 / STILL_FPS[view.scale >= STILL_NEAR ? 0 : 1])
}
/** The view has changed: the next frame is drawn at once, not at the still view's next step. */
function wake() {
	if (!frameTimer) return
	clearTimeout(frameTimer)
	frameTimer = 0
	next()
}

/**
 * The model is the airport in its clearing in the clouds: the aerodrome's fence and AREA_M round it. The view may not
 * zoom out beyond showing it all, nor move its middle off it, and only aircraft over it are shown.
 */
const AREA_M = 1300
let areaBox
/** The area's box in map metres [minX, minY, maxX, maxY]. */
const area = () => {
	if (!areaBox && airport) {
		const pts = airport.airfield.flat()
		areaBox = [Math.min(...pts.map((p) => p[0])) - AREA_M, Math.min(...pts.map((p) => p[1])) - AREA_M, Math.max(...pts.map((p) => p[0])) + AREA_M, Math.max(...pts.map((p) => p[1])) + AREA_M]
	}
	return areaBox
}
const inArea = (x, y) => {
	const b = area()
	return !b || (x > b[0] && x < b[2] && y > b[1] && y < b[3])
}
/** The area's extent across and up the view (its corners on the view's axes): [rMin, rMax, uMin, uMax]. */
function areaOnView() {
	const b = area()
	const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]
	const r = c.map((p) => p[0] * view.r[0] + p[1] * view.r[1])
	const u = c.map((p) => p[0] * view.u[0] + p[1] * view.u[1])
	return [Math.min(...r), Math.max(...r), Math.min(...u), Math.max(...u)]
}
/** The closest the view may zoom out (CSS px per metre): the whole area just in the window. */
function minScale() {
	if (!area() || !W) return 0.03
	const [r0, r1, u0, u1] = areaOnView()
	return Math.min(W / (r1 - r0), H / ((u1 - u0) * TILT))
}
/** Keeps the view within the area: zoomed in at least to minScale, its middle over the area. */
function keepInArea() {
	if (!area() || bake) return
	view.scale = Math.max(view.scale, minScale())
	// The window stays over the area: its middle is kept far enough in from the area's edges that the edges never
	// come inside the window (or, where the area is narrower than the window, at the area's middle).
	const [r0, r1, u0, u1] = areaOnView()
	const hw = W / 2 / view.scale
	const hh = H / 2 / (view.scale * TILT)
	view.cx = r1 - r0 > 2 * hw ? Math.max(r0 + hw, Math.min(r1 - hw, view.cx)) : (r0 + r1) / 2
	view.cy = u1 - u0 > 2 * hh ? Math.max(u0 + hh, Math.min(u1 - hh, view.cy)) : (u0 + u1) / 2
}

/** The closest view, in the screen's own pixels a metre: beyond it the 8 px/m ground is plainly softer than the models (docs/BLEND.md §3.4). */
const NEAREST_PX = 12

function zoomAt(sx, sy, factor) {
	const g = view.ground(sx, sy)
	view.scale = Math.max(minScale(), Math.min(NEAREST_PX / dpr, 7, view.scale * factor))
	view.cx = g[0] * view.r[0] + g[1] * view.r[1] - (sx - W / 2) / view.scale
	view.cy = g[0] * view.u[0] + g[1] * view.u[1] + (sy - H / 2) / (view.scale * TILT)
	touch()
}

// What the server says

/** Whether an answer to /api/live is one: anything else (an error page, a cut-off body) counts as a failure. */
const validLive = (d) => Array.isArray(d?.aircraft) && Number.isFinite(d?.now) && typeof d?.feeds === 'object'

/**
 * Asks for what is live and takes it in. The first time, the ask index.html made before anything else loaded
 * (window.firstLive) is used: on a model just woken, aircraft appear a delay after it first asks the feeds, so the
 * sooner the better. Resolves to how it went, for the poller (livePoll, below).
 */
async function poll() {
	// The server leaves out the lines this page already has: it is told which, by each line's mark.
	const have = [...movers.values()].filter((e) => e.ac.pv && e.ac.path).map((e) => `${e.ac.id}:${e.ac.pv}`).join(',')
	// (Not if it came more than FIRST_FRESH_MS ago, as in a tab opened hidden: asked afresh instead.)
	const first = window.firstLive && !(Date.now() - window.firstLiveAt > FIRST_FRESH_MS) ? window.firstLive : undefined
	window.firstLive = undefined
	const r = await getJson(`/api/live${have ? `?have=${encodeURIComponent(have)}` : ''}`, { valid: validLive, first })
	// The clock is set by when the answer came, not when it was read.
	const cameAt = first && window.firstLiveAt ? window.firstLiveAt : Date.now()
	if (!r.ok) {
		console.warn('/api/live:', r.error)
		return r
	}
	const d = r.body
	okAt = cameAt
	offsets.push(d.now - cameAt)
	if (offsets.length > 7) offsets.shift()
	offset = offsets.slice().sort((a, b) => a - b)[offsets.length >> 1]
	data = d
	if (d.hosted) creditHosted(d)
	// Open-Meteo is credited from the first time its estimate reaches the page.
	if (d.nowcast && !$('credit-meteo')) $('credit-more').append(document.createElement('br'), 'Weather between reports ', Object.assign(document.createElement('a'), { id: 'credit-meteo', href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener', textContent: 'Open-Meteo' }))
	const seen = new Set()
	for (const ac of d.aircraft) {
		seen.add(ac.id)
		const had = movers.get(ac.id)
		if (!ac.path && had) ac.path = had.ac.path
		if (had) had.ac = ac
		else movers.set(ac.id, { ac, mover: makeMover() })
		// Kept for its card once it stands parked and is no longer sent as a mover (docs/CARDS.md §4.4).
		if (ac.route || ac.aircraft) known.set(ac.id, { route: ac.route, aircraft: ac.aircraft })
	}
	for (const id of movers.keys()) if (!seen.has(id)) movers.delete(id)
	return r
}
/** When the last good answer came (page ms, 0 before any). */
let okAt = 0
/** The answer index.html asked for is used only if it came less than this long ago (ms). */
const FIRST_FRESH_MS = 5000
/** Set when the page could not start: it then asks nothing more. */
let dead = false
/**
 * The one loop asking for what is live (public/shared/net.js): every POLL_MS, or HOSTED_POLL_MS for the hosted page;
 * after a failure a wait that grows (from 2 s to a minute, never sooner than the server's Retry-After), so that a first
 * failure never falls into fast asking; never while the tab is hidden.
 */
const livePoll = createPoller({ run: poll, every: () => (data?.hosted ? HOSTED_POLL_MS : POLL_MS), hidden: () => document.hidden || bake || dead })
/** id -> { route, aircraft }: what a moving aircraft's card said of it, for when it stands parked. */
const known = new Map()
// Hidden: nothing is asked. Back in view: each loop asks once it is due, as it would have (never at once just for
// coming back, so that flicking between tabs asks no more often).
document.addEventListener('visibilitychange', () => {
	if (document.hidden) {
		livePoll.stop()
		boards.stop()
		return
	}
	livePoll.kick()
	boards.kick()
	wake()
})
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`
/** Each position source, as the hosted page credits it (docs/POSITIONS.md §3.6). */
const POSITIONS_CREDIT = {
	adsbLol: `${link('https://adsb.lol', 'adsb.lol')} contributors, ${link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL 1.0')}`,
	adsbFi: link('https://adsb.fi', 'adsb.fi'),
	flyItaly: `${link('https://flyitalyadsb.com', 'FlyItalyADSB')}, ${link('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0')}`,
}
let adsbdbShown = false
let busesShown = false
/**
 * The hosted page credits only the sources it uses, as its answer says (`feeds`): the position sources asked and not
 * left out, VRS for routes and aircraft (adsbdb once one of its routes has been shown), the weather once fetched. The
 * Mac's page keeps the credit line in index.html.
 */
function creditHosted(d) {
	const pos = Object.keys(POSITIONS_CREDIT).filter((k) => d.feeds[k] && !d.feeds[k].off).map((k) => POSITIONS_CREDIT[k])
	adsbdbShown ||= d.aircraft.some((a) => a.route?.src === 'adsbdb')
	// (The buses once any has been sent; BMTC's routes only once the answer says it used them, as the Mac's server does.)
	busesShown ||= !!d.buses?.list?.length
	const buses = busesShown && `Buses: BMTC's positions as republished by ${link('https://maps.reclaim.city/', 'reclaim.city')} (no licence stated)${d.buses?.routes ? `; routes from BMTC's GTFS by ${link('https://github.com/Vonter/bmtc-gtfs', 'Vonter/bmtc-gtfs')}, ODbL` : ''}`
	const parts = [pos.length && `Positions ${pos.join('; ')}`, `Routes and aircraft ${link('https://github.com/vradarserver/standing-data', 'VRS standing data')}${adsbdbShown ? `, routes also ${link('https://www.adsbdb.com/', 'adsbdb')}` : ''}`, d.feeds.weather && 'Weather aviationweather.gov', buses]
	const html = parts.filter(Boolean).map((p) => `<br>${p}`).join('')
	if ($('credit-data').innerHTML !== html) $('credit-data').innerHTML = html
}
const show = (text) => Object.assign($('msg'), { textContent: text }).style.setProperty('display', 'flex')

let board
/** Whether the last ask for the board failed (it is then not shown as empty: the last good one, or the live list). */
let boardFailed = false
/**
 * How often the board is asked for while Flights is open, in ms: every 20 s; every 5 minutes for the hosted page while
 * the airport's feed has nothing (it is off there, so the panel lists the aircraft followed, from what is live).
 */
const BOARD_MS = 20_000
const BOARD_EMPTY_MS = 5 * 60_000
const boardEmpty = () => board && !board.arrivals.length && !board.departures.length
/** The board's loop: only while Flights is open and the tab in view; opening it again asks only once it is due. */
const boards = createPoller({
	run: async () => {
		const r = await getJson('/api/board', { valid: (b) => Array.isArray(b?.arrivals) && Array.isArray(b?.departures) })
		boardFailed = !r.ok
		if (r.ok) board = r.body
		renderBoard()
		return r
	},
	every: () => (data?.hosted && boardEmpty() ? BOARD_EMPTY_MS : BOARD_MS),
	hidden: () => document.hidden || bake || dead,
	active: () => $('d-flights').open,
})

// Drawing

/** Whether (x, y) lies inside a polygon. */
function inside(poly, x, y) {
	let hit = false
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i]
		const [xj, yj] = poly[j]
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
	}
	return hit
}

/** Which lights an aircraft has on, by what it is doing. `soon` is true when its pushback is due shortly. */
function lightsFor(phase, z, speed, soon = false) {
	const flying = z > 3 || ['take-off', 'climb', 'approach', 'final', 'overflight', 'landing', 'lined up'].includes(phase)
	return {
		nav: phase !== 'parked' || soon,
		// The beacon goes on before pushback, as a warning to the ground crew that engines are about to start.
		beacon: phase !== 'parked' || soon,
		strobe: flying,
		landing: z < 3000 && ['take-off', 'climb', 'approach', 'final', 'landing', 'lined up'].includes(phase),
		taxi: ['taxi-in', 'taxi-out', 'holding'].includes(phase) && speed > 0.5,
	}
}

/** The flap setting is this share of full (landing) flap for take-off. */
const TAKEOFF_FLAP = 0.35
/** How quickly the surfaces move towards their setting: time constants in seconds. */
const EASE_S = { flaps: 3, spoilers: 0.6, reversers: 0.8, steer: 0.35 }
/** The nose wheel turns no further than this, in degrees. */
const STEER_MAX = 70
/** The beacon goes on this many seconds before a planned pushback. */
const BEACON_BEFORE_S = 150
const clamp01 = (v) => Math.max(0, Math.min(1, v))

/**
 * Where an aircraft's flaps (0 up to 1 full), spoilers and reversers (0 or 1) should be, by what it is doing and how
 * high (metres) and fast (m/s) it is: take-off flap from taxi-out to the climb, flaps running out from 1,200 m to full
 * by 300 m on approach, spoilers and reversers on the landing roll.
 */
function surfacesFor(phase, z, speed) {
	const flaps =
		['taxi-out', 'holding', 'lined up', 'take-off'].includes(phase) ? TAKEOFF_FLAP
		: phase === 'climb' ? TAKEOFF_FLAP * clamp01((900 - z) / 600)
		: ['approach', 'final'].includes(phase) ? clamp01((1200 - z) / 900)
		: phase === 'landing' ? 1
		: 0
	const rolling = phase === 'landing' && z < 1
	return { flaps, spoilers: rolling && speed > 15 ? 1 : 0, reversers: rolling && speed > 35 ? 1 : 0 }
}

const phaseAt = (ac, t) => {
	let name
	for (const [at, n] of ac.phases ?? []) if (at <= t) name = n
	return name ?? (ac.role === 'over' ? 'overflight' : ac.ground ? 'on the ground' : 'in the air')
}

/**
 * Ground vehicles keep out of where an aircraft on the ground is and will be over this many seconds of its line (10 s
 * would do for one about to cross a taxiway; an apron bus at walking pace takes longer than that to be across one).
 */
const WAY_AHEAD_S = 20
/** A parked aircraft's line is read this far ahead (s) for when it moves off, for its turnaround's vehicles to go. */
const LEAVE_LOOK_S = 30

/**
 * The ground an aircraft on the ground covers now and over the next WAY_AHEAD_S seconds of its line, a footprint
 * (public/shared/footprint.js) a second, with the box round them: { id, box: [x0, y0, x1, y1], rects }. Undefined
 * for one in the air, or parked and staying put.
 */
function wayAhead(entry, it) {
	if (it.z > 1) return undefined
	const rects = []
	let moves = it.towed || it.speed > 0.3
	for (let s = 0; s <= WAY_AHEAD_S; s++) {
		const q = at(entry.ac.path, it.tau + s, 1)
		if (q.p[2] > 1) break
		if (Math.hypot(q.p[0] - it.x, q.p[1] - it.y) > 0.5) moves = true
		const hdg = q.h ?? (q.dir ? (Math.atan2(q.dir[0], q.dir[1]) * 180) / Math.PI : it.hdg)
		// (Each rectangle says how many seconds ahead it is, `t`.)
		for (const r of footprint(s ? [q.p[0], q.p[1]] : [it.x, it.y], s ? hdg : it.hdg, entry.ac.type, entry.ac.cat)) rects.push({ ...r, t: s })
	}
	// (Standing on its stand and staying there, it is no one's way; standing out on the taxiways, it is.)
	if (!moves && it.phase === 'parked') return undefined
	const box = [Infinity, Infinity, -Infinity, -Infinity]
	for (const r of rects) {
		const e = r.a + r.b
		box[0] = Math.min(box[0], r.o[0] - e)
		box[1] = Math.min(box[1], r.o[1] - e)
		box[2] = Math.max(box[2], r.o[0] + e)
		box[3] = Math.max(box[3], r.o[1] + e)
	}
	return { id: it.id, box, rects }
}

/** What the live canvas last showed (see `frame`); it is drawn again only when this changes. */
let liveShown

function frame(ts) {
	frameAsked = false
	const dt = Math.min(3, (ts - (frame.last ?? ts)) / 1000)
	frame.last = ts
	if (meter) {
		meterFrames++
		if (ts - meterFrom >= 1000) {
			const st = models?.stats()
			meter.textContent = `${Math.round((meterFrames * 1000) / (ts - meterFrom))} fps${st ? ` · ${st.calls} calls · ${st.renders - meterRenders} 3D/s` : ''}`
			meterRenders = st?.renders ?? 0
			meterFrom = ts
			meterFrames = 0
		}
	}
	if (fly) {
		const k = Math.max(0, Math.min(1, (ts - fly.t0) / 700))
		const e = 1 - (1 - k) ** 3
		view.cx = fly.from[0] + (fly.to[0] - fly.from[0]) * e
		view.cy = fly.from[1] + (fly.to[1] - fly.from[1]) * e
		view.scale = fly.from[2] * (fly.to[2] / fly.from[2]) ** e
		touch()
		if (k === 1) fly = undefined
	}
	// The view flown somewhere, or kept on an aircraft, is no longer the finger's to zoom or throw.
	if (fly) easing = undefined
	if (fly || follow) glide = undefined
	if (easing) {
		const k = Math.max(0, Math.min(1, (ts - easing.t0) / EASE_MS))
		zoomAt(easing.at[0], easing.at[1], (easing.from * (easing.to / easing.from) ** (1 - (1 - k) ** 3)) / view.scale)
		if (k === 1) easing = undefined
	}
	if (glide) {
		// Over `ms` its speed falls by `k`, and it covers speed × GLIDE_MS × (1 − k) on the way.
		const ms = Math.max(0, Math.min(64, ts - glide.at))
		const k = Math.exp(-ms / GLIDE_MS)
		view.cx -= (glide.v[0] * GLIDE_MS * (1 - k)) / view.scale
		view.cy += (glide.v[1] * GLIDE_MS * (1 - k)) / (view.scale * TILT)
		glide.v = [glide.v[0] * k, glide.v[1] * k]
		glide.at = ts
		touch()
		if (Math.hypot(glide.v[0], glide.v[1]) < 0.02) glide = undefined
	}
	const t = serverNow() / 1000 - followDelay(dt)

	items = []
	const ways = []
	// BMTC's real buses (src/buses.mjs), drawn minutes behind (the server says how many), the hosted page as much again
	// further behind as it is for aircraft. The made-up traffic gives way to them as to aircraft.
	const busT = serverNow() / 1000 - (data?.buses?.delay ?? 0) - (data?.kept !== undefined ? (data.kept + HOSTED_POLL_MS) / 1000 : 0)
	const buses = []
	for (const b of data?.buses?.list ?? []) {
		const q = busAt(b, busT)
		if (!q) continue
		// How it moves, for its wheels, body and lamps (models.js VEHICLE_MOTION): its change of speed and its turn (rad a
		// metre, positive to the left) over the last half second; braking while slowing or standing; its doors open
		// while it stands at a stop, opening and closing over BUS_DOORS_S.
		const p = busAt(b, busT - 0.5)
		const a = p ? (q.v - p.v) / 0.5 : 0
		const bend = p && q.s - p.s > 0.05 ? -((((q.hdg - p.hdg) % 360) + 540) % 360 - 180) * (Math.PI / 180) / (q.s - p.s) : 0
		const atStop = q.v < 0.05 && BUS_STOPS.some(([x, y]) => Math.hypot(q.x - x, q.y - y) < BUS_STOP_M)
		const door = Math.max(0, Math.min(1, (busDoors.get(b.id) ?? 0) + ((atStop ? 1 : -1) * dt) / BUS_DOORS_S))
		busDoors.set(b.id, door)
		buses.push({ id: b.id, type: b.type, ...q, a, bend, braking: q.v < 0.05 || a < -0.3, signal: 0, door })
		const way = busWay(b, busT)
		if (way) ways.push(way)
	}
	// Aircraft on the ground wait for one another rather than being drawn running into each other (separation.js).
	// Hosted, nothing is drawn before its line starts: only between places it was heard (docs/POSITIONS.md §6.7).
	// docs/LAWS.md §3: an aircraft the model found no lawful way for fades out, is not drawn, and fades in where it was
	// heard, drawn afresh there: no wheels trailing, heading, separation or catching up carried over from before.
	const list = []
	faded = []
	for (const e of movers.values()) {
		if (data?.hosted && e.ac.path?.length && t < e.ac.path[0][0]) continue
		// (Timed by the moment it is drawn at, which separation may hold a little behind the page's.)
		const tv = t - (e.lag ?? 0)
		if (cameBack(e.ac.skips, e.drawnAt, tv)) {
			Object.assign(e, { mover: makeMover(), rate: undefined, lag: undefined, tau: undefined, backed: undefined, yieldTo: undefined, z: undefined, steer: undefined, hdg: undefined, flaps: undefined, spoilers: undefined, reversers: undefined, pose: undefined })
			trails.delete(e.ac.id)
		}
		e.drawnAt = tv
		e.fade = fadeAt(e.ac.skips, tv)
		if (e.fade > 0) list.push(e)
		else faded.push({ id: e.ac.id, ac: e.ac, fade: 0 })
	}
	for (const e of list) e.id = e.ac.id
	separate(list, t, dt, phaseAt)
	for (const entry of list) {
		const { ac, mover } = entry
		const m = mover.step(ac, entry.tau ?? t, dt, { wheelbase: wheelbase(ac.type, ac.cat), rate: entry.rate ?? 1 })
		entry.pose = { p: m.pos, hdg: m.hdg }
		const phase = phaseAt(ac, m.tau)
		const it = { id: ac.id, ac, x: m.pos[0], y: m.pos[1], z: m.pos[2], hdg: m.hdg, speed: m.speed, pitch: m.pitch, roll: m.roll, gear: m.gear, tau: m.tau, phase, towed: phase === 'pushback' && m.stated, fade: entry.fade, shown: entry.shown ?? 1 }
		// The moment its wheels meet the runway, a puff of smoke from each main gear.
		if (entry.z > 0.3 && it.z === 0 && it.speed > 35 && dt < 1) {
			const back = wheelbase(ac.type, ac.cat)
			const f = [Math.sin((it.hdg * Math.PI) / 180), Math.cos((it.hdg * Math.PI) / 180)]
			for (const side of [-1, 1]) puffs.push({ x: it.x - f[0] * back - f[1] * side * 4, y: it.y - f[1] * back + f[0] * side * 4, born: ts })
		}
		entry.z = it.z
		// The moving surfaces ease towards where they should be.
		const want = surfacesFor(phase, it.z, it.speed)
		const ease = (k) => 1 - Math.exp(-dt / EASE_S[k])
		for (const k of ['flaps', 'spoilers', 'reversers']) it[k] = entry[k] = (entry[k] ?? want[k]) + (want[k] - (entry[k] ?? want[k])) * ease(k)
		// The nose wheel's angle that makes the turn it is making: atan(wheelbase × turn rate / speed), the speed
		// counted backwards while pushed back. Held where it was while standing still.
		const turn = ((((it.hdg - (entry.hdg ?? it.hdg) + 540) % 360) - 180) * Math.PI) / 180 / Math.max(dt, 1e-3)
		const v = it.speed * (phase === 'pushback' ? -1 : 1)
		const aim = it.z < 1 && Math.abs(v) > 0.3 && dt > 0 ? Math.max(-STEER_MAX, Math.min(STEER_MAX, (Math.atan((wheelbase(ac.type, ac.cat) * turn) / v) * 180) / Math.PI)) : entry.steer ?? 0
		it.steer = entry.steer = (entry.steer ?? 0) + (aim - (entry.steer ?? 0)) * ease('steer')
		entry.hdg = it.hdg
		it.soon = phase === 'parked' && (ac.phases ?? []).some(([at, n]) => n === 'pushback' && at > m.tau && at - m.tau < BEACON_BEFORE_S)
		// When its pushback is planned (s from now), for its turnaround's vehicles to have driven away by then.
		// Most pushbacks are known only from the line, a few seconds ahead of what is drawn: when it first moves.
		if (phase === 'parked') {
			const push = (ac.phases ?? []).find(([at, n]) => n === 'pushback' && at > m.tau)
			if (push) it.pushIn = push[0] - m.tau
			for (let s = 1; s <= LEAVE_LOOK_S && !(it.pushIn <= s); s++) {
				const q = at(ac.path, m.tau + s, 1).p
				if (Math.hypot(q[0] - it.x, q[1] - it.y) > 0.3) it.pushIn = s
			}
		}
		const way = wayAhead(entry, it)
		if (way) ways.push(way)
		// High up, it leaves a contrail.
		const trail = trails.get(ac.id) ?? []
		if (it.z > 7500 && (!trail.length || ts - trail.at(-1)[3] > 400)) trail.push([it.x, it.y, it.z, ts])
		while (trail.length && ts - trail[0][3] > 50_000) trail.shift()
		trails.set(ac.id, trail)
		items.push(it)
		parkedIn.delete(ac.id)
		lastDrawn.set(ac.id, { x: it.x, y: it.y, t })
	}
	for (const id of trails.keys()) if (!movers.has(id)) trails.delete(id)
	for (const [id, start] of parkedIn) if (t < start || t - start >= FADE_S) parkedIn.delete(id)
	for (const [id, w] of lastDrawn) if (t - w.t > LEFT_S) lastDrawn.delete(id)
	// A parked aircraft not heard for a while is left out where a live one is drawn in its place.
	const live = list.map((e) => ({ p: e.pose.p, hdg: e.pose.hdg, type: e.ac.type, cat: e.ac.cat }))
	// (Nor one whose transponder address a moving one has: one address is one aircraft, law 5.)
	const moving = new Set([...movers.values()].map((e) => e.ac.hex).filter(Boolean))
	for (const p of clearOfLive((data?.parked ?? []).filter((p) => !movers.has(p.reg ?? p.hex) && !moving.has(p.hex)), live)) {
		const id = p.reg ?? p.hex
		const was = lastDrawn.get(id)
		if (was && t - was.t < LEFT_S && Math.hypot(p.x - was.x, p.y - was.y) > PARKED_JUMP_M && !parkedIn.has(id)) parkedIn.set(id, t)
		lastDrawn.delete(id)
		const fade = parkedIn.has(id) ? Math.max(0, Math.min(1, (t - parkedIn.get(id)) / FADE_S)) : 1
		items.push({ id, parked: p, ac: { ...p, id, standGuessed: p.assumed, role: 'parked' }, x: p.x, y: p.y, z: 0, hdg: p.hdg, speed: 0, phase: 'parked', fade })
	}
	checkLaws(ts / 1000, list)

	// Following the selected aircraft, the view glides along with it.
	const followed = follow && items.find((it) => it.id === selected)
	if (followed && !drag && !pinch) {
		const g = [followed.x * view.r[0] + followed.y * view.r[1], followed.x * view.u[0] + followed.y * view.u[1] + followed.z]
		const e = 1 - Math.exp(-dt / 0.35)
		view.cx += (g[0] - view.cx) * e
		view.cy += (g[1] - view.cy) * e
		touch()
	} else if (follow && !followed) follow = false
	keepInArea()
	placeBase(ts)
	const wx = !bake && params.get('wx') !== 'off' ? weatherFrom(data?.metar, params.get('wx'), data?.nowcast) : undefined
	puffs = puffs.filter((q) => ts - q.born < 3200)
	/** Clears the live canvas and draws what lies under the aircraft's labels: weather (weather.js), lights, smoke. */
	const under = () => {
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		ctx.clearRect(0, 0, W, H)
		if (wx) drawWeather(ctx, view, wx, ts, night, W, H)
		drawRabbit(ts)
		drawPuffs(ts)
		drawTrails(ts)
	}

	const sel = items.find((it) => it.id === selected)
	if (models) {
		// The 3D layer draws them, hidden by the buildings in its depth buffer.
		const drawn = []
		const shownAt = drawnNow()
		for (const it of items) {
			const s = view.project(it.x, it.y, it.z)
			// Only aircraft over the airport's area are drawn (the rest are out under the clouds); all stay listed.
			if (!inArea(it.x, it.y) || s[0] < -300 || s[0] > W + 300 || s[1] < -300 || s[1] > H + 300) {
				it.hit = undefined
				continue
			}
			const sh = shapeOf(it.ac.type, it.ac.cat)
			const k = Math.max(1, 15 / (sh.L * view.scale))
			const c = view.project(it.x, it.y, it.z + sh.zc * k)
			it.hit = { x: c[0], y: c[1], r: Math.max(10, Math.max(sh.L, sh.S) * view.scale * k * 0.5) }
			drawn.push({
				id: it.id, x: it.x, y: it.y, z: it.z, hdg: it.hdg, pitch: it.pitch, roll: it.roll, gear: it.gear ?? 1, type: it.ac.type, cat: it.ac.cat,
				paint: livery(it.ac.callsign, it.ac.flight?.code), blink: ts / 1000 + (Math.abs(it.x) % 7),
				lit: lightsFor(it.phase, it.z, it.speed, it.soon), running: !['parked', 'pushback'].includes(it.phase), towed: it.towed || (showTug && it.phase === 'parked'), ghost: it.parked?.assumed, gone: 1 - (it.fade ?? 1) * (it.shown ?? 1),
				serviced: it.phase === 'parked', parkedAgo: it.phase === 'parked' ? shownAt - (it.parked?.since ?? it.ac.seen?.onb) : undefined, pushIn: it.pushIn, phase: it.phase, stand: it.ac.stand, flaps: it.flaps, spoilers: it.spoilers, reversers: it.reversers, steer: it.steer,
			})
		}
		// The road traffic's share out and clock, as the server works them out (src/pacing.mjs), if it does.
		const pace = data?.traffic
		let roads
		if (pace?.clock) {
			roadTau = followClock(roadTau, pace.clock, serverNow(), dt)
			roads = { share: pace.share, tau: roadTau, rate: pace.clock.rate }
		}
		models.update(drawn, { view, night, sun, shadow, ways, buses, roads })
		// The live canvas is drawn again only when something on it has changed: the view, the weather's step, a
		// flashing light, smoke or a contrail fading, a label or the selected aircraft's route moving (to a quarter of
		// a pixel), or the server's latest word.
		const named = items.filter((it) => it.hit && !(it.fade < 0.5) && (labels || it.id === selected || it.id === hovered) && (!it.parked || it.id === selected || it.id === hovered))
		const flashing = night >= 0.3 || (data?.metar?.visM ?? 10_000) < RABBIT_VIS_M || /FG|BR/.test(params.get('wx') ?? '')
		const fading = puffs.length || [...trails.values()].some((t) => t.length && inArea(t.at(-1)[0], t.at(-1)[1]))
		const showing = `${view.cx} ${view.cy} ${view.scale} ${view.up} ${W} ${H} ${dpr} ${night.toFixed(2)} ${selected} ${wx ? weatherStep(wx, view, ts) : ''} ${flashing ? Math.floor(ts / 12) : ''} ${fading ? Math.floor(ts / 33) : ''} ${sel?.ac.path ? data.now : ''}` + named.map((it) => `|${it.id} ${Math.round(it.hit.x * 4)} ${Math.round(it.hit.y * 4)} ${Math.round(it.hit.r * 4)}`).join('')
		if (showing !== liveShown) {
			liveShown = showing
			placeGrain()
			under()
			if (sel?.ac.path) drawRoute(sel)
			drawNames(ctx, view, airport, night)
			for (const it of named) label(it)
		}
		next()
		return
	}
	under()

	// A building h metres tall hides the ground up to h metres behind it. Those that hide an aircraft are drawn
	// again over it, so that it passes behind them.
	const order = items.map((it) => ({ it, depth: view.depth(it.x, it.y) }))
	if (view.scale > 0.3) {
		const front = new Set()
		for (const it of items) {
			if (it.z > 40) continue
			for (const b of airport.buildings) {
				const pad = b.h + 30
				if (b.h < 5 || it.x < b.box[0] - pad || it.x > b.box[2] + pad || it.y < b.box[1] - pad || it.y > b.box[3] + pad) continue
				for (const d of [0.2, 0.5, 0.8, 1.1]) if (inside(b.poly, it.x - view.u[0] * b.h * d, it.y - view.u[1] * b.h * d)) {
					front.add(b)
					break
				}
			}
		}
		// Each takes the depth of its nearest corner, so that an aircraft standing in front of it is still drawn over it.
		for (const b of front) order.push({ b, depth: Math.min(...b.poly.map((p) => view.depth(p[0], p[1]))) })
	}
	order.sort((p, q) => q.depth - p.depth)

	if (sel?.ac.path) drawRoute(sel)
	for (const o of order) {
		if (o.b) {
			drawBuilding(ctx, view, o.b, night)
			continue
		}
		const it = o.it
		if (!inArea(it.x, it.y)) {
			it.hit = undefined
			continue
		}
		const s = view.project(it.x, it.y, it.z)
		if (s[0] < -200 || s[0] > W + 200 || s[1] < -200 || s[1] > H + 200) {
			it.hit = undefined
			continue
		}
		const f = it.ac.flight
		it.hit = drawPlane(ctx, view, {
			x: it.x, y: it.y, z: it.z, hdg: it.hdg, pitch: it.pitch, roll: it.roll, gear: it.gear ?? 1, type: it.ac.type, cat: it.ac.cat,
			paint: livery(it.ac.callsign, f?.code), night, blink: ts / 1000 + (Math.abs(it.x) % 7), shadow,
			lit: lightsFor(it.phase, it.z, it.speed), running: !['parked', 'pushback'].includes(it.phase), towed: it.towed,
			ghost: it.parked?.assumed || it.fade < 1 || it.shown < 1,
		})
	}
	for (const it of items) if (it.hit && !(it.fade < 0.5) && (labels || it.id === selected || it.id === hovered) && (!it.parked || it.id === selected || it.id === hovered)) label(it)
	next()
}

/** The approach lights' sequenced flashers ("the rabbit"): from this far out (m) to this near the threshold, this far
 * apart, the whole run in this many seconds, twice a second. */
const RABBIT_FROM_M = 900
const RABBIT_TO_M = 300
const RABBIT_EVERY_M = 30
const RABBIT_RUN_S = 0.5
/** They flash at night, or by day when the METAR's visibility is below this (m). */
const RABBIT_VIS_M = 5000

/**
 * The rabbit on the approach to the runways in use for landing: a white flash racing in along the approach lights to
 * the threshold, at night or in poor visibility.
 */
function drawRabbit(ts) {
	if (bake || !data?.runways) return
	const lowVis = (data.metar?.visM ?? 10_000) < RABBIT_VIS_M || /FG|BR/.test(params.get('wx') ?? '')
	if (night < 0.3 && !lowVis) return
	// The landing runway if one was seen in use lately, else both runways of the direction in use.
	const arr = data.runways.arr && data.now - data.runways.arr.at < 45 * 60_000 ? data.runways.arr.id : undefined
	const dir = data.runways.dir ?? '09'
	const ends = airport.runways.flatMap((r) => r.ends).filter((e) => (arr ? e.id === arr : e.id.startsWith(dir)))
	const lights = (RABBIT_FROM_M - RABBIT_TO_M) / RABBIT_EVERY_M + 1
	const k = Math.floor(((ts / 1000) % RABBIT_RUN_S) / RABBIT_RUN_S * lights)
	const size = Math.max(1.5, Math.min(4, view.scale * 6))
	ctx.fillStyle = '#ffffff'
	for (const e of ends) {
		const d = [Math.sin((e.hdg * Math.PI) / 180), Math.cos((e.hdg * Math.PI) / 180)]
		const out = RABBIT_FROM_M - k * RABBIT_EVERY_M
		const q = view.project(e.pos[0] - d[0] * out, e.pos[1] - d[1] * out, 0)
		const g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], size * 5)
		g.addColorStop(0, 'rgb(255 255 255 / 0.95)')
		g.addColorStop(0.25, 'rgb(220 235 255 / 0.55)')
		g.addColorStop(1, 'rgb(220 235 255 / 0)')
		ctx.fillStyle = g
		ctx.beginPath()
		ctx.arc(q[0], q[1], size * 5, 0, Math.PI * 2)
		ctx.fill()
	}
}

/** Tyre smoke: puffs that swell, drift a little and fade over a few seconds. */
function drawPuffs(ts) {
	for (const q of puffs) {
		const age = (ts - q.born) / 1000
		for (let i = 0; i < 3; i++) {
			const a = Math.max(0, age - i * 0.12)
			const c = view.project(q.x + i * 1.5, q.y + a * 1.2, 1 + a * 1.4)
			const r = (2 + a * 5 + i) * view.scale
			ctx.fillStyle = `rgb(235 235 232 / ${0.42 * Math.max(0, 1 - a / 3)})`
			ctx.beginPath()
			ctx.arc(c[0], c[1], Math.max(1.5, r), 0, 7)
			ctx.fill()
		}
	}
}

/** Contrails: thin white lines behind aircraft flying high, spreading and fading with age. */
function drawTrails(ts) {
	ctx.lineCap = 'round'
	for (const trail of trails.values()) {
		if (trail.length && !inArea(trail.at(-1)[0], trail.at(-1)[1])) continue
		for (let i = 1; i < trail.length; i++) {
			const a = trail[i - 1]
			const b = trail[i]
			const age = (ts - b[3]) / 50_000
			const p = view.project(a[0], a[1], a[2])
			const q = view.project(b[0], b[1], b[2])
			ctx.strokeStyle = night > 0.5 ? `rgb(200 210 230 / ${0.25 * (1 - age)})` : `rgb(255 255 255 / ${0.7 * (1 - age)})`
			ctx.lineWidth = Math.max(1, (2 + age * 30) * view.scale)
			ctx.beginPath()
			ctx.moveTo(p[0], p[1])
			ctx.lineTo(q[0], q[1])
			ctx.stroke()
		}
	}
	ctx.lineCap = 'butt'
}

/** The selected aircraft's path: where it has been, faintly, and where it is expected to go. */
function drawRoute(it) {
	const path = it.ac.path
	const line = (from, to, style, dash) => {
		ctx.beginPath()
		let started = false
		// Sampled from the line itself, every second, so that it follows its curves.
		for (let t = from; ; t = Math.min(to, t + 1)) {
			const q = at(path, t, 1).p
			const sp = view.project(q[0], q[1], q[2])
			if (started) ctx.lineTo(sp[0], sp[1])
			else ctx.moveTo(sp[0], sp[1])
			started = true
			if (t >= to) break
		}
		ctx.strokeStyle = style
		ctx.lineWidth = 2.5
		ctx.lineJoin = ctx.lineCap = 'round'
		ctx.setLineDash(dash)
		ctx.stroke()
		ctx.setLineDash([])
		return started
	}
	const end = path.at(-1)[0]
	line(path[0][0], it.tau, night > 0.5 ? 'rgb(255 255 255 / 0.25)' : 'rgb(30 45 70 / 0.25)', [])
	if (end > it.tau + 1) line(it.tau, end, night > 0.5 ? 'rgb(120 180 255 / 0.9)' : 'rgb(31 111 235 / 0.85)', [7, 6])
}

function label(it) {
	const f = it.ac.flight
	const text = f?.flight ?? it.ac.route?.flight ?? it.ac.callsign ?? it.ac.reg ?? it.id
	ctx.font = '600 11px system-ui, sans-serif'
	const w = ctx.measureText(text).width + 12
	const x = it.hit.x - w / 2
	const y = it.hit.y - it.hit.r - 22
	const strong = it.id === selected
	ctx.fillStyle = strong ? '#1f6feb' : night > 0.5 ? 'rgb(18 26 44 / 0.9)' : 'rgb(255 255 255 / 0.92)'
	ctx.beginPath()
	ctx.roundRect(x, y, w, 18, 9)
	ctx.fill()
	ctx.fillStyle = strong ? '#fff' : night > 0.5 ? '#e9eef6' : '#1d2733'
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.fillText(text, it.hit.x, y + 9.5)
}

// Panels

/** The position sources, by the server's names for them. */
const POSITION_NAMES = { adsbLol: 'adsb.lol', adsbFi: 'adsb.fi', flyItaly: 'FlyItalyADSB' }
const FEED_NAMES = { ...POSITION_NAMES, routes: 'Routes', aircraft: 'Aircraft', weather: 'Weather', nowcast: 'Weather between reports', flights: 'Airport feed' }
/** Sets an element's text, and leaves it untouched (no layout) when that is what it already says. */
const setText = (id, text) => {
	const el = $(id)
	if (el.textContent !== (text ?? '')) el.textContent = text ?? ''
	el.hidden = !text
}
/** The same for its markup: the panel is filled every second and must not be rebuilt when nothing has changed. */
const htmlOf = new Map()
const setHtml = (id, html) => {
	if (htmlOf.get(id) === html) return
	htmlOf.set(id, html)
	$(id).innerHTML = html
}
/**
 * What the page is doing, said to a screen reader (the #say region, polite) once each time it changes, not at every
 * tick of a count. `key`: the state; `text`: what to say on entering it. Coming back after trouble says so.
 */
let said
function say(key, text) {
	if (key === said) return
	const back = said?.startsWith('link') && !key.startsWith('link')
	said = key
	$('say').textContent = back ? `Back in touch with the model. ${text}` : text
}
/** Out of touch this long past the time drawn (s), the aircraft last heard are taken off the map. */
const STALE_S = 300

/** The time being drawn (ms): behind real time by the delay, as the aircraft are. */
const drawnNow = () => serverNow() - (shownDelay ?? delay()) * 1000

// One welcome per page. A warm start goes straight to the status button. Only visitors
// who actually saw a wait get the short invitation when a flight becomes drawable.
let visitStarted = false
let visitOpen = false
let visitPinned = false
let visitUntil
let visitMode
let waitLength = 0

function toggleVisit(open) {
	visitOpen = open
	$('visit').hidden = !open
	$('flight-status').setAttribute('aria-expanded', String(open))
}

function renderVisit({ issue, waitS, gathering, flights = 0 } = {}) {
	const state = visitState({ issue, connected: !!data, flights, waitS, gathering, behind: shownDelay ?? delay() })
	const live = state.key === 'live'
	const status = $('flight-status')
	status.dataset.mode = state.key
	status.setAttribute('aria-label', 'Flight status, ' + state.label)
	setText('flight-status', state.label)
	if (!visitStarted && $('intro') && !$('intro').classList.contains('gone')) return
	if (!visitStarted) {
		visitStarted = true
		toggleVisit(!live)
	}
	if (state.key !== visitMode) {
		visitUntil = live && visitOpen && !visitPinned ? performance.now() + 12000 : undefined
		visitMode = state.key
		waitLength = 0
	}
	if (visitUntil && performance.now() >= visitUntil && !$('visit').matches(':focus-within, :hover')) {
		visitUntil = undefined
		toggleVisit(false)
	}
	setText('visit-title', live && !visitUntil ? 'Flights over Bengaluru' : state.title)
	setText('visit-detail', state.detail)
	setText('visit-time', state.clock)
	const progress = $('visit-progress')
	progress.hidden = !state.seconds
	if (state.seconds) {
		waitLength = Math.max(waitLength, state.seconds)
		progress.max = waitLength
		progress.value = waitLength - state.seconds
	}
	$('visit-places').hidden = live
	$('visit-show').hidden = !live
	$('visit-terminal').hidden = !airport.buildings?.some((b) => b.name === 'Terminal 2')
	$('visit-runway').hidden = !airport.runways.length
}

function closeVisit() {
	visitPinned = false
	visitUntil = undefined
	toggleVisit(false)
	$('flight-status').focus({ preventScroll: true })
}

$('visit-close').onclick = closeVisit
$('flight-status').onclick = (e) => {
	e.stopPropagation()
	if (visitOpen && $('visit').getClientRects().length) return closeVisit()
	$('hud').classList.remove('open')
	select(undefined)
	visitUntil = undefined
	visitPinned = true
	toggleVisit(true)
	renderHud()
	$('visit-close').focus({ preventScroll: true })
}

// Reuse the map camera. An explicit tap is the only thing that moves the view.
function visitPoint(x, y, scale, z = 0) {
	const cx = x * view.r[0] + y * view.r[1]
	const cy = x * view.u[0] + y * view.u[1] + z
	const to = [cx, cy, Math.min(scale, NEAREST_PX / dpr)]
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
		fly = undefined
		Object.assign(view, { cx, cy, scale: to[2] })
	} else fly = { t0: performance.now(), from: [view.cx, view.cy, view.scale], to }
	touch()
}

$('visit-terminal').onclick = () => {
	const poly = airport.buildings.find((b) => b.name === 'Terminal 2').poly
	const centre = (i) => (Math.min(...poly.map((p) => p[i])) + Math.max(...poly.map((p) => p[i]))) / 2
	visitPoint(centre(0), centre(1), Math.min(W / 500, 1.8))
	$('visit-home').hidden = false
}
$('visit-runway').onclick = () => {
	const line = airport.runways[0].line
	const [x, y] = line[Math.floor(line.length / 2)]
	visitPoint(x, y, Math.min(W / 700, 1.3))
	$('visit-home').hidden = false
}
$('visit-home').onclick = home
$('visit-show').onclick = () => {
	if (livePoll.failures || troubleLine(data?.feeds)) return renderHud()
	const available = activeFlights(items, inArea)
	const plane = available.find((it) => it.speed > 1 && it.hit) ?? available.find((it) => it.speed > 1) ?? available[0]
	if (!plane) return renderHud()
	closeVisit()
	select(plane.id)
	visitPoint(plane.x, plane.y, 2, plane.z)
	follow = true
	countVisit?.('follow')
	renderCard()
	$('close').focus({ preventScroll: true })
}

/**
 * The panel (docs/CARDS.md §3): on its face what the page is, the time drawn, what is going on and the weather; under
 * About the data, why it is behind and by how much, which sources answer and how much of adsb.lol's allowance is used.
 */
function renderHud() {
	const behind = shownDelay ?? delay()
	const drawn = serverNow() - (behind > 15 ? behind * 1000 : 0)
	$('clock').textContent = clock.format(drawn) + ' IST'
	setText('welcome', welcome(behind))
	document.body.classList.toggle('night', night > 0.5)
	// The page's own touch with the model: how long since its last good answer, and when it asks again.
	const ageS = okAt ? Math.round((Date.now() - okAt) / 1000) : undefined
	const linkText = linkLine({ failures: livePoll.failures, status: livePoll.last?.status, error: livePoll.last?.error, retryS: Math.ceil((livePoll.dueAt - Date.now()) / 1000), ageS })
	const linkKey = linkText && `link:${livePoll.last?.status === 429 ? 'limited' : data ? 'lost' : 'none'}`
	const ready = !$('intro') || $('intro').classList.contains('gone')
	if (ready) countVisit?.('ready')
	if (!data) {
		setText('live-line', linkText ? undefined : 'Asking for the latest positions…')
		$('live-line').classList.add('wait')
		setText('trouble', linkText)
		renderVisit({ issue: linkText })
		return say(linkKey ?? 'asking', linkText ?? 'Asking for the latest positions.')
	}
	// Long out of touch, what was last heard is no longer worth showing: the aircraft go (their lines end where they were
	// last heard, so nothing is moved on from it meanwhile), and come back with the next good answer.
	// (Only while failing: a tab hidden for a while, asking nothing, keeps them until its next answer.)
	if (livePoll.failures && ageS > behind + STALE_S && movers.size) movers.clear()
	// Just woken, the server has heard nothing from as far back as the page draws: no line has begun yet, so the map is
	// empty until the drawn time reaches the first (ms).
	const active = activeFlights(items, inArea)
	const flights = active.length
	if (ready && countVisit) {
		const onScreen = active.filter(({ hit }) => hit && hit.x >= 0 && hit.y >= 0 && hit.x < W && hit.y < H)
		if (onScreen.length) countVisit('flight')
		if (onScreen.some(it => it.speed > 1)) countVisit('moving')
	}
	const r = data.runways
	const fresh = (u) => (u && data.now - u.at < 45 * 60_000 ? u.id : undefined)
	const parked = items.filter((it) => it.parked || it.phase === 'parked').length
	const waitS = behind > 15 && !flights ? nextFlight(movers.values(), drawn / 1000, inArea, fadeAt) : undefined
	const gathering = !flights && !waitS && (data.gatheringSince ?? data.watching) > drawn
	const none = !flights && !parked && !waitS && !gathering
	const line = gathering ? 'Gathering flight positions…' : liveLine({ arr: fresh(r.arr), dep: fresh(r.dep), dir: r.dir, moving: flights, parked, waitS, none })
	$('live-line').classList.toggle('wait', !!(waitS || gathering))
	setText('wx', weatherLine(data.metar))
	$('wx').title = data.metar?.raw ?? ''
	const feedTrouble = troubleLine(data.feeds)
	setText('trouble', linkText ?? feedTrouble)
	renderVisit({ issue: linkText ?? feedTrouble, waitS, gathering, flights })
	setText('live-line', linkText || feedTrouble ? undefined : line)
	say(linkKey ?? (feedTrouble ? 'feeds' : gathering ? 'gathering' : waitS ? 'catching' : flights ? 'live' : 'none'), linkText ?? feedTrouble ?? (flights ? 'Aircraft are on the map. Open flight status to find a plane.' : line))
	const used = Object.keys(POSITION_NAMES).filter((k) => data.feeds[k] && !data.feeds[k].off)
	setText('credit-short', (used.length ? used : ['adsbLol']).map((k) => POSITION_NAMES[k]).join(', '))
	if ($('d-data').open) setHtml('about', aboutData(behind, linkText || feedTrouble ? undefined : waitS))
}

/**
 * The laws (docs/LAWS.md §4.3) on what was drawn this frame, every LAW_CHECK_S of the page's clock (`now`, s): each
 * breach counted by law, and each aircraft off the paving or in a building faded out while it is (entry.shown, eased
 * over a second; `list` the movers drawn).
 */
function checkLaws(now, list) {
	if (!laws.map && airport) laws.map = lawField(airport)
	const dt = now - laws.at
	const step = Math.min(1, Math.max(0, now - (laws.eased ?? now)))
	laws.eased = now
	for (const e of list) {
		const want = e.hide ? 0 : 1
		e.shown = (e.shown ?? 1) + Math.max(-step, Math.min(step, want - (e.shown ?? 1)))
	}
	if (!laws.map || dt < LAW_CHECK_S) return
	laws.at = now
	const was = laws.was
	const now_ = new Map()
	const hide = new Set()
	const count = (law) => (laws.broken[law] = (laws.broken[law] ?? 0) + (dt > 2 ? LAW_CHECK_S : dt))
	for (const it of items) {
		if (it.fade !== undefined && it.fade <= 0) continue
		const q = { x: it.x, y: it.y, z: it.z, hdg: it.hdg, phase: it.phase, type: it.ac.type, cat: it.ac.cat, parked: !!it.parked }
		now_.set(it.id, q)
		for (const b of new Set(lawBreaches(q, dt > 2 ? undefined : was.get(it.id), dt, laws.map).map((b) => b.law))) {
			count(b)
			if (b === 1 || b === 2) hide.add(it.id)
		}
	}
	const speed = (id) => {
		const a = now_.get(id)
		const b = was.get(id)
		return a && b && dt > 0 && dt <= 2 ? Math.hypot(a.x - b.x, a.y - b.y) / dt : 0
	}
	const pr = lawPairs(items.filter((it) => now_.has(it.id)).map((it) => ({ id: it.id, hex: it.ac.hex ?? it.parked?.hex, ...now_.get(it.id) })), laws.map, speed)
	for (const k of [[5, pr.duplicates], [5, pr.runway], [6, pr.overlapping]]) if (k[1].length) count(k[0])
	for (const e of list) e.hide = hide.has(e.ac.id)
	laws.was = now_
}

/** The page's own law counts in words (docs/LAWS.md §2), for About the data. */
const LAW_WORDS = { 1: 'off the paving', 2: 'in a building', 3: 'too fast', 4: 'phase and place disagreeing', 5: 'too close on a runway', 6: 'rolling back or overlapping', 8: 'climbing or turning too hard' }
function lawLine() {
	const broken = Object.entries(laws.broken).filter(([, s]) => s >= 0.5)
	return broken.length ? broken.map(([law, s]) => `${LAW_WORDS[law] ?? `law ${law}`} ${Math.round(s)} s`).join(', ') : 'nothing drawn wrong so far'
}

/** About the data: three or four short sentences, then the figures. */
function aboutData(behind, waitS) {
	const since = watchingSince()
	const s = data.stats
	const r = data.runways
	const hosted = data.hosted
	const used = Object.keys(POSITION_NAMES).filter((k) => data.feeds[k] && !data.feeds[k].off).map((k) => POSITION_NAMES[k])
	const words = [
		`Positions come from volunteers’ receivers on the ground${used.length ? ` (${used.join(', ')})` : ''}, which pick up what each aircraft’s transponder sends out about where it is.`,
		hosted ? `This page draws them ${Math.round(behind)} s behind, and only between places an aircraft was heard: it asks for positions less often than a copy run at home, so that one day’s allowance lasts.` : `They are drawn ${Math.round(behind)} s behind, so that each new position can be fitted in smoothly.`,
		`On the ground the receivers often lose an aircraft for a minute or more (“not heard”); ${hosted ? 'it then waits where it was last heard' : 'it is then drawn along the way it was expected to go, and put right when it is heard again'}.`,
		since ? `This model began watching at ${hm(since)}: it did not see what happened before then, and shows a parked aircraft only once it has heard it.` : undefined,
		waitS ? `The first flight should appear in about ${waitS} seconds.` : undefined,
	].filter(Boolean)
	const mins = (v) => (v === undefined ? '–' : Math.round(v))
	const at = (u) => u && `${u.id} (last seen ${hm(u.at)})`
	const rows = [
		['Drawn behind', `${Math.round(behind)} s`],
		since && ['Watching since', hm(since)],
		['Last hour', `${s.landedHour} landed, ${s.departedHour} took off${s.watched ? ', as seen here' : ''}`],
		(s.taxiInMin !== undefined || s.taxiOutMin !== undefined) && ['Typical taxi', `in ${mins(s.taxiInMin)}, out ${mins(s.taxiOutMin)} min`],
		['Runways', r.arr || r.dep ? [r.arr && `landing ${at(r.arr)}`, r.dep && `departing ${at(r.dep)}`].filter(Boolean).join(', ') : `direction ${r.dir}, from the wind`],
		// docs/LAWS.md §4.3: what this page has caught itself drawing wrong since it opened, by law.
		['Drawing checked', lawLine()],
	].filter(Boolean)
	// Each source asked: a light, its name, and adsb.lol's count today and pace, or why it is off or failing.
	const extra = (f) => (f?.spent ? `: ${f.error}` : f?.why ? ` (${f.why})` : f?.of ? ` ${f.asked}/${f.of} today, every ${Math.round(f.gap / 1000)} s` : '')
	const feeds = Object.entries(FEED_NAMES).filter(([k]) => data.feeds[k] || k === 'adsbLol').map(([k, name]) => {
		const f = data.feeds[k]
		return `<span title="${esc(f?.error ?? (f ? `${f.n ?? ''} ok` : 'not asked yet'))}"><i class="dot ${f && !f.off ? (f.ok ? 'ok' : 'bad') : ''}"></i>${name}${f?.off ? ' off' : ''}${esc(extra(f))}</span>`
	}).join('')
	return `${words.map((w) => `<p>${esc(w)}</p>`).join('')}${rows.map(([k, v]) => `<div class="row"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}<div class="feeds">${feeds}</div>${data.metar?.raw ? `<div class="metar">${esc(data.metar.raw)}</div>` : ''}`
}

/** When the server began listening, if that is under an hour ago (it stops while no page is open); else undefined. */
const watchingSince = () => (data?.watching && data.now - data.watching < 3600_000 ? data.watching : undefined)

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

/** A runway's end by its name (09L), for how far out an approach is. */
const runwayEnd = (id) => airport.runways.flatMap((r) => r.ends).find((e) => e.id === id)
/** What the page adds to the server's word for a card (public/shared/cards.js flightCard). */
function cardContext(it) {
	const ac = it.ac
	const end = ac.rw && runwayEnd(ac.rw)
	// On approach: how far out, to the km. Holding: whether at the holding point, and its place in the line there.
	const km = end && it.phase === 'approach' ? Math.round(Math.hypot(it.x - end.pos[0], it.y - end.pos[1]) / 1000) : undefined
	const wait = it.phase === 'holding' ? waitingFor(it, items, airport) : {}
	return { rw: wait.rw, now: drawnNow(), heardNow: serverNow(), year: new Date(serverNow()).getUTCFullYear(), hosted: !!data?.hosted, watching: watchingSince(), km, place: wait.place, atHold: wait.atHold, pushIn: it.pushIn, known: known.get(it.id), feed: FEED_NAMES[ac.src] ?? ac.src }
}

/** How long a selected aircraft may be missing (ms) before its card says it has left: not for a blink between lines. */
const GONE_MS = 3000
let goneSince
let cardTitle
/** Whether the selected aircraft has been over the area (drawn) since its card opened: one picked on the board while
 * still far out has not left it. */
let seenIn = false
/** The card's height so far (px): it does not shrink at each poll as lines come and go, only when it is reopened. */
let reserve = 0
const keepHeight = () => {
	reserve = 0
	$('card').style.minHeight = ''
}
/** The flight card (docs/CARDS.md §4): its face, Follow, and Details closed at first. Nothing selected, no card. */
function renderCard() {
	const card = $('card')
	$('more-d').hidden = !!thing
	if (thing && !selected) {
		// A thing's card (docs/CARDS.md §4.4): what it is and what it does, nothing to follow.
		const t = thingCard(thing)
		card.style.removeProperty('--stripe')
		setHtml('face', `<div class="route">${esc(t.name)}</div><div class="doing">${esc(t.does)}</div>`)
		$('follow').hidden = true
		card.style.minHeight = ''
		card.hidden = false
		return
	}
	const found = selected && items.find((x) => x.id === selected)
	if (found && inArea(found.x, found.y)) seenIn = true
	// Gone from what the server sends, or flown out of the area where aircraft are drawn.
	const it = found && (!seenIn || inArea(found.x, found.y)) ? found : undefined
	if (!it) {
		if (selected && !card.hidden) {
			goneSince ??= performance.now()
			if (performance.now() - goneSince > GONE_MS) {
				toast(`${cardTitle} has left the area`)
				select(undefined)
			}
		} else card.hidden = true
		return
	}
	goneSince = undefined
	const c = flightCard(it, cardContext(it))
	cardTitle = c.title
	card.style.setProperty('--stripe', c.stripe)
	const line = (cls, text) => (text ? `<div class="${cls}">${esc(text)}</div>` : '')
	setHtml('face', [['who', c.who], ['route', c.route], ['sub', c.sub], ['doing', c.doing], ['arrived', c.arrived], ['plane', c.plane], ['nums', c.numbers], ['journey', c.journey]].map(([cls, t]) => line(cls, t)).join(''))
	setHtml('details', `${c.details.map(([k, v]) => `<div class="row"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}<p class="note">${esc(c.data)}</p>`)
	// A parked aircraft goes nowhere: no Follow.
	$('follow').hidden = !!it.parked
	$('follow').classList.toggle('on', follow)
	$('follow').textContent = follow ? 'Following' : 'Follow'
	card.hidden = false
	reserve = Math.max(reserve, card.offsetHeight)
	card.style.minHeight = `${reserve}px`
}
let toastTimer = 0
/** A brief word at the foot of the screen, gone after a few seconds. */
function toast(text) {
	setText('toast', text)
	clearTimeout(toastTimer)
	toastTimer = setTimeout(() => ($('toast').hidden = true), 4000)
}

let boardKind = 'arr'
/** Without the airport's feed, the board lists what is on the map: every arrival and departure being followed. */
function liveBoard() {
	const rows = items.filter((it) => !it.parked && it.ac.role === boardKind).map((it) => {
		const rt = it.ac.route
		const other = boardKind === 'arr' ? rt?.from : rt?.to
		const s = it.ac.seen ?? {}
		return { live: it.id, when: boardKind === 'arr' ? s.lan : s.atot, flight: rt?.flight ?? it.ac.callsign ?? it.ac.reg ?? it.id, city: other?.city ?? other?.code ?? it.ac.type ?? '', note: it.phase + (it.ac.stand ? ` · stand ${it.ac.stand}` : it.ac.rw ? ` · ${it.ac.rw}` : '') }
	})
	const order = ['approach', 'final', 'landing', 'taxi-in', 'parked', 'pushback', 'holding', 'taxi-out', 'lined up', 'take-off', 'climb']
	rows.sort((a, b) => order.indexOf(a.note.split(' ')[0]) - order.indexOf(b.note.split(' ')[0]))
	$('rows').innerHTML = rows.map((r) => `<div class="flight live" data-reg="${esc(r.live)}"><span class="t">${r.when ? hm(r.when) : ''}</span><span class="n">${esc(r.flight)}</span><span class="c">${esc(r.city)}</span><span class="s">${esc(r.note)}</span></div>`).join('') || '<div class="flight"><span></span><span></span><span class="c">None being followed right now.</span></div>'
}

function renderBoard() {
	if (!board) return boardFailed ? liveBoard() : undefined
	if (!board.arrivals.length && !board.departures.length) return liveBoard()
	const list = boardKind === 'arr' ? board.arrivals : board.departures
	$('rows').innerHTML = list.map((f) => {
		const liveNow = f.reg && items.some((it) => it.id === f.reg)
		const done = boardKind === 'arr' ? (f.ms.onb ? `on block ${hm(f.ms.onb)}` : f.ms.lan ? `landed ${hm(f.ms.lan)}` : f.ms.fnl ? 'on final' : f.status) : f.ms.atot ? `airborne ${hm(f.ms.atot)}` : f.ms.aobt ? `pushed ${hm(f.ms.aobt)}` : f.status
		return `<div class="flight ${liveNow ? 'live' : ''}" data-reg="${esc(f.reg ?? '')}"><span class="t">${hm(f.est ?? f.sched)}</span><span class="n">${esc(f.flight)}</span><span class="c">${esc(f.city ?? f.place)}${f.gate ? ` · ${esc(f.gate)}` : ''}</span><span class="s">${esc(done ?? '')}</span></div>`
	}).join('') || '<div class="flight"><span></span><span></span><span class="c">Nothing from the airport feed yet.</span></div>'
}
$('rows').onclick = (e) => {
	const row = e.target.closest('.flight.live')
	const it = row && items.find((x) => x.id === row.dataset.reg)
	// Opening a card does not move the map; its Follow does (docs/CARDS.md §5).
	if (it) select(it.id)
}
for (const kind of ['arr', 'dep']) $(`t-${kind}`).onclick = () => {
	boardKind = kind
	$('t-arr').classList.toggle('on', kind === 'arr')
	$('t-dep').classList.toggle('on', kind === 'dep')
	renderBoard()
}
$('d-flights').ontoggle = () => {
	if (!$('d-flights').open) return boards.stop()
	renderBoard()
	boards.kick()
}
$('d-data').ontoggle = () => renderHud()
// On a phone the panel is a title bar that opens.
$('hud-bar').onclick = () => $('hud').classList.toggle('open')
// The foot's "more" opens Credits.
$('more').onclick = (e) => {
	e.preventDefault()
	$('hud').classList.add('open')
	$('d-credits').open = true
	$('d-credits').scrollIntoView({ block: 'nearest' })
}
$('b-labels').onclick = () => $('b-labels').classList.toggle('on', (labels = !labels))
$('b-flip').onclick = () => {
	fly = easing = glide = undefined
	view.turn(view.up + 180)
	touch()
}
$('b-home').onclick = home

/** Opens the card of a thing that is not an aircraft: `kind` a THINGS entry. */
function showThing(kind) {
	select(undefined)
	thing = thingCard(kind) && kind
	renderCard()
}
function select(id) {
	if (id && id !== selected) countVisit?.('action')
	thing = undefined
	if (id !== selected) {
		follow = false
		goneSince = undefined
		seenIn = false
		$('more-d').open = false
		$('card').classList.remove('up')
		keepHeight()
	}
	selected = id
	renderCard()
}
$('close').onclick = () => select(undefined)
$('follow').onclick = () => {
	follow = !follow
	if (follow) countVisit?.('follow')
	renderCard()
}
$('more-d').ontoggle = keepHeight
// On a phone the card is a sheet: pulled up (or tapped) it shows Details, pulled down it folds them, then closes.
let gripFrom
$('grip').onpointerdown = (e) => {
	gripFrom = e.clientY
	$('grip').setPointerCapture(e.pointerId)
}
$('grip').onpointerup = (e) => {
	const dy = e.clientY - (gripFrom ?? e.clientY)
	const up = $('card').classList.contains('up')
	gripFrom = undefined
	if (dy > 20 && !up) return select(undefined)
	const want = Math.abs(dy) < 8 ? !up : dy < 0
	$('card').classList.toggle('up', want)
	$('more-d').open = want
}

// Input

const pick = (x, y) => {
	let best
	let bd = Infinity
	for (const it of items) {
		if (!it.hit) continue
		const d = Math.hypot(it.hit.x - x, it.hit.y - y)
		if (d < it.hit.r + 6 && d < bd) {
			bd = d
			best = it
		}
	}
	return best
}
/** The landmarks a click can name, as things(): the tower, the fire station and the statue, from their footprints. */
let landmarks
const landmarkThings = () =>
	(landmarks ??= airport.buildings.flatMap((b) => {
		const kind = b.name === ATC_TOWER ? 'tower' : FIRE_STATION.test(b.name ?? '') ? 'firestation' : b.kind === 'statue' ? 'statue' : undefined
		if (!kind) return []
		const ring = b.poly.slice(0, -1)
		const [x, y] = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0])
		return [{ kind, x, y, z0: 0, z1: b.h, r: Math.max(...ring.map((p) => Math.hypot(p[0] - x, p[1] - y))) * 0.8 }]
	}))
/**
 * What other than an aircraft is drawn at window point (x, y): the nearest of the 3D layer's things and the landmarks,
 * each a post from its foot to its top as the view shows it, within its own size or, for small ones, this many pixels
 * (a finger's more on a phone).
 */
const pickThing = (x, y, touch) => {
	let best
	let bd = Infinity
	for (const t of [...(models?.things() ?? []), ...landmarkThings()]) {
		const [ax, ay] = view.project(t.x, t.y, t.z0)
		const [bx, by] = view.project(t.x, t.y, t.z1)
		// The distance (px) from the point to the post's line on the screen.
		const k = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
		const d = Math.hypot(x - ax - k * (bx - ax), y - ay - k * (by - ay))
		if (d < Math.max(t.r * view.scale, touch ? 16 : 8) && d < bd) {
			bd = d
			best = t
		}
	}
	return best && thingKind(best.kind, best.from)
}
/**
 * Whether window point (x, y) is on aircraft `it` itself (its fuselage or wing, seen at up to 5 m above the ground),
 * not only within its round hit area, where its turnaround's vehicles and its jet bridge stand. One drawn larger than
 * life (from far out), or in the air, is all body.
 */
const onBody = (it, x, y) => {
	const sh = shapeOf(it.ac.type, it.ac.cat)
	if (it.z > 3 || 15 / (sh.L * view.scale) > 1) return true
	return [0, 2.5, 5].some((h) => {
		const g = view.ground(x, y + h * view.scale * TILT)
		// The fuselage from the ground to 5 m up; the wing at about 2.5 m.
		return footprint([it.x, it.y], it.hdg, it.ac.type, it.ac.cat).some((q, wing) => {
			if (wing && h !== 2.5) return false
			const d = [g[0] - q.o[0], g[1] - q.o[1]]
			return Math.abs(d[0] * q.f[0] + d[1] * q.f[1]) < q.a + 0.5 && Math.abs(d[0] * q.r[0] + d[1] * q.r[1]) < q.b + 0.5
		})
	})
}
// The map answers a finger as Google Maps does, as far as a view painted from one side can: one finger slides it and,
// lifted while moving, throws it; two fingers slide it and zoom it as they spread; a double tap zooms in and a
// two-finger tap out; and a second tap held down and slid zooms under one thumb. It is not turned or tilted by
// fingers: it is painted from 45° up and from two sides only (the button turns it round).
const fingers = new Map()
/**
 * One finger (or the mouse) down: { x, y: where it last was (px); moved: how far it has gone (px); zoom: for the
 * one-thumb zoom, the window point held still; trail: its last tenth of a second as [ms, x, y], for the throw }.
 */
let drag
/** Two fingers down: { d: how far apart (px); m: the point midway; moved: how far both have changed (px); at: since when (ms) }. */
let pinch
/**
 * The last tap by a finger: when it lifted (ms) and where (px). A finger that comes down again soon after and close by
 * starts the one-thumb zoom: held and slid up or down it zooms about that spot, and lifted without sliding it is a
 * double tap.
 */
let tapped
/** A second tap counts within this long of the first (ms) and within this far of it (px). */
const TAP_AGAIN_MS = 350
const TAP_AGAIN_PX = 40
/** The one-thumb zoom: sliding this far (px) zooms e (2.7) times. Down is in and up is out, as in Google Maps. */
const SLIDE_PX = 130
/** A double tap zooms in this many times and a two-finger tap out as many: one zoom level, as in Google Maps. */
const TAP_ZOOM = 2
/** Two fingers down for no longer than this (ms), having moved no more than this between them (px), are a two-finger tap. */
const TWO_TAP_MS = 350
const TWO_TAP_PX = 12
/** A finger lifted while moving faster than GLIDE_MIN (px/ms) throws the map, never faster than GLIDE_MAX. */
const GLIDE_MIN = 0.2
const GLIDE_MAX = 4
/** Whether the pointer last put down on the map was a finger: its double taps are handled here, not by `dblclick`. */
let byFinger = false
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** Ends the map's own motion: a zoom under way jumps to its end, and a thrown map stops where it is. */
function settle() {
	if (easing) zoomAt(easing.at[0], easing.at[1], easing.to / view.scale)
	easing = glide = undefined
}
/** Zooms `factor` times about window point (sx, sy), eased over EASE_MS; at once for those who ask for less motion. */
function zoomTo(sx, sy, factor) {
	settle()
	if (calm()) zoomAt(sx, sy, factor)
	else easing = { t0: performance.now(), from: view.scale, to: Math.max(minScale(), Math.min(NEAREST_PX / dpr, 7, view.scale * factor)), at: [sx, sy] }
	touch()
}
// A finger on the map is the map's alone. Left to itself, iOS Safari takes a second tap held down as "select the
// nearest text" (the panel's, since the map has none), shows its Copy bubble and cancels the pointer mid-gesture.
stage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })
stage.addEventListener('pointerdown', (e) => {
	stage.setPointerCapture(e.pointerId)
	fingers.set(e.pointerId, [e.clientX, e.clientY])
	fly = undefined
	settle()
	if (follow) {
		follow = false
		renderCard()
	}
	byFinger = e.pointerType === 'touch'
	if (fingers.size === 1) {
		const again = byFinger && tapped && e.timeStamp - tapped.at < TAP_AGAIN_MS && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < TAP_AGAIN_PX
		drag = { x: e.clientX, y: e.clientY, moved: 0, zoom: again ? [e.clientX, e.clientY] : undefined, trail: [[e.timeStamp, e.clientX, e.clientY]] }
	} else {
		// A second finger makes a pair; a third leaves the map alone until fingers lift.
		const [a, b] = [...fingers.values()]
		pinch = fingers.size === 2 ? { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], moved: 0, at: e.timeStamp } : undefined
		drag = undefined
		tapped = undefined
	}
})
stage.addEventListener('pointermove', (e) => {
	if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY])
	if (fingers.size === 2 && pinch) {
		const [a, b] = [...fingers.values()]
		const d = Math.hypot(a[0] - b[0], a[1] - b[1])
		const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
		pinch.moved += Math.abs(d - pinch.d) + Math.abs(m[0] - pinch.m[0]) + Math.abs(m[1] - pinch.m[1])
		// The ground midway between the fingers stays there: the map slides with the pair and zooms as they spread.
		view.cx -= (m[0] - pinch.m[0]) / view.scale
		view.cy += (m[1] - pinch.m[1]) / (view.scale * TILT)
		zoomAt(m[0], m[1], d / pinch.d)
		pinch.d = d
		pinch.m = m
	} else if (drag && fingers.size === 1) {
		const dx = e.clientX - drag.x
		const dy = e.clientY - drag.y
		drag.moved += Math.abs(dx) + Math.abs(dy)
		if (drag.zoom) zoomAt(drag.zoom[0], drag.zoom[1], Math.exp(dy / SLIDE_PX))
		else {
			view.cx -= dx / view.scale
			view.cy += dy / (view.scale * TILT)
			drag.trail.push([e.timeStamp, e.clientX, e.clientY])
			while (drag.trail.length > 2 && e.timeStamp - drag.trail[0][0] > 100) drag.trail.shift()
		}
		drag.x = e.clientX
		drag.y = e.clientY
		stage.classList.add('dragging')
		touch()
	} else {
		const it = pick(e.clientX, e.clientY)
		hovered = it?.id
		stage.classList.toggle('pointing', !!it || (e.pointerType === 'mouse' && !!pickThing(e.clientX, e.clientY)))
	}
})
const lift = (e) => {
	fingers.delete(e.pointerId)
	stage.classList.remove('dragging')
	const up = e.type === 'pointerup'
	if (pinch) {
		// Two fingers down and straight up again, hardly moved: a two-finger tap, which zooms out from midway between.
		if (up && pinch.moved < TWO_TAP_PX && e.timeStamp - pinch.at < TWO_TAP_MS) zoomTo(pinch.m[0], pinch.m[1], 1 / TAP_ZOOM)
		// The finger still down goes on sliding the map from where it is; its own lift is not a tap.
		const [rest] = [...fingers.values()]
		drag = rest && { x: rest[0], y: rest[1], moved: 5, trail: [[e.timeStamp, rest[0], rest[1]]] }
		pinch = tapped = undefined
		return
	}
	const tap = drag && drag.moved < 5 && up
	// A finger's second tap, lifted without sliding, is a double tap: one zoom level closer, there.
	if (tap && drag.zoom) zoomTo(e.clientX, e.clientY, TAP_ZOOM)
	// An aircraft under the pointer wins; else whatever else is drawn there, even within the aircraft's round hit area
	// (its vehicles stand there); else the card closes.
	else if (tap) {
		const it = pick(e.clientX, e.clientY)
		const t = !(it && onBody(it, e.clientX, e.clientY)) && pickThing(e.clientX, e.clientY, e.pointerType === 'touch')
		if (t) showThing(t)
		else select(it?.id)
	} else if (up && drag && !drag.zoom && e.pointerType === 'touch' && !calm()) {
		// A finger lifted while still moving (its last move under 60 ms ago) throws the map at the speed it had over
		// its last tenth of a second.
		const [t0, x0, y0] = drag.trail[0]
		const ms = e.timeStamp - t0
		const v = ms > 0 ? [(e.clientX - x0) / ms, (e.clientY - y0) / ms] : [0, 0]
		const speed = Math.hypot(v[0], v[1])
		if (speed > GLIDE_MIN && e.timeStamp - drag.trail.at(-1)[0] < 60) {
			const k = Math.min(1, GLIDE_MAX / speed)
			glide = { v: [v[0] * k, v[1] * k], at: performance.now() }
			touch()
		}
	}
	tapped = tap && !drag.zoom && e.pointerType === 'touch' ? { at: e.timeStamp, x: e.clientX, y: e.clientY } : undefined
	drag = undefined
}
stage.addEventListener('pointerup', lift)
stage.addEventListener('pointercancel', lift)
stage.addEventListener('wheel', (e) => {
	fly = undefined
	settle()
	e.preventDefault()
	zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)))
}, { passive: false })
stage.addEventListener('dblclick', (e) => {
	if (!byFinger) zoomAt(e.clientX, e.clientY, 1.8)
})
window.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && visitOpen && $('visit').getClientRects().length) closeVisit()
	else if (e.key === 'Escape') select(undefined)
	else if (e.key === 'h') home()
	else if (e.key === '+' || e.key === '=') zoomAt(W / 2, H / 2, 1.4)
	else if (e.key === '-') zoomAt(W / 2, H / 2, 1 / 1.4)
	else if (e.key === 'l') $('b-labels').click()
	else if (e.key === 'r') $('b-flip').click()
	else if (e.key === 'f' && selected && !$('follow').hidden) $('follow').click()
})
window.addEventListener('resize', () => {
	resize()
	touch()
})

// Start

const sky = () => {
	const forced = params.get('night')
	sun = forced !== null ? { el: 40 - 50 * Number(forced), az: 120 } : sunPosition(bake ? BAKE_AT : serverNow(), ORIGIN.lat, ORIGIN.lon)
	night = forced !== null ? Number(forced) : nightness(sun.el)
	shadow = shadowOf(sun)
}

try {
	// What is live is asked for at once, alongside the map: it needs nothing of it (and is not asked when baking).
	livePoll.kick()
	const mapRequest = fetch(`/api/airport?v=${MAP_VERSION}`)
	const groundRequest = loadGround()
	const res = await mapRequest
	$('intro-step').textContent = 'Loading the landscape…'
	if (!res.ok) throw new Error('the airport map is not ready (see data/server.log)')
	airport = prepare(await res.json())
	// The credit for what the X-Plane layout gave the map, when it did (src/xplane.mjs).
	if (airport.xplane) $('credit-more').append(document.createElement('br'), 'Stands and service roads ', Object.assign(document.createElement('a'), { href: 'https://gateway.x-plane.com/', target: '_blank', rel: 'noopener', textContent: 'X-Plane Scenery Gateway' }), ' (GPL)')
	// The tile sets' manifests (asked for as the page loaded) say which tiles there are for the first view. Without
	// them in 4 s the page starts on the painted map; the tiles show when they come.
	await Promise.race([tiles.settled, new Promise((r) => setTimeout(r, 4000))])
	resize()
	sky()
	home()
	// The first view's tiles are asked for now, and the 3D layer is built while they and the ground pictures download
	// (it used to wait for the ground pictures, and the tiles for it). Its houses and mapped trees, which are in the
	// ground pictures, are made when those come (models.js baked), and the map painted again with them.
	const first = !bake && tilesOn() ? { levels: firstTiles() } : undefined
	if (first) first.ready = Promise.all((first.levels[0] ?? []).map((key) => tiles.layer.load(key)))
	const groundReady = groundRequest.then((g) => {
		airport.ground = { ...g, field: airport.ground?.field }
		baseDrawn = vectorDrawn = undefined
	})
	$('intro-step').textContent = 'Building the terminals…'
	// The painted map alone (baking, or no tiles): the infield's colours too, before anything is drawn, as before.
	if (bake || !tilesOn()) {
		await groundReady
		airport.ground.field = await loadField().catch((err) => {
			if (bake) throw err
			console.warn('Using the base infield colours', err)
		})
	}
	if (params.get('flat') !== '1') models = createModels($('models'), airport, { bake, clouds: params.get('clouds') !== '0', turnarounds: params.get('turnaround') === '1', outline: +(params.get('outline') ?? 1), probe: params.get('probe') === '1' ? { render: false } : undefined })
	// Once it is known where the baked tiles reach, and the ground pictures have come, the 3D layer makes its trees and
	// houses (apart, those the tiles show). `?grade=0.5` fixes how much of the scene grade the live models take
	// (docs/BLEND.md); none in the bake.
	if (bake || params.has('grade')) models?.grade(bake ? 0 : Number(params.get('grade')))
	Promise.all([tiles.settled, groundReady]).then(() => models?.baked((x, y) => !!tiles.layer?.has(x, y)))
	resize()
	if (bake) {
		document.body.append(Object.assign(document.createElement('style'), { textContent: '.card, #msg, #live, #intro { display: none !important }' }))
		window.tiny = { view, airport, models, tileRange, bakeTile, maskTile, joinTiles, block, unblock, drift, matchColour, featherSeam, TILE_M }
		throw 'baking'
	}
	introUntilReady(first, groundReady)
	setInterval(() => {
		sky()
		renderHud()
		renderCard()
		if ($('d-flights').open) renderBoard()
	}, 1000)
	next()
	// For looking at the model from the console.
	window.tiny = { view, airport, get data() { return data }, get items() { return items }, get faded() { return faded }, get laws() { return laws.broken }, get models() { return models }, get tiles() { return tiles.layer }, select, showThing, pickThing, zoomAt, touch }
} catch (e) {
	if (e !== 'baking') {
		countVisit?.('failure')
		dead = true
		$('intro')?.remove()
		livePoll.stop()
		show(`Tiny BLR could not start: ${e.message}`)
	}
}

// Baking (tools/bake drives these through ?bake=1)

/** The tiles, as [i0, i1, j0, j1], that cover ground box [minX, minY, maxX, maxY] and what stands on it. */
function tileRange(b) {
	const corners = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]
	const xs = corners.map((p) => p[0] * view.r[0] + p[1] * view.r[1])
	const ys = corners.map((p) => p[0] * view.u[0] + p[1] * view.u[1])
	// Buildings reach up the view by their height: one more row above for the tallest.
	return [Math.floor(Math.min(...xs) / TILE_M[0]), Math.floor(Math.max(...xs) / TILE_M[0]), Math.floor(Math.min(...ys) / TILE_M[1]), Math.floor(Math.max(...ys) / TILE_M[1]) + 1]
}

/** Draws tile (i, j) of the static map, as a WebP data URL: TILE_PX square, drawn at twice that and scaled down. */
function bakeTile(i, j) {
	view.scale = BAKE_PPM
	view.cx = (i + 0.5) * TILE_M[0]
	view.cy = (j + 0.5) * TILE_M[1]
	paintBase()
	models?.update([], { view, night, sun, shadow })
	const out = document.createElement('canvas')
	out.width = out.height = TILE_PX
	const g = out.getContext('2d')
	g.imageSmoothingQuality = 'high'
	g.drawImage(base, 0, 0, TILE_PX, TILE_PX)
	if (models) g.drawImage($('models'), 0, 0, TILE_PX, TILE_PX)
	return out.toDataURL('image/webp', 0.9)
}

/**
 * The mask of tile (i, j), as a PNG data URL the tile's size: white where something stands on the ground (a
 * building, house, mast or lamp post, all drawn by the 3D layer; not the trees or parked cars, see models.js shadows()),
 * black where the ground shows.
 * tools/bake/compose.py takes the ground from the bake and only what stands on it from the restyle (docs/SEAMS.md).
 */
function maskTile(i, j) {
	view.scale = BAKE_PPM
	view.cx = (i + 0.5) * TILE_M[0]
	view.cy = (j + 0.5) * TILE_M[1]
	models.shadows(false)
	models.update([], { view, night, sun, shadow })
	models.shadows(true)
	const out = document.createElement('canvas')
	out.width = out.height = TILE_PX
	const g = out.getContext('2d')
	g.imageSmoothingQuality = 'high'
	// The 3D layer's picture is clear where it drew nothing: whatever it drew, however faintly, is made white.
	g.drawImage($('models'), 0, 0, TILE_PX, TILE_PX)
	g.globalCompositeOperation = 'source-in'
	g.fillStyle = '#fff'
	g.fillRect(0, 0, TILE_PX, TILE_PX)
	g.globalCompositeOperation = 'destination-over'
	g.fillStyle = '#000'
	g.fillRect(0, 0, TILE_PX, TILE_PX)
	return out.toDataURL('image/png')
}

/**
 * One tile of the next coarser level from four of this one: `urls` are the data URLs (or null where there is none) of
 * (2i, 2j), (2i+1, 2j), (2i, 2j+1) and (2i+1, 2j+1). Rows go up the view, so (…, 2j+1) is the top half.
 */
async function joinTiles(urls) {
	const out = document.createElement('canvas')
	out.width = out.height = TILE_PX
	const g = out.getContext('2d')
	g.imageSmoothingQuality = 'high'
	const half = TILE_PX / 2
	await Promise.all(
		urls.map(async (url, n) => {
			if (!url) return
			const img = new Image()
			img.src = url
			await img.decode()
			g.drawImage(img, (n % 2) * half, (1 - (n >> 1)) * half, half, half)
		}),
	)
	return out.toDataURL('image/webp', 0.9)
}

const load = async (url) => {
	const img = new Image()
	img.src = url
	await img.decode()
	return img
}

/** Four tiles (as joinTiles takes them) side by side at full size, one picture twice a tile across, as WebP. */
async function block(urls) {
	const out = document.createElement('canvas')
	out.width = out.height = 2 * TILE_PX
	const g = out.getContext('2d')
	await Promise.all(urls.map(async (url, n) => url && g.drawImage(await load(url), (n % 2) * TILE_PX, (1 - (n >> 1)) * TILE_PX)))
	return out.toDataURL('image/webp', 0.95)
}

/** A block picture (any size, scaled to twice a tile) cut back into its four tiles, in joinTiles' order, as WebP. */
async function unblock(url) {
	const img = await load(url)
	const out = document.createElement('canvas')
	out.width = out.height = TILE_PX
	const g = out.getContext('2d')
	g.imageSmoothingQuality = 'high'
	const k = img.naturalWidth / (2 * TILE_PX)
	return [0, 1, 2, 3].map((n) => {
		g.clearRect(0, 0, TILE_PX, TILE_PX)
		g.drawImage(img, (n % 2) * TILE_PX * k, (1 - (n >> 1)) * TILE_PX * k, TILE_PX * k, TILE_PX * k, 0, 0, TILE_PX, TILE_PX)
		return out.toDataURL('image/webp', 0.9)
	})
}

/** How far matchColour() pulls each channel's spread back to the original's (1 is all the way). */
const MATCH_SPREAD = 0.8

/**
 * Picture `b` with its colours brought back to picture `a`'s: in each of red, green and blue, its average set to a's
 * and its spread most of the way to a's. A restyle keeps its painted detail, but every block keeps the bake's palette,
 * so that neighbouring blocks do not differ in tint. Returns a PNG data URL the size of `b`.
 */
async function matchColour(a, b) {
	const stats = (img, w, h) => {
		const c = document.createElement('canvas')
		c.width = w
		c.height = h
		const g = c.getContext('2d')
		g.drawImage(img, 0, 0, w, h)
		const d = g.getImageData(0, 0, w, h)
		const mean = [0, 0, 0]
		const sd = [0, 0, 0]
		const n = w * h
		for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mean[k] += d.data[i * 4 + k] / n
		for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sd[k] += (d.data[i * 4 + k] - mean[k]) ** 2 / n
		return { g, d, mean, sd: sd.map(Math.sqrt) }
	}
	const [ia, ib] = await Promise.all([load(a), load(b)])
	const A = stats(ia, 512, 512)
	const B = stats(ib, ib.naturalWidth, ib.naturalHeight)
	const px = B.d.data
	for (let i = 0; i < px.length; i += 4)
		for (let k = 0; k < 3; k++) {
			const spread = 1 + (A.sd[k] / (B.sd[k] || 1) - 1) * MATCH_SPREAD
			px[i + k] = A.mean[k] + (px[i + k] - B.mean[k]) * spread
		}
	B.g.putImageData(B.d, 0, 0)
	return B.g.canvas.toDataURL('image/png')
}

/** Pixels across which drift() compares two pictures, and how far (in those pixels) it looks for a shift. */
const DRIFT_PX = 256
const DRIFT_REACH = 4

/**
 * How well picture `b` keeps the shapes of picture `a`: both are reduced to their edges (where brightness changes) and
 * correlated, unshifted and shifted up to DRIFT_REACH pixels each way. Returns { at: correlation unshifted (1 is the
 * same edges), best: the best correlation, shift: [dx, dy] where it is best }. A restyle that moved its buildings
 * correlates best somewhere other than [0, 0].
 */
async function drift(a, b) {
	const edges = async (url) => {
		const c = document.createElement('canvas')
		c.width = c.height = DRIFT_PX
		const g = c.getContext('2d')
		g.drawImage(await load(url), 0, 0, DRIFT_PX, DRIFT_PX)
		const d = g.getImageData(0, 0, DRIFT_PX, DRIFT_PX).data
		const lum = new Float32Array(DRIFT_PX * DRIFT_PX)
		for (let i = 0; i < lum.length; i++) lum[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]
		const e = new Float32Array(lum.length)
		for (let y = 1; y < DRIFT_PX - 1; y++)
			for (let x = 1; x < DRIFT_PX - 1; x++) {
				const at = (dx, dy) => lum[(y + dy) * DRIFT_PX + x + dx]
				const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1)
				const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1)
				e[y * DRIFT_PX + x] = Math.hypot(gx, gy)
			}
		let mean = 0
		for (const v of e) mean += v / e.length
		let sd = 0
		for (const v of e) sd += (v - mean) ** 2 / e.length
		sd = Math.sqrt(sd) || 1
		const z = e.map((v) => (v - mean) / sd)
		z.energy = mean
		return z
	}
	const [ea, eb] = await Promise.all([edges(a), edges(b)])
	const m = DRIFT_REACH + 1
	const score = (dx, dy) => {
		let s = 0
		let n = 0
		for (let y = m; y < DRIFT_PX - m; y++)
			for (let x = m; x < DRIFT_PX - m; x++) {
				s += ea[y * DRIFT_PX + x] * eb[(y + dy) * DRIFT_PX + x + dx]
				n++
			}
		return s / n
	}
	let best = { best: -Infinity, shift: [0, 0] }
	for (let dy = -DRIFT_REACH; dy <= DRIFT_REACH; dy++)
		for (let dx = -DRIFT_REACH; dx <= DRIFT_REACH; dx++) {
			const v = score(dx, dy)
			if (v > best.best) best = { best: v, shift: [dx, dy] }
		}
	// `energy`: how much edge picture `a` has at all (mean edge strength); open ground has little, and nothing to drift.
	return { at: score(0, 0), ...best, energy: ea.energy, energyB: eb.energy }
}

/**
 * Picture `fix` laid over picture `base` (both a block, twice a tile across) in a band along the middle, fading out
 * either side: full strength over the middle SEAM_FULL of the width (across a vertical join) or height (a horizontal
 * one), none beyond the middle SEAM_REACH. The rest of `base` is kept as it was. As PNG.
 */
const SEAM_FULL = 0.25
const SEAM_REACH = 0.5
async function featherSeam(base, fix, vertical) {
	const [b, f] = await Promise.all([load(base), load(fix)])
	const size = 2 * TILE_PX
	const out = document.createElement('canvas')
	out.width = out.height = size
	const g = out.getContext('2d')
	g.drawImage(b, 0, 0, size, size)
	const band = document.createElement('canvas')
	band.width = band.height = size
	const h = band.getContext('2d')
	h.drawImage(f, 0, 0, size, size)
	h.globalCompositeOperation = 'destination-in'
	const grad = vertical ? h.createLinearGradient(0, 0, size, 0) : h.createLinearGradient(0, 0, 0, size)
	const edge = (1 - SEAM_REACH) / 2
	const full = (1 - SEAM_FULL) / 2
	grad.addColorStop(0, 'rgba(0,0,0,0)')
	grad.addColorStop(edge, 'rgba(0,0,0,0)')
	grad.addColorStop(full, 'rgba(0,0,0,1)')
	grad.addColorStop(1 - full, 'rgba(0,0,0,1)')
	grad.addColorStop(1 - edge, 'rgba(0,0,0,0)')
	grad.addColorStop(1, 'rgba(0,0,0,0)')
	h.fillStyle = grad
	h.fillRect(0, 0, size, size)
	g.drawImage(band, 0, 0)
	return out.toDataURL('image/png')
}
