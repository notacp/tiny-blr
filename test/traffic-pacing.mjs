// How many made-up cars are out and how fast the public roads go (src/pacing.mjs): the share from the flights seen,
// the rate from the buses' speeds, both eased; the clock never jumps, whatever the rate does. Run with `npm test`.
import assert from 'node:assert/strict'
import { Pacing, FREE_FLOW_MS } from '../src/pacing.mjs'
import { followClock } from '../public/traffic.js'

const MIN = 60_000
const T = Date.UTC(2026, 11, 16, 6) // 11:30 IST
const events = (n, kind, ago) => Array.from({ length: n }, (_, i) => ({ kind, at: T - ago * MIN - i * 1000 }))

// The share: none seen, the quietest; a busy hour (20 take-offs and 10 landings 30 minutes ago), all out.
assert.equal(Pacing.flights(T, []), 0.2)
assert.equal(Pacing.flights(T, [...events(20, 'took off', 10), ...events(10, 'landed', 30)]), 1)
// Landings of the last 15 minutes bring no one yet.
assert.equal(Pacing.flights(T, events(10, 'landed', 5)), 0.2)

// The rate: too few speeds, free flow; the median at half the free-flow speed, half; never below 0.45.
assert.equal(Pacing.rate(T, [{ t: T, v: 5 }]), 1)
assert.equal(Pacing.rate(T, Array.from({ length: 9 }, () => ({ t: T - MIN, v: FREE_FLOW_MS / 2 }))), 0.5)
assert.equal(Pacing.rate(T, Array.from({ length: 9 }, () => ({ t: T - MIN, v: 1 }))), 0.45)
// Speeds older than half an hour do not count.
assert.equal(Pacing.rate(T, Array.from({ length: 9 }, () => ({ t: T - 40 * MIN, v: 1 }))), 1)

// The clock runs on at its rate; a new rate changes its slope, never its reading; both ease.
const fresh0 = new Pacing().update(T, { events: [], speeds: [], watching: T }).share
const p = new Pacing()
const slow = Array.from({ length: 9 }, () => ({ t: T, v: FREE_FLOW_MS / 2 }))
const a = p.update(T, { events: [], speeds: [], watching: T }) // (just woken: the hour's share)
assert.equal(a.clock.rate, 1)
const busy = [...events(20, 'took off', 10), ...events(10, 'landed', 30)]
const b = p.update(T + MIN, { events: busy, speeds: slow, watching: T - 2 * 60 * MIN })
assert.ok(Math.abs(b.clock.tau - (a.clock.tau + 60 * a.clock.rate)) < 1e-3, 'the reading runs on at the old rate to the change')
assert.ok(Math.abs(b.clock.rate - 0.98) < 1e-9, `the rate eases, 0.02 a minute: ${b.clock.rate}`)
// Then watched for two hours with many flights seen, the share moves towards the flights' (all out), at most 0.02 a minute.
assert.ok(b.share - a.share <= 0.02 + 1e-9 && b.share > a.share, `the share eases: ${a.share} to ${b.share}`)
// With few flights counted the hour's share holds: watched for two hours, none seen.
assert.ok(Math.abs(new Pacing().update(T, { events: [], speeds: [], watching: T - 2 * 60 * MIN }).share - fresh0) < 1e-3, 'few flights: the hour')
// Just woken, the share is the hour's.
const fresh = new Pacing().update(T, { events: [], speeds: [], watching: T })
assert.ok(fresh.share > 0.6, `just woken, the hour's share: ${fresh.share}`)
// A page following the clock never jumps: the server's rate swinging between 0.45 and 1 every few minutes, the page
// fetching every 15 s answers up to 30 s old, 30 frames a second; each frame's step stays between the slowest rate
// less the catch-up and the fastest plus it.
const server = new Pacing()
const speedsAt = (ms) => Array.from({ length: 9 }, () => ({ t: ms, v: FREE_FLOW_MS * (Math.floor(ms / (4 * MIN)) % 2 ? 0.45 : 1) }))
let answer
let tau
let worst = [Infinity, -Infinity]
for (let ms = T; ms < T + 60 * MIN; ms += 1000 / 30) {
	if (!answer || ms - answer.at >= 15_000) answer = { at: ms, clock: server.update(ms - 30_000, { speeds: speedsAt(ms - 30_000), watching: T - 2 * 60 * MIN }).clock }
	const next = followClock(tau, answer.clock, ms, 1 / 30)
	if (tau !== undefined) worst = [Math.min(worst[0], (next - tau) * 30), Math.max(worst[1], (next - tau) * 30)]
	tau = next
}
assert.ok(worst[0] >= 0.45 - 0.1 - 1e-9 && worst[1] <= 1 + 0.1 + 1e-9, `the page's clock ran at ${worst[0].toFixed(3)} to ${worst[1].toFixed(3)} seconds a second`)
console.log('traffic pacing: ok')
