// The map's fingers (public/shared/gestures.js), tried with made-up touches: what a phone sends, and what it sometimes
// fails to send. usage: node test/gestures.mjs
import assert from 'node:assert/strict'
import { gestures, TAP_AGAIN_MS, SLIDE_PX } from '../public/shared/gestures.js'

/** A reader with everything it tells written down: `log` is [name, ...numbers], and `zoomed` the product of its zooms. */
function reader() {
	const log = []
	const note = (name) => (...a) => log.push([name, ...a])
	const g = gestures({ begin: note('begin'), pan: note('pan'), zoom: note('zoom'), tap: note('tap'), doubleTap: note('doubleTap'), twoFingerTap: note('twoFingerTap'), thrown: note('thrown') })
	const of = (name) => log.filter((l) => l[0] === name)
	return { g, log, of, zoomed: () => of('zoom').reduce((k, l) => k * l[3], 1), panned: () => of('pan').reduce((s, l) => [s[0] + l[1], s[1] + l[2]], [0, 0]) }
}
const f = (id, x, y) => ({ id, x, y })

// A tap, though the finger trembles a few pixels many times over (a real finger's tap is never still).
{
	const r = reader()
	r.g.set([f(1, 100, 100)], 0)
	for (let i = 1; i <= 12; i++) r.g.set([f(1, 100 + (i % 2 ? 2 : -2), 100 + (i % 3) - 1)], i * 8)
	r.g.set([], 110, { lifted: [f(1, 101, 100)] })
	assert.deepEqual(r.of('tap'), [['tap', 101, 100]], 'a trembling tap is a tap')
	assert.equal(r.of('thrown').length, 0)
}

// One finger slides the map by exactly what it moved, and a slow lift throws nothing.
{
	const r = reader()
	r.g.set([f(1, 200, 300)], 0)
	for (let i = 1; i <= 10; i++) r.g.set([f(1, 200 + i * 6, 300 - i * 3)], i * 16)
	r.g.set([], 400, { lifted: [f(1, 260, 270)] })
	assert.deepEqual(r.panned(), [60, -30])
	assert.equal(r.of('tap').length + r.of('thrown').length + r.of('zoom').length, 0, 'a slide is no tap, and lifted at rest is not thrown')
}

// Lifted while moving, the map is thrown the way the finger went.
{
	const r = reader()
	r.g.set([f(1, 100, 400)], 0)
	for (let i = 1; i <= 8; i++) r.g.set([f(1, 100, 400 - i * 20)], i * 16)
	r.g.set([], 136, { lifted: [f(1, 100, 240)] })
	const [t] = r.of('thrown')
	assert.ok(t && t[1] === 0 && t[2] < -0.5 && t[2] >= -4, 'thrown upward, no faster than the cap')
}

// A pinch: two fingers spread to twice their gap zoom two times about their middle, which has not moved.
{
	const r = reader()
	r.g.set([f(1, 180, 300)], 0)
	r.g.set([f(1, 180, 300), f(2, 220, 300)], 30)
	for (let i = 1; i <= 10; i++) r.g.set([f(1, 180 - i * 2, 300), f(2, 220 + i * 2, 300)], 30 + i * 16)
	r.g.set([f(2, 240, 300)], 220, { lifted: [f(1, 160, 300)] })
	r.g.set([], 260, { lifted: [f(2, 240, 300)] })
	assert.ok(Math.abs(r.zoomed() - 2) < 1e-9, `spread to twice the gap zooms two times (${r.zoomed()})`)
	assert.ok(r.of('zoom').every((z) => z[1] === 200 && z[2] === 300), 'about the middle')
	assert.deepEqual(r.panned(), [0, 0])
	assert.equal(r.of('tap').length + r.of('twoFingerTap').length + r.of('doubleTap').length, 0, 'a pinch is no tap, nor is the last finger to lift')
}

