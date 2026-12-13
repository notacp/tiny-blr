// The ways the turnaround vehicles take to an aircraft on its stand: along the airport's service roads, from where
// ground vehicles wait (the map's `service`, from the X-Plane layout: src/xplane.mjs, docs/DATA.md §3.1).

/** A stand is served by road when a road passes within this of the aircraft's nose wheel (m). */
const NEAR_ROAD_M = 90
/** A vehicle is shown over at most this much of its way (m): it starts that far out, not at the far side of the field. */
const WAY_MAX_M = 320
/** Vehicles keep this far to their side of a road's middle (m). */
const LANE_M = 1.6

/** A waiting place is not used when the straight way from it onto the road passes this close (m) to something in `avoid`. */
const AVOID_M = 4.5
/** A waiting place joins its road square off it, unless that point is this near (m) an end of the road's stretch: then at the end. */
const JOIN_END_M = 2

/**
 * For `service` ({ roads: [{ a: [x, y], b: [x, y] }], parking: [{ pos }], driveOnLeft }), returns
 * way(pos, c): the road (map metres, a list of points) that vehicle number `c` takes to an aircraft whose nose wheel
 * is at `pos`, ending at the road access nearest to it (with `away`, the way it drives off again, from that point);
 * undefined where no road serves that place. `avoid`: places
 * ([x, y]) a vehicle cannot drive through, such as the posts the jet bridges stand on.
 */
