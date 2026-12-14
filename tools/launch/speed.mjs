// The page's own speed, measured: how soon the map can be used, how soon an aircraft shows and moves, what loads and
// what blocks the main thread on the way, and how smoothly the view pans, turns and zooms after. Recorded traffic only
// (tools/launch/hosted.mjs, started afresh for every run so each sees the same traffic), on loopback.
// usage: node tools/launch/speed.mjs [--port 19640] [--runs 3] [--cases desktop,desktop-warm,phone,phone-warm]
//        [--mode warm|cold] [--root dir] [--json out.json] [--shots dir] [--soft]
// Cases: desktop (1400x900, no throttling) and phone (390x844 at 2x, touch, 4x slower CPU, 1.6 Mbit/s down, 150 ms
// round trip); "-warm" loads the page a second time in the same browser, with what it kept (the static files are
// served with ETags and revalidated, as Cloudflare serves them). Text files are gzipped, as Cloudflare does.
// --mode: the model behind the page (hosted.mjs MODE): warm (default) has aircraft at once, so the page's own delays
// show; cold makes the page wait for the history (docs/LAUNCH.md §10), the server's delay, reported apart.
// --root: the checkout whose page is served (default this one), to compare revisions with the same harness.
// The GPU is used (Metal through ANGLE) unless --soft (software WebGL, as the other launch tools). The CPU throttle
// slows the main thread only: the GPU stays a desktop GPU, so phone frame times are of its main thread, not its GPU.
import { chromium } from 'playwright'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = path.resolve(opt('root', here))
const port = +opt('port', '19640')
const runs = +opt('runs', '3')
const mode = opt('mode', 'warm')
const cases = opt('cases', 'desktop,desktop-warm,phone,phone-warm').split(',')
const shots = opt('shots')
/** How long to watch each load (ms): to the first aircraft moving, and then the scripted pan, turn and zoom. */
const LOAD_MS = mode === 'cold' ? 150_000 : 60_000

/** The page's files as the Worker's assets serve them: an ETag, revalidated each time, text gzipped. /api/ goes to hosted.mjs. */
function staticServer(apiPort) {
	const cache = new Map()
	return http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x')
		if (url.pathname.startsWith('/api/')) {
			const up = http.request({ port: apiPort, path: req.url, method: req.method, headers: req.headers }, (r) => {
				const body = []
				r.on('data', (c) => body.push(c))
				r.on('end', () => {
					let data = Buffer.concat(body)
					const headers = { ...r.headers }
					if (/json/.test(headers['content-type'] ?? '') && /gzip/.test(req.headers['accept-encoding'] ?? '')) {
						data = gzipSync(data)
						headers['content-encoding'] = 'gzip'
					}
					headers['content-length'] = data.length
					res.writeHead(r.statusCode, headers)
					res.end(data)
				})
			})
			up.on('error', () => (res.writeHead(502), res.end()))
			return req.pipe(up)
		}
		const pub = path.join(root, 'public')
		const file = path.join(pub, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
		if (!file.startsWith(pub)) return res.writeHead(404), res.end()
		let entry = cache.get(file)
		if (!entry) {
			try {
				const data = await readFile(file)
				const ext = path.extname(file)
				const type = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }[ext] ?? 'application/octet-stream'
				const text = /html|javascript|json|svg/.test(type)
				entry = { data, gz: text ? gzipSync(data) : undefined, type, etag: '"' + createHash('sha1').update(data).digest('hex').slice(0, 16) + '"' }
			} catch {
				entry = { missing: true }
			}
			cache.set(file, entry)
		}
		if (entry.missing) return res.writeHead(404), res.end()
		const headers = { 'Content-Type': entry.type, 'Cache-Control': 'public, max-age=0, must-revalidate', ETag: entry.etag }
		if (req.headers['if-none-match'] === entry.etag) return res.writeHead(304, headers), res.end()
		const gz = entry.gz && /gzip/.test(req.headers['accept-encoding'] ?? '')
		if (gz) headers['Content-Encoding'] = 'gzip'
		res.writeHead(200, headers)
		res.end(gz ? entry.gz : entry.data)
	})
}

