// Profiles the page's main thread through a scripted session (idle, pan, zoom in, idle close, pan close, zoom out)
// against tools/harness/serve.mjs, and prints where the time went: frame times per phase, the costliest functions,
// how often the map was repainted, and what the 3D layer was asked to draw.
// usage: node tools/harness/perf.mjs [--query "?night=1"] [--real] [--port 8899]
// By default the 3D layer's draw calls are counted but not rasterised, and the browser renders in software, so the
// figures say where main-thread time goes, not how fast a real machine is. With --real it opens a visible Chrome with
// the GPU on (run it on the Mac): then the frame rates are real. Set CHROME to a browser's path to use that one.
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const real = args.includes('--real')
const query = args.includes('--query') ? args[args.indexOf('--query') + 1] : ''
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '8899'
const [w, h, dpr] = [1440, 900, 2]
const log = (...a) => console.error(new Date().toISOString().slice(14, 19), ...a)
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: !real, args: real ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr })
await page.addInitScript((real) => {
	const raf = window.requestAnimationFrame.bind(window)
	window.__f = { phase: 'load', by: {} }
	window.requestAnimationFrame = (cb) => raf((t) => {
		const t0 = performance.now()
		cb(t)
		const d = performance.now() - t0
		const p = (window.__f.by[window.__f.phase] ??= { ms: [], at: [] })
		p.ms.push(d)
		p.at.push(t0)
	})
	// The 3D layer's JS work is kept, but nothing is rasterised (software GL here would swamp everything else).
	window.__gl = { calls: 0, tris: 0 }
	for (const P of [window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype]) {
		if (!P) continue
		const wrap = (name, tris) => {
			const draw = P[name]
			P[name] = function (...a) {
				window.__gl.calls++
				window.__gl.tris += tris(a)
				if (real) return draw.apply(this, a)
			}
		}
		wrap('drawElements', (a) => a[1] / 3)
		wrap('drawArrays', (a) => a[2] / 3)
		wrap('drawElementsInstanced', (a) => (a[1] / 3) * a[4])
		wrap('drawArraysInstanced', (a) => (a[2] / 3) * a[3])
	}
	// Tile pictures asked for and how long first draws of them take is seen in the frame times.
	window.__imgs = 0
	const I = window.Image
	window.Image = function (...a) { window.__imgs++; return new I(...a) }
	window.Image.prototype = I.prototype
}, real)
const cdp = await page.context().newCDPSession(page)
await page.goto(`http://localhost:${port}/` + query)
await page.waitForFunction(() => window.tiny?.items?.length > 0 && !document.getElementById('intro'), null, { timeout: 60_000 })
await page.waitForTimeout(3000)
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
await cdp.send('Profiler.start')
const phase = (name) => page.evaluate((n) => (window.__f.phase = n), name)
const snap = (name) => page.evaluate((n) => { const st = window.tiny.models?.stats?.() ?? {}; const g = window.__gl; const r = { n, scale: +window.tiny.view.scale.toFixed(2), shown: st.shown, renders: st.renders, glCallsTotal: g.calls, glTrisTotal: Math.round(g.tris), imgs: window.__imgs, tiles: window.tiny.tiles?.stats() }; return r }, name)
const out = { views: [] }
const drive = (name, ms, fn) => page.evaluate(([name, ms, fn]) => new Promise((done) => {
	window.__f.phase = name
	const t = window.tiny, v = t.view, t0 = performance.now(), start = { cx: v.cx, cy: v.cy, scale: v.scale }
	const step = () => {
		const k = Math.min(1, (performance.now() - t0) / ms)
		if (fn === 'pan') { v.cx = start.cx + (700 / start.scale) * k; v.cy = start.cy + (250 / start.scale) * k; t.touch() }
		if (fn === 'in') { v.scale = start.scale * 26 ** k; t.touch() }
		if (fn === 'out') { v.scale = start.scale / 26 ** k; t.touch() }
		if (k < 1) setTimeout(step, 8); else setTimeout(done, 700)
	}
	step()
}), [name, ms, fn])
const centre = (x, y) => page.evaluate(([x, y]) => { const v = window.tiny.view; v.cx = x * v.r[0] + y * v.r[1]; v.cy = x * v.u[0] + y * v.u[1]; window.tiny.touch() }, [x, y])
log('idle wide'); await drive('idle-wide', 6000); out.views.push(await snap('wide'))
log('pan wide'); await drive('pan-wide', 2500, 'pan')
await centre(560, 430)
log('zoom in'); await drive('zoom-in', 4000, 'in'); out.views.push(await snap('after zoom'))
log('idle close'); await drive('idle-close', 6000); out.views.push(await snap('close'))
log('pan close'); await drive('pan-close', 2500, 'pan'); out.views.push(await snap('after pan close'))
log('zoom out'); await drive('zoom-out', 4000, 'out')
await phase('done')
const { profile } = await cdp.send('Profiler.stop')
const cov = await cdp.send('Profiler.takePreciseCoverage')
const frames = await page.evaluate(() => window.__f.by)
out.frames = Object.fromEntries(Object.entries(frames).map(([k, v]) => {
	const s = v.ms.slice().sort((a, b) => a - b)
	const q = (p) => +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1)
	const span = (v.at.at(-1) - v.at[0]) / 1000
	return [k, { frames: s.length, perSec: +(s.length / Math.max(span, 0.001)).toFixed(1), jsMs_p50: q(0.5), p90: q(0.9), p99: q(0.99), max: +s.at(-1).toFixed(1), over16: s.filter((x) => x > 16.7).length, over50: s.filter((x) => x > 50).length }]
}))
// Time by function: self time, and total (self + callees), from the sampled profile.
const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
const self = new Map()
const dts = profile.timeDeltas
profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dts[i] ?? 0)))
const total = new Map()
const walk = (n) => { let t = self.get(n.id) ?? 0; for (const c of n.children ?? []) t += walk(nodes.get(c)); total.set(n.id, t); return t }
const rootT = walk(profile.nodes[0])
const agg = new Map()
for (const n of profile.nodes) {
	const f = n.callFrame
	const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`
	const a = agg.get(key) ?? { self: 0, total: 0 }
	a.self += self.get(n.id) ?? 0
	a.total += total.get(n.id) ?? 0 // (recursion would double count; fine for these)
	agg.set(key, a)
}
const ms = (x) => +(x / 1000).toFixed(0)
out.wallMs = ms(rootT)
out.bySelf = [...agg].sort((a, b) => b[1].self - a[1].self).slice(0, 28).map(([k, v]) => `${ms(v.self)} ms self  ${k}`)
out.byTotal = [...agg].filter(([k]) => !/^\((root|program|idle)\)/.test(k)).sort((a, b) => b[1].total - a[1].total).slice(0, 34).map(([k, v]) => `${ms(v.total)} ms total  ${k}`)
const counts = {}
for (const s of cov.result) for (const f of s.functions) if (/^(paintBase|drawBase|drawTiles|placeBase|frame|poll|update|separate|drawWeather|feathered|tileImage|label|drawNames|renderHud|renderCard)$/.test(f.functionName)) counts[`${f.functionName} ${s.url.split('/').pop()}`] = f.ranges[0].count
out.calls = counts
console.log(JSON.stringify(out, null, 1))
await browser.close()
