// How the page asks (public/shared/net.js, docs/LAUNCH.md §3), on a clock of its own: a ten-minute visit asks /api/live
// every 15 s and no more; nothing while hidden, and coming back asks only when due; the Flights panel opened and shut
// over and over asks once; a failure, first or later, waits 2 s growing to a minute, never sooner than Retry-After, and
// a success puts it back; no two asks at once; an answer that is late, not JSON or not an answer is a failure. And the
// panel's words for it (public/shared/cards.js). Run with `npm test`.
import assert from 'node:assert/strict'
import { createPoller, getJson, retryDelay, FIRST_MS, MAX_MS, JITTER, TIMEOUT_MS } from '../public/shared/net.js'
import { linkLine, liveLine } from '../public/shared/cards.js'

import { activeFlights, nextFlight, visitState } from '../public/shared/visit.js'
import { fadeAt } from '../public/shared/skips.js'

// The welcome panel estimates the first drawable flight, never the server's wake time.
{
	const area = (x, y) => Math.abs(x) <= 10 && Math.abs(y) <= 10
	const tracks = [
		{ ac: { path: [[101, 50, 0], [173.1, 1, 0]] } },
		{ ac: { path: [[102, 1, 0]], skips: [[99, null]] } },
		{ ac: { path: [[200, 3, 0]] } },
		{ ac: {} },
	]
	assert.equal(nextFlight(tracks, 100, area, fadeAt), 74)
	assert.equal(nextFlight(tracks, 201, area, fadeAt), undefined)
	assert.equal(nextFlight([], 100, area, fadeAt), undefined)
	const plane = { x: 0, y: 0, phase: 'taxi-in' }
	assert.deepEqual(activeFlights([plane, { ...plane, parked: {} }, { ...plane, phase: 'parked' }, { ...plane, x: 20 }, { ...plane, fade: 0.2 }, { ...plane, shown: 0 }], area), [plane])
	const waiting = { connected: true, behind: 120, waitS: 74 }
	assert.equal(visitState(waiting).clock, '01:14')
	assert.equal(visitState({ ...waiting, issue: 'Offline' }).clock, undefined)
	assert.equal(visitState({ ...waiting, flights: 1, issue: 'Offline' }).key, 'retry')
	assert.equal(visitState({ ...waiting, flights: 2 }).key, 'live')
	assert.equal(visitState({ connected: true, gathering: true }).clock, undefined)
	assert.equal(visitState({ connected: true, waitS: 0 }).key, 'quiet')
	assert.equal(visitState({ connected: false }).key, 'asking')
}

function fakeClock() {
	const timers = new Map()
	let seq = 1
	const c = {
		t: 0,
		now: () => c.t,
		setTimeout: (fn, ms) => (timers.set(seq, { at: c.t + Math.max(0, ms || 0), fn, id: seq }), seq++),
		clearTimeout: (id) => timers.delete(id),
		size: () => timers.size,
		async run(until) {
			for (;;) {
				// (What is under way, a run started at once by kick() included, settles before the next timer is looked for.)
				for (let k = 0; k < 5; k++) await new Promise((r) => setImmediate(r))
				let due
				for (const x of timers.values()) if (x.at <= until && (!due || x.at < due.at || (x.at === due.at && x.id < due.id))) due = x
				if (!due) break
				timers.delete(due.id)
				c.t = Math.max(c.t, due.at)
				due.fn()
				for (let k = 0; k < 5; k++) await new Promise((r) => setImmediate(r))
			}
			c.t = until
		},
	}
	return c
}

/** A poller whose asks are recorded; `answer(n)` says how the n-th ask goes. */
function page({ every = 15_000, answer = () => ({ ok: true }) } = {}) {
	const clock = fakeClock()
	const state = { hidden: false, open: true }
	const asks = []
	let running = 0
	let most = 0
	const p = createPoller({
		clock,
		random: () => 0.5,
		every: () => every,
		hidden: () => state.hidden,
		active: () => state.open,
		run: async () => {
			running++
			most = Math.max(most, running)
			asks.push(clock.now())
			await new Promise((r) => setImmediate(r))
			running--
			return answer(asks.length)
		},
	})
	return { clock, state, asks, p, most: () => most }
}

