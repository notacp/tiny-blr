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

	// The graph never changes once made, so a route or a spread once found is kept: the same question always has the
	// same answer. A route with an `allow` is kept only when the rule says what it depends on (`allow.key`). Kept
	// answers are shared, so they are frozen. Each kind is kept up to a number of answers, then forgotten all at once:
	// routes with a rule apart, as their rules change with every report and would crowd out the others.
	const ROUTES_KEPT = 20_000 // about 1 KB each
	const RULED_KEPT = 5_000
	const SPREADS_KEPT = 200 // 27 KB each
	const TREES_KEPT = 200 // 69 KB each
	const RULED_TREES_KEPT = 40
	const routes = new Map()
	const ruled = new Map()
	const spreads = new Map()
	const trees = new Map()
	const ruledTrees = new Map()
	/** Searches done from scratch (not found kept), for a host that budgets each turn's work by them (worker/field.mjs). */
	const stats = { searches: 0 }
	const keep = (map, most, key, value) => {
		if (map.size >= most) map.clear()
		map.set(key, value)
		return value
	}

	/**
	 * The cheapest path from `from` to `to`: { path: node indices, len: metres, via: taxiway names in order }, or
	 * undefined. Runway edges cost `runwayCost` times their length, so a route keeps to taxiways where it can, and stand
	 * lead-ins are entered only to reach `to` or leave `from`. `allow(a, b, kind)` may forbid an edge; give it a `key`
	 * (a string naming everything it depends on) for its routes to be kept.
	 */
	function route(from, to, { runwayCost = 4, allow } = {}) {
		if (from < 0 || to < 0) return undefined
		const key = allow === undefined ? `${from} ${to} ${runwayCost}` : allow.key === undefined ? undefined : `${from} ${to} ${runwayCost} ${allow.key}`
		const kept = allow === undefined ? routes : ruled
		if (key !== undefined && kept.has(key)) return kept.get(key)
		const r = key === undefined ? search(from, to, runwayCost, allow) : fromTree(tree(from, runwayCost, allow), from, to)
		if (r) {
			Object.freeze(r.path)
			Object.freeze(r.via)
			Object.freeze(r)
		}
		return key === undefined ? r : keep(kept, allow === undefined ? ROUTES_KEPT : RULED_KEPT, key, r)
	}

	function search(from, to, runwayCost, allow) {
		stats.searches++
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

	/**
	 * Every cheapest path from `from` at once, as search() finds each (a plan asks for routes from one place to dozens of
	 * stands and every runway end). A stand's lead-in may be entered only to reach that stand, so arriving along one is
	 * noted apart (`into`) and goes no further. `seq` orders the edges tried, so that between two equally cheap ways
	 * the one search() would keep, the first found, is kept.
	 */
	function tree(from, runwayCost, allow) {
		const key = `${from} ${runwayCost} ${allow?.key ?? ''}`
		const kept = allow === undefined ? trees : ruledTrees
		const had = kept.get(key)
		if (had) return had
		stats.searches++
		const n = nodes.length
		const cost = new Float64Array(n).fill(Infinity)
		const prev = new Int32Array(n).fill(-1)
		const prevRef = new Int32Array(n).fill(-1)
		const seq = new Int32Array(n)
		const into = new Map()
		const heap = new Heap()
		let k = 0
		cost[from] = 0
		heap.push(0, from)
		while (heap.size) {
			const [c, u] = heap.pop()
			if (c > cost[u]) continue
			for (const e of adj[u]) {
				if (allow && !allow(u, e.to, e.kind)) continue
				const nc = c + e.len * (e.kind === RUNWAY ? runwayCost : 1)
				k++
				if (e.kind === STAND && u !== from) {
					const best = into.get(e.to)
					if (!best || nc < best[0]) into.set(e.to, [nc, u, e.ref, k])
					continue
				}
				if (nc < cost[e.to]) {
					cost[e.to] = nc
					prev[e.to] = u
					prevRef[e.to] = e.ref
					seq[e.to] = k
					heap.push(nc, e.to)
				}
			}
		}
		return keep(kept, allow === undefined ? TREES_KEPT : RULED_TREES_KEPT, key, { cost, prev, prevRef, seq, into })
	}

	/** The route to `to` in a tree(): what search(from, to) gives. */
	function fromTree(t, from, to) {
		let c = t.cost[to]
		let last = t.prev[to]
		let ref = t.prevRef[to]
		const lead = t.into.get(to)
		if (lead && to !== from && (lead[0] < c || (lead[0] === c && lead[3] < t.seq[to]))) [c, last, ref] = lead
		if (!Number.isFinite(c)) return undefined
		const path = [to]
		const via = []
		let len = 0
		for (let u = to, p = last, r = ref; p !== -1; u = p, r = t.prevRef[p], p = t.prev[p]) {
			path.push(p)
			len += Math.hypot(nodes[u][0] - nodes[p][0], nodes[u][1] - nodes[p][1])
			const name = g.refs[r]
			if (name && via.at(-1) !== name) via.push(name)
		}
		return { path: path.reverse(), len, via: via.reverse() }
	}

	/** How far by taxiway every node is from node `from`, in metres, a runway counting `runwayCost` times its length. */
	function spread(from, { runwayCost = 4 } = {}) {
		const key = `${from} ${runwayCost}`
		return spreads.get(key) ?? keep(spreads, SPREADS_KEPT, key, spreadFrom(from, runwayCost))
	}

	function spreadFrom(from, runwayCost) {
		stats.searches++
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

	return { nodes, adj, kindOf, onRunway, nearest, route, spread, stats, points: (path) => path.map((i) => nodes[i]) }
}
