// Stepping the page over a recording on a clock of its own, shared by tools/harness/overlaps.mjs and laws.mjs.
// The harness server (serve.mjs) is started on the recording; each stretch of it (a gap over 20 s is the recording
// paused, as tools/replay.mjs has it) is run from a freshly opened page, as someone opening the page then would see
// it, and for 6 s after its last poll. Needs Playwright (a devDependency; npx playwright install chromium).
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { footprint } from '../../public/shared/footprint.js'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** A gap between polls longer than this (ms) is the recording paused. */
export const PAUSE_MS = 20_000
/** Each stretch runs on this long (ms) after its last poll. */
export const AFTER_MS = 6000
/** Aircraft higher than this (m) are in the air, over whatever is under them. */
export const GROUND_M = 1

/** The stretches of a recording's polls: [{ from, to }], Unix ms, each run on `after` ms past its last poll. */
export function stretches(polls, after = AFTER_MS, pause = PAUSE_MS) {
	const out = []
	for (const p of polls) {
		const last = out.at(-1)
		if (last && p.now - last.to <= pause) last.to = p.now
		else out.push({ from: p.now, to: p.now })
	}
	// Each runs on `after` past its last poll, but never into the next: a page opened for the next stretch must not
	// be drawn from a model that has already taken in polls after its start, nor a moment counted twice.
	out.forEach((s, i) => (s.to = Math.min(s.to + after, out[i + 1]?.from ?? Infinity)))
	return out
}

/**
 * Keeps an aircraft's report only `ground` ms (on the ground) or `air` ms (in the air) or more after the last kept, as
 * thin as the hosted page's sources are (docs/POSITIONS.md §3.2; tools/replay.mjs --thin-ground, --thin-air). Changes
 * and returns `polls`.
 */
export function thin(polls, { ground = 0, air = 0 } = {}) {
	if (!ground && !air) return polls
	const kept = new Map() // hex -> time of the last report kept
	for (const p of polls) {
		p.reports = p.reports.filter((r) => {
			const gap = r.ground ? ground : air
			const had = kept.get(r.hex)
			if (gap && had !== undefined && r.t - had < gap && r.t !== had) return false
			kept.set(r.hex, r.t)
			return true
		})
	}
	return polls
}

/**
 * The page's clock, put in before any of its scripts (`start`: Unix ms). Time stands still but for
 * __clock.advance(ms), which runs the timers falling due, waiting for each ask of the server to be answered, and then
 * the frame asked for. Asks of /api/ carry the time (header x-now) for serve.mjs.
 */
export function CLOCK(start) {
	let now = start
	const realFetch = window.fetch.bind(window)
	const realTimeout = window.setTimeout.bind(window)
	Date.now = () => now
	performance.now = () => now - start
	const timers = new Map()
	let seq = 1
	const add = (fn, d, a, every) => {
		const id = seq++
		timers.set(id, { id, at: now + Math.max(0, +d || 0), fn, a, every })
		return id
	}
	window.setTimeout = (fn, d, ...a) => add(fn, d, a)
	window.setInterval = (fn, d, ...a) => add(fn, d, a, Math.max(1, +d || 0))
	window.clearTimeout = window.clearInterval = (id) => timers.delete(id)
	const frames = new Map()
	let fid = 1
	window.requestAnimationFrame = (cb) => (frames.set(fid, cb), fid++)
	window.cancelAnimationFrame = (id) => frames.delete(id)
	let asking = 0
	window.fetch = async (input, init = {}) => {
		const url = String(input instanceof Request ? input.url : input)
		if (!url.includes('/api/')) return realFetch(input, init)
		asking++
		try {
			const res = await realFetch(input, { ...init, headers: { ...init.headers, 'x-now': String(now) } })
			return new Response(await res.arrayBuffer(), { status: res.status })
		} finally {
			asking--
		}
	}
	const settle = async () => {
		for (let k = 0; k < 2000 && asking; k++) await new Promise((r) => realTimeout(r, 2))
		for (let k = 0; k < 3; k++) await new Promise((r) => realTimeout(r, 0))
	}
	window.__clock = {
		now: () => now,
		settle,
		async advance(ms) {
			const end = now + ms
			for (;;) {
				let due
				for (const t of timers.values()) if (t.at <= end && (!due || t.at < due.at || (t.at === due.at && t.id < due.id))) due = t
				if (!due) break
				now = Math.max(now, due.at)
				if (due.every) due.at += due.every
				else timers.delete(due.id)
				if (typeof due.fn === 'function') due.fn(...due.a)
				await settle()
			}
			now = end
			const cbs = [...frames.values()]
			frames.clear()
			for (const cb of cbs) cb(now - start)
			await settle()
		},
	}
}

/**
 * Starts serve.mjs on the recording `file` at `port`, with `env` added (HOSTED, THIN_GROUND, THIN_AIR: see serve.mjs);
 * resolves once it listens.
 */
