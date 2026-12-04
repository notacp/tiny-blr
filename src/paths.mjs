// Shapes and timings of the paths aircraft are moved along: rounded corners, speeds that build and fall away
// gently, a landing's roll-out and a take-off's run. A timed path is points [t (ms), x, y, z, heading?].
import { dist, clamp } from '../public/shared/geo.js'
export { at } from '../public/shared/line.js'

/** How quickly a taxiing aircraft gathers speed, sheds it, and the most sideways push a bend may give it, in m/s². */
const GATHER = 0.45
const SHED = 0.6
const BRAKE = 1.6
const SIDEWAYS = 1.1

export const length = (pts) => {
	let l = 0
	for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i])
	return l
}

/** `pts` without the points that lie on the straight line between their neighbours (to within a metre). */
export function thin(pts) {
	if (pts.length < 3) return pts.slice()
	const out = [pts[0]]
	for (let i = 1; i < pts.length - 1; i++) {
		const a = out.at(-1)
		const b = pts[i + 1]
		const len = dist(a, b) || 1
		const off = Math.abs((pts[i][0] - a[0]) * (b[1] - a[1]) - (pts[i][1] - a[1]) * (b[0] - a[0])) / len
		if (off > 1 || dist(a, pts[i]) + dist(pts[i], b) > len + 1) out.push(pts[i])
	}
	out.push(pts.at(-1))
	return out
}

/** `pts` with every corner rounded by an arc of up to `radius` metres, as an aircraft turns and a drawn line does not. */
export function fillet(pts, radius = 32) {
	if (pts.length < 3) return pts.slice()
	const out = [pts[0]]
	for (let i = 1; i < pts.length - 1; i++) {
		const a = out.at(-1)
		const b = pts[i]
		const c = pts[i + 1]
		const la = dist(a, b)
		const lc = dist(b, c)
		if (la < 0.5 || lc < 0.5) continue
		const u = [(b[0] - a[0]) / la, (b[1] - a[1]) / la]
		const w = [(c[0] - b[0]) / lc, (c[1] - b[1]) / lc]
		const theta = Math.acos(clamp(u[0] * w[0] + u[1] * w[1], -1, 1))
		if (theta < 0.1) {
			out.push(b)
			continue
		}
		// The arc touches both legs this far from the corner, and never eats more than part of either.
		const reach = Math.min(radius * Math.tan(Math.min(theta, 3) / 2), 0.45 * la, 0.45 * lc)
		const r = reach / Math.tan(Math.min(theta, 3) / 2)
		const side = Math.sign(u[0] * w[1] - u[1] * w[0]) || 1
		const from = [b[0] - u[0] * reach, b[1] - u[1] * reach]
		const centre = [from[0] - side * u[1] * r, from[1] + side * u[0] * r]
		const start = Math.atan2(from[1] - centre[1], from[0] - centre[0])
		const steps = Math.max(2, Math.ceil(theta / 0.2))
		for (let k = 0; k <= steps; k++) {
			const ang = start + (side * theta * k) / steps
			out.push([centre[0] + r * Math.cos(ang), centre[1] + r * Math.sin(ang)])
		}
	}
	out.push(pts.at(-1))
	return out
}

/** `pts` with extra points so that none are further apart than `step` metres. */
function dense(pts, step) {
	const out = [pts[0]]
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]
		const b = pts[i]
		const n = Math.ceil(dist(a, b) / step)
		for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
	}
	return out
}

/** The point `d` metres along `pts`. */
export function pointAt(pts, d) {
	for (let i = 1; i < pts.length; i++) {
		const l = dist(pts[i - 1], pts[i])
		if (d <= l || i === pts.length - 1) {
			const k = l > 0 ? clamp(d / l, 0, 1) : 0
			return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]
		}
		d -= l
	}
	return pts.at(-1)
}

/**
 * pointAt() for distances that only grow, in one walk along `pts` instead of one from its start each time: returns
 * (d) => the point `d` metres along.
 */
