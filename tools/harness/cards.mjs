// Pictures of the panel and the flight cards (docs/CARDS.md §6), from the page served by serve.mjs with recorded
// traffic. One page a window size; for each picture the panel's rows, the selection and the view are set, then shot.
// usage: node tools/harness/cards.mjs <port> <size WxH> <shot>...
//   shot: name=path.png[,select=ID][,phase=name][,maxz=m][,rows=flights+data+credits][,details][,panel][,scale=px per m]
//   [,wait=ms][,near=ID,thing=kind]
//   (with no aircraft selected the view is the whole airfield, as the Reset button frames it)
//   select=parked picks the first aircraft of the server's parked list. select centres the view on that aircraft (the harness moves the map, not the card); `panel` opens the phone's
//   title bar; `details` opens the card's Details (pulls the phone's sheet up). near=ID centres the view on that aircraft
//   (or `parked`) without selecting it; thing=belt then clicks (taps, on a phone) the nearest drawn thing of that kind
//   (models.js things()) as a visitor would.
// Prints each aircraft's id, phase and card face, and any page error.
import { chromium } from 'playwright'

const [port, size, ...specs] = process.argv.slice(2)
const [w, h] = size.split('x').map(Number)
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 720 })
const problems = []
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
page.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && problems.push(`console: ${m.text()}`))
await page.goto(`http://localhost:${port}/`)
await page.waitForFunction(() => window.tiny?.items?.length > 0, null, { timeout: 90_000 })
await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 90_000 })
console.log((await page.evaluate(() => window.tiny.items.map((i) => `${i.id} ${i.ac.callsign ?? '-'} ${i.phase}${i.parked ? ' (parked list)' : ''}`))).join('\n'))
for (const spec of specs) {
	const o = Object.fromEntries(spec.split(',').map((kv) => [kv.split('=')[0], kv.split('=')[1] ?? true]))
	const face = await page.evaluate(async (o) => {
		const t = window.tiny
		const $ = (id) => document.getElementById(id)
		t.select(undefined)
		document.getElementById('hud').classList.toggle('open', !!o.panel)
		for (const r of ['flights', 'data', 'credits']) $(`d-${r}`).open = (o.rows ?? '').split('+').includes(r)
		// (select=parked: the first aircraft of the server's parked list, one no longer sent as moving.)
		if (o.select === 'parked') o.select = t.items.find((i) => i.parked)?.id
		if (o.near === 'parked') o.near = t.items.find((i) => i.parked)?.id
		if (o.near) {
			const it = t.items.find((i) => i.id === o.near)
			if (!it) return { face: `no ${o.near} on the map` }
			const v = t.view
			v.scale = +(o.scale ?? 3)
			v.cx = it.x * v.r[0] + it.y * v.r[1]
			v.cy = it.x * v.u[0] + it.y * v.u[1]
			t.touch()
		} else if (o.select) {
			// (phase=climb: first wait, up to two minutes, for it to be in that phase; maxz=80: and that low, m.)
			const ready = (i) => i && (!o.phase || i.phase === o.phase) && (!o.maxz || i.z <= +o.maxz)
			for (let k = 0; k < 240 && !ready(t.items.find((i) => i.id === o.select)); k++) await new Promise((r) => setTimeout(r, 500))
			const it = t.items.find((i) => i.id === o.select)
			if (!it) return { face: `no ${o.select} on the map` }
			const v = t.view
			v.scale = +(o.scale ?? 2)
			v.cx = it.x * v.r[0] + it.y * v.r[1]
			v.cy = it.x * v.u[0] + it.y * v.u[1] + it.z
			t.touch()
			t.select(it.id)
			if (o.details) {
				$('more-d').open = true
				$('card').classList.add('up')
			}
		} else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))
		await new Promise((r) => setTimeout(r, 1200))
		return { id: o.select ?? o.near, face: [...document.querySelectorAll('#face > div')].map((d) => d.textContent).join(' | ') }
	}, o)
	await page.waitForFunction(() => !window.tiny.models || window.tiny.models.stats().building === 0, null, { timeout: 60_000 })
	await page.waitForTimeout(+(o.wait ?? 1500))
	if (o.thing) {
		// The nearest of that kind to the middle of the window, clicked at its middle height.
		const at = await page.evaluate((kind) => {
			const v = window.tiny.view
			const near = window.tiny.models.things().filter((c) => c.kind === kind).map((c) => v.project(c.x, c.y, (c.z0 + c.z1) / 2)).sort((a, b) => Math.hypot(a[0] - v.W / 2, a[1] - v.H / 2) - Math.hypot(b[0] - v.W / 2, b[1] - v.H / 2))
			return near[0]
		}, o.thing)
		if (!at) face.face = `no ${o.thing} drawn`
		else {
			if (w < 720) await page.touchscreen.tap(at[0], at[1])
			else await page.mouse.click(at[0], at[1])
			await page.waitForTimeout(1300)
			face.face = await page.evaluate(() => [...document.querySelectorAll('#face > div')].map((d) => d.textContent).join(' | '))
		}
	}
	// An aircraft in the air has moved on meanwhile: centred again just before the picture.
	if (o.select)
		await page.evaluate((id) => {
			const t = window.tiny
			const it = t.items.find((i) => i.id === id)
			if (!it) return
			t.view.cx = it.x * t.view.r[0] + it.y * t.view.r[1]
			t.view.cy = it.x * t.view.u[0] + it.y * t.view.u[1] + it.z
			t.touch()
		}, face.id)
	await page.waitForTimeout(200)
	await page.screenshot({ path: o.name })
	console.log(`${o.name}: ${face.id ?? ''} ${face.face}`)
}
for (const p of problems) console.log(p)
await browser.close()