// The delays after failures: 2 s doubling to a minute, a quarter more at most at random; Retry-After honoured.
assert.equal(retryDelay(1, undefined, () => 0), FIRST_MS)
assert.equal(retryDelay(2, undefined, () => 0), 2 * FIRST_MS)
assert.equal(retryDelay(20, undefined, () => 0), MAX_MS)
assert.equal(retryDelay(20, undefined, () => 1), MAX_MS * (1 + JITTER))
assert.equal(retryDelay(1, 60, () => 0), 60_000, 'Retry-After over the backoff')
assert.equal(retryDelay(1, 'junk', () => 0), FIRST_MS, 'a Retry-After that is not a number is ignored')

// Ten minutes in view: an ask at once, then every 15 s: 41 in all (at 0 and at 600 s), never two at once.
{
	const v = page()
	v.p.kick()
	await v.clock.run(600_000)
	assert.equal(v.asks.length, 41)
	assert.ok(v.asks.every((t, i) => !i || t - v.asks[i - 1] === 15_000), 'every 15 s')
	assert.equal(v.most(), 1, 'never two at once')
	v.p.kick()
	v.p.kick()
	await v.clock.run(600_001)
	assert.equal(v.asks.length, 41, 'kicks before due ask nothing more')
}

// Hidden for five minutes: nothing asked. Back in view: an ask at once only if due, else when due. Flicking back and
// forth asks no more than staying.
{
	const v = page()
	v.p.kick()
	await v.clock.run(60_000)
	const before = v.asks.length
	v.state.hidden = true
	v.p.stop()
	await v.clock.run(360_000)
	assert.equal(v.asks.length, before, 'nothing while hidden')
	v.state.hidden = false
	v.p.kick()
	await v.clock.run(360_000)
	assert.equal(v.asks.length, before + 1, 'back in view after being due: one ask at once')
	for (let k = 0; k < 20; k++) {
		v.state.hidden = !v.state.hidden
		v.state.hidden ? v.p.stop() : v.p.kick()
		await v.clock.run(v.clock.t + 500)
	}
	assert.equal(v.asks.length, before + 1, 'flicking for 10 s: nothing more')
	v.state.hidden = false
	v.p.kick()
	await v.clock.run(375_000)
	assert.equal(v.asks.length, before + 2, 'the next when due')
}

// The Flights panel opened and shut 20 times in 10 s: one ask, then every 20 s while open, none while shut.
{
	const v = page({ every: 20_000 })
	v.state.open = false
	for (let k = 0; k < 20; k++) {
		v.state.open = !v.state.open
		v.state.open ? v.p.kick() : v.p.stop()
		await v.clock.run(v.clock.t + 500)
	}
	assert.equal(v.asks.length, 1, 'toggling asks once')
	v.state.open = true
	v.p.kick()
	await v.clock.run(70_000)
	assert.equal(v.asks.length, 4, 'every 20 s while open')
	v.state.open = false
	v.p.stop()
	await v.clock.run(300_000)
	assert.equal(v.asks.length, 4, 'none while shut')
}

// A first ask that fails (as on a hosted page whose model is not answering): 2, 4, 8, 16, 32, 60 s apart (with the
// chance set to half: an eighth more each), never 2.5 s for ever as before; after a success, every 15 s again.
{
	const v = page({ answer: (n) => (n <= 7 ? { ok: false } : { ok: true }) })
	v.p.kick()
	await v.clock.run(400_000)
	const gaps = v.asks.slice(1, 8).map((t, i) => t - v.asks[i])
	const k = 1 + JITTER * 0.5
	assert.deepEqual(gaps, [2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000].map((g) => Math.round(g * k)), gaps.join(' '))
	assert.equal(v.asks[8] - v.asks[7], 15_000, 'back to every 15 s after a success')
	assert.equal(v.p.failures, 0)
}

