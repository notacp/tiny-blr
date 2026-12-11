// How long to wait before asking adsb.lol again, so that its free key's asks last the UTC day they are counted over
// (docs/POSITIONS.md §3.4). Worked out afresh at every ask from what is left of the day and of the count. Pure: no
// clock, no state, so that test/pace.mjs can try any moment of the day.

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
/**
 * The evening peak at BLR in UTC hours: 17:30 to 23:00 IST. Each hour of it counts PEAK_WEIGHT times when the asks
 * left are shared out, which keeps a reserve for it all day. From data/positions.ndjson (30 Nov to 9 Dec 2026): the
 * most aircraft taxiing, landing or taking off in an hour after midday were 25 and 28, both at 12 UTC (17:30 IST);
 * the morning (01 to 05 UTC) is as busy but comes first in the UTC day, when the count is full anyway.
 */
export const PEAK_UTC = [12, 17.5]
export const PEAK_WEIGHT = 2
/** While anything moves on the ground or is low nearby: about this often at best, in ms. */
export const BUSY_MS = 30_000
/** While all is still: no more often than this, in ms. */
export const STILL_MS = 240_000
/**
 * While busy it asks this share of the even gap (the time left over the asks left), and so spends faster than evenly:
 * the still hours spend slower. As the count runs down the even gap grows, so it never runs out before the day ends.
 */
export const BUSY_SHARE = 0.5

/** The time from `now` (ms) to the end of its UTC day, peak time counted PEAK_WEIGHT times, in ms. */
function weightedLeft(now) {
	const day0 = now - (now % DAY_MS)
	const [a, b] = PEAK_UTC.map((h) => day0 + h * HOUR_MS)
	return day0 + DAY_MS - now + (PEAK_WEIGHT - 1) * Math.max(0, b - Math.max(now, a))
}

/**
 * The gap before the next ask, in ms, at `now` (ms since 1970, UTC) with `used` of `perDay` asks made this UTC day,
 * `busy` when anything moves on the ground or is low nearby (World.busy). Spent: until the count starts again at
 * 00:00 UTC (05:30 IST).
 */
export function lolGap(now, used, busy, perDay = 1000) {
	const toMidnight = DAY_MS - (now % DAY_MS)
	const left = perDay - used
	if (left <= 0) return toMidnight
	const h = (now % DAY_MS) / HOUR_MS
	const weight = h >= PEAK_UTC[0] && h < PEAK_UTC[1] ? PEAK_WEIGHT : 1
	const even = weightedLeft(now) / left / weight
	return Math.min(toMidnight, busy ? Math.max(BUSY_MS, even * BUSY_SHARE) : Math.max(STILL_MS, even))
}
