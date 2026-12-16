// A strip of frames of the page served by serve.mjs, a fixed time apart on the page's own clock, however long each
// picture takes to draw: the page runs on probe.mjs's clock (CLOCK), which stands still between steps and tells
// serve.mjs the time with each ask, so that the answers are those of that moment. For watching motion that stills
// cannot show. Needs Playwright, as shot.mjs.
// usage: node tools/harness/frames.mjs outdir --at x,y,scale [--up deg] [--frames 40] [--every 250] [--port 8899]
//        [--night] [--size 1000x700] [--lead ms] [--poses poses.json] [--no-shots]
// The page's clock starts at the harness's time when this starts (its answer's `now`); --lead: how long it runs (ms)
// once framed, before the first frame (default 3000).
// --poses: also writes, for each frame, the road vehicles the 3D layer placed (models.js probe, cls 'road'):
// [{ t (ms, the page's clock), road: [{ id, kind, o: [x, y] (m), f: [east, north] }] }], for choosing what to film.
// (`id` is the vehicle's slot in that frame's drawing, not the vehicle: follow one by where it is.)
// --no-shots: the poses only (quicker).
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { CLOCK, launch } from './probe.mjs'

const args = process.argv.slice(2)
const out = args[0]
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const [w, h] = opt('size', '1000x700').split('x').map(Number)
const [x, y, scale] = opt('at').split(',').map(Number)
const frames = +opt('frames', 40)
const every = +opt('every', 250)
const shots = !args.includes('--no-shots')
const posesFile = opt('poses')
const port = opt('port', '8899')
mkdirSync(out, { recursive: true })
const start = (await (await fetch(`http://localhost:${port}/api/live`)).json()).now
const browser = await launch()
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
const problems = []
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(CLOCK, start)
await page.goto(`http://localhost:${port}/?probe=1&clouds=0${args.includes('--night') ? '&night=1' : '&night=0'}`)
// (Not waitForFunction: it polls by animation frames, which this clock holds back.)
for (let k = 0; !(await page.evaluate(() => !!(window.tiny?.models?.probe && window.tiny.data))); k++) {
	if (k > 1200) throw new Error('the page did not start')
	await page.waitForTimeout(100)
}
await page.evaluate(([x, y, s, up]) => {
	const t = window.tiny
	const v = t.view
	document.getElementById('intro')?.remove()
	if (up !== undefined) v.turn(up)
	v.scale = s
	v.cx = x * v.r[0] + y * v.r[1]
	v.cy = x * v.u[0] + y * v.u[1]
	// The probe lays out what is placed each frame; drawn as well.
	t.models.probe.render = true
	t.touch()
}, [x, y, scale, opt('up') === undefined ? undefined : +opt('up')])
// Frames of the same moment while the tiles and models for the view come in.
for (let n = 0; n < 240; n++) {
	await page.evaluate(() => (window.tiny.touch(), window.__clock.advance(0)))
	if (n >= 12 && (await page.evaluate(() => window.tiny.models.stats().building === 0))) break
	await page.waitForTimeout(250)
}
await page.evaluate((ms) => window.__clock.advance(ms), +opt('lead', 3000))
// (Pictures through the DevTools protocol: Playwright's own waits for an animation frame, which this clock holds back.)
const cdp = await page.context().newCDPSession(page)
const poses = []
for (let n = 0; n < frames; n++) {
	await page.evaluate((ms) => window.__clock.advance(ms), every)
	if (shots) writeFileSync(path.join(out, `f${String(n).padStart(3, '0')}.png`), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
	if (posesFile) poses.push(await page.evaluate(() => ({ t: Date.now(), road: (window.tiny.models.probe.frame ?? []).filter((r) => r.cls === 'road').map((r) => ({ id: r.id, kind: r.kind, o: r.o.map((v) => Math.round(v * 100) / 100), f: r.f.map((v) => Math.round(v * 1000) / 1000) })) })))
}
if (posesFile) writeFileSync(posesFile, JSON.stringify(poses))
console.log(`${frames} frames ${every} ms apart from ${new Date(start).toISOString()} + lead${shots ? `, in ${out}` : ''}${posesFile ? `, poses in ${posesFile}` : ''}`)
for (const p of problems) console.log(p)
await browser.close()
