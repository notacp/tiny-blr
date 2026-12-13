// Where the night's lights fall on the ground, worked out once per map (map metres: x east, y north). Each light is a
// lamp that can be seen in the picture: an apron floodlight over each stand, the ground-service yard's masts, the
// street lamp posts along the main roads (props.js; the pool under each arm's lamp) and poles along the backs of the
// car park rows (parking.js). The base map paints their pools (basemap.js drawLights), the 3D layer shows their
// lamps and lifts the night's tint off what stands in their light (models.js), so that ground and models agree.
import { propsFor } from './props.js'
import { carsFor } from './parking.js'
import { yardLamps } from './shared/layout.js'

/** Kinds of light: the pool's radius (m), its strength at the middle (0 to 1, × the night), its colour (rgb). */
export const LIGHT = {
	apron: { r: 46, a: 0.22, rgb: '255 236 190' },
	yard: { r: 26, a: 0.22, rgb: '255 236 190' },
	street: { r: 17, a: 0.2, rgb: '255 206 140' },
	lot: { r: 26, a: 0.15, rgb: '255 214 156' },
}
/** A street lamp's head: this far out along its arm (m) and this high (m), as lampPostShape draws it. */
const ARM_M = 1.8
const STREET_HEAD_M = 8.75
/** Car park poles: one every this much (m) along a row's back, from this far in (m), none nearer another than this (m). */
const LOT_EVERY_M = 42
const LOT_IN_M = 8
const LOT_APART_M = 34
/** Rows shorter than this many bays get no pole. */
const LOT_ROW_BAYS = 8
const LOT_HEAD_M = 10

const cache = new WeakMap()

/**
 * The lights round `airport`: [{ x, y (the pool's middle, m), z (the lamp's height, m, 0: none drawn), kind }], in
 * LIGHT's kinds. Worked out once per map.
 */
export function lightsFor(airport) {
	if (cache.has(airport)) return cache.get(airport)
	const out = []
	for (const st of airport.stands ?? []) out.push({ x: st.pos[0], y: st.pos[1], z: 0, kind: 'apron' })
	// The yard's masts stand on its north edge; their light falls south, over the bays.
	for (const [x, y] of yardLamps(airport)) out.push({ x, y: y - 10, z: 0, kind: 'yard' })
	for (const p of propsFor(airport).lamps) {
		const h = (p.hdg * Math.PI) / 180
		out.push({ x: p.x + Math.sin(h) * ARM_M, y: p.y + Math.cos(h) * ARM_M, z: STREET_HEAD_M, kind: 'street' })
	}
	// Along the backs of the rows: back to back rows share their poles.
	const poles = []
	const free = (x, y) => !poles.some((q) => (q[0] - x) ** 2 + (q[1] - y) ** 2 < LOT_APART_M ** 2)
	for (const { a, b, bays } of carsFor(airport).rows ?? []) {
		if (bays < LOT_ROW_BAYS) continue
		const len = Math.hypot(b[0] - a[0], b[1] - a[1])
		for (let t = Math.min(LOT_IN_M, len / 2); t <= len - Math.min(LOT_IN_M, len / 2) + 1e-9; t += LOT_EVERY_M) {
			const x = a[0] + ((b[0] - a[0]) * t) / len, y = a[1] + ((b[1] - a[1]) * t) / len
			if (free(x, y)) poles.push([x, y])
		}
	}
	for (const [x, y] of poles) out.push({ x, y, z: LOT_HEAD_M, kind: 'lot' })
	cache.set(airport, out)
	return out
}