export function serve(file, port, env = {}) {
	const child = spawn(process.execPath, [path.join(root, 'tools/harness/serve.mjs'), '0', String(port)], { env: { ...process.env, RECORDING: file, ...env }, stdio: ['ignore', 'pipe', 'inherit'] })
	return new Promise((resolve, reject) => {
		child.stdout.on('data', (d) => /harness at/.test(d) && resolve(child))
		child.on('exit', (code) => reject(new Error(`serve.mjs exited (${code})`)))
	})
}

/** Headless Chrome, drawing WebGL in software. (Playwright is loaded only here: serve.mjs uses this file too.) */
export const launch = async () => (await import('playwright')).chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

/** By default, what is read of the page each step: the probe's frame (public/models.js createModels). */
const probeFrame = () => window.tiny.models.probe.frame || []

/**
 * Runs stretch `seg` on a fresh page of `browser` at `port`, stepping `stepMs` at a time: each step, `look(got, t)`
 * with what `grab` (run in the page) returns, at Unix ms t. Stops after `steps` steps (all of the stretch when
 * undefined) and then returns the page still open; else closes it.
 */
export async function run(browser, port, seg, stepMs, look, { steps, grab = probeFrame } = {}) {
	const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
	page.on('pageerror', (e) => console.error(`page error: ${e.message}`))
	// (A shader that does not compile is only logged, not thrown.)
	page.on('console', (m) => m.type() === 'error' && console.error(`page console: ${m.text().slice(0, 400)}`))
	await page.addInitScript(CLOCK, seg.from)
	await page.goto(`http://localhost:${port}/?probe=1&night=0&clouds=0`)
	// (Not waitForFunction: it polls by animation frames, which this clock holds back.)
	for (let k = 0; !(await page.evaluate(() => !!(window.tiny?.models?.probe && window.tiny.data))); k++) {
		if (k > 600) throw new Error('the page did not start')
		await page.waitForTimeout(100)
	}
	await page.evaluate(() => window.__clock.settle())
	const n = steps ?? Math.ceil((seg.to - seg.from) / stepMs)
	const step = `(ms) => window.__clock.advance(ms).then(() => (${grab})())`
	for (let k = 1; k <= n; k++) look(await page.evaluate(`(${step})(${stepMs})`), seg.from + k * stepMs)
	if (steps !== undefined) return page
	await page.close()
}

/** Turns the page to look close up at `mid` (map metres) at `scale`, and lets the tiles for it come in. */
export async function frameOn(page, mid, scale) {
	await page.evaluate(([mid, scale]) => {
		const t = window.tiny
		const v = t.view
		document.getElementById('intro')?.remove()
		t.models.probe.render = true
		v.scale = scale
		v.cx = mid[0] * v.r[0] + mid[1] * v.r[1]
		v.cy = mid[0] * v.u[0] + mid[1] * v.u[1]
	}, [mid, scale])
	// Frames of the same moment (no time passes) while the tiles for the close view come in.
	for (let n = 0; n < 12; n++) {
		await page.evaluate(() => (window.tiny.touch(), window.__clock.advance(0)))
		await page.waitForTimeout(250)
	}
}

/** Outlines map polygons on the page (each a list of [x, y], map metres) in the colours given, over everything. */
export async function outline(page, polys, colours = ['#e5212b', '#1f6feb']) {
	await page.evaluate(([polys, colours]) => {
		const v = window.tiny.view
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:50;pointer-events:none')
		polys.forEach((pts, i) => {
			const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
			poly.setAttribute('points', pts.map(([x, y]) => v.project(x, y, 0).join(',')).join(' '))
			poly.setAttribute('style', `fill:none;stroke:${colours[i % colours.length]};stroke-width:1.5;stroke-dasharray:4 3`)
			svg.append(poly)
		})
		document.body.append(svg)
	}, [polys, colours])
}

const dot = (u, v) => u[0] * v[0] + u[1] * v[1]
const reach = (q, ax) => Math.abs(q.a * dot(q.f, ax)) + Math.abs(q.b * dot(q.r, ax))
/** How deep two lists of rectangles overlap (m, the least push that parts the deepest pair; 0 when apart): footprint.js overlap's test. */
export function depth(A, B) {
	let best = 0
	for (const a of A)
		for (const b of B) {
			let least = Infinity
			for (const ax of [a.f, a.r, b.f, b.r]) least = Math.min(least, reach(a, ax) + reach(b, ax) - Math.abs(dot([b.o[0] - a.o[0], b.o[1] - a.o[1]], ax)))
			best = Math.max(best, least)
		}
	return best
}
/** A rectangle's corners ({ o, f, r, a, b }), map metres. */
export const corners = (q) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([sa, sb]) => [q.o[0] + q.f[0] * q.a * sa + q.r[0] * q.b * sb, q.o[1] + q.f[1] * q.a * sa + q.r[1] * q.b * sb])
/** The probe's records as things with rectangles ({ o, f, r, a, b }); aircraft in the air left out. */
export function things(frame) {
	const out = []
	for (const q of frame) {
		if (q.cls === 'aircraft') {
			if (q.z > GROUND_M) continue
			out.push({ ...q, rects: footprint([q.x, q.y], q.hdg, q.type, q.cat) })
		} else out.push({ ...q, rects: [{ o: q.o, f: q.f, r: [q.f[1], -q.f[0]], a: q.a, b: q.b }] })
	}
	return out
}

