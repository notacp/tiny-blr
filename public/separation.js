// Keeps aircraft on the ground from being drawn running into one another. The server plans each aircraft from its own
// reports; ground reports at BLR are often minutes apart, so two plans can put two aircraft in one place. Here each
// aircraft looks a few seconds ahead along its own line, and if it would then overlap another aircraft that is out
// on the move, it slows to a stop and waits. It reads its line that much later from then on (its lag), and when the
// way is clear it moves off again and plays its line a little faster until it has caught up. Nothing jumps. Two that
// meet head-on cannot both wait: one gives way, backing off along the way it came if it must, as if pushed back.
// Used by the page (app.js) and by tools/replay.mjs, which measures the result.
import { at } from './shared/line.js'
import { footprint, overlap } from './shared/footprint.js'
import { LIMITS } from './shared/laws.js'

/** When ahead along its line (seconds of its line) an aircraft looks for another in its way, now or then. */
const LOOK = [1.5, 3, 4.5, 6, 8, 10]
/** How hard it slows for one ahead and gathers speed again, in m/s². */
const BRAKE = 1.2
const GATHER = 0.5
/** While it is behind its line, it plays it this much faster (0.35: 35 % faster) until it has caught up. */
const CATCH_UP = 0.35
/** The most it waits, in seconds: an aircraft blocked longer goes on anyway (the other is most likely not there). */
const LAG_MAX_S = 90
/**
 * Two met head-on: the one giving way stops where it is if that is clear of the other's way over the next WAY_S
 * seconds, and otherwise backs off along the way it came, at BACK_MS m/s, until it is clear (at most BACK_MAX_M m).
 */
const WAY_S = 20
const BACK_MS = 3
const BACK_MAX_M = 300
/** Faster than this (m/s) it is on a take-off or landing run, and is never held. */
const RUN_MS = 20
/** Others further than this (m) are not looked at. */
const NEAR_M = 150
/** Who gives way when two are each in the other's way: the lower ranked. */
const RANK = { landing: 5, 'take-off': 5, 'lined up': 4, 'taxi-in': 3, 'taxi-out': 2, holding: 2, pushback: 1 }

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

/** Where entry `o` goes over the next WAY_S seconds of its line, as footprints every 2 s. */
function wayOf(o, t) {
	const out = []
	for (let s = 0; s <= WAY_S; s += 2) {
		const a = at(o.ac.path, (o.tau ?? t) + s, 1).p
		const b = at(o.ac.path, (o.tau ?? t) + s + 1, 1).p
		const d = [b[0] - a[0], b[1] - a[1]]
		out.push(footprint(a, Math.hypot(d[0], d[1]) > 0.3 ? (Math.atan2(d[0], d[1]) * 180) / Math.PI : o.pose.hdg, o.ac.type, o.ac.cat))
	}
	return out
}

/**
 * Works out, for each of `entries` ({ id, ac: { path, type, cat }, pose: { p, hdg } as last drawn, parked }), the time
 * its line is to be read at this frame (`tau`, seconds) and how fast it is played there (`rate`: 0 waiting, 1 as
 * planned), at page time `t` (server seconds) after `dt` seconds. `phaseOf(ac, t)` names what it is doing.
 */
