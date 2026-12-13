// The night's lights (public/lights.js): every street and car park lamp stands where a lamp can stand (not in a
// building, not on a road's paint, not airside), the car park poles are spread out, and the list is made once.
// Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ROAD_WIDTH } from '../public/shared/layout.js'
import { field } from '../public/shared/laws.js'

// props.js loads the tree models' sizes as the page would.
const fetch = globalThis.fetch
globalThis.fetch = async (url) => ({ json: async () => JSON.parse(readFileSync(url)) })
const { lightsFor, LIGHT } = await import('../public/lights.js')
globalThis.fetch = fetch

const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url)))
// The airfield's box, as basemap.js prepare() gives it to props.js.
airport.box = airport.airfield[0].reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity])
const lights = lightsFor(airport)
assert.equal(lightsFor(airport), lights, 'worked out once per map')
const count = Object.fromEntries(Object.keys(LIGHT).map((k) => [k, lights.filter((l) => l.kind === k).length]))
console.log('lights:', JSON.stringify(count))
assert.equal(count.apron, airport.stands.length)
assert.ok(count.street > 200 && count.lot > 50, 'street lamps and car park poles')

const walls = field({ buildings: airport.buildings })
const ground = field(airport)
const toPiece = ([x, y], a, b) => {
	const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1
	const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2))
	return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy)
}
const poles = lights.filter((l) => l.kind === 'lot')
for (const l of poles) {
	const p = [l.x, l.y]
	assert.equal(walls.building([[p, [l.x + 0.1, l.y], [l.x, l.y + 0.1]]]), undefined, `pole in a building at ${p}`)
	assert.ok(!ground.onPavement(p), `pole airside at ${p}`)
	for (const r of airport.roads) for (let i = 1; i < r.line.length; i++) assert.ok(toPiece(p, r.line[i - 1], r.line[i]) >= (ROAD_WIDTH[r.cls] ?? 6) / 2, `pole on a ${r.cls} road at ${p}`)
	for (const q of poles) if (q !== l) assert.ok(Math.hypot(q.x - l.x, q.y - l.y) >= 34 - 1e-6, `poles closer than 34 m at ${p}`)
}
for (const l of lights.filter((l) => l.kind === 'street')) assert.ok(!ground.onPavement([l.x, l.y]), `street lamp airside at ${l.x},${l.y}`)
console.log('ok')
