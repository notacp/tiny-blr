// One size per aircraft: the footprint the server and the page keep apart, the stand-fit size the server parks by and
// the model the page draws all read the same length, span, nose wheel and wheelbase (public/shared/types.js `size()`),
// for every type in public/shared/airframes.js and in DIMS, and for the categories of types in neither.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

// The model builder reads a file with fetch and paints liveries on a canvas: give it both, without a browser.
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
	const u = String(url)
	if (!u.startsWith('file:')) return realFetch(url)
	const text = fs.readFileSync(fileURLToPath(u), 'utf8')
	return { ok: true, json: async () => JSON.parse(text) }
}
const noop = new Proxy(function () {}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : noop), apply: () => noop, set: () => true })
globalThis.OffscreenCanvas = class {
	constructor(w, h) {
		this.width = w
		this.height = h
	}
	getContext() {
		return noop
	}
}

const { size, dims, DIMS, CATEGORY_DIMS } = await import('../public/shared/types.js')
const { AIRFRAMES } = await import('../public/shared/airframes.js')
const { footprint } = await import('../public/shared/footprint.js')
const { fitsLetter, SIZE_SPAN_M } = await import('../src/world.mjs')
const { buildAircraft } = await import('../public/aircraft3d.js')
const { wheelbase } = await import('../public/plane.js')

/** How far the drawn model's overall length or span may be from the table's, metres (blade tips, rounded noses). */
const DRAWN_M = 0.25
const close = (a, b, m = 1e-9) => Math.abs(a - b) <= m

// A type is in one table or the other, never both.
for (const t of Object.keys(DIMS)) assert.ok(!AIRFRAMES[t]?.S, `${t} is in both airframes.js and DIMS`)

const cases = [...Object.keys(AIRFRAMES).map((t) => [t, 'A3']), ...Object.keys(DIMS).map((t) => [t, 'A3']), ...Object.keys(CATEGORY_DIMS).map((c) => ['ZZZZ', c])]
for (const [type, cat] of cases) {
	const z = size(type, cat)
	const name = `${type}/${cat}`
	const a = AIRFRAMES[type]
	// The table it comes from.
	if (a?.S) assert.deepEqual([z.span, z.length], [a.S, a.L], name)
	else assert.deepEqual([z.span, z.length], DIMS[type] ?? CATEGORY_DIMS[cat], name)
	assert.deepEqual(dims(type, cat), [z.span, z.length], name)
	// The footprint: the fuselage as long as the aircraft, its nose that far ahead of the nose wheel; the wing as wide.
	const [body, wing] = footprint([0, 0], 0, type, cat)
	assert.ok(close(2 * body.a, z.length), `${name} footprint length`)
	assert.ok(close(body.o[1] + body.a, z.noseGear), `${name} footprint nose`)
	assert.ok(close(2 * wing.b, z.span), `${name} footprint span`)
	// The stand fit: the smallest ICAO letter it fits is the one its span is under.
	const letter = Object.keys(SIZE_SPAN_M).find((k) => fitsLetter(k, type, cat))
	assert.equal(letter, Object.entries(SIZE_SPAN_M).find(([, m]) => z.span < m)?.[0], `${name} stand letter`)
	// The drawn model: its wheels where size() has them, and its overall length and span within DRAWN_M of the table's.
	const m = buildAircraft(type, cat, { body: '#ffffff', belly: '#cccccc', tail: '#123456', engine: '#456789' })
	assert.ok(close(m.shape.L, z.length) && close(m.shape.S, z.span), `${name} model size`)
	assert.ok(close(m.shape.L / 2 - m.shape.noseX, z.noseGear), `${name} model nose wheel`)
	assert.ok(close(m.shape.noseX - m.shape.mainX, z.wheelbase), `${name} model wheelbase`)
	assert.ok(close(wheelbase(type, cat), z.wheelbase), `${name} page wheelbase`)
	let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
	for (const g of [m.fuselage, m.fin, m.body]) {
		const p = g.getAttribute('position')
		for (let i = 0; i < p.count; i++) {
			x0 = Math.min(x0, p.getX(i))
			x1 = Math.max(x1, p.getX(i))
			y0 = Math.min(y0, p.getZ(i))
			y1 = Math.max(y1, p.getZ(i))
		}
	}
	assert.ok(close(x1 - x0, z.length, DRAWN_M), `${name} drawn length ${(x1 - x0).toFixed(2)} m, table ${z.length} m`)
	assert.ok(close(y1 - y0, z.span, DRAWN_M), `${name} drawn span ${(y1 - y0).toFixed(2)} m, table ${z.span} m`)
}
console.log(`sizes: ${cases.length} types and categories, footprint, stand fit and model agree: ok`)