// Pinched together, it zooms out; and two fingers moved side by side slide the map and do not zoom.
{
	const r = reader()
	r.g.set([f(1, 100, 300), f(2, 300, 300)], 0)
	for (let i = 1; i <= 10; i++) r.g.set([f(1, 100 + i * 5, 300), f(2, 300 - i * 5, 300)], i * 16)
	r.g.set([], 200, { lifted: [f(1, 150, 300), f(2, 250, 300)] })
	assert.ok(Math.abs(r.zoomed() - 0.5) < 1e-9)
	const s = reader()
	s.g.set([f(1, 100, 300), f(2, 200, 300)], 0)
	for (let i = 1; i <= 10; i++) s.g.set([f(1, 100 + i * 4, 300 + i * 7), f(2, 200 + i * 4, 300 + i * 7)], i * 16)
	assert.deepEqual(s.panned(), [40, 70])
	assert.equal(s.of('zoom').length, 0)
}

// The fault of 15 Dec: a lift the browser never reported. The next touches are read as they are, not as one more.
{
	const r = reader()
	r.g.set([f(7, 50, 50)], 0)
	// (No word of finger 7 lifting. Seconds later two new fingers pinch.)
	r.g.set([f(8, 180, 300)], 5000)
	r.g.set([f(8, 180, 300), f(9, 220, 300)], 5030)
	for (let i = 1; i <= 10; i++) r.g.set([f(8, 180 - i * 2, 300), f(9, 220 + i * 2, 300)], 5030 + i * 16)
	assert.ok(Math.abs(r.zoomed() - 2) < 1e-9, 'a pinch after a lost lift still zooms')
	r.g.set([], 5300, { lifted: [f(8, 160, 300), f(9, 240, 300)] })
	// And one finger after it slides, with no zoom.
	const before = r.of('zoom').length
	r.g.set([f(10, 100, 100)], 6000)
	r.g.set([f(10, 130, 100)], 6016)
	assert.equal(r.of('zoom').length, before)
	assert.deepEqual(r.of('pan').at(-1), ['pan', 30, 0])
}

// A third finger (a palm) does not stop the pinch: the first two go on zooming.
{
	const r = reader()
	r.g.set([f(1, 180, 300), f(2, 220, 300)], 0)
	r.g.set([f(1, 180, 300), f(2, 220, 300), f(3, 20, 700)], 20)
	for (let i = 1; i <= 10; i++) r.g.set([f(1, 180 - i * 2, 300), f(2, 220 + i * 2, 300), f(3, 20, 700)], 20 + i * 16)
	assert.ok(Math.abs(r.zoomed() - 2) < 1e-9, 'two of three fingers pinch')
	r.g.set([f(1, 160, 300), f(2, 240, 300)], 200, { lifted: [f(3, 20, 700)] })
	r.g.set([], 240, { lifted: [f(1, 160, 300), f(2, 240, 300)] })
	assert.equal(r.of('twoFingerTap').length, 0)
}

// A double tap zooms in there; a third tap is a tap again.
{
	const r = reader()
	r.g.set([f(1, 100, 100)], 0)
	r.g.set([], 60, { lifted: [f(1, 100, 100)] })
	r.g.set([f(2, 108, 96)], 200)
	r.g.set([], 260, { lifted: [f(2, 109, 97)] })
	assert.deepEqual(r.log.filter((l) => l[0] !== 'begin'), [['tap', 100, 100], ['doubleTap', 109, 97]])
	r.g.set([f(3, 108, 96)], 300)
	r.g.set([], 350, { lifted: [f(3, 108, 96)] })
	assert.equal(r.of('tap').length, 2)
}

// Two taps too far apart in time or place are two taps.
{
	const r = reader()
	r.g.set([f(1, 100, 100)], 0)
	r.g.set([], 60, { lifted: [f(1, 100, 100)] })
	r.g.set([f(2, 100, 100)], 60 + TAP_AGAIN_MS + 50)
	r.g.set([], 500, { lifted: [f(2, 100, 100)] })
	r.g.set([f(3, 300, 100)], 560)
	r.g.set([], 600, { lifted: [f(3, 300, 100)] })
	assert.equal(r.of('tap').length, 3)
	assert.equal(r.of('doubleTap').length, 0)
}

