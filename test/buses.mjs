// The real buses (src/buses.mjs, public/traffic.js busAt) on made-up roads: a bus goes along the roads between its
// reports, on the left, never faster than it may; what a page has drawn is never changed by a later report; a report
// off the roads is not taken; no registration reaches the page; with the feed quiet, no bus is drawn. Run with
// `npm test`.
import assert from 'node:assert/strict'
import { Buses, DELAY_S } from '../src/buses.mjs'
import { busAt } from '../public/traffic.js'

// An L of roads: east along y = 0 to x = 600, then north to y = 600; and a side road off the corner's far end.
const roads = [
	{ cls: 'primary', line: [[0, 0], [300, 0], [600, 0]] },
	{ cls: 'primary', line: [[600, 0], [600, 300], [600, 600]] },
	{ cls: 'service', line: [[600, 600], [700, 650]] },
]
const T0 = Date.UTC(2026, 11, 15, 12)
const s = (ms) => ms / 1000
const buses = new Buses(roads)
const reg = 'KA01AB1234'
buses.take([{ id: reg, x: 100, y: 2, brg: 90, t: T0 }], T0 + 60_000)
// Two minutes later it is round the corner (900 m along the roads; 711 m as the crow flies).
buses.take([{ id: reg, x: 598, y: 400, brg: 0, t: T0 + 120_000 }], T0 + 180_000)
// A report in a field: not taken.
buses.take([{ id: 'KA01ZZ0001', x: 300, y: 300, brg: 0, t: T0 + 120_000 }], T0 + 190_000)
const first = buses.snapshot(T0 + 190_000)
assert.equal(first.list.length, 1, 'one bus, the one in the field left out')
assert.ok(!JSON.stringify(first).includes('KA01'), 'no registration is sent')
const b = first.list[0]
// Drawn along the roads, on the left (south of the eastward road, west of the northward one), never faster than 16 m/s.
let was
for (let t = b.line[0][0] + 0.5; t <= b.line.at(-1)[0] + 5; t += 0.5) {
	const q = busAt(b, t)
	const off = Math.min(q.x <= 600 ? Math.abs(q.y) : Infinity, q.y >= 0 ? Math.abs(q.x - 600) : Infinity)
	assert.ok(off < 5, `on the road at ${t - b.line[0][0]} s: ${q.x.toFixed(1)}, ${q.y.toFixed(1)}`)
	if (was) assert.ok(Math.hypot(q.x - was.x, q.y - was.y) <= 16 * 0.5 + 0.01, 'no faster than 16 m/s')
	was = q
}
assert.ok(busAt(b, b.line.at(-1)[0] + 1).x < 600, 'on the left of the northward road')
// What a page drawing DELAY_S behind has drawn by now is not changed by a later report.
const now = T0 + 250_000
const drawnTo = s(now) - DELAY_S
const before = buses.snapshot(now).list[0]
buses.take([{ id: reg, x: 650, y: 625, brg: 60, t: T0 + 200_000 }], now)
const after = buses.snapshot(now).list[0]
for (let t = before.line[0][0]; t <= drawnTo + 5; t += 1) assert.deepEqual(busAt(after, t), busAt(before, t), `unchanged at ${t}`)
// (The line now reaches the new report, on the side road; it is driven again from FREEZE_S ahead, so it may have fewer points.)
const [, ex, ey] = after.line.at(-1)
assert.ok(Math.hypot(ex - 650, ey - 625) < 10 && Math.hypot(before.line.at(-1)[1] - 650, before.line.at(-1)[2] - 625) > 100, 'the new leg is added')
// The feed quiet for 10 minutes: no bus is drawn.
assert.equal(buses.snapshot(now + 11 * 60_000).list.length, 0, 'none drawn once the feed is quiet')
// Which bus is drawn: on a Vayu Vajra route the Volvo or the Switch (the same for a bus every time), else the Tata;
// with no list of routes, the Switch.
const typed = new Buses(roads, { airport: ['BMTC:vayu'] })
typed.take([{ id: 'KA57F0001', x: 100, y: 2, t: T0, route: 'BMTC:vayu' }, { id: 'KA57F0002', x: 300, y: 2, t: T0, route: 'BMTC:city' }, { id: 'KA57F0003', x: 500, y: 2, t: T0 }], T0 + 60_000)
const types = typed.snapshot(T0 + 60_000).list.map((b) => b.type)
assert.ok(['volvo', 'switch'].includes(types[0]) && types[1] === 'tata' && types[2] === 'tata', `types ${types}`)
assert.equal(new Buses(roads).typeOf({ reg: 'KA57F0001', route: 'BMTC:vayu' }), 'switch', 'no list: the Switch')
console.log('buses: ok')