/** Every pair of `list` (things with rects) whose boxes meet, found through a grid of CELL_M squares: [i, j]. */
const CELL_M = 30
export function nearPairs(list) {
	const cells = new Map()
	list.forEach((t, i) => {
		let box = [Infinity, Infinity, -Infinity, -Infinity]
		for (const q of t.rects) {
			const ex = Math.abs(q.a * q.f[0]) + Math.abs(q.b * q.r[0])
			const ey = Math.abs(q.a * q.f[1]) + Math.abs(q.b * q.r[1])
			box = [Math.min(box[0], q.o[0] - ex), Math.min(box[1], q.o[1] - ey), Math.max(box[2], q.o[0] + ex), Math.max(box[3], q.o[1] + ey)]
		}
		for (let cx = Math.floor(box[0] / CELL_M); cx <= Math.floor(box[2] / CELL_M); cx++)
			for (let cy = Math.floor(box[1] / CELL_M); cy <= Math.floor(box[3] / CELL_M); cy++) {
				const key = cx * 100_000 + cy
				if (!cells.has(key)) cells.set(key, [])
				cells.get(key).push(i)
			}
	})
	const seen = new Set()
	const out = []
	for (const ids of cells.values())
		for (let x = 0; x < ids.length; x++)
			for (let y = x + 1; y < ids.length; y++) {
				const [i, j] = ids[x] < ids[y] ? [ids[x], ids[y]] : [ids[y], ids[x]]
				const key = i * 1e6 + j
				if (seen.has(key)) continue
				seen.add(key)
				out.push([i, j])
			}
	return out
}

// What tools/harness/overlaps.mjs counts (and laws.mjs as law 7): which pairs of drawn things may not overlap.
/**
 * Turnaround vehicles meant to touch their aircraft once at work on their spot: belt loaders at the holds, the
 * catering truck at a door, the fuel dispenser under the wing, the stairs at the forward door, and the ground power
 * unit, whose model has its cable reaching 3.5 m to its left, to the nose. Any other overlap with its own aircraft
 * counts (row e): any vehicle while it drives in or away, the baggage train and the bus anywhere, a marshaller or a
 * wing walker anywhere. The pushback tug is under the nose by design and never counts.
 */
export const OWN_SPOT_OK = new Set(['belt', 'belt2', 'catering', 'fuel', 'stairs', 'gpu'])
/** The turnaround's `tug` (aircraft3d.js SERVICE) is the baggage tractor and its carts, not the pushback tug. */
export const say = (kind) => (kind === 'tug' ? 'baggage train' : kind)
export const VEHICLES = new Set(['road', 'airside', 'crew', 'pushtug'])
/** The rows of the table, in order. */
export const ROWS = { 'a road': 'aircraft × road vehicle (public roads)', 'a airside': 'aircraft × airside service vehicle (service roads)', b: "aircraft × another aircraft's turnaround vehicle, bus, tug or people", c: 'vehicle × vehicle', d: 'vehicle × jet bridge', e: 'vehicle or person under its own aircraft where it should not be' }
/** Which row (and part of it) a pair of things counts in, or undefined when it does not count. */
export function rowOf(p, q) {
	if (p.cls === 'aircraft' || q.cls === 'aircraft') {
		const [ac, o] = p.cls === 'aircraft' ? [p, q] : [q, p]
		if (o.cls === 'road') return { row: 'a road', sub: o.kind }
		if (o.cls === 'airside') return { row: 'a airside', sub: o.kind }
		if (!['crew', 'pushtug', 'person'].includes(o.cls)) return
		if (o.own !== ac.id) return { row: 'b', sub: say(o.kind) }
		// Its own aircraft: the pushback tug is meant to be under the nose, and some vehicles at work touch it.
		if (o.cls === 'pushtug' || (o.cls === 'crew' && o.spot && OWN_SPOT_OK.has(o.kind))) return
		return { row: 'e', sub: `${say(o.kind)}${o.cls === 'crew' ? (o.spot ? ' on its spot' : ' driving') : ''}, aircraft ${ac.phase}` }
	}
	const pb = p.cls.startsWith('bridge')
	if (pb || q.cls.startsWith('bridge')) {
		const [br, o] = pb ? [p, q] : [q, p]
		if (!VEHICLES.has(o.cls) || o.cls.startsWith('bridge')) return
		if (br.cls === 'bridge-high' && o.z1 <= br.z0) return
		return { row: 'd', sub: `${o.cls} × ${br.cls === 'bridge-ground' ? 'bridge on the ground (post, wheels, walkway leg)' : 'bridge held up (taller than its floor)'}` }
	}
	if (p.cls === 'person' && q.cls === 'person') return
	if (!(VEHICLES.has(p.cls) || p.cls === 'person') || !(VEHICLES.has(q.cls) || q.cls === 'person')) return
	const [a, b] = [p.cls, q.cls].sort()
	return { row: 'c', sub: `${a} × ${b}${p.own && p.own === q.own ? ', same aircraft' : p.own && q.own ? ', different aircraft' : ''}` }
}