// A second tap held and slid down zooms in about where it came down, and slides nothing; its lift is neither tap nor throw.
{
	const r = reader()
	r.g.set([f(1, 150, 200)], 0)
	r.g.set([], 50, { lifted: [f(1, 150, 200)] })
	r.g.set([f(2, 152, 203)], 180)
	for (let i = 1; i <= 13; i++) r.g.set([f(2, 152, 203 + i * 10)], 180 + i * 16)
	r.g.set([], 420, { lifted: [f(2, 152, 333)] })
	assert.equal(r.of('pan').length, 0)
	assert.ok(r.of('zoom').every((z) => z[1] === 152 && z[2] === 203))
	// (The first 20 px are spent telling a slide from a tap: 110 of the 130 px zoom.)
	assert.ok(Math.abs(r.zoomed() - Math.exp(110 / SLIDE_PX)) < 1e-9, `${r.zoomed()}`)
	assert.equal(r.of('doubleTap').length + r.of('thrown').length, 0)
	assert.equal(r.of('tap').length, 1)
}

// A tap, then at once a slide from the same spot by a finger joined by a second: an ordinary pinch, not a one-thumb zoom.
{
	const r = reader()
	r.g.set([f(1, 150, 200)], 0)
	r.g.set([], 50, { lifted: [f(1, 150, 200)] })
	r.g.set([f(2, 150, 200)], 150)
	r.g.set([f(2, 150, 200), f(3, 250, 200)], 170)
	for (let i = 1; i <= 10; i++) r.g.set([f(2, 150 - i * 5, 200), f(3, 250 + i * 5, 200)], 170 + i * 16)
	assert.ok(Math.abs(r.zoomed() - 2) < 1e-9)
	r.g.set([], 400, { lifted: [f(2, 100, 200), f(3, 300, 200)] })
	assert.equal(r.of('twoFingerTap').length + r.of('doubleTap').length, 0)
}

// A two-finger tap zooms out from between the fingers; two fingers that rest longer, or move, do not.
{
	const r = reader()
	r.g.set([f(1, 100, 300)], 0)
	r.g.set([f(1, 100, 300), f(2, 200, 304)], 25)
	r.g.set([f(1, 101, 301), f(2, 201, 303)], 60)
	r.g.set([f(2, 201, 303)], 120, { lifted: [f(1, 101, 301)] })
	r.g.set([], 140, { lifted: [f(2, 201, 303)] })
	assert.deepEqual(r.of('twoFingerTap'), [['twoFingerTap', 151, 302]])
	assert.equal(r.of('tap').length, 0, 'the second finger to lift is no tap')
	const s = reader()
	s.g.set([f(1, 100, 300), f(2, 200, 300)], 0)
	s.g.set([], 900, { lifted: [f(1, 100, 300), f(2, 200, 300)] })
	assert.equal(s.of('twoFingerTap').length, 0, 'held too long')
	const q = reader()
	q.g.set([f(1, 100, 300), f(2, 200, 300)], 0)
	q.g.set([f(1, 80, 300), f(2, 220, 300)], 40)
	q.g.set([], 90, { lifted: [f(1, 80, 300), f(2, 220, 300)] })
	assert.equal(q.of('twoFingerTap').length, 0, 'a quick small pinch is a pinch')
	assert.ok(q.zoomed() > 1.3)
}

// After a pinch the finger left down slides the map on from where it is, with no jump.
{
	const r = reader()
	r.g.set([f(1, 100, 300), f(2, 300, 300)], 0)
	r.g.set([f(1, 90, 300), f(2, 310, 300)], 20)
	r.g.set([f(2, 310, 300)], 40, { lifted: [f(1, 90, 300)] })
	const pans = r.of('pan').length
	r.g.set([f(2, 320, 310)], 60)
	assert.deepEqual(r.of('pan').slice(pans), [['pan', 10, 10]])
}

// The browser takes the touches away (a call, the system's own swipe): nothing is tapped, and the next touch starts clean.
{
	const r = reader()
	r.g.set([f(1, 100, 100)], 0)
	r.g.set([], 30, { cancelled: true })
	assert.equal(r.of('tap').length, 0)
	r.g.set([f(2, 100, 100)], 100)
	r.g.set([], 150, { lifted: [f(2, 100, 100)] })
	assert.deepEqual(r.of('tap'), [['tap', 100, 100]])
	assert.equal(r.g.down(), 0)
}

// Two fingers almost on each other (their gap all noise) slide but do not zoom.
{
	const r = reader()
	r.g.set([f(1, 100, 100), f(2, 104, 100)], 0)
	r.g.set([f(1, 100, 100), f(2, 109, 100)], 16)
	assert.equal(r.of('zoom').length, 0)
}

console.log('gestures: ok')
