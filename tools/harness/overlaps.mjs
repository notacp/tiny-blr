// Counts how long drawn things overlap on the ground, over a recording, by the kinds of thing: an aircraft and a road
// vehicle or an airside service vehicle, an aircraft and another aircraft's turnaround vehicles (the waiting bus
// among them), two vehicles, a vehicle and a jet bridge, and a vehicle or person under its own aircraft where it
// should not be (see OWN_SPOT_OK). Then screenshots the worst case of each kind.
// usage: node tools/harness/overlaps.mjs [--polls file.ndjson] [--step s] [--port n] [--shots dir] [--json out.json] [--no-shots]
// It runs tools/harness/serve.mjs itself and opens the page with ?probe=1 on a clock of its own (probe.mjs CLOCK), which
// it steps `--step` seconds at a time (default 0.25 s: a frame every quarter second, each counting that long). Each
// stretch of the recording (a gap over 20 s is the recording paused, as tools/replay.mjs has it) is run from a
// freshly opened page, as someone opening the page then would see it, and for 6 s after its last poll.
// The page's probe (public/models.js createModels) lays out every frame's aircraft, vehicles, people and jet bridge
// parts in map metres as if seen close up: every turnaround vehicle, marshaller and road vehicle out, wherever the
// view is. Aircraft are their footprints (public/shared/footprint.js: fuselage and wing rectangles); everything
// else the rectangle round its model. Two overlap when those rectangles do by any amount (no margin). Only aircraft
// on the ground (under 1 m up) count, and a vehicle no taller than a jet bridge's floor passes under its tunnel.
// Needs Playwright (a devDependency; npx playwright install chromium).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { root, stretches, serve as serveOn, launch, run as runOn, frameOn, depth, corners, things, nearPairs, ROWS, rowOf, say } from './probe.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const pollsFile = path.resolve(opt('polls', path.join(root, 'tools/fixtures/positions.ndjson')))
const name = path.basename(pollsFile, '.ndjson')
const STEP_MS = Math.round(+opt('step', 0.25) * 1000)
const port = opt('port', '8897')
const shotDir = path.resolve(opt('shots', path.join(root, 'out/overlaps')))
const polls = readFileSync(pollsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const segments = stretches(polls)
const serve = () => serveOn(pollsFile, port)
const browser = await launch()
const run = (seg, look, steps) => runOn(browser, port, seg, STEP_MS, look, { steps })

/** Every overlapping pair in a frame. */
function overlaps(list) {
	const out = []
	for (const [i, j] of nearPairs(list)) {
		const r = rowOf(list[i], list[j])
		if (!r) continue
		const d = depth(list[i].rects, list[j].rects)
		if (d > 0) out.push({ ...r, p: list[i], q: list[j], d })
	}
	return out
}

const ist = (ms) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(11, 19) + ' IST'
const into = (ms) => `${((ms - polls[0].now) / 1000).toFixed(2)} s in`
const label = (t) => `${t.cls === 'aircraft' ? `aircraft ${t.id} (${t.type ?? '?'}, ${t.phase})` : `${say(t.kind)} "${t.id}"${t.own && !t.id.startsWith(t.own) ? ` of ${t.own}` : ''}`} at ${Math.round(t.cls === 'aircraft' ? t.x : t.o[0])},${Math.round(t.cls === 'aircraft' ? t.y : t.o[1])}`

const rows = new Map() // row or row|sub -> { s: seconds with any, pairS: pair-seconds, pairs: Set }
const pairs = new Map() // row|ids -> { row, sub, frames, worst: { d, t, seg, k, p, q } }
const tally = (key, pairKey) => {
	if (!rows.has(key)) rows.set(key, { s: 0, pairS: 0, pairs: new Set(), hit: -1 })
	const r = rows.get(key)
	r.pairS += STEP_MS / 1000
	r.pairs.add(pairKey)
	return r
}
let frames = 0
const t0 = Date.now()
let server = await serve()
// (The server goes with this, however this ends.)
process.on('exit', () => server.kill())
for (const [si, seg] of segments.entries()) {
	let k = 0
	await run(seg, (frame, t) => {
		k++
		frames++
		for (const o of overlaps(things(frame))) {
			const ids = [o.p.id, o.q.id].sort().join(' | ')
			for (const key of [o.row, `${o.row}|${o.sub}`]) {
				const r = tally(key, ids)
				if (r.hit !== frames) (r.hit = frames), (r.s += STEP_MS / 1000)
			}
			const pk = `${o.row}|${o.sub}|${ids}`
			const pr = pairs.get(pk) ?? pairs.set(pk, { row: o.row, sub: o.sub, ids, frames: 0, worst: { d: 0 } }).get(pk)
			pr.frames++
			if (o.d > pr.worst.d) pr.worst = { d: o.d, t, seg: si, k, p: o.p, q: o.q }
		}
	})
	console.error(`${name}: stretch ${si + 1}/${segments.length} (${((seg.to - seg.from) / 1000).toFixed(0)} s) done, ${frames} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}
server.kill()

// The worst pair of each row, and of each part of a row: the longest overlapping, then the deepest.
const worst = {}
const worstSub = {}
const worse = (p, w) => !w || p.frames > w.frames || (p.frames === w.frames && p.worst.d > w.worst.d)
for (const p of pairs.values()) {
	if (worse(p, worst[p.row])) worst[p.row] = p
	if (worse(p, worstSub[`${p.row}|${p.sub}`])) worstSub[`${p.row}|${p.sub}`] = p
}
const seconds = frames * STEP_MS / 1000
console.log(`\n${name}: ${segments.length} stretches, ${seconds.toFixed(0)} s drawn, a frame every ${STEP_MS} ms`)
console.log('row | seconds with any overlap | pair-seconds | distinct pairs')
for (const row of Object.keys(ROWS)) {
	const r = rows.get(row)
	console.log(`${row}: ${ROWS[row]} | ${(r?.s ?? 0).toFixed(2)} | ${(r?.pairS ?? 0).toFixed(2)} | ${r?.pairs.size ?? 0}`)
	for (const [key, s] of [...rows].filter(([key]) => key.startsWith(`${row}|`)).sort((a, b) => b[1].pairS - a[1].pairS)) console.log(`    ${key.slice(row.length + 1)} | ${s.s.toFixed(2)} | ${s.pairS.toFixed(2)} | ${s.pairs.size}`)
}
console.log('\nworst of each row (longest overlapping pair; its deepest moment):')
for (const row of Object.keys(ROWS)) {
	const w = worst[row]
	if (!w) continue
	const { p, q, d, t } = w.worst
	console.log(`${row}: ${label(p)} with ${label(q)}: ${((w.frames * STEP_MS) / 1000).toFixed(2)} s overlapping, deepest ${d.toFixed(2)} m at ${ist(t)} (${into(t)})`)
}
console.log('\nworst of each part of a row:')
for (const [key, w] of Object.entries(worstSub).sort()) {
	const { p, q, d, t } = w.worst
	console.log(`${key}: ${label(p)} with ${label(q)}: ${((w.frames * STEP_MS) / 1000).toFixed(2)} s, deepest ${d.toFixed(2)} m at ${ist(t)} (${into(t)})`)
}
if (opt('json')) writeFileSync(opt('json'), JSON.stringify({ name, step: STEP_MS, seconds, rows: Object.fromEntries([...rows].map(([k, r]) => [k, { s: r.s, pairS: r.pairS, pairs: r.pairs.size }])), worst, worstSub }, null, 1))

// A screenshot of each worst case at its deepest moment: the stretch run again from the start on a fresh server (all
// is stepped alike, so it comes out the same), the view framed on it close up, the two outlined (red, blue).
if (!args.includes('--no-shots')) {
	mkdirSync(shotDir, { recursive: true })
	for (const row of Object.keys(ROWS)) {
		const w = worst[row]
		if (!w) continue
		server = await serve()
		const { seg, k, p, q } = w.worst
		const page = await run(segments[seg], () => {}, k)
		const outlineOf = (t) => t.rects.map(corners)
		// Centred on the smaller of the two (the vehicle, where one is an aircraft), close up.
		const small = p.cls === 'aircraft' || (q.cls !== 'aircraft' && q.a * q.b < p.a * p.b) ? q : p
		await frameOn(page, small.o, [p, q].some((t) => t.cls === 'aircraft') ? 5 : 8)
		const check = await page.evaluate(([outlines, ids]) => {
			const v = window.tiny.view
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
			svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:50;pointer-events:none')
			outlines.forEach((rects, i) => {
				for (const pts of rects) {
					const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
					poly.setAttribute('points', pts.map(([x, y]) => v.project(x, y, 0).join(',')).join(' '))
					poly.setAttribute('style', `fill:none;stroke:${i ? '#1f6feb' : '#e5212b'};stroke-width:1.5;stroke-dasharray:4 3`)
					svg.append(poly)
				}
			})
			document.body.append(svg)
			// The two as the rerun has them, to check it came out the same.
			return window.tiny.models.probe.frame.filter((r) => ids.includes(r.id))
		}, [[outlineOf(p), outlineOf(q)], [p.id, q.id]])
		const again = things(check)
		await page.waitForTimeout(300)
		const file = path.join(shotDir, `${name}-${row.replace(' ', '-')}.png`)
		await page.screenshot({ path: file })
		console.log(`${row}: ${file} (${again.length === 2 ? `overlapping ${depth(again[0].rects, again[1].rects).toFixed(2)} m on the rerun, ${w.worst.d.toFixed(2)} m counted` : 'not both found again on the rerun!'})`)
		await page.close()
		server.kill()
	}
}
await browser.close()