export function walk(pts) {
	let i = 1
	let base = 0
	return (d) => {
		if (pts.length < 2) return pts.at(-1)
		let l = dist(pts[i - 1], pts[i])
		while (i < pts.length - 1 && d - base > l) {
			base += l
			i++
			l = dist(pts[i - 1], pts[i])
		}
		const k = l > 0 ? clamp((d - base) / l, 0, 1) : 0
		return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]
	}
}

/**
 * A taxi along `pts` as timed points, leaving at `t0` going `v0` m/s. Corners are rounded; the aircraft is never faster
 * than `cap(point)` nor than a bend allows, gathers and sheds speed gently, crawls over its last `creep` metres, and
 * ends at `v1` m/s.
 */
export function drive(pts, t0, { v0 = 0, v1 = 0, cap = () => 10, radius = 32, creep = 0 } = {}) {
	const path = dense(fillet(thin(pts), radius), 12)
	const n = path.length
	if (n < 2) return [[t0, pts[0][0], pts[0][1], 0]]
	const run = [0]
	for (let i = 1; i < n; i++) run.push(run[i - 1] + dist(path[i - 1], path[i]))
	const total = run[n - 1]
	const v = path.map((p, i) => {
		let most = cap(p)
		if (i > 0 && i < n - 1) {
			// How sharply the path bends here, from the circle through this point and its neighbours.
			const a = path[i - 1]
			const c = path[i + 1]
			const bend = (2 * Math.abs((p[0] - a[0]) * (c[1] - a[1]) - (p[1] - a[1]) * (c[0] - a[0]))) / (dist(a, p) * dist(p, c) * dist(a, c) || 1)
			if (bend > 1e-4) most = Math.min(most, Math.sqrt(SIDEWAYS / bend))
		}
		if (creep && total - run[i] < creep) most = Math.min(most, 2.2 + ((total - run[i]) / creep) * 3.5)
		return Math.max(most, 1.5)
	})
	v[n - 1] = Math.min(v[n - 1], v1)
	for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * SHED * (run[i + 1] - run[i])))
	// It starts at the speed it has, and if that is too fast for what lies ahead it brakes as hard as it comfortably can.
	v[0] = v0
	for (let i = 1; i < n; i++) {
		const ds = run[i] - run[i - 1]
		const fastest = Math.sqrt(v[i - 1] ** 2 + 2 * GATHER * ds)
		const slowest = Math.sqrt(Math.max(0, v[i - 1] ** 2 - 2 * BRAKE * ds))
		v[i] = Math.max(Math.min(v[i], fastest), Math.min(slowest, v[i - 1]))
	}
	if (v1 === 0) v[n - 1] = 0
	const out = [[t0, path[0][0], path[0][1], 0]]
	let t = t0
	for (let i = 1; i < n; i++) {
		t += ((2 * (run[i] - run[i - 1])) / Math.max(v[i - 1] + v[i], 0.7)) * 1000
		const steady = i < n - 1 && Math.abs(v[i] - v[i - 1]) < 0.12 && Math.abs(v[i + 1] - v[i]) < 0.12
		const a = out.at(-1)
		const c = path[i + 1]
		const straight = c && Math.abs((path[i][0] - a[1]) * (c[1] - a[2]) - (path[i][1] - a[2]) * (c[0] - a[1])) / (Math.hypot(c[0] - a[1], c[1] - a[2]) || 1) < 0.3
		// A point on a straight at a steady speed says nothing that its neighbours do not.
		if (steady && straight) continue
		out.push([t, path[i][0], path[i][1], 0])
	}
	return out
}

/** Timed points from `t0` to `t1` along `pts`, leaving at `v0` m/s and arriving at `v1`, speed changing smoothly between. */
export function ease(pts, t0, t1, v0, v1) {
	const L = length(pts)
	const T = Math.max(0.5, (t1 - t0) / 1000)
	if (L < 0.5) return [[t1, pts.at(-1)[0], pts.at(-1)[1], 0]]
	// Distance covered as a share of the whole, a cubic through both ends with the right slope at each.
	const m0 = clamp((v0 * T) / L, 0, 3)
	const m1 = clamp((v1 * T) / L, 0, 3)
	const share = (s) => (2 * s ** 3 - 3 * s ** 2 + 1) * 0 + (s ** 3 - 2 * s ** 2 + s) * m0 + (-2 * s ** 3 + 3 * s ** 2) * 1 + (s ** 3 - s ** 2) * m1
	const n = clamp(Math.round(T), 3, 80)
	const out = []
	for (let k = 1; k <= n; k++) {
		const p = pointAt(pts, L * clamp(share(k / n), 0, 1))
		out.push([t0 + ((t1 - t0) * k) / n, p[0], p[1], 0])
	}
	return out
}

