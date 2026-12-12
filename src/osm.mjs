// Turns an OpenStreetMap extract of the airport into the model's own map: everything in local metres, with a
// taxi graph (taxiways, runways and a lead-in to every stand) that aircraft are routed along.
import { MAP_VERSION, YARD } from '../public/shared/layout.js'
import { ORIGIN, toXY, bearing, dist, angDiff } from '../public/shared/geo.js'

export { MAP_VERSION }

const r1 = (v) => Math.round(v * 10) / 10
const pt = (n) => {
	const [x, y] = toXY(n.lat, n.lon)
	return [r1(x), r1(y)]
}
/** Graph edges are cut so that no two nodes along a taxiway are further apart than this, in metres. */
const STEP = 20
/** A stand further than this from any taxiway gets no lead-in. */
const STAND_REACH = 220

const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'primary_link', 'secondary_link', 'tertiary_link'])
const COVER = [
	[(t) => t.natural === 'water' || t.landuse === 'basin' || t.landuse === 'reservoir', 'water'],
	[(t) => t.landuse === 'forest' || t.natural === 'wood' || t.landuse === 'orchard', 'wood'],
	[(t) => t.landuse === 'grass' || t.landuse === 'meadow' || t.natural === 'scrub' || t.natural === 'grassland' || t.leisure === 'park' || t.leisure === 'garden', 'green'],
	[(t) => t.landuse === 'farmland', 'farm'],
	[(t) => ['residential', 'commercial', 'industrial', 'retail', 'construction'].includes(t.landuse), 'urban'],
]

function height(t) {
	const h = parseFloat(t.height)
	if (h > 0) return h
	const levels = parseFloat(t['building:levels'])
	if (t.aeroway === 'terminal') return levels > 0 ? Math.max(14, levels * 5) : 16
	if (t.aeroway === 'tower' || t.man_made === 'tower') return 60
	if (levels > 0) return levels * 3.4
	if (t.aeroway === 'hangar' || t.building === 'hangar') return 16
	if (t.building === 'roof') return 5
	if (t.building === 'industrial' || t.building === 'warehouse') return 10
	if (['hotel', 'office', 'apartments', 'commercial'].includes(t.building)) return 18
	return 7
}

