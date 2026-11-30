// The camera: a parallel view from 45° above, as a model on a table is looked at. Ground depth and height are
// both foreshortened by the same factor, so a thing h metres tall hides h metres of ground behind it.
export const TILT = Math.SQRT1_2
const D = Math.PI / 180

export function makeView() {
	const v = {
		/** The middle of the window, in metres across and up the view. */
		cx: 0,
		cy: 0,
		/** CSS pixels per metre. */
		scale: 0.15,
		/** The compass direction that points up the screen. The aprons face north, so the model is seen from there. */
		up: 172,
		W: 0,
		H: 0,
		r: [1, 0],
		u: [0, 1],
	}
	v.turn = (deg) => {
		const c = v.ground(v.W / 2, v.H / 2)
		v.up = ((deg % 360) + 360) % 360
		v.u = [Math.sin(v.up * D), Math.cos(v.up * D)]
		v.r = [Math.cos(v.up * D), -Math.sin(v.up * D)]
		v.cx = c[0] * v.r[0] + c[1] * v.r[1]
		v.cy = c[0] * v.u[0] + c[1] * v.u[1]
	}
	/** Where a point x east, y north and z up shows in the window. */
	v.project = (x, y, z = 0) => [v.W / 2 + (x * v.r[0] + y * v.r[1] - v.cx) * v.scale, v.H / 2 - (x * v.u[0] + y * v.u[1] - v.cy + z) * v.scale * TILT]
	/** The point on the ground under a place in the window. */
	v.ground = (sx, sy) => {
		const rx = (sx - v.W / 2) / v.scale + v.cx
		const ry = (v.H / 2 - sy) / (v.scale * TILT) + v.cy
		return [rx * v.r[0] + ry * v.u[0], rx * v.r[1] + ry * v.u[1]]
	}
	/** How far up the view a ground point is: the larger, the further from the eye. */
	v.depth = (x, y) => x * v.u[0] + y * v.u[1]
	/** The canvas transform under which ground coordinates in metres can be drawn directly. */
	v.matrix = (k = 1) => [v.r[0] * v.scale * k, -v.u[0] * v.scale * TILT * k, v.r[1] * v.scale * k, -v.u[1] * v.scale * TILT * k, (v.W / 2 - v.cx * v.scale) * k, (v.H / 2 + v.cy * v.scale * TILT) * k]
	/** The ground box [minX, minY, maxX, maxY] that the window, grown by `pad` pixels, looks at. */
	v.bounds = (pad = 0) => {
		const c = [v.ground(-pad, -pad), v.ground(v.W + pad, -pad), v.ground(v.W + pad, v.H + pad), v.ground(-pad, v.H + pad)]
		return [Math.min(...c.map((p) => p[0])), Math.min(...c.map((p) => p[1])), Math.max(...c.map((p) => p[0])), Math.max(...c.map((p) => p[1]))]
	}
	v.clone = (over) => {
		const c = makeView()
		Object.assign(c, { cx: v.cx, cy: v.cy, scale: v.scale, up: v.up, W: v.W, H: v.H, r: v.r, u: v.u }, over)
		return c
	}
	v.u = [Math.sin(v.up * D), Math.cos(v.up * D)]
	v.r = [Math.cos(v.up * D), -Math.sin(v.up * D)]
	return v
}

/**
 * Where the sun is at a place and time, from the standard low-precision solar position series: { el: degrees above
 * the horizon, az: compass bearing in degrees }.
 */
export function sunPosition(ms, lat, lon) {
	const n = ms / 86_400_000 - 10_957.5
	const g = (357.528 + 0.9856003 * n) * D
	const lambda = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D
	const eps = (23.439 - 0.0000004 * n) * D
	const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda))
	const dec = Math.asin(Math.sin(eps) * Math.sin(lambda))
	const H = ((18.697374558 + 24.06570982441908 * n) * 15 + lon) * D - ra
	const el = Math.asin(Math.sin(lat * D) * Math.sin(dec) + Math.cos(lat * D) * Math.cos(dec) * Math.cos(H)) / D
	const az = (Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(lat * D) - Math.sin(lat * D) * Math.cos(H)) / D + 360) % 360
	return { el, az }
}
export const sunElevation = (ms, lat, lon) => sunPosition(ms, lat, lon).el

/**
 * How far and which way a shadow falls on the ground for each metre of height, as [east, north], with how dark it
 * is (0 to 1). Long and pale near sunrise and sunset; none at night.
 */
export function shadowOf(sun) {
	const strength = Math.max(0, Math.min(1, (sun.el - 1) / 10))
	const len = Math.min(3.5, 1 / Math.tan(Math.max(sun.el, 8) * D))
	const away = (sun.az + 180) * D
	return { v: [Math.sin(away) * len, Math.cos(away) * len], k: strength }
}

/** 0 by day to 1 at night, easing through twilight. */
export const nightness = (elevation) => Math.max(0, Math.min(1, (4 - elevation) / 12))