/** hosted.mjs on `apiPort`, ready when it says so. */
function startApi(apiPort) {
	const child = spawn(process.execPath, [path.join(here, 'tools/launch/hosted.mjs'), String(apiPort)], { env: { ...process.env, MODE: mode, ROOT: root }, stdio: ['ignore', 'ignore', 'pipe'] })
	return new Promise((ok, fail) => {
		child.stderr.on('data', (d) => /hosted page/.test(d) && ok(child))
		child.on('exit', (c) => fail(new Error('hosted.mjs exited ' + c)))
	})
}

/** Installed before the page's own code: what the main thread did, frame by frame, and when the intro went. */
function instrument() {
	const f = (window.__speed = { phase: 'load', frames: [], long: [], intro: undefined, firstInput: undefined, marks: {} })
	const raf = window.requestAnimationFrame.bind(window)
	// Each frame callback of the page: when it ran and how long it took (ms), tagged with the phase.
	window.requestAnimationFrame = (cb) => raf((t) => {
		const t0 = performance.now()
		cb(t)
		f.frames.push([f.phase, t0, performance.now() - t0])
	})
	try {
		new PerformanceObserver((l) => l.getEntries().forEach((e) => f.long.push([f.phase, e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true })
		new PerformanceObserver((l) => l.getEntries().forEach((e) => (f.firstInput ??= { at: e.startTime, delay: e.processingStart - e.startTime, duration: e.duration }))).observe({ type: 'first-input', buffered: true })
	} catch {}
	const watch = () => {
		const intro = document.getElementById('intro')
		if (intro && f.intro === undefined) new MutationObserver(() => intro.classList.contains('gone') && (f.intro ??= performance.now())).observe(intro, { attributes: true })
		const t = window.tiny
		const items = t?.items ?? []
		const m = f.marks
		const gone = f.intro !== undefined || (!intro && t)
		if (t?.airport && m.map === undefined) m.map = performance.now()
		if (gone && items.length && m.shown === undefined) m.shown = performance.now()
		if (gone && m.moving === undefined && items.some((it) => !it.parked && it.phase !== 'parked' && it.speed > 2)) m.moving = performance.now()
		if (items.length && m.data === undefined) m.data = performance.now()
		// The ground pictures in (ground.js), which the page may now take after the map is usable.
		if (t?.airport?.ground && m.ground === undefined) m.ground = performance.now()
	}
	document.addEventListener('DOMContentLoaded', watch)
	setInterval(watch, 50)
}

const median = (a) => {
	const s = a.filter((x) => x !== undefined && !Number.isNaN(x)).sort((x, y) => x - y)
	return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : undefined
}
const pct = (a, p) => {
	const s = [...a].sort((x, y) => x - y)
	return s.length ? s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))] : undefined
}

