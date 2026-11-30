// Draws an aircraft as a small solid model: every part is a shape at its own height, built from the type's span and
// length, tilted with the aircraft's pitch and bank, and put through the same camera as the map. No pictures are used.
import { dims, DIMS, QUADS, PROPS, WINGLETS } from './shared/types.js'
import { AIRFRAMES } from './shared/airframes.js'

const REAR_ENGINED = new Set(['CRJ7', 'CRJ9', 'E35L', 'GLF6', 'GL7T', 'CL60', 'C56X', 'C68A', 'F2TH', 'F900'])
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const both = (pts) => [...pts, ...pts.map(([x, y]) => [x, -y]).reverse()]
const D = Math.PI / 180
const shapes = new Map()

/** The parts of a type, in the aircraft's own frame: x forward from the middle of its length, y to its left, z up from the ground, in metres. */
function shapeOf(type, cat) {
	const key = `${type}/${cat}`
	if (shapes.has(key)) return shapes.get(key)
	const [S, L] = dims(type, cat)
	const prop = PROPS.has(type)
	const rear = REAR_ENGINED.has(type) || (!prop && (cat === 'A1' || cat === 'A2') && !DIMS[type])
	const r = clamp(L * 0.052, 0.8, 3.3)
	const zc = r + (prop ? 1.1 : 1.6) + L * 0.004
	const h = L / 2
	const sw = S / 2
	const sweep = prop ? 0.04 : rear ? 0.42 : 0.52
	const xr = prop ? 0.07 * L : rear ? 0.02 * L : 0.12 * L
	const cr = prop ? 0.1 * L : 0.2 * L
	const ct = prop ? 0.05 * L : 0.045 * L
	const le = (y) => xr - sweep * y
	const wing = [[xr, 0], [le(sw), sw], [le(sw) - ct, sw], [xr - cr * 0.62, sw * 0.33], [xr - cr, 0]]
	const st = (prop ? 0.3 : 0.37) * S * 0.5
	const xt = -h + 0.17 * L
	const tail = [[xt, 0], [xt - 0.55 * st, st], [xt - 0.55 * st - 0.04 * L, st], [xt - 0.105 * L, 0]]
	const er = prop ? 0.022 * L : 0.027 * L
	const engines = []
	const fronts = []
	const nacelle = (x0, x1, y) => [[x0, y - er * 0.75], [x0, y + er * 0.75], [x0 - er * 0.6, y + er], [x1, y + er * 0.85], [x1, y - er * 0.85], [x0 - er * 0.6, y - er]]
	if (rear) for (const side of [1, -1]) engines.push(nacelle(-0.2 * L, -0.34 * L, side * (r + er * 0.9)))
	else
		for (const frac of QUADS.has(type) ? [0.3, 0.6] : [prop ? 0.27 : 0.33])
			for (const side of [1, -1]) {
				const x0 = le(frac * sw) + (prop ? 0.1 : 0.075) * L
				engines.push(nacelle(x0, le(frac * sw) - 0.035 * L, side * frac * sw))
				fronts.push([x0, side * frac * sw])
			}
	const wingZ = prop ? zc + r * 0.9 : zc - r * 0.45
	// The nose wheel, which the motion follows on the ground, and the main wheels, about which the aircraft rotates.
	const noseX = h - (prop ? 0.1 : 0.13) * L
	const mainX = noseX - (prop ? 0.4 : 0.34) * L
	const s = {
		S,
		L,
		r,
		zc,
		prop,
		rear,
		er,
		wingZ,
		engZ: rear ? zc + r * 0.2 : prop ? wingZ : zc - r * 0.9,
		noseX,
		mainX,
		track: (prop ? 0.085 : 0.105) * S,
		fuselage: both([[h, 0], [h - 0.8 * r, 0.6 * r], [h - 2.6 * r, r], [-h + 5.5 * r, r], [-h + 1.4 * r, 0.42 * r], [-h, 0.15 * r]]),
		cockpit: both([[h - 1.5 * r, 0], [h - 1.9 * r, 0.62 * r], [h - 2.5 * r, 0.7 * r], [h - 2.3 * r, 0]]),
		wings: [wing, wing.map(([x, y]) => [x, -y])],
		tails: [tail, tail.map(([x, y]) => [x, -y])],
		engines,
		fronts,
		/** The fin, in x and height. */
		fin: [[-h + 0.22 * L, zc + 0.75 * r], [-h + 0.075 * L, zc + 0.75 * r + (prop ? 0.2 : 0.165) * L], [-h + 0.01 * L, zc + 0.75 * r + (prop ? 0.2 : 0.165) * L], [-h + 0.03 * L, zc + 0.75 * r]],
		/** Upturned wingtips, in x and height, at each tip. */
		winglet: WINGLETS.has(type) ? [[le(sw) - ct * 0.15, wingZ], [le(sw) - ct * 0.75, wingZ + 0.068 * S], [le(sw) - ct * 1.05, wingZ + 0.068 * S], [le(sw) - ct, wingZ]] : undefined,
		tips: [[le(sw) - ct / 2, sw], [le(sw) - ct / 2, -sw]],
		ttail: prop || rear,
	}
	shapes.set(key, s)
	return s
}

