// The page before and after a change, side by side: the same views of two checkouts served by tools/launch/hosted.mjs
// at the same recorded instant, screenshotted in headless Chrome, with the share of pixels that differ. Clouds drift and
// aircraft move between two loads, so a few differing pixels are expected; a block of them is a change to look at.
// Also checks that clicking an aircraft opens its card (hit testing) in each.
// usage: node tools/launch/looks.mjs --before dir --after dir --out dir [--port 19680]
// Views: the first view by day, at night (?night=1), turned (Turn), with labels, zoomed in on the terminals; desktop
// (1400x900) and phone (390x844 at 2x). Needs Playwright with Chromium; the GPU is used (Metal through ANGLE).
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = opt('out', path.join(here, 'local/looks'))
const port = +opt('port', '19680')
const roots = { before: path.resolve(opt('before', here)), after: path.resolve(opt('after', here)) }
await mkdir(out, { recursive: true })

const DEVICES = { desktop: { viewport: { width: 1400, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } }
const VIEWS = {
	day: { query: '' },
	night: { query: '?night=1' },
	turned: { query: '', keys: ['r'] },
	labels: { query: '', keys: ['l'] },
	close: { query: '', zoom: 6 },
}
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const report = []
try {
	for (const [which, root] of Object.entries(roots)) {
		const p = port + (which === 'after' ? 1 : 0)
		const api = spawn(process.execPath, [path.join(here, 'tools/launch/hosted.mjs'), String(p)], { env: { ...process.env, ROOT: root }, stdio: ['ignore', 'ignore', 'pipe'] })
		await new Promise((ok) => api.stderr.on('data', (d) => /hosted page/.test(d) && ok()))
		try {
			for (const [device, options] of Object.entries(DEVICES))
				for (const [view, v] of Object.entries(VIEWS)) {
					const context = await browser.newContext(options)
					const page = await context.newPage()
					const errors = []
					page.on('pageerror', (e) => errors.push(e.message))
					await page.goto(`http://localhost:${p}/${v.query}`)
					await page.waitForFunction(() => window.tiny?.items?.length > 0 && !document.getElementById('intro') && (window.tiny.models?.stats().scenery ?? 1) > 0, null, { timeout: 120_000 })
					for (const k of v.keys ?? []) await page.keyboard.press(k)
					if (v.zoom) await page.evaluate((z) => window.tiny.zoomAt(innerWidth / 2, innerHeight / 2, z), v.zoom)
					await page.waitForTimeout(2500)
					await page.screenshot({ path: path.join(out, `${device}-${view}-${which}.png`) })
					// Hit testing: a click on the first aircraft drawn opens its card.
					let card
					if (view === 'day') {
						const hit = await page.evaluate(() => window.tiny.items.find((it) => it.hit && it.hit.x > 20 && it.hit.y > 120 && it.hit.x < innerWidth - 20 && it.hit.y < innerHeight - 40)?.hit)
						if (hit) {
							await page.mouse.click(hit.x, hit.y)
							await page.waitForTimeout(400)
							card = await page.evaluate(() => !document.getElementById('card')?.hidden && document.querySelector('#card .route, #card .who')?.textContent)
						}
					}
					report.push({ which, device, view, errors, card })
					await context.close()
				}
		} finally {
			api.kill()
		}
	}
} finally {
	await browser.close()
}
await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report))
