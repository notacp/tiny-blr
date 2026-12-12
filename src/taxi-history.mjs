// Learn only short, observed stretches. The model's predicted lines must never become evidence.
// A directed edge is identified by both endpoints in metres so a rebuilt map cannot reuse a
// count for some unrelated edge just because it has the same node number.
import { dist } from '../public/shared/geo.js'
import { TAXI } from './graph.mjs'

export function taxiHistory(g, seed = []) {
	const counts = new Map()
	const maxima = new Map()
	const key = (i, j) => i * g.nodes.length + j
	function record(i, j, n) {
		const id = key(i, j)
		const count = Math.min(255, (counts.get(id) ?? 0) + n)
		counts.set(id, count)
		maxima.set(i, Math.max(maxima.get(i) ?? 0, count))
	}
	function load(rows) {
		if (!rows?.length) return
		const ids = new Map(g.nodes.map((p, i) => [p.join(','), i]))
		for (const [x, y, u, v, count] of rows) {
			const i = ids.get(x + ',' + y)
			const j = ids.get(u + ',' + v)
			if (Number.isInteger(count) && count > 0 && g.adj[i]?.some((e) => e.to === j && e.kind === TAXI)) record(i, j, Math.max(0, count - (counts.get(key(i, j)) ?? 0)))
		}
	}
	load(seed)
	const initial = new Map(counts)
	function observe(a, b) {
		if (!a?.ground || !b.ground || a.snapped || b.snapped) return
		const dt = (b.t - a.t) / 1000
		const p = [a.x, a.y]
		const q = [b.x, b.y]
		const d = dist(p, q)
		if (dt <= 0 || dt > 20 || d < 12 || d > 250 || d / dt > 17) return
		const i = g.nearest(p, 14)
		const j = g.nearest(q, 14)
		if (i < 0 || j < 0 || i === j || g.onRunway[i] || g.onRunway[j]) return
		// Follow a unique corridor within 7 m of the observed chord. At a fork with
		// two plausible choices, discard the sample rather than learning our own guess.
		const path = [i]
		let k = i
		while (k !== j) {
			const remaining = dist(g.nodes[k], q)
			const next = g.adj[k].filter((e) => {
				if (e.kind !== TAXI || g.onRunway[e.to]) return false
				const v = g.nodes[e.to]
				const lateral = Math.abs((v[0] - p[0]) * (q[1] - p[1]) - (v[1] - p[1]) * (q[0] - p[0])) / d
				return lateral <= 7 && dist(v, q) < remaining
			})
			if (next.length !== 1) return
			k = next[0].to
			path.push(k)
		}
		for (let n = 1; n < path.length; n++) record(path[n - 1], path[n], 1)
	}
	return {
		observe,
		// Require three observations before preferring a branch. At most 15% extra
		// cost, so repeated traffic can break a tie but cannot license a shortcut.
		penalty(i, j) {
			const top = maxima.get(i) ?? 0
			return top < 3 ? 0 : 0.15 * (1 - (counts.get(key(i, j)) ?? 0) / top)
		},
		restore(rows) {
			if (!Array.isArray(rows)) return
			counts.clear()
			maxima.clear()
			load(seed)
			load(rows)
		},
		// Persist only links updated since the seed was built. Use absolute counts
		// and restore the larger count so restarts never multiply old evidence.
		dump: (changesOnly = false) => [...counts].filter(([id, n]) => !changesOnly || initial.get(id) !== n).map(([id, n]) => [...g.nodes[Math.floor(id / g.nodes.length)], ...g.nodes[id % g.nodes.length], n]),
	}
}
