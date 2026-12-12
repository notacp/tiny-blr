// The first minute, measured: loads the page served by tools/launch/hosted.mjs in headless Chrome and notes, in ms from
// the start of navigation, when the map is usable (the intro gone), the first /api/live answer, the first aircraft drawn
// and the first drawn moving, and what the panel says meanwhile. Optionally screenshots at the end.
// usage: node tools/launch/startup.mjs [--port 8930] [--mobile] [--slow] [--for s, default 200] [--shot out.png]
//        [--json out.json] [--label text]
// --mobile: a 390x844 phone at 2x. --slow: a slow mobile connection (1.6 Mbit/s down, 750 kbit/s up, 150 ms round
// trip, Chrome's own throttling). Needs Playwright (npm i -D playwright; npx playwright install chromium).
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const has = (name) => args.includes(`--${name}`)
const port = opt('port', '8930')
const forMs = +opt('for', '200') * 1000
const mobile = has('mobile')
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 900 } })
const page = await context.newPage()
if (has('slow')) {
	const cdp = await context.newCDPSession(page)
	await cdp.send('Network.enable')
	await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6e6 / 8) | 0, uploadThroughput: (750e3 / 8) | 0 })
}
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const api = {}
const t0 = Date.now()
const marks = {}
/** Bytes fetched before the map was usable, by kind (tiles of each zoom level, models, code, ground, the API). */
const bytes = {}
page.on('requestfinished', async (q) => {
	const p = new URL(q.url()).pathname
	const kind = p.startsWith('/api/') ? 'api' : /^\/tiles(-styled)?\/\d\//.test(p) ? `tiles z${p.split('/')[2]}` : p.split('/')[1].includes('.') ? 'page' : p.split('/')[1]
	const size = (await q.sizes().catch(() => undefined))?.responseBodySize ?? 0
	if (marks.map === undefined) bytes[kind] = (bytes[kind] ?? 0) + size
})
page.on('response', (r) => {
	const p = new URL(r.url()).pathname
	if (!p.startsWith('/api/')) return
	api[p] = api[p] ?? { n: 0, status: {} }
	api[p].n++
	api[p].status[r.status()] = (api[p].status[r.status()] ?? 0) + 1
	if (p === '/api/live' && r.status() === 200 && marks.live === undefined) marks.live = Date.now() - t0
})
// What the panel says, each time it changes, with when.
const said = []
await page.goto(`http://localhost:${port}/`, { waitUntil: 'commit' })
const end = t0 + forMs
let last = ''
while (Date.now() < end) {
	const s = await page.evaluate(() => {
		const t = window.tiny
		const items = t?.items ?? []
		return {
			intro: !!document.getElementById('intro'),
			map: !!t?.airport,
			drawn: items.length,
			moving: items.filter((it) => !it.parked && it.phase !== 'parked' && it.speed > 2).length,
			line: [document.getElementById('live-line'), document.getElementById('trouble'), document.getElementById('msg')].filter((e) => e && !e.hidden && e.style.display !== 'none' && e.textContent).map((e) => e.textContent).join(' | '),
		}
	}).catch(() => undefined)
	const t = Date.now() - t0
	if (s) {
		if (marks.map === undefined && s.map && !s.intro) marks.map = t
		if (marks.drawn === undefined && s.drawn) marks.drawn = t
		if (marks.moving === undefined && s.moving) marks.moving = t
		if (s.line !== last) said.push([t, (last = s.line)])
		if (marks.moving !== undefined && Date.now() - t0 - marks.moving > 5000 && !has('shot') && !has('full')) break
	}
	await new Promise((r) => setTimeout(r, 250))
}
if (opt('shot')) await page.screenshot({ path: opt('shot') })
const out = { label: opt('label', ''), mobile, slow: has('slow'), marks, api, said, errors, bytesBeforeMap: Object.fromEntries(Object.entries(bytes).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v / 1024) + ' KB'])) }
console.log(JSON.stringify(out, null, 1))
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(out, null, 1))
await browser.close()