/** One load of the page in `context`, and the scripted session after; returns what was measured. */
async function measure(context, phone, label) {
	const page = await context.newPage()
	const cdp = await context.newCDPSession(page)
	await cdp.send('Network.enable')
	if (phone) {
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
		await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6e6 / 8) | 0, uploadThroughput: (750e3 / 8) | 0 })
	}
	const errors = []
	page.on('pageerror', (e) => errors.push(e.message))
	// What was fetched, by kind, with when it finished (ms from navigation) and its size on the wire.
	const sent = new Map()
	const got = []
	let navAt
	cdp.on('Network.requestWillBeSent', (e) => {
		navAt ??= e.timestamp
		sent.set(e.requestId, { url: e.request.url })
	})
	cdp.on('Network.responseReceived', (e) => Object.assign(sent.get(e.requestId) ?? {}, { status: e.response.status, cached: e.response.fromDiskCache || e.response.fromMemoryCache }))
	cdp.on('Network.loadingFinished', (e) => {
		const r = sent.get(e.requestId)
		if (r) got.push({ ...r, at: (e.timestamp - navAt) * 1000, bytes: e.encodedDataLength })
	})
	await page.addInitScript(instrument)
	await page.goto(`http://localhost:${port}/`, { waitUntil: 'commit' })
	const t0 = Date.now()
	const state = () => page.evaluate(() => ({ ...window.__speed.marks, intro: window.__speed.intro })).catch(() => ({}))
	let s = {}
	while (Date.now() - t0 < LOAD_MS && (s = await state()).moving === undefined) await page.waitForTimeout(250)
	// The first touch of the map, as soon as it is there: how long the page took to take it in.
	const W = page.viewportSize().width, H = page.viewportSize().height
	const drag = async (phase, from, to, ms) => {
		await page.evaluate((p) => (window.__speed.phase = p), phase)
		await page.mouse.move(from[0], from[1])
		await page.mouse.down()
		const steps = Math.round(ms / 16)
		for (let i = 1; i <= steps; i++) {
			await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps)
			await page.waitForTimeout(16)
		}
		await page.mouse.up()
	}
	await drag('first', [W * 0.6, H * 0.55], [W * 0.5, H * 0.5], 200)
	// Then settle, and the scripted session: pan the default view, turn it, pan the turned view, zoom in and out.
	await page.evaluate(() => (window.__speed.phase = 'idle'))
	await page.waitForTimeout(5000)
	await drag('pan', [W * 0.8, H * 0.5], [W * 0.2, H * 0.6], 2500)
	await drag('pan', [W * 0.2, H * 0.6], [W * 0.8, H * 0.4], 2500)
	await page.evaluate(() => (window.__speed.phase = 'turn'))
	await page.keyboard.press('r')
	await page.waitForTimeout(1500)
	await drag('pan turned', [W * 0.8, H * 0.5], [W * 0.2, H * 0.6], 2500)
	await page.keyboard.press('r')
	await page.evaluate(() => (window.__speed.phase = 'zoom'))
	await page.mouse.move(W / 2, H / 2)
	for (let i = 0; i < 30; i++) await page.mouse.wheel(0, i < 15 ? -60 : 60), await page.waitForTimeout(80)
	await page.evaluate(() => (window.__speed.phase = 'end'))
	await page.waitForTimeout(500)
	if (shots) await page.screenshot({ path: path.join(shots, `${label}.png`) })
	const f = await page.evaluate(() => window.__speed)
	const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize)
	await page.close()
	// Before the map could be used: what loaded, and the main thread's long tasks.
	const map = f.intro ?? f.marks.map
	const before = got.filter((r) => r.at <= map)
	const kind = (u) => {
		const p = new URL(u).pathname
		return p.startsWith('/api/') ? 'api' : /^\/tiles(-styled)?\//.test(p) ? 'tiles' : p.startsWith('/ground/') ? 'ground' : p.endsWith('.js') ? 'code' : 'other'
	}
	const bytes = {}
	for (const r of before) bytes[kind(r.url)] = (bytes[kind(r.url)] ?? 0) + r.bytes
	const longBefore = f.long.filter(([, at]) => at <= map + 5000)
	const phases = {}
	for (const name of ['pan', 'turn', 'pan turned', 'zoom']) {
		const fr = f.frames.filter(([p]) => p === name)
		const gaps = fr.slice(1).map((x, i) => x[1] - fr[i][1])
		const cost = fr.map((x) => x[2])
		phases[name] = { frames: fr.length, gapMedian: median(gaps), gapP95: pct(gaps, 95), costMedian: median(cost), costP95: pct(cost, 95), costMax: Math.max(0, ...cost), over50: cost.filter((c) => c > 50).length }
	}
	return {
		label,
		marks: { firstLive: got.find((r) => r.url.includes('/api/live'))?.at, map, data: f.marks.data, shown: f.marks.shown, moving: f.marks.moving, ground: f.marks.ground },
		input: f.firstInput,
		long: { count: longBefore.length, total: longBefore.reduce((s, x) => s + x[2], 0), blocking: longBefore.reduce((s, x) => s + Math.max(0, x[2] - 50), 0), max: Math.max(0, ...longBefore.map((x) => x[2])), top: [...longBefore].sort((a, b) => b[2] - a[2]).slice(0, 5).map(([, at, d]) => [Math.round(at), Math.round(d)]) },
		bytesBeforeMap: Object.fromEntries(Object.entries(bytes).map(([k, v]) => [k, Math.round(v / 1024)])),
		kbBeforeMap: Math.round(before.reduce((s, r) => s + r.bytes, 0) / 1024),
		requestsBeforeMap: before.length,
		kbAll: Math.round(got.reduce((s, r) => s + r.bytes, 0) / 1024),
		phases,
		// Every /api/live answer: when it finished (ms from navigation), as the page's poller saw it, and its size (kB).
		live: got.filter((r) => new URL(r.url).pathname === '/api/live').map((r) => [Math.round(r.at), Math.round(r.bytes / 1024)]),
		heapMB: heap && Math.round(heap / 1e6),
		errors,
	}
}

