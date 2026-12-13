// Focused regression for depot access and late dispatches. Run with
// node test/turnaround.mjs with the local airport pack and Playwright installed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { depth, launch, run, serve, stretches, things } from '../tools/harness/probe.mjs'
import { readXplane } from '../src/xplane.mjs'

assert.ok(readXplane(), 'This replay needs the X-Plane roads and vehicle depots')
const file = fileURLToPath(new URL('../tools/fixtures/positions.ndjson', import.meta.url))
const polls = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
const port = 19542
const server = await serve(file, port, { THIN_GROUND: '90' })
let browser
try {
	browser = await launch()
	const seen = new Set()
	let pushed = false
	let late = false
	let catering = false
	let blocked = 0
	await run(browser, port, stretches(polls).at(-1), 500, ({ frame, pushing }) => {
		pushed ||= pushing
		const crew = things(frame)
		for (const v of crew) seen.add(v.id)
		const fuel = crew.find((v) => v.id === 'VTIFZ fuel')
		const belt = crew.find((v) => v.id === 'VTIZD belt')
		if (fuel && belt && depth(fuel.rects, belt.rects) > 0) blocked += 0.5
		const present = crew.some((v) => v.id === 'VTIIW catering')
		if (pushing && present && !catering) late = true
		catering = present
	}, {
		grab: () => ({
			pushing: window.tiny.items.some((i) => i.id === 'VTIIW' && i.phase === 'pushback'),
			frame: window.tiny.models.probe.frame.filter((v) => v.cls === 'crew' && ['VTIIW', 'VTIFZ', 'VTIZD'].includes(v.own)),
		}),
	})
	console.log({ pushed, blocked, late, seen: [...seen] })
	assert.ok(pushed, 'VTIIW must push back during the replay')
	for (const id of ['VTIIW belt', 'VTIFZ fuel', 'VTIZD belt', 'VTIZD catering']) assert.ok(seen.has(id), id)
	assert.equal(blocked, 0, 'VTIFZ fuel and VTIZD belt met on the depot access')
	assert.equal(late, false, 'Catering came out after VTIIW began pushing back')
} finally {
	await browser?.close()
	server.kill()
}
