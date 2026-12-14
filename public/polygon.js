// Point in polygon (even-odd), for the layouts worked out when the page starts (props.js). Map metres.

/** Whether (x, y) is inside `poly`. */
export const inside = (poly, x, y) => {
	let hit = false
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i]
		const [xj, yj] = poly[j]
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
	}
	return hit
}

/** Edges of a polygon are kept in bands of this height (m) across it, for insideOf. */
const BAND_M = 8

/**
 * inside(poly, x, y) as a function of (x, y), with the same answer to the last bit, made quicker for a polygon of many
 * corners: only the edges that cross the band of y are tried (no other edge can change the count, and the order they
 * are counted in does not change it). Thousands of points are tried against each such polygon when the page starts
 * (tools/launch/speed.mjs measures it). The polygon must not change after.
 */
export function insideOf(poly) {
	if (poly.length < 16) return (x, y) => inside(poly, x, y)
	const bands = new Map()
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const lo = Math.min(poly[i][1], poly[j][1]), hi = Math.max(poly[i][1], poly[j][1])
		for (let k = Math.floor(lo / BAND_M); k <= Math.floor(hi / BAND_M); k++) (bands.get(k) ?? bands.set(k, []).get(k)).push(i, j)
	}
	return (x, y) => {
		const edges = bands.get(Math.floor(y / BAND_M))
		let hit = false
		if (edges)
			for (let e = 0; e < edges.length; e += 2) {
				const [xi, yi] = poly[edges[e]]
				const [xj, yj] = poly[edges[e + 1]]
				if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
			}
		return hit
	}
}
