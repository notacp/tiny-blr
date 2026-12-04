// Screenshots the page served by serve.mjs, after framing a view. Needs Playwright: npm i -D playwright, then
// npx playwright install chromium.
// usage: node tools/harness/shot.mjs out.png [--query "?night=1"] [--at x,y,scale] [--follow ID,scale] [--size 1400x900]
//        [--up deg]: the compass direction that points up the picture (the page opens at 172)
//        [--off out2.png]: a second picture of the same moment with the live 3D layer hidden
//        [--wait ms]: how long to let the page run before the picture (default 2500), e.g. for jet bridges to dock
// Set CHROME to a browser's path to use it instead of Playwright's own.
// --at frames map metres x (east), y (north) at `scale` CSS px per metre; --follow centres an aircraft by its id.
// Prints the page's errors and the 3D layer's stats. Uses software WebGL, so it works without a GPU.
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const out = args[0]
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const [w, h] = opt('size', '1400x900').split('x').map(Number)
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(opt('dpr', '1')) })
const problems = []
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
page.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && problems.push(`console: ${m.text()}`))
await page.goto(`http://localhost:${opt('port', '8899')}/${opt('query', '')}`)
await page.waitForFunction(() => window.tiny?.items?.length > 0, null, { timeout: 60_000 })
// The loading intro gone (it fades out once the first view's pictures are in).
await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 60_000 })
const frame = opt('at') ? ['at', opt('at').split(',').map(Number)] : opt('follow') ? ['follow', opt('follow').split(',')] : undefined
const result = await page.evaluate(async ([frame, up]) => {
	const t = window.tiny
	const v = t.view
	if (up !== undefined) v.turn(up)
	const centre = (x, y, z, s) => {
		v.scale = s
		v.cx = x * v.r[0] + y * v.r[1]
		v.cy = x * v.u[0] + y * v.u[1] + z
		t.touch()
	}
	if (frame?.[0] === 'at') centre(frame[1][0], frame[1][1], 0, frame[1][2])
	if (frame?.[0] === 'follow') {
		t.select(frame[1][0])
		for (let k = 0; k < 4; k++) {
			const it = t.items.find((i) => i.id === frame[1][0])
			if (it) centre(it.x, it.y, it.z, +frame[1][1])
			await new Promise((r) => setTimeout(r, 300))
		}
	}
	return { aircraft: t.items.map((i) => `${i.id} ${i.ac.type ?? '?'} ${i.phase} at ${Math.round(i.x)},${Math.round(i.y)},${Math.round(i.z)}`) }
}, [frame, opt('up') === undefined ? undefined : +opt('up')])
// Every model on screen built (they are built a few milliseconds a frame), then a moment to settle.
await page.waitForFunction(() => !window.tiny.models || window.tiny.models.stats().building === 0, null, { timeout: 60_000 })
await page.waitForTimeout(+opt('wait', 2500))
// A followed aircraft has moved on while the page settled: centre it again just before the picture.
if (frame?.[0] === 'follow')
	await page.evaluate(([id, s]) => {
		const t = window.tiny
		const v = t.view
		const it = t.items.find((i) => i.id === id)
		if (!it) return
		v.scale = s
		v.cx = it.x * v.r[0] + it.y * v.r[1]
		v.cy = it.x * v.u[0] + it.y * v.u[1] + it.z
		t.touch()
	}, [frame[1][0], +frame[1][1]])
await page.waitForTimeout(150)
// The 3D layer's counts once it has settled, not on its first frame.
result.models = await page.evaluate(() => window.tiny.models?.stats?.())
await page.screenshot({ path: out })
// The same view at the same moment without the live 3D layer, for tools/harness/belong.py.
if (opt('off')) {
	await page.evaluate(() => (document.getElementById('models').style.visibility = 'hidden'))
	await page.screenshot({ path: opt('off') })
}
console.log(JSON.stringify(result, null, 1))
for (const p of problems) console.log(p)
await browser.close()