export function serviceWays(service, avoid = []) {
	if (!service?.roads?.length || !service.parking?.length) return () => undefined
	const nodes = []
	const index = new Map()
	const node = (p) => {
		const key = p.join(',')
		if (!index.has(key)) index.set(key, nodes.push({ p, to: [] }) - 1)
		return index.get(key)
	}
	for (const r of service.roads) {
		const [a, b] = [node(r.a), node(r.b)]
		const len = Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1])
		nodes[a].to.push([b, len])
		if (!r.oneway) nodes[b].to.push([a, len])
	}
	const nearest = (p, max) => {
		let best = -1
		let bd = max
		nodes.forEach((n, i) => {
			if (n.join) return
			const d = Math.hypot(n.p[0] - p[0], n.p[1] - p[1])
			if (d < bd) [bd, best] = [d, i]
		})
		return best
	}
	// Where a waiting place joins the roads: square off it onto the nearest road, a new point on it (`join`, never an
	// aircraft's way in), not across to the nearest junction, which can lie in front of the next stand along.
	const joinAt = (pos) => {
		const end = nearest(pos, NEAR_ROAD_M)
		let best = end < 0 ? NEAR_ROAD_M : Math.hypot(pos[0] - nodes[end].p[0], pos[1] - nodes[end].p[1])
		let foot
		for (const r of service.roads) {
			const dx = r.b[0] - r.a[0], dy = r.b[1] - r.a[1]
			const len = Math.hypot(dx, dy)
			if (!len) continue
			const along = ((pos[0] - r.a[0]) * dx + (pos[1] - r.a[1]) * dy) / len
			const d = Math.abs((pos[0] - r.a[0]) * dy - (pos[1] - r.a[1]) * dx) / len
			if (along <= JOIN_END_M || len - along <= JOIN_END_M || d >= best) continue
			best = d
			foot = { r, along, len, p: [r.a[0] + (along * dx) / len, r.a[1] + (along * dy) / len] }
		}
		if (!foot) return end
		const i = node(foot.p)
		nodes[i].join = foot
		const [a, b] = [index.get(foot.r.a.join(',')), index.get(foot.r.b.join(','))]
		nodes[a].to.push([i, foot.along])
		nodes[i].to.push([b, foot.len - foot.along])
		if (!foot.r.oneway) {
			nodes[b].to.push([i, foot.len - foot.along])
			nodes[i].to.push([a, foot.along])
		}
		return i
	}
	// Where each waiting place joins the roads.
	const clear = (a, b) => avoid.every((p) => {
		const d = [b[0] - a[0], b[1] - a[1]]
		const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1)))
		return Math.hypot(a[0] + d[0] * k - p[0], a[1] + d[1] * k - p[1]) > AVOID_M
	})
	const parks = service.parking.map((s) => ({ pos: s.pos, at: joinAt(s.pos) })).filter((s) => s.at >= 0 && clear(s.pos, nodes[s.at].p))
	const side = service.driveOnLeft ? 1 : -1
	const kept = new Map()
	return (pos, c, away = false) => {
		const key = `${Math.round(pos[0])},${Math.round(pos[1])}`
		if (!kept.has(key)) {
			// From the road nearest the aircraft outwards to every node (roads run both ways unless one-way; the few
			// one-way ones are followed backwards here, which is close enough for a van).
			const end = nearest(pos, NEAR_ROAD_M)
			// A long frontage road can pass several stands between junctions. Turn off
			// opposite the nose instead of cutting diagonally through the next stand.
			let access
			let best = end < 0 ? NEAR_ROAD_M : Math.hypot(pos[0] - nodes[end].p[0], pos[1] - nodes[end].p[1])
			for (const r of service.roads) {
				const { a, b, oneway } = r
				if (oneway) continue
				const dx = b[0] - a[0], dy = b[1] - a[1]
				const len = Math.hypot(dx, dy)
				if (!len) continue
				const along = ((pos[0] - a[0]) * dx + (pos[1] - a[1]) * dy) / len
				const d = Math.abs((pos[0] - a[0]) * dy - (pos[1] - a[1]) * dx) / len
				if (along < 25 || len - along < 25 || d >= best) continue
				best = d
				const p = [a[0] + along * dx / len, a[1] + along * dy / len]
				// (And straight along it to where a waiting place joins the same stretch of road.)
				const joins = nodes.flatMap((n, i) => (n.join?.r === r ? [[i, Math.abs(n.join.along - along)]] : []))
				access = { p, ends: [[index.get(a.join(',')), along], [index.get(b.join(',')), len - along], ...joins] }
			}
			const cost = nodes.map(() => Infinity)
			const next = nodes.map(() => -1)
			if (access || end >= 0) {
				const open = []
				for (const [i, d] of access?.ends ?? [[end, 0]]) {
					cost[i] = d
					open.push(i)
				}
				while (open.length) {
					open.sort((a, b) => cost[b] - cost[a])
					const u = open.pop()
					for (const [v, len] of nodes[u].to) if (cost[u] + len < cost[v]) {
						cost[v] = cost[u] + len
						next[v] = u
						open.push(v)
					}
				}
			}
			// The waiting places it can be reached from, nearest by road first.
			kept.set(key, { next, entry: access?.p, from: parks.filter((s) => Number.isFinite(cost[s.at])).sort((a, b) => cost[a.at] - cost[b.at]).slice(0, 6) })
		}
		const { next, from, entry } = kept.get(key)
		if (!from.length) return undefined
		const start = from[c % from.length]
		const way = [start.pos]
		for (let u = start.at; u !== -1; u = next[u]) way.push(nodes[u].p)
		if (entry) way.push(entry)
		// (Driven away, the same road the other way, on the other side of it.)
		if (away) way.reverse()
		// Each point moved to the vehicle's side of the road, by the direction it arrives from.
		const out = way.map((p, i) => {
			if (!i) return p
			const d = [p[0] - way[i - 1][0], p[1] - way[i - 1][1]]
			const len = Math.hypot(d[0], d[1]) || 1
			return [p[0] - (d[1] / len) * LANE_M * side, p[1] + (d[0] / len) * LANE_M * side]
		})
		// Only its last WAY_MAX_M (driven away, its first).
		if (away) return trimmed(out.slice().reverse()).reverse()
		return trimmed(out)
	}
	function trimmed(out) {
		let far = 0
		for (let i = out.length - 1; i > 0; i--) {
			far += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1])
			if (far > WAY_MAX_M) return out.slice(i)
		}
		return out
	}
}

/** Shorten the inbound road in the stand frame (forward, right) where it crosses
 * the vehicle lane in front of the nose. Driving past then doubling back brings
 * the vehicle head-on into following traffic. The outbound road is independent. */
export function turnAtLane(pts, lane) {
	const end = pts.at(-1)
	const prev = pts.at(-2)
	// Only cut back a run ending opposite the nose. An offset junction
	// may be routing around a bridge, so retain the mapped turn there.
	if (!prev || Math.abs(end[1]) >= AVOID_M || end[0] <= 0 || prev[0] <= 0 || Math.abs(end[1]) >= lane) return
	const side = end[1] < 0 ? -1 : 1
	if (prev[1] * side <= lane) return
	const part = (side * lane - end[1]) / (prev[1] - end[1])
	end[0] += part * (prev[0] - end[0])
	end[1] = side * lane
}
