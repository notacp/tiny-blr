// What the X-Plane Scenery Gateway's layout of the airport (data/xplane-vobl.json, made by tools/data/xplane.mjs; GPL)
// adds to the map from OpenStreetMap: a name for every stand, the point where the nose wheel stops, the heading where
// OpenStreetMap's is off, the stands OpenStreetMap lacks, each stand's size letter and airlines, and the service roads.
// docs/DATA.md §3.1. The taxi graph stays OpenStreetMap's; only the stands' own links into it are touched.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { inside } from '../public/shared/laws.js'
import { DATA } from './config.mjs'
import { dist, bearing, unit, angDiff } from '../public/shared/geo.js'

/** An unnamed OpenStreetMap stand takes the name of the nearest X-Plane stand not yet named, within this (m). */
const PAIR_M = 80
/** X-Plane's heading is taken where OpenStreetMap's (the bearing from the nearest taxiway node) is this far off, degrees. */
const HEADING_OFF = 10
/** A stand whose heading is not the way its link arrives is entered through a point this far (m) behind it, on its axis. */
const LEAD_M = 30
/** A new stand is linked to the nearest taxiway node within this of its lead-in point (m), as osm.mjs links stands. */
const REACH_M = 220
/** An X-Plane taxiway edge lies along one of our lines when its middle is within this of it (m). */
const NAME_M = 8
/** How far point p is from the stretch a to b. */
function toSegment(p, a, b) {
	const v = [b[0] - a[0], b[1] - a[1]]
	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1]) / (v[0] * v[0] + v[1] * v[1] || 1)))
	return Math.hypot(p[0] - a[0] - v[0] * t, p[1] - a[1] - v[1] * t)
}
/** Stand numbers as both sources write them: the eAIP's 02 is the map's 2. */
const plain = (ref) => String(ref).replace(/^0+(?=\d)/, '')

// An arrival recorded westbound on L1 stops at stand 26. The nearest-lane
// rule links that stand only to L3, forcing a trip to the far end of the
// apron and back. Infer a second stand approach on the same paved apron.
// This is a modelled lead-in, not a surveyed taxiway between parallel lanes.
function apronEntry(airport, xp, taxi) {
	const stand = airport.stands.find((s) => s.ref === '26')
	if (stand?.node === undefined || stand.kind !== 'gate') return
	const { nodes, edges } = airport.graph
	const heading = xp.stands.find((s) => s.ref === stand.ref)?.hdg ?? stand.hdg
	const lane = xp.taxi.edges.filter((e) => e.name === 'L1' && e.kind !== 'runway')
	if (!lane.length) return
	let from
	let best = 10
	for (const i of taxi) {
		const p = nodes[i]
		const d = dist(p, stand.pos)
		if (d > 145 || d < 100 || !lane.some((e) => toSegment(p, e.a, e.b) < 4)) continue
		const angle = Math.abs(angDiff(bearing(p, stand.pos), heading))
		if (angle < best) [from, best] = [i, angle]
	}
	if (from === undefined || edges.some(([a, b]) => a === from && b === stand.node)) return
	// Reject the link if either map lacks continuous apron under the main gear.
	const a = nodes[from], b = stand.pos
	const dir = unit(bearing(a, b))
	for (let i = 0; i <= 32; i++) for (const offset of [-5, 0, 5]) {
		const p = [a[0] + (b[0] - a[0]) * i / 32 + offset * dir[1], a[1] + (b[1] - a[1]) * i / 32 - offset * dir[0]]
		if (!airport.aprons?.some((s) => !s.disused && inside(p, s.poly))) return
		if (!xp.pavements?.some((s) => s.name?.startsWith('Apron ') && inside(p, s.poly))) return
		if (airport.buildings?.some((s) => inside(p, s.poly))) return
	}
	edges.push([from, stand.node, 2, -1])
}