/** A straight run from `p` along `dir`, slowing from `v0` to `v1` at `a` m/s², sampled every few seconds. */
export function slowing(p, dir, v0, v1, a, t0) {
	const T = Math.max(0, (v0 - v1) / a)
	const out = []
	for (let s = 3; s < T + 3; s += 3) {
		const u = Math.min(s, T)
		const d = v0 * u - 0.5 * a * u * u
		out.push([t0 + u * 1000, p[0] + dir[0] * d, p[1] + dir[1] * d, 0])
	}
	return out
}

/**
 * A take-off from `p` along `dir` starting at `v0`: the run, the nose coming up, a first shallow second or two off the
 * ground, then the climb. Returns [points, lift-off time].
 */
export function takeoff(p, dir, t0, v0 = 0) {
	const A = 1.9
	const T = Math.max(0, (76 - v0) / A)
	const at = (u) => {
		const d = v0 * u + 0.5 * A * u * u
		return [p[0] + dir[0] * d, p[1] + dir[1] * d]
	}
	const out = []
	for (let u = 4; u < T; u += 4) out.push([t0 + u * 1000, ...at(u), 0])
	let [x, y] = at(T)
	out.push([t0 + T * 1000, x, y, 0])
	let t = t0 + T * 1000
	for (const [dt, z] of [[2, 1.5], [2, 6], [3, 17], [4, 42], [6, 96], [8, 172], [8, 250], [8, 328], [8, 406], [8, 484]]) {
		x += dir[0] * 82 * dt
		y += dir[1] * 82 * dt
		t += dt * 1000
		out.push([t, x, y, z])
	}
	return [out, t0 + T * 1000]
}

/**
 * The line (see public/shared/line.js) through the timed points `pts`, each [t, x, y, z, heading?]. The velocity at
 * each point is read from the points either side of it; it is nothing where the aircraft stands, and never so much
 * that the curve would run past the next point and come back. `v0` and `v1` give the velocity at the two ends where
 * that is already known.
 */
export function lay(pts, v0, v1) {
	const n = pts.length
	const seg = []
	for (let i = 0; i < n - 1; i++) {
		const a = pts[i]
		const b = pts[i + 1]
		const dt = Math.max(0.001, (b[0] - a[0]) / 1000)
		seg.push({ v: [(b[1] - a[1]) / dt, (b[2] - a[2]) / dt, (b[3] - a[3]) / dt], dt, len: Math.hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]) })
	}
	return pts.map((q, i) => {
		const a = seg[i - 1]
		const b = seg[i]
		let vel = [0, 0, 0]
		if (i === 0 && v0) vel = v0
		else if (i === n - 1 && v1) vel = v1
		else if (a && b) {
			if (a.len > 0.3 && b.len > 0.3) {
				const w = a.dt + b.dt
				vel = [0, 1, 2].map((k) => (a.v[k] * b.dt + b.v[k] * a.dt) / w)
				const most = 3 * Math.min(Math.hypot(...a.v), Math.hypot(...b.v))
				const sp = Math.hypot(...vel)
				if (sp > most) vel = vel.map((c) => (c * most) / sp)
			}
		} else if (b) {
			if (b.len > 0.3) vel = b.v
		} else if (a && a.len > 0.3 && q[3] > 0.5) vel = a.v // on the ground a line ends at rest
		const out = [q[0], q[1], q[2], q[3], vel[0], vel[1], vel[2]]
		if (q[4] !== undefined && q[4] !== null) out.push(q[4])
		return out
	})
}
