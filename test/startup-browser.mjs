// How the page starts, in a browser, on recorded traffic (tools/launch/hosted.mjs, on loopback):
// - the 3D layer is built while the ground pictures download (it used to wait for them), and the intro still waits
//   for them, since the first view shows them (beyond the tiles' edge, with houses and trees there); when they come the
//   3D layer makes its houses and trees;
// - slow ground pictures (held 6 s), the view turned while they load, missing ones (404), no WebGL, a resized window
//   and reduced motion: the page starts, with no page error, and aircraft are drawn.
// usage: node test/startup-browser.mjs [port, default 19670]. Needs Playwright with Chromium.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const port = +(process.argv[2] ?? 19670)
const hosted = spawn(process.execPath, [fileURLToPath(new URL('../tools/launch/hosted.mjs', import.meta.url)), String(port)], { stdio: ['ignore', 'ignore', 'pipe'] })
await new Promise((ok, fail) => {
	hosted.stderr.on('data', (d) => /hosted page/.test(d) && ok())
	hosted.on('exit', (c) => fail(new Error('hosted.mjs exited ' + c)))
})
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
const DESKTOP = { viewport: { width: 1400, height: 900 } }
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

/**
 * Loads the page in `device`; `ground`: 'slow' holds the ground pictures `HOLD_MS`, 'missing' answers 404 for them.
 * `noGl`: WebGL refused. Returns the page, its errors, and when (ms) the intro went and the ground came.
 */
const HOLD_MS = 6000
async function open(device, { ground, noGl, reduced, query = '' } = {}) {
	const context = await browser.newContext({ ...device, reducedMotion: reduced ? 'reduce' : 'no-preference' })
	const page = await context.newPage()
	const errors = []
	page.on('pageerror', (e) => errors.push(e.message))
	if (noGl) await page.addInitScript(() => {
		const get = HTMLCanvasElement.prototype.getContext
		HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
			return /webgl/.test(kind) ? null : get.call(this, kind, ...a)
		}
	})
	await page.addInitScript(() => {
		window.__marks = {}
		const t = setInterval(() => {
			const m = window.__marks
			const intro = document.getElementById('intro')
			if (m.gone === undefined && window.tiny && (!intro || intro.classList.contains('gone'))) m.gone = performance.now()
			if (m.ground === undefined && window.tiny?.airport?.ground) m.ground = performance.now()
			if (m.models === undefined && window.tiny?.models) m.models = performance.now()
			if (m.gone !== undefined && m.ground !== undefined) clearInterval(t)
		}, 20)
	})
	await page.route('**/ground/**', async (route) => {
		if (ground === 'missing') return route.fulfill({ status: 404 })
		if (ground === 'stalled' && route.request().url().endsWith('/trees.json')) return
		if (ground === 'slow') await new Promise((r) => setTimeout(r, HOLD_MS))
		return route.continue()
	})
	await page.goto(`http://localhost:${port}/${query}`, { waitUntil: 'domcontentloaded' })
	return { page, context, errors }
}
const marks = (page) => page.evaluate(() => window.__marks)
const until = (page, fn, ms = 60_000) => page.waitForFunction(fn, null, { timeout: ms, polling: 100 })
const done = []

try {
	// Slow ground pictures, phone and desktop: the 3D layer is built before they come, the intro waits for them, and
	// on the phone the view is turned while they load.
	for (const device of [PHONE, DESKTOP]) {
		const phone = device === PHONE
		const { page, context, errors } = await open(device, { ground: 'slow' })
		await until(page, () => window.__marks.models !== undefined)
		if (phone) await page.keyboard.press('r')
		await until(page, () => window.__marks.gone !== undefined)
		const m = await marks(page)
		assert.ok(m.models < m.ground, 'the 3D layer was built while the ground pictures loaded')
		assert.ok(m.ground <= m.gone, 'the intro waited for the ground pictures')
		await until(page, () => window.tiny.models.stats().scenery > 0, 10_000)
		const { img, plots, trees } = await page.evaluate(() => ({ img: !!window.tiny.airport.ground.img, plots: !!window.tiny.airport.ground.plots, trees: window.tiny.airport.ground.trees?.length }))
		assert.ok(img && plots && trees > 0, 'the ground pictures came')
		await until(page, () => window.tiny.items.length > 0)
		if (phone) await page.keyboard.press('r')
		await page.waitForTimeout(500)
		assert.deepEqual(errors, [])
		done.push(`${phone ? 'phone' : 'desktop'}, ground held ${HOLD_MS} ms: models at ${Math.round(m.models)} ms, ground at ${Math.round(m.ground)} ms, intro gone at ${Math.round(m.gone)} ms`)
		await context.close()
	}
	// A stalled scenery request must not keep aircraft hidden under the intro.
	{
		const { page, context, errors } = await open(PHONE, { ground: 'stalled' })
		await until(page, () => window.__marks.gone !== undefined && window.tiny.items.length > 0, 30_000)
		assert.equal((await marks(page)).ground, undefined)
		assert.deepEqual(errors, [])
		done.push('phone, trees download stalled: intro cleared and aircraft appeared')
		await context.close()
	}
	// No ground pictures at all: the map starts, and the 3D layer still places its trees and lamps.
	for (const device of [PHONE, DESKTOP]) {
		const { page, context, errors } = await open(device, { ground: 'missing' })
		await until(page, () => window.__marks.gone !== undefined && window.__marks.ground !== undefined)
		await until(page, () => window.tiny.models.stats().scenery > 0, 10_000)
		await until(page, () => window.tiny.items.length > 0)
		assert.deepEqual(errors, [])
		done.push(`${device === PHONE ? 'phone' : 'desktop'}, ground missing: started, trees and lamps placed`)
		await context.close()
	}
	// No WebGL: the painted map and flat aircraft.
	{
		const { page, context, errors } = await open(PHONE, { noGl: true })
		await until(page, () => window.__marks.gone !== undefined && window.tiny.items.length > 0)
		assert.equal(await page.evaluate(() => window.tiny.models), undefined)
		assert.ok(await page.evaluate(() => !!window.tiny.airport.ground), 'the painted map has its ground pictures')
		assert.deepEqual(errors, [])
		done.push('phone, no WebGL: painted map and flat aircraft')
		await context.close()
	}
	// Resized while it starts and after; reduced motion.
	{
		const { page, context, errors } = await open(DESKTOP, { reduced: true })
		await page.waitForTimeout(300)
		await page.setViewportSize({ width: 390, height: 700 })
		await until(page, () => window.__marks.gone !== undefined && window.tiny.items.length > 0)
		await page.setViewportSize({ width: 1100, height: 800 })
		await page.waitForTimeout(800)
		await until(page, () => window.tiny.models.stats().scenery > 0, 10_000)
		assert.deepEqual(errors, [])
		done.push('resized while starting and after, reduced motion: started')
		await context.close()
	}
	for (const line of done) console.log(line)
	console.log('startup-browser: ok')
} finally {
	await browser.close()
	hosted.kill()
}