const browserArgs = args.includes('--soft') ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
if (shots) await mkdir(shots, { recursive: true })
const results = []
for (const name of cases) {
	const phone = name.startsWith('phone')
	const warm = name.endsWith('-warm')
	for (let run = 0; run < runs; run++) {
		const api = await startApi(port + 1)
		const server = staticServer(port + 1).listen(port)
		const browser = await chromium.launch({ args: browserArgs })
		try {
			const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 900 } })
			// A warm load: the same page once before, to the map, so the browser keeps what it fetched.
			if (warm) {
				const p = await context.newPage()
				await p.goto(`http://localhost:${port}/`)
				await p.waitForFunction(() => window.tiny?.airport && !document.getElementById('intro'), null, { timeout: 120_000 })
				await p.waitForTimeout(3000)
				await p.close()
			}
			const r = await measure(context, phone, `${name}-${mode}model-${run + 1}`)
			r.case = name
			results.push(r)
			const m = r.marks
			console.error(name, run + 1, 'map', Math.round(m.map), 'shown', Math.round(m.shown), 'moving', Math.round(m.moving), 'long', Math.round(r.long.total), 'kB', r.kbBeforeMap, 'pan p95', r.phases.pan.costP95?.toFixed(1), 'errors', r.errors.length)
		} finally {
			await browser.close()
			server.close()
			api.kill()
			await new Promise((r) => api.once('exit', r))
		}
	}
}

// Medians per case.
const summary = {}
for (const name of cases) {
	const rs = results.filter((r) => r.case === name)
	const m = (get) => {
		const v = median(rs.map(get))
		return v === undefined ? undefined : Math.round(v * 10) / 10
	}
	summary[name] = {
		runs: rs.length,
		firstLive: m((r) => r.marks.firstLive),
		map: m((r) => r.marks.map),
		data: m((r) => r.marks.data),
		shown: m((r) => r.marks.shown),
		moving: m((r) => r.marks.moving),
		ground: m((r) => r.marks.ground),
		inputDelay: m((r) => r.input?.delay),
		longCount: m((r) => r.long.count),
		longTotal: m((r) => r.long.total),
		blocking: m((r) => r.long.blocking),
		longMax: m((r) => r.long.max),
		kbBeforeMap: m((r) => r.kbBeforeMap),
		kbAll: m((r) => r.kbAll),
		...Object.fromEntries(['pan', 'turn', 'pan turned', 'zoom'].flatMap((p) => [[`${p} cost p50`, m((r) => r.phases[p].costMedian)], [`${p} cost p95`, m((r) => r.phases[p].costP95)], [`${p} gap p95`, m((r) => r.phases[p].gapP95)]])),
		heapMB: m((r) => r.heapMB),
		errors: rs.reduce((s, r) => s + r.errors.length, 0),
	}
}
const out = { root, mode, gpu: !args.includes('--soft'), at: new Date().toISOString(), summary, results }
console.log(JSON.stringify(summary, null, 1))
if (opt('json')) await writeFile(opt('json'), JSON.stringify(out, null, 1))
