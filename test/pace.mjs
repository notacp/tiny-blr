// adsb.lol's pacing (src/pace.mjs, docs/POSITIONS.md §3.4): its 1,000 asks a day last the UTC day, about every 30 s
// while busy, at least 4 minutes apart while still, more kept for the evening peak, none once spent. Run with
// `npm test`.
import assert from 'node:assert/strict'
import { lolGap, BUSY_MS, STILL_MS } from '../src/pace.mjs'

const at = (h, m = 0) => Date.UTC(2026, 11, 11, h, m)
const s = (ms) => Math.round(ms / 1000)

// Spent: nothing until the count starts again at 00:00 UTC (05:30 IST).
assert.equal(lolGap(at(14), 1000, true), at(24) - at(14), 'spent')
assert.equal(lolGap(at(23, 59), 1200, false), 60_000, 'spent, a minute to midnight')
// Plenty left: as often as busy allows, and no more often.
assert.equal(lolGap(at(16), 0, true), BUSY_MS, 'busy, the count untouched late in the day')
const morning = lolGap(at(2), 0, true)
assert.ok(morning >= BUSY_MS && morning <= 60_000, `busy at 07:30 IST with all left: ${s(morning)} s`)
// Still: never sooner than 4 minutes.
assert.equal(lolGap(at(2), 0, false), STILL_MS, 'still, plenty left')
assert.ok(lolGap(at(20), 990, false) > STILL_MS, 'still, little left')
// The more used, the longer the gap.
assert.ok(lolGap(at(10), 600, true) > lolGap(at(10), 300, true), 'more used, longer gap')
// The evening peak is kept for: entering it, the same count goes further.
assert.ok(lolGap(at(12, 1), 500, true) < lolGap(at(11, 59), 500, true), 'shorter gap in the peak')

// A day watched round the clock, busy from 06:00 to 00:00 IST (00:30 to 18:30 UTC): never more than 1,000 asks, and
// still asking in the evening peak about once a minute.
let t = at(0)
let used = 0
const peak = []
while (t < at(24)) {
	const h = (t - at(0)) / 3_600_000
	const busy = h >= 0.5 && h < 18.5
	const gap = lolGap(t, used, busy)
	assert.ok(gap > 0, 'a gap')
	if (t + gap >= at(24)) break
	t += gap
	used++
	if (h >= 12 && h < 17.5) peak.push(gap)
}
assert.ok(used <= 1000, `asks in the day: ${used}`)
assert.ok(used > 900, `the day's asks used: ${used}`)
const mean = peak.reduce((a, b) => a + b, 0) / peak.length
assert.ok(mean < 75_000, `mean gap in the evening peak: ${s(mean)} s`)
console.log('ok')