// The OSM service road bends under the left wing at the X-Plane position
// of stand 87. Use the corresponding Gr11 bend between 86 and 87. Move
// the shared junction on both roads, leaving all other roads alone.
function serviceBend(airport, xp) {
	const road = xp.roads?.filter((r) => r.name === 'Gr11')
	if (!road?.length || !airport.stands.some((s) => s.ref === '87' && dist(s.pos, [533, 591]) < 3)) return
	const nodes = road.flatMap((r) => [r.a, r.b])
	const moves = new Map()
	for (const [key, target] of [
		['510.7,538.1', [502, 533]],
		['514.2,551.5', [499, 554]],
		['515.1,599.2', [500, 594]],
		['511.3,606.7', [505, 604]],
	]) {
		const point = nodes.find((p) => dist(p, target) < 2)
		if (!point) return
		moves.set(key, point)
	}
	// If the source map changes, never move just part of the bend.
	const roads = airport.roads?.filter((r) => r.cls === 'service') ?? []
	const bend = [...moves.keys()]
	if (!roads.some(({ line }) => line.some((p, i) => p.join(',') === bend[0] && bend.every((key, j) => line[i + j]?.join(',') === key)))) return
	for (const r of roads) for (const [i, p] of r.line.entries()) {
		const next = moves.get(p.join(','))
		if (next) r.line[i] = [...next]
	}
}

/** The layout as kept in data/, or undefined where it has not been fetched. */
export function readXplane(file = path.join(DATA, 'xplane-vobl.json')) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'))
	} catch {
		return undefined
	}
}

/**
 * Merges X-Plane layout `xp` into `airport` (osm.mjs's map), changing it. Call before calibrateStands and before the
 * model is made. Returns what it did: { named, added, moved, turned, unnamed: [refs still made up], taxiways: [names given] }.
 */