const mix = (hex, to, k) => {
	const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
	return `rgb(${a.map((c, i) => Math.round(c + (to[i] - c) * k)).join(' ')})`
}
const NIGHT = [22, 30, 58]

/** Wheelbase of a type, in metres: how far the main wheels trail the nose wheel. Measured where the type is known. */
export const wheelbase = (type, cat) => {
	if (AIRFRAMES[type]?.base) return AIRFRAMES[type].base
	const s = shapeOf(type, cat)
	return s.noseX - s.mainX
}

/**
 * Draws one aircraft. `p` is { x, y, z: where its nose wheel is, hdg, pitch and roll in degrees (nose up, right wing
 * down), gear: 0 up to 1 down, type, cat, paint: { tail, body, belly, engine }, night: 0..1, blink: seconds,
 * lit: { nav, beacon, strobe, landing, taxi } lights that are on, running: engines turning, towed: a tug at the nose,
 * shadow: from shadowOf, ghost: drawn pale (known only from the schedule) }.
 * Returns the screen box it covers, for picking.
 */
export function drawPlane(ctx, v, p) {
	const s = shapeOf(p.type, p.cat)
	// From far out an aircraft would be a couple of pixels long. It is never drawn shorter than this.
	const k = Math.max(1, 15 / (s.L * v.scale))
	const rad = p.hdg * D
	const f = [Math.sin(rad), Math.cos(rad)]
	const l = [-f[1], f[0]]
	const cp = Math.cos((p.pitch ?? 0) * D)
	const sp = Math.sin((p.pitch ?? 0) * D)
	const cr = Math.cos((p.roll ?? 0) * D)
	const sr = Math.sin((p.roll ?? 0) * D)
	/** A point of the aircraft in the world: banked, then pitched about the main wheels. */
	const world = (bx, by, bz) => {
		const x = bx - s.mainX
		const y1 = by * cr - bz * sr
		const z1 = bz * cr + by * sr
		const x2 = x * cp - z1 * sp
		const z2 = x * sp + z1 * cp
		const ax = (x2 + s.mainX - s.noseX) * k
		return [p.x + f[0] * ax + l[0] * y1 * k, p.y + f[1] * ax + l[1] * y1 * k, p.z + z2 * k]
	}
	const at = (bx, by, bz) => {
		const w = world(bx, by, bz)
		return v.project(w[0], w[1], w[2])
	}
	const path = (pts) => {
		ctx.beginPath()
		pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])))
		ctx.closePath()
	}
	const trace = (pts, z) => path(pts.map(([bx, by]) => at(bx, by, z)))
	/** A shape standing upright in the aircraft's x–z plane, `y` to the left. */
	const upright = (pts, y = 0) => path(pts.map(([bx, bz]) => at(bx, y, bz)))
	const n = p.night ?? 0
	const tone = (hex, dark = 0) => mix(hex, NIGHT, Math.min(0.9, n * 0.62 + dark))
	const px = s.L * v.scale * k
	const outline = px > 24
	ctx.lineJoin = 'round'
	ctx.lineWidth = px > 60 ? 1.2 : 0.8
	const ink = `rgb(28 36 50 / ${p.ghost ? 0.25 : 0.7})`
	ctx.strokeStyle = ink
	ctx.globalAlpha = p.ghost ? 0.55 : 1
	const paint = (fill) => {
		ctx.fillStyle = fill
		ctx.fill()
		if (outline) ctx.stroke()
	}
	// Facing the viewer: then its nose, engine fronts and a tug ahead of it are on the near side.
	const towards = f[0] * v.u[0] + f[1] * v.u[1] < 0

	// Shadow: the aircraft cast on the ground away from the sun, and fainter the higher it flies.
	const sh = p.shadow ?? { v: [0, 0], k: 0 }
	const lift = p.z
	const fade = clamp(1 - lift / 700, 0, 1)
	const dark = (0.07 + 0.2 * sh.k) * fade * (1 - n * 0.5)
	if (dark > 0.01) {
		const cast = (bx, by, bz) => {
			const w = world(bx, by, bz)
			return v.project(w[0] + sh.v[0] * w[2], w[1] + sh.v[1] * w[2], 0)
		}
		ctx.fillStyle = `rgb(20 28 40 / ${dark})`
		ctx.beginPath()
		for (const [part, z] of [[s.fuselage, s.zc], ...s.wings.map((w) => [w, s.wingZ]), ...s.tails.map((t) => [t, s.ttail ? s.fin[1][1] : s.zc])]) {
			part.forEach(([bx, by], i) => {
				const q = cast(bx, by, z)
				if (i) ctx.lineTo(q[0], q[1])
				else ctx.moveTo(q[0], q[1])
			})
			ctx.closePath()
		}
		if (sh.k > 0.05) s.fin.forEach(([bx, bz], i) => {
			const q = cast(bx, 0, bz)
			if (i) ctx.lineTo(q[0], q[1])
			else ctx.moveTo(q[0], q[1])
		})
		ctx.fill('nonzero')
	}

	// Pools of light on the ground ahead, from its landing and taxi lights, at night and near the ground.
	if (n > 0.3 && !p.ghost && p.z < 120 && (p.lit?.landing || p.lit?.taxi)) {
		const reach = p.lit.landing ? 70 : 32
		const size = p.lit.landing ? 34 : 16
		const c = world(s.L * 0.5 + reach, 0, 0)
		const q = v.project(c[0], c[1], 0)
		const rpx = size * v.scale * k
		const g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rpx)
		const a = 0.32 * n * clamp(1 - p.z / 120, 0, 1)
		g.addColorStop(0, `rgb(255 244 210 / ${a})`)
		g.addColorStop(1, 'rgb(255 244 210 / 0)')
		ctx.fillStyle = g
		ctx.beginPath()
		ctx.ellipse(q[0], q[1], rpx, rpx * 0.71, 0, 0, 7)
		ctx.fill()
	}

	const tug = () => {
		// A tug at the nose wheel, on a short tow bar.
		if (!p.towed || px < 30) return
		const x0 = s.L / 2 + 2.5
		const box = [[x0 + 6.2, 1.5], [x0 + 6.2, -1.5], [x0, -1.5], [x0, 1.5]]
		const top = 1.7
		const lo = box.map(([bx, by]) => at(bx, by, 0.3))
		const hi = box.map(([bx, by]) => at(bx, by, top))
		ctx.strokeStyle = tone('#3b4048')
		ctx.lineWidth = Math.max(1, 0.4 * v.scale * k)
		ctx.beginPath()
		const bar0 = at(s.noseX, 0, 0.6)
		const bar1 = at(x0, 0, 0.6)
		ctx.moveTo(bar0[0], bar0[1])
		ctx.lineTo(bar1[0], bar1[1])
		ctx.stroke()
		ctx.strokeStyle = ink
		ctx.lineWidth = px > 60 ? 1.2 : 0.8
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4
			path([lo[i], lo[j], hi[j], hi[i]])
			paint(tone('#d4a51e', 0.12))
		}
		path(hi)
		paint(tone('#f2c230'))
	}
	if (!towards) tug()

	// Wheels, under everything else.
	if ((p.gear ?? 1) > 0.05 && px > 28) {
		const g = p.gear ?? 1
		const belly = s.zc - s.r * 0.8
		const wheel = Math.max(0.55, s.L * 0.016)
		ctx.lineCap = 'round'
		ctx.strokeStyle = tone('#2c323a')
		for (const [gx, gy, size] of [[s.noseX, 0, 0.7], [s.mainX, s.track, 1], [s.mainX, -s.track, 1]]) {
			const bottom = belly - (belly - wheel) * g
			const a = at(gx, gy, belly)
			const b = at(gx, gy, bottom)
			ctx.lineWidth = Math.max(1, 0.35 * v.scale * k)
			ctx.beginPath()
			ctx.moveTo(a[0], a[1])
			ctx.lineTo(b[0], b[1])
			ctx.stroke()
			const w0 = at(gx + wheel * size, gy, bottom)
			const w1 = at(gx - wheel * size, gy, bottom)
			ctx.lineWidth = Math.max(1.4, wheel * 1.6 * size * v.scale * k)
			ctx.beginPath()
			ctx.moveTo(w0[0], w0[1])
			ctx.lineTo(w1[0], w1[1])
			ctx.stroke()
		}
		ctx.lineCap = 'butt'
		ctx.strokeStyle = ink
		ctx.lineWidth = px > 60 ? 1.2 : 0.8
	}

	/** An upright disc facing forward at (x, y, z) of radius `rr`, as the points around it. */
	const disc = (x, y, z, rr) => {
		const pts = []
		for (let i = 0; i < 16; i++) {
			const a = (i / 16) * Math.PI * 2
			pts.push(at(x, y + rr * Math.cos(a), z + rr * Math.sin(a)))
		}
		return pts
	}
	const fans = () => {
		if (s.rear || px < 48) return
		for (const [x0, y] of s.fronts) {
			if (s.prop) {
				// Propellers: a blur of a disc while they turn, two still blades when they do not.
				if (p.running) {
					path(disc(x0 + 0.3, y, s.engZ, s.L * 0.072))
					ctx.fillStyle = `rgb(60 70 84 / ${0.16 + 0.06 * Math.sin((p.blink ?? 0) * 40 + y)})`
					ctx.fill()
				} else if (px > 70) {
					const a = at(x0 + 0.3, y + s.L * 0.07, s.engZ)
					const b = at(x0 + 0.3, y - s.L * 0.07, s.engZ)
					ctx.strokeStyle = tone('#2c323a')
					ctx.lineWidth = Math.max(1, 0.25 * v.scale * k)
					ctx.beginPath()
					ctx.moveTo(a[0], a[1])
					ctx.lineTo(b[0], b[1])
					ctx.stroke()
					ctx.strokeStyle = ink
				}
			} else if (towards) {
				path(disc(x0, y, s.engZ, s.er * 0.82))
				ctx.fillStyle = tone('#3c4552', 0.1)
				ctx.fill()
				const c = at(x0 + 0.2, y, s.engZ)
				ctx.fillStyle = tone('#9aa3ae')
				ctx.beginPath()
				ctx.arc(c[0], c[1], Math.max(0.8, s.er * 0.22 * v.scale * k), 0, 7)
				ctx.fill()
			}
		}
	}
	const drawWings = () => {
		for (const e of s.engines) if (!s.rear) {
			trace(e, s.engZ)
			paint(tone(p.paint.engine ?? '#c9d0d9'))
		}
		for (const w of s.wings) {
			trace(w, s.wingZ)
			paint(tone('#dfe4eb'))
		}
		if (s.winglet && px > 22)
			for (const side of [1, -1]) {
				upright(s.winglet, side * s.S * 0.5)
				paint(tone(p.paint.tail, -n * 0.25))
			}
		fans()
	}
	const drawBody = () => {
		trace(s.fuselage, s.zc - s.r * 0.55)
		paint(tone(p.paint.belly, 0.08))
		if (s.rear) for (const e of s.engines) {
			trace(e, s.engZ)
			paint(tone(p.paint.engine ?? '#c9d0d9'))
		}
		trace(s.fuselage, s.zc + s.r * 0.45)
		paint(tone(p.paint.body))
		if (px > 34) {
			trace(s.cockpit, s.zc + s.r * 0.45)
			ctx.fillStyle = tone('#2a3442')
			ctx.fill()
		}
		// Cabin windows, a row along the side facing the viewer, lit at night.
		if (px > 110) {
			const side = l[0] * v.u[0] + l[1] * v.u[1] < 0 ? 1 : -1
			const x0 = s.L / 2 - 3.2 * s.r
			const x1 = -s.L / 2 + 6 * s.r
			const a = at(x0, side * s.r * 0.92, s.zc + s.r * 0.2)
			const b = at(x1, side * s.r * 0.92, s.zc + s.r * 0.2)
			ctx.setLineDash([Math.max(1, 0.3 * v.scale * k), Math.max(1.5, 0.55 * v.scale * k)])
			ctx.strokeStyle = n > 0.4 ? `rgb(255 230 170 / ${0.5 + 0.4 * n})` : 'rgb(40 52 68 / 0.6)'
			ctx.lineWidth = Math.max(0.8, 0.3 * v.scale * k)
			ctx.beginPath()
			ctx.moveTo(a[0], a[1])
			ctx.lineTo(b[0], b[1])
			ctx.stroke()
			ctx.setLineDash([])
			ctx.strokeStyle = ink
			ctx.lineWidth = px > 60 ? 1.2 : 0.8
		}
	}
	if (s.prop) {
		drawBody()
		drawWings()
	} else {
		drawWings()
		drawBody()
	}
	const finTop = s.fin[1][1]
	const tailZ = s.ttail ? finTop : s.zc + s.r * 0.5
	const drawTail = () => {
		for (const t of s.tails) {
			trace(t, tailZ)
			paint(tone('#dfe4eb'))
		}
	}
	if (!s.ttail) drawTail()
	upright(s.fin)
	paint(tone(p.paint.tail, -n * 0.25))
	if (s.ttail) drawTail()
	if (towards) tug()
	ctx.globalAlpha = 1

	// Lights. Navigation lights (red left, green right, white tail) at night; a red beacon that flashes whenever its
	// engines run; white strobes that flash twice on the runway and in the air; landing and taxi lights ahead.
	if (!p.ghost && p.lit) {
		const lit = p.lit
		const size = clamp(px / 40, 1, 2.6)
		const glow = n
		const dot = (q, colour, r, day = 0) => {
			const a = Math.max(glow, day)
			if (a <= 0.02) return
			ctx.fillStyle = colour
			if (glow > 0.2) {
				ctx.globalAlpha = 0.25 * glow
				ctx.beginPath()
				ctx.arc(q[0], q[1], r * 2.8, 0, 7)
				ctx.fill()
			}
			ctx.globalAlpha = a
			ctx.beginPath()
			ctx.arc(q[0], q[1], r, 0, 7)
			ctx.fill()
		}
		const tick = (p.blink ?? 0) % 1.2
		const tipL = at(s.tips[0][0], s.tips[0][1], s.wingZ)
		const tipR = at(s.tips[1][0], s.tips[1][1], s.wingZ)
		if (lit.nav) {
			dot(tipL, '#ff4a3d', size, 0)
			dot(tipR, '#58f08a', size, 0)
			dot(at(-s.L / 2, 0, s.zc), '#fff7e0', size * 0.8, 0)
		}
		if (lit.beacon && (p.blink ?? 0) % 1.1 < 0.14) {
			dot(at(-s.L * 0.05, 0, s.zc + s.r), '#ff3b30', size * 1.3, px > 30 ? 0.95 : 0)
			dot(at(s.L * 0.05, 0, s.zc - s.r), '#ff3b30', size * 1.1, 0)
		}
		if (lit.strobe && (tick < 0.05 || (tick > 0.12 && tick < 0.17))) {
			dot(tipL, '#ffffff', size * 1.4, px > 30 ? 1 : 0)
			dot(tipR, '#ffffff', size * 1.4, px > 30 ? 1 : 0)
			dot(at(-s.L / 2, 0, s.zc), '#ffffff', size * 1.1, px > 30 ? 1 : 0)
		}
		if (lit.landing) {
			dot(at(s.L * 0.12, s.S * 0.1, s.wingZ - 0.4), '#fffbe8', size * 1.6, 0.35)
			dot(at(s.L * 0.12, -s.S * 0.1, s.wingZ - 0.4), '#fffbe8', size * 1.6, 0.35)
		}
		if (lit.taxi || lit.landing) dot(at(s.noseX, 0, s.zc - s.r * 0.6), '#fffbe8', size * 1.2, 0)
		ctx.globalAlpha = 1
	}

	const c = at(0, 0, s.zc)
	const half = Math.max(s.L, s.S) * v.scale * k * 0.5
	return { x: c[0], y: c[1], r: Math.max(10, half) }
}
