// What the page works out when it starts, made quicker (tools/launch/speed.mjs) without changing what it works out:
// - polygon.js insideOf gives inside()'s answer to the last bit, on every polygon of the committed map, at points near
//   and on their corners and edges as well as at random;
// - props.js, which the page now asks before the ground pictures have come, gives the same lamps before and after,
//   and once they come the same trees as a page that had them from the start;
// - the layouts are those of the committed fixture's digest when this was written (a change to the layouts themselves
//   updates LAYOUT_DIGEST; a change only to their speed must not).
// Run with node test/startup.mjs (not yet in npm test: package.json is another session's).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { inside, insideOf } from '../public/polygon.js'

// props.js loads the tree models' sizes as the page would.
const fetch = globalThis.fetch
globalThis.fetch = async (url) => ({ json: async () => JSON.parse(readFileSync(url)) })
const { propsFor } = await import('../public/props.js')
const { carsFor } = await import('../public/parking.js')
const { lightsFor } = await import('../public/lights.js')
globalThis.fetch = fetch

const fixture = () => {
	const a = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
	// The airfield's box, as basemap.js prepare() gives it to props.js.
	a.box = a.airfield[0].reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity])
	return a
}
const mapped = JSON.parse(readFileSync(new URL('../public/ground/trees.json', import.meta.url))).trees

// 1. insideOf is inside, exactly.
{
	const airport = fixture()
	const polys = [...airport.airfield, ...airport.aprons.map((a) => a.poly), ...airport.buildings.map((b) => b.poly), ...airport.parking.map((p) => p.poly), ...airport.cover.map((c) => c.poly)]
	let seed = 7
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
	let tried = 0
	let big = 0
	for (const poly of polys) {
		const on = insideOf(poly)
		if (poly.length >= 16) big++
		const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1])
		const box = [Math.min(...xs) - 5, Math.min(...ys) - 5, Math.max(...xs) + 5, Math.max(...ys) + 5]
		const points = []
		for (let k = 0; k < 200; k++) points.push([box[0] + rnd() * (box[2] - box[0]), box[1] + rnd() * (box[3] - box[1])])
		// On the corners, on the edges' middles and on band lines (multiples of 8 m), where a rounding would show.
		for (let i = 0; i < poly.length; i++) {
			const [a, b] = [poly[i], poly[(i + 1) % poly.length]]
			points.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [a[0], Math.round(a[1] / 8) * 8], [a[0] + 1e-9, a[1]], [a[0], a[1] - 1e-9])
		}
		for (const [x, y] of points) {
			assert.equal(on(x, y), inside(poly, x, y), `insideOf differs at ${x}, ${y}`)
			tried++
		}
	}
	assert.ok(big > 20, 'polygons of many corners were tried')
	console.log(`insideOf: ${tried} points on ${polys.length} polygons (${big} banded), all as inside()`)
}

// 2. The props before and after the ground pictures.
{
	const early = fixture()
	const before = propsFor(early)
	const lights = lightsFor(early)
	early.ground = { trees: mapped }
	const after = propsFor(early)
	assert.equal(propsFor(early), after, 'worked out once the ground has come')
	assert.equal(after.lamps, before.lamps, 'the lamps do not wait for the ground')
	assert.equal(lightsFor(early), lights, 'nor do the lights')
	const fromStart = fixture()
	fromStart.ground = { trees: mapped }
	assert.deepEqual(after, propsFor(fromStart), 'the same trees as with the ground from the start')
	assert.ok(after.trees.length > before.trees.length && after.trees.length <= 24500, 'the mapped trees are in')
	// A ground that came without its trees (trees.json missing) leaves the placed trees.
	const bare = fixture()
	bare.ground = { trees: undefined }
	assert.deepEqual(propsFor(bare).trees, before.trees)
	console.log(`props: ${before.trees.length} trees before the ground, ${after.trees.length} after; ${after.lamps.length} lamps both times`)
}

// 3. The layouts themselves, unchanged by making them quicker.
const LAYOUT_DIGEST = { props: '18cec78fded4', cars: '0c9093ebb09b', lights: '8d83b6a7d25d' }
{
	const digest = (x) => createHash('sha1').update(JSON.stringify(x, (k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v))).digest('hex').slice(0, 12)
	const airport = fixture()
	airport.ground = { trees: mapped }
	const t0 = performance.now()
	const props = propsFor(airport)
	const t1 = performance.now()
	const c = carsFor(airport)
	const got = { props: digest(props), cars: digest({ c: [...c], bays: c.bays, rows: c.rows, lots: c.lots }), lights: digest(lightsFor(airport)) }
	assert.deepEqual(got, LAYOUT_DIGEST, 'the layouts on the fixture changed: if on purpose, update LAYOUT_DIGEST')
	console.log(`layouts: as recorded; props in ${(t1 - t0).toFixed(0)} ms`)
}
console.log('startup: ok')
