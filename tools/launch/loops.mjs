// The page's loops in a real browser (docs/LAUNCH.md §3), against tools/launch/hosted.mjs: hidden for a minute it
// asks nothing, and back in view only when due; the Flights panel opened and shut 20 times asks the board once; a
// first ask that fails is retried after about 5 s, not 2.5. Exits non-zero on a failed check.
// usage: node tools/launch/hosted.mjs 8932 & node tools/launch/loops.mjs [--port 8932]
//        (for the failure check, start it with FAIL=1)
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '8932'
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const asks = []
const t0 = Date.now()
page.on('request', (q) => {
	const p = new URL(q.url()).pathname
	if (p === '/api/live' || p === '/api/board') asks.push([p, Date.now() - t0])
})
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(`http://localhost:${port}/`)
await page.waitForFunction(() => window.tiny?.data, null, { timeout: 60_000 })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const count = (p, from = 0) => asks.filter(([q, t]) => q === p && t >= from).length
const fails = []
const check = (ok, what) => (ok ? console.log(`ok: ${what}`) : (fails.push(what), console.log(`FAILED: ${what}`)))

const live0 = asks.filter(([p]) => p === '/api/live').map(([, t]) => t)
if (live0.length >= 2) check(live0[1] - live0[0] >= 4500, `a first failure retried after ${((live0[1] - live0[0]) / 1000).toFixed(1)} s (at least 5)`)

// Hidden for 40 s: nothing asked. Back: one ask at once (it fell due meanwhile), then every 15 s.
const setHidden = (h) => page.evaluate((h) => {
	Object.defineProperty(document, 'hidden', { value: h, configurable: true })
	Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true })
	document.dispatchEvent(new Event('visibilitychange'))
}, h)
await wait(2000)
await setHidden(true)
const hidAt = Date.now() - t0
await wait(40_000)
check(count('/api/live', hidAt + 500) === 0, `hidden 40 s: ${count('/api/live', hidAt + 500)} asks`)
const backAt = Date.now() - t0
await setHidden(false)
await wait(3000)
check(count('/api/live', backAt) === 1, `back in view: ${count('/api/live', backAt)} ask at once`)
// Flicking: 10 times in 5 s, just after an ask: nothing more.
const flickAt = Date.now() - t0
for (let k = 0; k < 10; k++) {
	await setHidden(k % 2 === 0)
	await wait(500)
}
await setHidden(false)
check(count('/api/live', flickAt) === 0, `flicking 10 times in 5 s: ${count('/api/live', flickAt)} asks`)

// The Flights panel opened and shut 20 times in 10 s: the board asked once.
const panelAt = Date.now() - t0
for (let k = 0; k < 20; k++) {
	await page.evaluate(() => (document.getElementById('d-flights').open = !document.getElementById('d-flights').open))
	await wait(500)
}
await wait(1000)
check(count('/api/board', panelAt) === 1, `panel toggled 20 times: board asked ${count('/api/board', panelAt)} time(s)`)
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
await browser.close()
process.exit(fails.length ? 1 : 0)
