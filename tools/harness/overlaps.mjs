// Counts how long drawn things overlap on the ground, over a recording, by the kinds of thing: an aircraft and a road
// vehicle or an airside service vehicle, an aircraft and another aircraft's turnaround vehicles (the waiting bus
// among them), two vehicles, a vehicle and a jet bridge, and a vehicle or person under its own aircraft where it
// should not be (see OWN_SPOT_OK). Then screenshots the worst case of each kind.
// usage: node tools/harness/overlaps.mjs [--polls file.ndjson] [--step s] [--port n] [--shots dir] [--json out.json] [--no-shots]
// It runs tools/harness/serve.mjs itself and opens the page with ?probe=1 on a clock of its own (CLOCK below), which
// it steps `--step` seconds at a time (default 0.25 s: a frame every quarter second, each counting that long). Each
// stretch of the recording (a gap over 20 s is the recording paused, as tools/replay.mjs has it) is run from a
// freshly opened page, as someone opening the page then would see it, and for 6 s after its last poll.
// The page's probe (public/models.js createModels) lays out every frame's aircraft, vehicles, people and jet bridge
// parts in map metres as if seen close up: every turnaround vehicle, marshaller and road vehicle out, wherever the
// view is. Aircraft are their footprints (public/shared/footprint.js: fuselage and wing rectangles); everything
// else the rectangle round its model. Two overlap when those rectangles do by any amount (no margin). Only aircraft
// on the ground (under 1 m up) count, and a vehicle no taller than a jet bridge's floor passes under its tunnel.
// Needs Playwright (a devDependency; npx playwright install chromium).
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { footprint } from '../../public/shared/footprint.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const pollsFile = path.resolve(opt('polls', path.join(root, 'tools/fixtures/positions.ndjson')))
const name = path.basename(pollsFile, '.ndjson')
const STEP_MS = Math.round(+opt('step', 0.25) * 1000)
const port = opt('port', '8897')
const shotDir = path.resolve(opt('shots', path.join(root, 'out/overlaps')))
const polls = readFileSync(pollsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
/** A gap between polls longer than this (ms) is the recording paused. */
const PAUSE_MS = 20_000
/** Each stretch runs on this long (ms) after its last poll. */
const AFTER_MS = 6000
/** Aircraft higher than this (m) are in the air, over whatever is under them. */
const GROUND_M = 1
/**
 * Turnaround vehicles meant to touch their aircraft once at work on their spot: belt loaders at the holds, the
 * catering truck at a door, the fuel dispenser under the wing, the stairs at the forward door, and the ground power
 * unit, whose model has its cable reaching 3.5 m to its left, to the nose. Any other overlap with its own aircraft
 * counts (row e): any vehicle while it drives in or away, the baggage train and the bus anywhere, a marshaller or a
 * wing walker anywhere. The pushback tug is under the nose by design and never counts.
 */
const OWN_SPOT_OK = new Set(['belt', 'belt2', 'catering', 'fuel', 'stairs', 'gpu'])
/** The turnaround's `tug` (aircraft3d.js SERVICE) is the baggage tractor and its carts, not the pushback tug. */
const say = (kind) => (kind === 'tug' ? 'baggage train' : kind)
const VEHICLES = new Set(['road', 'airside', 'crew', 'pushtug'])
/** The rows of the table, in order. */
const ROWS = { 'a road': 'aircraft × road vehicle (public roads)', 'a airside': 'aircraft × airside service vehicle (service roads)', b: "aircraft × another aircraft's turnaround vehicle, bus, tug or people", c: 'vehicle × vehicle', d: 'vehicle × jet bridge', e: 'vehicle or person under its own aircraft where it should not be' }

const segments = []
for (const p of polls) {
	const last = segments.at(-1)
	if (last && p.now - last.to <= PAUSE_MS) last.to = p.now
	else segments.push({ from: p.now, to: p.now })
}
for (const s of segments) s.to += AFTER_MS

/**
 * The page's clock, put in before any of its scripts (`start`: Unix ms). Time stands still but for
 * __clock.advance(ms), which runs the timers falling due, waiting for each ask of the server to be answered, and then
 * the frame asked for. Asks of /api/ carry the time (header x-now) for serve.mjs.
 */
function CLOCK(start) {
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

/** Starts serve.mjs on the recording, at its first poll; resolves once it listens. */
function serve() {
	const child = spawn(process.execPath, [path.join(root, 'tools/harness/serve.mjs'), '0', port], { env: { ...process.env, RECORDING: pollsFile }, stdio: ['ignore', 'pipe', 'inherit'] })
	return new Promise((resolve, reject) => {
		child.stdout.on('data', (d) => /harness at/.test(d) && resolve(child))
		child.on('exit', (code) => reject(new Error(`serve.mjs exited (${code})`)))
	})
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

/**
 * Runs stretch `seg` on a fresh page: each step, `look(frame, t)` with the probe's frame at Unix ms t. Stops after
 * `steps` steps (all of the stretch when undefined) and then returns the page still open; else closes it.
 */
async function run(seg, look, steps) {
	const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
	page.on('pageerror', (e) => console.error(`page error: ${e.message}`))
	await page.addInitScript(CLOCK, seg.from)
	await page.goto(`http://localhost:${port}/?probe=1&night=0&clouds=0`)
	// (Not waitForFunction: it polls by animation frames, which this clock holds back.)
	for (let k = 0; !(await page.evaluate(() => !!(window.tiny?.models?.probe && window.tiny.data))); k++) {
		if (k > 600) throw new Error('the page did not start')
		await page.waitForTimeout(100)
	}
	await page.evaluate(() => window.__clock.settle())
	const n = steps ?? Math.ceil((seg.to - seg.from) / STEP_MS)
	for (let k = 1; k <= n; k++) {
		const frame = await page.evaluate((ms) => window.__clock.advance(ms).then(() => window.tiny.models.probe.frame || []), STEP_MS)
		look(frame, seg.from + k * STEP_MS)
	}
	if (steps !== undefined) return page
	await page.close()
}

const dot = (u, v) => u[0] * v[0] + u[1] * v[1]
const reach = (q, ax) => Math.abs(q.a * dot(q.f, ax)) + Math.abs(q.b * dot(q.r, ax))
/** How deep two lists of rectangles overlap (m, the least push that parts the deepest pair; 0 when apart): footprint.js overlap's test. */
function depth(A, B) {
	let best = 0
	for (const a of A)
		for (const b of B) {
			let least = Infinity
			for (const ax of [a.f, a.r, b.f, b.r]) least = Math.min(least, reach(a, ax) + reach(b, ax) - Math.abs(dot([b.o[0] - a.o[0], b.o[1] - a.o[1]], ax)))
			best = Math.max(best, least)
		}
	return best
}
/** The probe's records as things with rectangles ({ o, f, r, a, b }); aircraft in the air left out. */
function things(frame) {
	const out = []
	for (const q of frame) {
		if (q.cls === 'aircraft') {
			if (q.z > GROUND_M) continue
			out.push({ ...q, rects: footprint([q.x, q.y], q.hdg, q.type, q.cat) })
		} else out.push({ ...q, rects: [{ o: q.o, f: q.f, r: [q.f[1], -q.f[0]], a: q.a, b: q.b }] })
	}
	return out
}
/** Which row (and part of it) a pair of things counts in, or undefined when it does not count. */
function rowOf(p, q) {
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
/** Every overlapping pair in a frame, found through a grid of CELL_M squares. */
const CELL_M = 30
function overlaps(list) {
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
				const r = rowOf(list[i], list[j])
				if (!r) continue
				const d = depth(list[i].rects, list[j].rects)
				if (d > 0) out.push({ ...r, p: list[i], q: list[j], d })
			}
	return out
}

const ist = (ms) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(11, 19) + ' IST'
const into = (ms) => `${((ms - polls[0].now) / 1000).toFixed(2)} s in`
const label = (t) => `${t.cls === 'aircraft' ? `aircraft ${t.id} (${t.type ?? '?'}, ${t.phase})` : `${say(t.kind)} "${t.id}"${t.own && !t.id.startsWith(t.own) ? ` of ${t.own}` : ''}`} at ${Math.round(t.cls === 'aircraft' ? t.x : t.o[0])},${Math.round(t.cls === 'aircraft' ? t.y : t.o[1])}`

const rows = new Map() // row or row|sub -> { s: seconds with any, pairS: pair-seconds, pairs: Set }
const pairs = new Map() // row|ids -> { row, sub, frames, worst: { d, t, seg, k, p, q } }
const tally = (key, pairKey) => {
	if (!rows.has(key)) rows.set(key, { s: 0, pairS: 0, pairs: new Set(), hit: -1 })
	const r = rows.get(key)
	r.pairS += STEP_MS / 1000
	r.pairs.add(pairKey)
	return r
}
let frames = 0
const t0 = Date.now()
let server = await serve()
// (The server goes with this, however this ends.)
process.on('exit', () => server.kill())
for (const [si, seg] of segments.entries()) {
	let k = 0
	await run(seg, (frame, t) => {
		k++
		frames++
		for (const o of overlaps(things(frame))) {
			const ids = [o.p.id, o.q.id].sort().join(' | ')
			for (const key of [o.row, `${o.row}|${o.sub}`]) {
				const r = tally(key, ids)
				if (r.hit !== frames) (r.hit = frames), (r.s += STEP_MS / 1000)
			}
			const pk = `${o.row}|${o.sub}|${ids}`
			const pr = pairs.get(pk) ?? pairs.set(pk, { row: o.row, sub: o.sub, ids, frames: 0, worst: { d: 0 } }).get(pk)
			pr.frames++
			if (o.d > pr.worst.d) pr.worst = { d: o.d, t, seg: si, k, p: o.p, q: o.q }
		}
	})
	console.error(`${name}: stretch ${si + 1}/${segments.length} (${((seg.to - seg.from) / 1000).toFixed(0)} s) done, ${frames} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}
server.kill()

// The worst pair of each row, and of each part of a row: the longest overlapping, then the deepest.
const worst = {}
const worstSub = {}
const worse = (p, w) => !w || p.frames > w.frames || (p.frames === w.frames && p.worst.d > w.worst.d)
for (const p of pairs.values()) {
	if (worse(p, worst[p.row])) worst[p.row] = p
	if (worse(p, worstSub[`${p.row}|${p.sub}`])) worstSub[`${p.row}|${p.sub}`] = p
}
const seconds = frames * STEP_MS / 1000
console.log(`\n${name}: ${segments.length} stretches, ${seconds.toFixed(0)} s drawn, a frame every ${STEP_MS} ms`)
console.log('row | seconds with any overlap | pair-seconds | distinct pairs')
for (const row of Object.keys(ROWS)) {
	const r = rows.get(row)
	console.log(`${row}: ${ROWS[row]} | ${(r?.s ?? 0).toFixed(2)} | ${(r?.pairS ?? 0).toFixed(2)} | ${r?.pairs.size ?? 0}`)
	for (const [key, s] of [...rows].filter(([key]) => key.startsWith(`${row}|`)).sort((a, b) => b[1].pairS - a[1].pairS)) console.log(`    ${key.slice(row.length + 1)} | ${s.s.toFixed(2)} | ${s.pairS.toFixed(2)} | ${s.pairs.size}`)
}
console.log('\nworst of each row (longest overlapping pair; its deepest moment):')
for (const row of Object.keys(ROWS)) {
	const w = worst[row]
	if (!w) continue
	const { p, q, d, t } = w.worst
	console.log(`${row}: ${label(p)} with ${label(q)}: ${((w.frames * STEP_MS) / 1000).toFixed(2)} s overlapping, deepest ${d.toFixed(2)} m at ${ist(t)} (${into(t)})`)
}
console.log('\nworst of each part of a row:')
for (const [key, w] of Object.entries(worstSub).sort()) {
	const { p, q, d, t } = w.worst
	console.log(`${key}: ${label(p)} with ${label(q)}: ${((w.frames * STEP_MS) / 1000).toFixed(2)} s, deepest ${d.toFixed(2)} m at ${ist(t)} (${into(t)})`)
}
if (opt('json')) writeFileSync(opt('json'), JSON.stringify({ name, step: STEP_MS, seconds, rows: Object.fromEntries([...rows].map(([k, r]) => [k, { s: r.s, pairS: r.pairS, pairs: r.pairs.size }])), worst, worstSub }, null, 1))

// A screenshot of each worst case at its deepest moment: the stretch run again from the start on a fresh server (all
// is stepped alike, so it comes out the same), the view framed on it close up, the two outlined (red, blue).
if (!args.includes('--no-shots')) {
	mkdirSync(shotDir, { recursive: true })
	for (const row of Object.keys(ROWS)) {
		const w = worst[row]
		if (!w) continue
		server = await serve()
		const { seg, k, p, q } = w.worst
		const page = await run(segments[seg], () => {}, k)
		const corners = (t) => t.rects.map((r) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([sa, sb]) => [r.o[0] + r.f[0] * r.a * sa + r.r[0] * r.b * sb, r.o[1] + r.f[1] * r.a * sa + r.r[1] * r.b * sb]))
		// Centred on the smaller of the two (the vehicle, where one is an aircraft), close up.
		const small = p.cls === 'aircraft' || (q.cls !== 'aircraft' && q.a * q.b < p.a * p.b) ? q : p
		const mid = small.o
		const scale = [p, q].some((t) => t.cls === 'aircraft') ? 5 : 8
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
		const check = await page.evaluate(([outlines, ids]) => {
			const v = window.tiny.view
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
			svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:50;pointer-events:none')
			outlines.forEach((rects, i) => {
				for (const pts of rects) {
					const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
					poly.setAttribute('points', pts.map(([x, y]) => v.project(x, y, 0).join(',')).join(' '))
					poly.setAttribute('style', `fill:none;stroke:${i ? '#1f6feb' : '#e5212b'};stroke-width:1.5;stroke-dasharray:4 3`)
					svg.append(poly)
				}
			})
			document.body.append(svg)
			// The two as the rerun has them, to check it came out the same.
			return window.tiny.models.probe.frame.filter((r) => ids.includes(r.id))
		}, [[corners(p), corners(q)], [p.id, q.id]])
		const again = things(check)
		await page.waitForTimeout(300)
		const file = path.join(shotDir, `${name}-${row.replace(' ', '-')}.png`)
		await page.screenshot({ path: file })
		console.log(`${row}: ${file} (${again.length === 2 ? `overlapping ${depth(again[0].rects, again[1].rects).toFixed(2)} m on the rerun, ${w.worst.d.toFixed(2)} m counted` : 'not both found again on the rerun!'})`)
		await page.close()
		server.kill()
	}
}
await browser.close()
