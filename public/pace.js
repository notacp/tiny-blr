// How a road vehicle paces itself along a line (docs/BLEND.md §3.5): it pulls away, holds its speed, slows for bends
// and brakes to a stop, instead of covering the line at one speed. The line is cut into short even steps and each
// step's time is worked out once; after that where the vehicle is at a time is a look-up, so it needs no state.
// Ground metres and seconds. Used by the turnaround vehicles (models.js) and the road traffic (traffic.js).

/** A bend's radius is read from the turn over this many steps each side of a point. */
const BEND_STEPS = 3
/** No step is taken slower than this on average (m/s): a guard against a step with no speed at either end. */
const SLOWEST = 0.1

/**
 * The pace along `line` ([[x, y], …]): `cruise` the speed held (m/s), `gain` and `brake` the most it speeds up and
 * slows down (m/s²), `side` the most sideways acceleration in a bend (m/s²), `step` the length of a step (m). With
 * `stops` it starts from rest and ends at rest; without, it is passing through at both ends.
 * Returns { pts: the line in even steps, step (m), length (m), speed: m/s at each point, time: seconds at each
 * point, total (s) }.
 */
export function pace(line, { cruise, gain = 1.5, brake = 2, side = 1.5, step = 2, stops = true }) {
	const at = [0]
	for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
	const length = at.at(-1)
	const n = Math.max(1, Math.ceil(length / step))
	const d = length / n
	const pts = []
	for (let i = 0, k = 1; i <= n; i++) {
		const s = Math.min(length, i * d)
		while (k < line.length - 1 && at[k] < s) k++
		const share = (s - at[k - 1]) / (at[k] - at[k - 1] || 1)
		pts.push([line[k - 1][0] + (line[k][0] - line[k - 1][0]) * share, line[k - 1][1] + (line[k][1] - line[k - 1][1]) * share])
	}
	// The most speed at each point: the cruise, or what the bend there allows (v² = sideways acceleration × radius).
	const v = pts.map((p, i) => {
		const [a, b] = [pts[Math.max(0, i - BEND_STEPS)], pts[Math.min(n, i + BEND_STEPS)]]
		const turn = Math.abs(Math.atan2((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])))
		return turn > 1e-3 ? Math.min(cruise, Math.sqrt((side * BEND_STEPS * d) / turn)) : cruise
	})
	if (stops) v[0] = v[n] = 0
	for (let i = 1; i <= n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * gain * d))
	for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * brake * d))
	const time = [0]
	for (let i = 1; i <= n; i++) time.push(time[i - 1] + d / Math.max(SLOWEST, (v[i - 1] + v[i]) / 2))
	return { pts, step: d, length, speed: v, time, total: time[n] }
}

/** How far along (m) the vehicle of pace `p` is, `t` seconds after it set off; the whole length once it has arrived. */
export function reached(p, t) {
	if (t <= 0) return 0
	if (t >= p.total) return p.length
	let lo = 0
	let hi = p.time.length - 1
	while (hi - lo > 1) {
		const m = (lo + hi) >> 1
		if (p.time[m] <= t) lo = m
		else hi = m
	}
	// Within a step the speed changes evenly from one end's to the other's.
	const since = t - p.time[lo]
	const gain = (p.speed[hi] - p.speed[lo]) / (p.time[hi] - p.time[lo] || 1)
	return Math.min(hi * p.step, lo * p.step + p.speed[lo] * since + (gain * since * since) / 2)
}

/** The point [x, y] of pace `p`'s line `s` metres along it (held at its ends). */
export function along(p, s) {
	const f = Math.max(0, Math.min(p.pts.length - 1, s / p.step))
	const i = Math.min(p.pts.length - 2, Math.floor(f))
	if (i < 0) return p.pts[0]
	const [a, b] = [p.pts[i], p.pts[i + 1]]
	return [a[0] + (b[0] - a[0]) * (f - i), a[1] + (b[1] - a[1]) * (f - i)]
}

/**
 * Which way [dx, dy] the vehicle points at `s` metres along: towards the line `ahead` metres on, so that it turns
 * into a bend smoothly instead of snapping from one stretch to the next. Near the end, the way the line ends.
 */
export function facing(p, s, ahead = 4) {
	const from = Math.min(s, Math.max(0, p.length - ahead))
	const [a, b] = [along(p, from), along(p, from + ahead)]
	return [b[0] - a[0], b[1] - a[1]]
}