export function applyXplane(airport, xp) {
	const done = { named: 0, added: 0, moved: 0, turned: 0, unnamed: [], taxiways: [] }
	if (!xp?.stands?.length) return done
	const { nodes, edges } = airport.graph
	const byRef = new Map(xp.stands.map((s) => [plain(s.ref), s]))
	const pair = new Map()
	// Stands of the same name are the same stand.
	for (const s of airport.stands) if (byRef.has(plain(s.ref))) pair.set(s, byRef.get(plain(s.ref)))
	// An unnamed stand is the nearest X-Plane stand that no named one claimed: nearest pairs first, each used once.
	const claimed = new Set(pair.values())
	const loose = airport.stands.filter((s) => s.ref.startsWith('#'))
	const near = loose.flatMap((s) => xp.stands.filter((x) => !claimed.has(x)).map((x) => [dist(s.pos, x.pos), s, x])).filter(([d]) => d < PAIR_M).sort((a, b) => a[0] - b[0])
	for (const [, s, x] of near) {
		if (pair.has(s) || claimed.has(x)) continue
		pair.set(s, x)
		claimed.add(x)
		s.ref = x.ref
		done.named++
	}
	// The nodes aircraft taxi on (taxiway edges are kind 0), for linking stands in.
	const taxi = new Set()
	for (const [a, b, kind] of edges) if (kind === 0) taxi.add(a).add(b)
	/** Links stand `s` into the graph through a lead-in point behind it on its axis, so that aircraft arrive along its heading. */
	const leadIn = (s) => {
		const f = unit(s.hdg)
		const lead = [Math.round((s.pos[0] - f[0] * LEAD_M) * 10) / 10, Math.round((s.pos[1] - f[1] * LEAD_M) * 10) / 10]
		let from = -1
		let best = REACH_M
		for (const i of taxi) {
			const d = dist(lead, nodes[i])
			if (d < best) [best, from] = [d, i]
		}
		if (from < 0) return false
		if (s.node === undefined) s.node = nodes.push([...s.pos]) - 1
		// Its old link, straight from a taxiway node, goes.
		for (let k = edges.length - 1; k >= 0; k--) if (edges[k][2] === 2 && (edges[k][0] === s.node || edges[k][1] === s.node)) edges.splice(k, 1)
		const mid = nodes.push(lead) - 1
		edges.push([from, mid, 2, -1], [mid, s.node, 2, -1])
		return true
	}
	for (const [s, x] of pair) {
		// X-Plane's point is where the nose wheel stops (docs/DATA.md §7: it puts door L1 at the jet bridge; the
		// OpenStreetMap node lies 17 m behind it at the median).
		if (dist(s.pos, x.pos) > 0.5) done.moved++
		s.pos = [...x.pos]
		if (s.node !== undefined) nodes[s.node] = [...s.pos]
		Object.assign(s, { size: x.size, kind: x.kind, airlines: x.airlines?.length ? x.airlines : undefined })
		const arrives = s.node === undefined ? undefined : edges.find((e) => e[2] === 2 && e[1] === s.node)
		const way = arrives ? bearing(nodes[arrives[0]], s.pos) : s.hdg
		if (s.hdg === undefined || Math.abs(angDiff(s.hdg, x.hdg)) > HEADING_OFF) {
			s.hdg = x.hdg
			done.turned++
		}
		if (way === undefined || Math.abs(angDiff(way, s.hdg)) > HEADING_OFF) leadIn(s)
	}
	// The stands OpenStreetMap lacks.
	for (const x of xp.stands) {
		if (claimed.has(x)) continue
		const s = { ref: x.ref, pos: [...x.pos], hdg: x.hdg, size: x.size, kind: x.kind, airlines: x.airlines?.length ? x.airlines : undefined }
		if (leadIn(s)) {
			airport.stands.push(s)
			done.added++
		}
	}
	// Taxiway names OpenStreetMap lacks altogether: an unnamed line of ours takes the name most of the X-Plane edges
	// lying along it carry (their middles within NAME_M of it), among those names only.
	const have = new Set(airport.taxiways.map((t) => t.ref).filter(Boolean))
	const fresh = xp.taxi.edges.filter((e) => e.name && e.kind !== 'runway' && !have.has(e.name)).map((e) => ({ name: e.name, mid: [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2] }))
	airport.taxiways.forEach((t) => {
		if (t.ref) return
		const votes = {}
		for (const e of fresh) if (t.line.some((b, k) => k && toSegment(e.mid, t.line[k - 1], b) < NAME_M)) votes[e.name] = (votes[e.name] ?? 0) + 1
		const [name] = Object.entries(votes).sort((p, q) => q[1] - p[1])[0] ?? []
		if (!name) return
		t.ref = name
		// The graph's edges along that line take the name too (an edge holds an index into the graph's list of names).
		const refs = (airport.graph.refs ??= [])
		const at = refs.includes(name) ? refs.indexOf(name) : refs.push(name) - 1
		const on = new Set(t.line.map((p) => p.join(',')))
		for (const e of edges) if (e[2] === 0 && e[3] === -1 && on.has(nodes[e[0]].join(',')) && on.has(nodes[e[1]].join(','))) e[3] = at
		done.taxiways.push(name)
	})
	done.unnamed = airport.stands.filter((s) => s.ref.startsWith('#')).map((s) => s.ref)
	apronEntry(airport, xp, taxi)
	serviceBend(airport, xp)
	// At the west end of 09L the centreline bends before the edge of the
	// concrete does. Keep the actual A11 flare separate from apron parking
	// and from the runway. Select it by the shared taxi node, not an export id.
	const a11 = xp.taxi.edges.filter((e) => e.name === 'A11')
	const junctions = a11.flatMap((e) => [e.a, e.b]).filter((p) =>
		a11.filter((e) => dist(e.a, p) < 0.1 || dist(e.b, p) < 0.1).length > 1)
	const surfaces = xp.pavements?.filter(({ name, poly }) => name?.startsWith('Taxiway ') && junctions.some((p) => inside(p, poly)))
	if (surfaces?.length) airport.taxiPavements = surfaces.map(({ poly }) => ({ poly }))
	// The service roads and where ground vehicles wait, for the page's turnaround vehicles.
	airport.service = { roads: xp.roads, parking: xp.vehicleParking, destinations: xp.vehicleDestinations, driveOnLeft: xp.driveOnLeft }
	airport.xplane = { source: xp.source, sceneryId: xp.sceneryId, author: xp.author }
	return done
}
