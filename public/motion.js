// Moves each aircraft along the timed line the server sends for it, and works out how it carries itself there.
//
// The line is points [t, x, y, z, heading?] in server seconds and metres. The server never changes the part of it
// that has been drawn (src/world.mjs), so the place is simply where the line is at the moment being drawn: curved
// through the air, as laid on the ground. What is added here is attitude. On the ground the point followed is the
// nose wheel, and the body trails behind it as a real one does, swinging wide through a turn and never pivoting
// on the spot. In the air the aircraft banks into its turns, holds its nose up on the approach, flares, and
// rotates before it lifts off. Its wheels come up after take-off and down again on the way in.

import { at } from './shared/line.js'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const wrap = (d) => ((((d % 360) + 540) % 360) - 180)
const D = Math.PI / 180

export function makeMover() {
	const m = { pos: undefined, hdg: undefined, rear: undefined, speed: 0, climb: 0, yaw: 0, pitch: 0, roll: 0, gear: undefined, off: undefined, raw: undefined }

	/**
	 * Advances to time `t` (server seconds) over `dt` seconds of wall clock. Returns { pos, hdg, speed, pitch, roll,
	 * gear: 0 up to 1 down, tau }. `wheelbase` is how far the main wheels trail the nose wheel, in metres. `rate` is how
	 * fast the line is being played (separation.js: 0 while it waits for another aircraft, above 1 while it catches up).
	 */
	m.step = (ac, t, dt, { wheelbase = 12, rate = 1 } = {}) => {
		const on = at(ac.path, t, 1)
		const raw = on.p
		// The line should never move under the aircraft. If it has (a page that slept, a missed update), the gap is
		// closed smoothly over a couple of seconds instead of at once.
		if (m.raw && dt > 0 && dt < 1) {
			const gap = Math.hypot(raw[0] - m.raw[0], raw[1] - m.raw[1])
			if (gap > 20 + 3 * Math.max(m.speed, 10) * dt && gap < 900) m.off = { v: [m.pos[0] - raw[0], m.pos[1] - raw[1], m.pos[2] - raw[2]], age: 0 }
		}
		m.raw = raw
		let pos = raw
		if (m.off) {
			m.off.age += dt
			const k = clamp(m.off.age / 2.5, 0, 1)
			const left = 1 - k * k * (3 - 2 * k)
			pos = [raw[0] + m.off.v[0] * left, raw[1] + m.off.v[1] * left, Math.max(0, raw[2] + m.off.v[2] * left)]
			if (k === 1) m.off = undefined
		}
		const first = !m.pos
		const vel = on.vel
		const speed = on.v * rate
		const blend = (tc) => (first ? 1 : 1 - Math.exp(-dt / tc))
		const before = m.speed
		m.speed += (speed - m.speed) * blend(0.15)
		const gaining = dt > 0 && !first ? (m.speed - before) / dt : 0
		m.gain = (m.gain ?? 0) + (gaining - (m.gain ?? 0)) * blend(0.6)
		m.climb += (vel[2] - m.climb) * blend(0.5)

		// Heading
		const was = m.hdg
		const stated = on.h
		const flying = pos[2] > 1.5
		if (stated !== undefined) {
			// Turned by a tug, or squared up where it stands: never faster than a tug swings it.
			const swing = wrap(stated - (m.hdg ?? stated)) * blend(0.25)
			m.hdg = m.hdg === undefined ? stated : m.hdg + clamp(swing, -9 * dt, 9 * dt)
			m.rear = undefined
		} else if (flying || m.hdg === undefined) {
			// The way it is going, or, first seen standing, the way it is about to go.
			let way = vel
			if (speed <= 1 && m.hdg === undefined) {
				const soon = at(ac.path, t + 8, 1).p
				way = [soon[0] - pos[0], soon[1] - pos[1]]
				// Going nowhere soon: the way it came, from the line's past, rather than north (a page opened while it stands).
				for (let back = 2; Math.hypot(way[0], way[1]) <= 1 && back <= 120 && t - back >= ac.path[0][0]; back += 2) {
					const was = at(ac.path, t - back, 1).p
					way = [pos[0] - was[0], pos[1] - was[1]]
				}
				// No past to go by (its line not yet begun): the way its line first goes, rather than north (VT-NHR, drawn on
				// 09L facing north for 80 s of a page opened before its line began, then swung to 100°; 13 Dec recording).
				for (let ahead = 16; Math.hypot(way[0], way[1]) <= 1 && ahead <= 300; ahead += 8) {
					const soon = at(ac.path, t + ahead, 1).p
					way = [soon[0] - pos[0], soon[1] - pos[1]]
				}
			}
			if (Math.hypot(way[0], way[1]) > 1) {
				const want = Math.atan2(way[0], way[1]) / D
				m.hdg = m.hdg === undefined ? want : m.hdg + wrap(want - m.hdg) * blend(0.35)
			}
			m.rear = undefined
		} else {
			// On the ground the nose wheel follows the line and the main wheels follow the nose wheel.
			const h = [Math.sin(m.hdg * D), Math.cos(m.hdg * D)]
			if (!m.rear) m.rear = [pos[0] - h[0] * wheelbase, pos[1] - h[1] * wheelbase]
			const d = [pos[0] - m.rear[0], pos[1] - m.rear[1]]
			const len = Math.hypot(d[0], d[1])
			// (A pushback comes with the heading stated at every point, above; any other line is driven forwards.)
			if (len < 0.01) m.rear = [pos[0] - h[0] * wheelbase, pos[1] - h[1] * wheelbase]
			else {
				m.rear = [pos[0] - (d[0] / len) * wheelbase, pos[1] - (d[1] / len) * wheelbase]
				m.hdg = Math.atan2(d[0], d[1]) / D
			}
		}
		if (m.hdg !== undefined) m.hdg = ((m.hdg % 360) + 360) % 360
		const turning = was === undefined || m.hdg === undefined || dt <= 0 ? 0 : wrap(m.hdg - was) / dt
		m.yaw += (turning - m.yaw) * blend(0.9)

		// Attitude
		let nose = 0
		let lean = 0
		if (flying) {
			// Slower means more nose-up for the same path: about 5° more at approach speed than at cruise.
			const path3 = Math.atan2(m.climb, Math.max(m.speed, 25)) / D
			nose = clamp(path3 + 1 + 5 * clamp((95 - m.speed) / 35, 0, 1) + (pos[2] < 12 && m.climb < 0 ? 2.5 : 0), -4, 16)
			lean = clamp(Math.atan((m.speed * m.yaw * D) / 9.81) / D, -32, 32)
		} else if (m.speed > 58 && m.gain > 0.3) nose = 10 * clamp((m.speed - 58) / 14, 0, 1) // rotating
		m.pitch += (nose - m.pitch) * blend(flying ? 0.9 : m.speed > 40 ? 1.1 : 0.5)
		m.roll += (lean - m.roll) * blend(1.1)

		// Wheels: down on the ground and on the way in, up once it is climbing away.
		const down = !flying || pos[2] < 25 || (pos[2] < 520 && m.climb < 1) ? 1 : 0
		m.gear = m.gear === undefined ? down : clamp(m.gear + (Math.sign(down - m.gear) * dt) / 5, 0, 1)

		m.pos = pos
		return { pos, hdg: m.hdg ?? 0, speed: m.speed, pitch: m.pitch, roll: m.roll, gear: m.gear, stated: stated !== undefined, tau: t }
	}
	return m
}
