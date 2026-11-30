// Routing over the taxi graph of src/osm.mjs: nearest node, and the cheapest way between two nodes.

/** Edge kinds: a taxiway, a runway, and the lead-in to a stand. */
export const TAXI = 0
export const RUNWAY = 1
export const STAND = 2

class Heap {
	constructor() {
		this.a = []
	}
	push(key, value) {
		const a = this.a
		let i = a.push([key, value]) - 1
		while (i > 0) {
			const p = (i - 1) >> 1
			if (a[p][0] <= a[i][0]) break
			;[a[p], a[i]] = [a[i], a[p]]
			i = p
		}
	}
	pop() {
		const a = this.a
		const top = a[0]
		const last = a.pop()
		if (a.length) {
			a[0] = last
			for (let i = 0; ; ) {
				const l = 2 * i + 1
				const r = l + 1
				let m = i
				if (l < a.length && a[l][0] < a[m][0]) m = l
				if (r < a.length && a[r][0] < a[m][0]) m = r
				if (m === i) break
				;[a[m], a[i]] = [a[i], a[m]]
				i = m
			}
		}
		return top
	}
	get size() {
		return this.a.length
	}
}

export function makeGraph(g) {
	const nodes = g.nodes
	const adj = nodes.map(() => [])
	/** The lowest edge kind at each node: a node on a runway and a taxiway counts as taxiway. */
	const kindOf = new Int8Array(nodes.length).fill(9)
	const onRunway = new Uint8Array(nodes.length)
	for (const [a, b, kind, ref] of g.edges) {
		const len = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1])
		adj[a].push({ to: b, len, kind, ref })
		adj[b].push({ to: a, len, kind, ref })
		kindOf[a] = Math.min(kindOf[a], kind)
		kindOf[b] = Math.min(kindOf[b], kind)
		if (kind === RUNWAY) onRunway[a] = onRunway[b] = 1
	}

	/** The node nearest to `p` within `max` metres whose kind passes `want`, or -1. */
	function nearest(p, max = 80, want) {
		let best = -1
		let bd = max
		for (let i = 0; i < nodes.length; i++) {
			if (want && !want(i)) continue
			const d = Math.hypot(nodes[i][0] - p[0], nodes[i][1] - p[1])
			if (d < bd) {
				bd = d
				best = i
			}
		}
		return best
	}

	/**
	 * The cheapest path from `from` to `to`: { path: node indices, len: metres, via: taxiway names in order }, or
	 * undefined. Runway edges cost `runwayCost` times their length, so a route keeps to taxiways where it can, and stand
	 * lead-ins are entered only to reach `to` or leave `from`. `allow(a, b, kind)` may forbid an edge.
	 */
	function route(from, to, { runwayCost = 4, allow } = {}) {
		if (from < 0 || to < 0) return undefined
		const cost = new Float64Array(nodes.length).fill(Infinity)
		const prev = new Int32Array(nodes.length).fill(-1)
		const prevRef = new Int32Array(nodes.length).fill(-1)
		const heap = new Heap()
		cost[from] = 0
		heap.push(0, from)
		while (heap.size) {
			const [c, u] = heap.pop()
			if (c > cost[u]) continue
			if (u === to) break
			for (const e of adj[u]) {
				if (e.kind === STAND && e.to !== to && u !== from) continue
				if (allow && !allow(u, e.to, e.kind)) continue
				const nc = c + e.len * (e.kind === RUNWAY ? runwayCost : 1)
				if (nc < cost[e.to]) {
					cost[e.to] = nc
					prev[e.to] = u
					prevRef[e.to] = e.ref
					heap.push(nc, e.to)
				}
			}
		}
		if (!Number.isFinite(cost[to])) return undefined
		const path = []
		const via = []
		let len = 0
		for (let u = to; u !== -1; u = prev[u]) {
			path.push(u)
			if (prev[u] !== -1) {
				len += Math.hypot(nodes[u][0] - nodes[prev[u]][0], nodes[u][1] - nodes[prev[u]][1])
				const name = g.refs[prevRef[u]]
				if (name && via.at(-1) !== name) via.push(name)
			}
		}
		return { path: path.reverse(), len, via: via.reverse() }
	}

	/** How far by taxiway every node is from node `from`, in metres, a runway counting `runwayCost` times its length. */
	function spread(from, { runwayCost = 4 } = {}) {
		const cost = new Float64Array(nodes.length).fill(Infinity)
		if (from < 0) return cost
		const heap = new Heap()
		cost[from] = 0
		heap.push(0, from)
		while (heap.size) {
			const [c, u] = heap.pop()
			if (c > cost[u]) continue
			for (const e of adj[u]) {
				const nc = c + e.len * (e.kind === RUNWAY ? runwayCost : 1)
				if (nc < cost[e.to]) {
					cost[e.to] = nc
					heap.push(nc, e.to)
				}
			}
		}
		return cost
	}

	return { nodes, adj, kindOf, onRunway, nearest, route, spread, points: (path) => path.map((i) => nodes[i]) }
}
