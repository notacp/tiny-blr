// QA screenshots as a user sees the page, into out/qa/: the default view, zoomed in, a selected aircraft, the board,
// night, and a phone. Prints any page errors. usage: node tools/harness/qa.mjs [port, default 8899]
import { chromium } from 'playwright'
const out = new URL('../../out/qa/', import.meta.url).pathname
await import('node:fs').then((fs) => fs.mkdirSync(out, { recursive: true }))
const port = process.argv[2] ?? '8899'
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const errors = []
async function shot(name, { size = [1440, 900], query = '?night=0', at, act, wait = 3000 } = {}) {
	const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 })
	page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
	page.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && errors.push(`${name}: ${m.text()}`))
	await page.goto(`http://localhost:${port}/${query}`)
	await page.waitForFunction(() => window.tiny?.items?.length > 0, null, { timeout: 30000 })
	await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 30000 })
	if (at) await page.evaluate(([x, y, s]) => { const t = window.tiny, v = t.view; v.scale = s; v.cx = x * v.r[0] + y * v.r[1]; v.cy = x * v.u[0] + y * v.u[1]; t.touch() }, at)
	if (act) await act(page)
	await page.waitForFunction(() => !window.tiny.models || window.tiny.models.stats().building === 0, null, { timeout: 60000 })
	await page.waitForTimeout(wait)
	await page.screenshot({ path: out + name + '.png' })
	await page.close()
}
await shot('1-default')
await shot('2-mid-t1', { at: [600, 250, 1.2] })
await shot('3-close-apron', { at: [600, 380, 5] })
await shot('4-selected', { at: [600, 380, 3], act: async (p) => { await p.evaluate(() => { const t = window.tiny; const it = t.items.find((i) => !i.parked) ?? t.items[0]; t.select(it.id) }); } })
await shot('5-board', { act: async (p) => { await p.click('text=Flights').catch(() => {}) } })
await shot('6-night', { query: '?night=1' })
await shot('7-phone', { size: [390, 844] })
await shot('8-phone-selected', { size: [390, 844], act: async (p) => { await p.evaluate(() => { const t = window.tiny; const it = t.items.find((i) => !i.parked) ?? t.items[0]; t.select(it.id) }) } })
console.log(errors.join('\n') || 'no page errors')
await browser.close()