export function convert(osm) {
	const nodes = new Map()
	const ways = new Map()
	const rels = []
	for (const e of osm.elements) {
		if (e.type === 'node') nodes.set(e.id, e)
		else if (e.type === 'way') ways.set(e.id, e)
		else if (e.type === 'relation') rels.push(e)
	}
	const line = (ids) => ids.map((id) => nodes.get(id)).filter(Boolean).map(pt)
	const closed = (w) => w.nodes.length > 3 && w.nodes[0] === w.nodes.at(-1)

	/** The outer rings of a multipolygon, its member ways joined end to end. */
	const rings = (rel) => {
		const segs = rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => ways.get(m.ref)).filter(Boolean).map((w) => [...w.nodes])
		const out = []
		while (segs.length) {
			let ring = segs.shift()
			for (let grew = true; ring[0] !== ring.at(-1) && grew; ) {
				grew = false
				for (let i = 0; i < segs.length; i++) {
					const s = segs[i]
					if (s[0] === ring.at(-1)) ring = ring.concat(s.slice(1))
					else if (s.at(-1) === ring.at(-1)) ring = ring.concat(s.slice(0, -1).reverse())
					else continue
					segs.splice(i, 1)
					grew = true
					break
				}
			}
			if (ring.length > 3) out.push(line(ring))
		}
		return out
	}

	// Every tagged area, whether drawn as one closed way or as a multipolygon.
	const areas = []
	for (const w of ways.values()) if (w.tags && closed(w)) areas.push({ osm: w.id, tags: w.tags, poly: line(w.nodes) })
	for (const r of rels) if (r.tags?.type === 'multipolygon') for (const poly of rings(r)) areas.push({ osm: -r.id, tags: r.tags, poly })

	const buildings = []
	const parking = []
	const aprons = []
	const cover = []
	const airfield = []
	for (const { osm, tags: t, poly } of areas) {
		if (poly.length < 4) continue
		const isBuilding = (t.building && t.building !== 'no') || t.aeroway === 'terminal' || t.aeroway === 'hangar' || t.aeroway === 'tower'
		if (isBuilding) {
			const kind = t.aeroway === 'terminal' ? 'terminal' : t.aeroway === 'tower' ? 'tower' : t.aeroway === 'hangar' || t.building === 'hangar' ? 'hangar' : t.building === 'roof' ? 'roof' : 'building'
			buildings.push({ poly, h: height(t), kind, ...(t.name ? { name: t.name } : {}), ...(t.ref ? { ref: t.ref } : {}) })
		} else if (t.aeroway === 'apron') aprons.push({ poly, ...(t.disused === 'yes' ? { disused: true } : {}) })
		else if (t.amenity === 'parking' && !['underground', 'multi-storey', 'rooftop'].includes(t.parking)) {
			// Staff car parks can be restricted too. Keep all lots in source order
			// because each one seeds its parked cars by its position in the list.
			const yard = osm === YARD || t.name === 'Ground Vehicle Parking'
			parking.push({ poly, osm, name: t.name, access: t.access, use: yard ? 'ground-service' : 'cars' })
		} else if (t.aeroway === 'aerodrome') airfield.push(poly)
		else {
			const hit = COVER.find(([test]) => test(t))
			if (hit) cover.push({ kind: hit[1], poly })
		}
	}

	// The taxi graph. Nodes shared by two ways join them, as OpenStreetMap draws junctions.
	const gIndex = new Map()
	const gNodes = []
	const gEdges = []
	const refs = []
	const refIndex = (ref) => {
		if (!ref) return -1
		let i = refs.indexOf(ref)
		if (i < 0) i = refs.push(ref) - 1
		return i
	}
	const gNode = (id, p) => {
		let i = gIndex.get(id)
		if (i === undefined) {
			i = gNodes.push(p) - 1
			gIndex.set(id, i)
		}
		return i
	}
	let made = -1
	const addWay = (w, kind) => {
		const ref = refIndex(w.tags.ref?.replace(/^Taxi (Lane|Way) /i, ''))
		for (let i = 1; i < w.nodes.length; i++) {
			const na = nodes.get(w.nodes[i - 1])
			const nb = nodes.get(w.nodes[i])
			if (!na || !nb) continue
			let a = gNode(na.id, pt(na))
			const pa = gNodes[a]
			const pb = pt(nb)
			const n = Math.max(1, Math.ceil(dist(pa, pb) / STEP))
			for (let k = 1; k <= n; k++) {
				const b = k === n ? gNode(nb.id, pb) : gNode(made--, [r1(pa[0] + ((pb[0] - pa[0]) * k) / n), r1(pa[1] + ((pb[1] - pa[1]) * k) / n)])
				gEdges.push([a, b, kind, ref])
				a = b
			}
		}
	}

	const runways = []
	const taxiways = []
	const stopways = []
	const jetBridges = []
	const roads = []
	const rail = []
	const barriers = []
	for (const w of ways.values()) {
		const t = w.tags
		if (!t) continue
		if (t.barrier === 'wall' || t.barrier === 'fence') {
			// The airport perimeter is also the aerodrome polygon. The two
			// shorter walls belong to the cargo village and Terminal 2.
			if (t.aeroway === 'aerodrome' || w.id === 251882750 || w.id === 1389717032) {
				barriers.push({ osm: w.id, kind: t.barrier, line: line(w.nodes) })
			}
		}
		if (t.aeroway === 'runway') {
			const l = line(w.nodes)
			const a = l[0]
			const b = l.at(-1)
			const ids = (t.ref ?? '').split('/')
			const along = bearing(a, b)
			// The end named 09 is the one a take-off heading 090 starts from.
			const aFirst = ids[0] ? Math.abs(angDiff(parseInt(ids[0], 10) * 10, along)) < 90 : true
			runways.push({
				ref: t.ref ?? '',
				width: parseFloat(t.width) || 45,
				line: l,
				ends: [
					{ id: (aFirst ? ids[0] : ids[1]) ?? '', pos: a, hdg: r1(along) },
					{ id: (aFirst ? ids[1] : ids[0]) ?? '', pos: b, hdg: r1((along + 180) % 360) },
				],
			})
			addWay(w, 1)
			for (const [i, id] of [[0, w.nodes[0]], [1, w.nodes.at(-1)]]) runways.at(-1).ends[i].node = gIndex.get(id)
		} else if (t.aeroway === 'taxiway' || t.aeroway === 'taxilane') {
			taxiways.push({ ref: t.ref?.replace(/^Taxi (Lane|Way) /i, '') ?? '', width: parseFloat(t.width) || 23, line: line(w.nodes) })
			addWay(w, 0)
		} else if (t.aeroway === 'stopway') stopways.push(closed(w) ? { poly: line(w.nodes) } : { line: line(w.nodes) })
		else if (t.aeroway === 'jet_bridge') jetBridges.push(line(w.nodes))
		else if (ROADS.has(t.highway) && !closed(w)) roads.push({ cls: t.highway.replace('_link', ''), line: line(w.nodes), ...(t.bridge ? { bridge: true } : {}) })
		else if (t.railway === 'rail') rail.push(line(w.nodes))
	}

	// Stands are lone points in OpenStreetMap. Each is led in from the nearest taxiway node, and an aircraft on it
	// faces away from that taxiway, nose in.
	const taxiNodes = new Set()
	for (const [a, b, kind] of gEdges) if (kind === 0) taxiNodes.add(a).add(b)
	const taxiList = [...taxiNodes]
	const stands = []
	const holds = []
	const gates = []
	for (const n of nodes.values()) {
		const t = n.tags
		if (!t) continue
		if (t.aeroway === 'parking_position') {
			const pos = pt(n)
			let from = -1
			let best = STAND_REACH
			for (const i of taxiList) {
				const d = dist(pos, gNodes[i])
				if (d < best) {
					best = d
					from = i
				}
			}
			const stand = { ref: (t.ref ?? '').replace(/^Bay /i, '') || `#${stands.length + 1}`, pos }
			if (from >= 0) {
				stand.hdg = r1(bearing(gNodes[from], pos))
				stand.node = gNodes.push(pos) - 1
				gEdges.push([from, stand.node, 2, -1])
			}
			stands.push(stand)
		} else if (t.aeroway === 'holding_position') holds.push({ pos: pt(n), node: gIndex.get(n.id) ?? -1 })
		else if (t.aeroway === 'gate') gates.push({ ref: (t.ref ?? '').replace(/^Gate /i, ''), pos: pt(n) })
	}

	return {
		origin: ORIGIN,
		version: MAP_VERSION,
		generated: Date.now(),
		runways,
		taxiways,
		stopways,
		aprons,
		buildings,
		parking,
		barriers,
		jetBridges,
		stands,
		holds,
		gates,
		roads,
		rail,
		cover,
		airfield,
		graph: { nodes: gNodes, edges: gEdges, refs },
	}
}