export function separate(entries, t, dt, phaseOf) {
	for (const e of entries) {
		e.lag ??= 0
		e.rate ??= 1
		const tau = t - e.lag
		const now = at(e.ac.path, tau, 1)
		const phase = phaseOf(e.ac, tau)
		// It catches up only while taxiing, less as it gathers speed towards a run: a take-off or landing run, or a flight,
		// played faster would be drawn faster than its line says it goes (215 kt on a run that is 82 m/s). There it keeps
		// its lag.
		const running = now.p[2] >= 1 || now.v >= RUN_MS
		let want = e.lag > 0 && !running ? 1 + CATCH_UP * clamp((RUN_MS - now.v) / (RUN_MS / 2), 0, 1) : 1
		// Nor faster than law 3 allows for what it is doing, with 3 % to spare (VT-IMR, its line taxiing in at 53 km/h,
		// was drawn catching up at 62 km/h; 13 Dec recording).
		const fastest = now.v > 0.1 ? Math.max(1, (0.97 * (phase === 'pushback' ? LIMITS.pushback : LIMITS.taxi)) / now.v) : Infinity
		want = Math.min(want, fastest)
		e.blockedBy = undefined
		// Held as long as it may be, or backed off as far as it may go, it goes on regardless until it has caught up.
		if (e.lag >= LAG_MAX_S || (e.backed ?? 0) > BACK_MAX_M) e.gaveUp = true
		else if (e.lag === 0) {
			e.gaveUp = false
			e.backed = 0
		}
		const held = e.pose && dt > 0 && now.p[2] < 1 && now.v < RUN_MS && phase !== 'parked' && !e.gaveUp
		if (!held) e.yieldTo = undefined
		if (held) {
			// Where its line takes it over the next seconds (LOOK), so a corner does not hide one ahead.
			const steps = LOOK.map((s) => at(e.ac.path, tau + s, 1).p)
			const far = steps.find((q) => Math.hypot(q[0] - e.pose.p[0], q[1] - e.pose.p[1]) > 1)
			const here = footprint(e.pose.p, e.pose.hdg, e.ac.type, e.ac.cat)
			const poses = []
			let from = e.pose.p
			for (const q of steps) {
				const d = Math.hypot(q[0] - from[0], q[1] - from[1])
				poses.push(d > 1 ? footprint(q, (Math.atan2(q[0] - from[0], q[1] - from[1]) * 180) / Math.PI, e.ac.type, e.ac.cat) : undefined)
				if (d > 1) from = q
			}
			// Giving way to another: it backs off while it stands in the other's way, then holds while its own way still
			// crosses the other's, then goes on.
			const o = e.yieldTo && entries.find((x) => x.id === e.yieldTo)
			if (e.yieldTo && !o?.pose) e.yieldTo = undefined
			if (o?.pose) {
				const way = wayOf(o, t)
				e.blockedBy = o.id
				if (way.some((f) => overlap(here, f))) want = -BACK_MS / Math.max(now.v, 2)
				else if (poses.some((f) => f && way.some((g) => overlap(f, g)))) want = 0
				else {
					e.yieldTo = undefined
					e.blockedBy = undefined
				}
			}
			if (!e.yieldTo && far) {
				const way = [far[0] - e.pose.p[0], far[1] - e.pose.p[1]]
				for (const o of entries) {
					if (o === e || !o.pose || o.parked || o.pose.p[2] > 1 || Math.hypot(o.pose.p[0] - e.pose.p[0], o.pose.p[1] - e.pose.p[1]) > NEAR_M) continue
					const theirs = footprint(o.pose.p, o.pose.hdg, o.ac.type, o.ac.cat)
					// Where the other will be at the same moments, if it is going on along its line.
					const going = o.rate > 0.5 && !o.yieldTo
					const soon = (k) => {
						if (!going) return theirs
						const a = at(o.ac.path, (o.tau ?? t) + LOOK[k], 1).p
						const b = at(o.ac.path, (o.tau ?? t) + LOOK[k] + 1, 1).p
						return Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.3 ? footprint(a, (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI, o.ac.type, o.ac.cat) : theirs
					}
					// Already overlapping (the two plans brought them together unseen): the one behind waits for the other
					// to draw ahead. Otherwise it waits if its way ahead runs into the other, where it is or where it will be.
					const blocked = overlap(here, theirs) ? (o.pose.p[0] - e.pose.p[0]) * way[0] + (o.pose.p[1] - e.pose.p[1]) * way[1] > 0 : poses.some((f, k) => f && (overlap(f, theirs) || overlap(f, soon(k))))
					if (!blocked) continue
					e.blockedBy = o.id
					want = 0
					// Each in the other's way (met head-on, or at a crossing): the lower ranked (of equal rank, the later by
					// name) gives way, from the next frame on. The other waits until it is out of its way.
					const [me, them] = [RANK[phase] ?? 0, RANK[o.phase] ?? 0]
					if (o.blockedBy === e.id && !o.yieldTo && (me < them || (me === them && e.id > o.id))) e.yieldTo = o.id
					break
				}
			}
		}
		// The speed it is played at changes no faster than an aircraft can brake or gather way.
		const v = Math.max(now.v, 2)
		e.rate = Math.min(clamp(e.rate + clamp(want - e.rate, (-BRAKE * dt) / v, (GATHER * dt) / v), Math.min(0, want), 1 + CATCH_UP), fastest)
		if (e.rate < 0) e.backed = (e.backed ?? 0) - e.rate * v * dt
		e.lag = clamp(e.lag + (1 - e.rate) * dt, 0, LAG_MAX_S)
		if (e.lag === 0 || running) e.rate = Math.min(e.rate, 1)
		e.tau = t - e.lag
		e.phase = phase
	}
}

/**
 * The parked aircraft of `parked` ({ x, y, hdg, type, cat }) that no live aircraft on the ground in `live` ({ p, hdg,
 * type, cat }) overlaps. A parked one the server has not heard from for a while is a guess; where a live one is drawn
 * in its place, the guess gives way.
 */
export function clearOfLive(parked, live) {
	const fps = live.filter((q) => q.p[2] < 1).map((q) => ({ p: q.p, fp: footprint(q.p, q.hdg, q.type, q.cat) }))
	return parked.filter((k) => {
		const near = fps.filter((q) => Math.hypot(q.p[0] - k.x, q.p[1] - k.y) < NEAR_M)
		if (!near.length) return true
		const mine = footprint([k.x, k.y], k.hdg, k.type, k.cat)
		return !near.some((q) => overlap(mine, q.fp))
	})
}