// Kicked, and hidden, while an ask is under way: still one at a time; hidden, nothing more until back in view and due.
{
	const clock = fakeClock()
	const state = { hidden: false }
	let release
	const asks = []
	const p = createPoller({
		clock,
		every: () => 15_000,
		hidden: () => state.hidden,
		run: async () => {
			asks.push(clock.now())
			await new Promise((r) => (release = r))
			return { ok: true }
		},
	})
	p.kick()
	p.kick()
	p.kick()
	assert.equal(asks.length, 1, 'kicks during an ask start no second one')
	state.hidden = true
	p.stop()
	release()
	await clock.run(120_000)
	assert.equal(asks.length, 1, 'hidden during an ask: nothing after it')
	state.hidden = false
	p.kick()
	await clock.run(120_001)
	assert.equal(asks.length, 2, 'back in view, long due: one ask')
	release()
	await clock.run(135_001)
	assert.equal(asks.length, 3, 'then every 15 s')
	release()
}

// Turned away (429, Retry-After 60): it waits at least a minute.
{
	const v = page({ answer: (n) => (n === 1 ? { ok: false, status: 429, retryAfterS: 60 } : { ok: true }) })
	v.p.kick()
	await v.clock.run(100_000)
	assert.ok(v.asks[1] - v.asks[0] >= 60_000, `${v.asks[1] - v.asks[0]} ms`)
}

// A run that throws counts as a failure, not a stopped loop.
{
	const v = page({ answer: (n) => { if (n === 1) throw new Error('boom'); return { ok: true } } })
	const logged = []
	const error = console.error
	console.error = (e) => logged.push(e)
	v.p.kick()
	await v.clock.run(30_000)
	console.error = error
	assert.equal(logged[0]?.message, 'boom', 'the throw is logged, not swallowed')
	assert.ok(v.asks.length >= 2, 'the loop goes on after a throw')
}

// getJson: late, not JSON, an error answer (its words not passed on), an unexpected shape, a failed early ask.
{
	const res = (body, init) => new Response(typeof body === 'string' ? body : JSON.stringify(body), init)
	const clock = fakeClock()
	const hang = getJson('/api/live', { fetchFn: () => new Promise(() => {}), clock })
	await clock.run(TIMEOUT_MS)
	assert.deepEqual(await hang, { ok: false, status: 0, error: 'timeout' })
	assert.equal((await getJson('/x', { fetchFn: async () => res('<html>oops</html>', { status: 200 }) })).error, 'not JSON')
	const limited = await getJson('/x', { fetchFn: async () => res({ error: 'Too many' }, { status: 429, headers: { 'Retry-After': '60' } }) })
	assert.deepEqual(limited, { ok: false, status: 429, retryAfterS: 60, error: 'HTTP 429' })
	assert.equal((await getJson('/x', { fetchFn: async () => res({ error: 'x' }, { status: 200 }), valid: (d) => Array.isArray(d.aircraft) })).error, 'unexpected answer')
	assert.equal((await getJson('/x', { first: Promise.resolve(new TypeError('Failed to fetch')) })).error, 'network')
	const good = await getJson('/x', { first: Promise.resolve(res({ aircraft: [] })), fetchFn: () => assert.fail('the early ask is used') })
	assert.deepEqual(good, { ok: true, status: 200, body: { aircraft: [] } })
}

// The panel's words.
assert.equal(linkLine({ failures: 0 }), undefined)
assert.equal(linkLine({ failures: 1, status: 429, retryS: 61 }), 'Too many requests from this network just now. Trying again in 61 s.')
assert.match(linkLine({ failures: 3, status: 429, error: 'not JSON', retryS: 60 }), /free allowance; positions come back by 05:30 IST/, 'Cloudflare’s own 429')
assert.equal(linkLine({ failures: 1, status: 503, retryS: 5 }), 'Can’t reach the airport model yet. Trying again in 5 s.')
assert.equal(linkLine({ failures: 2, status: 0, retryS: 0, ageS: 20 }), 'Lost touch with the model. Trying again now.')
assert.equal(linkLine({ failures: 4, status: 0, retryS: 30, ageS: 200 }), 'Positions last came 3 minutes ago. Trying again in 30 s.')
assert.equal(liveLine({ gatherS: 95 }), 'Gathering positions: the map catches up in about 95 s.')
assert.equal(liveLine({ none: true }), 'No aircraft on the map just now.')

console.log('net: ok')
