// The airport's bus station (shared/bus-station.js, from OpenStreetMap), drawn live over the map: its paved area and
// its nine shelters. Neither is in the map the tiles are baked from (src/osm.mjs does not carry them yet), so both are
// drawn here, over the baked tiles and the painted map alike.
//   The paving is laid on the ground before the shadows (models.js groundScene). Where the station's bus lanes cross
// it, it is held off (their depth, drawn first, keeps it out), so that the lanes and their lines still show; and the
// canopies' depth is drawn first too, so that the paving does not cover the canopies' picture in the tiles.
import * as THREE from './vendor/three.min.js'
import { BUS_STATION } from './shared/bus-station.js'
import { ROAD_WIDTH } from './shared/layout.js'

/** The paving's colour: concrete, a little lighter than the roads' asphalt. */
export const PAVED = '#b3b0a8'
/** How much of it covers the ground's picture (the rest lets the canopies' baked shadows show through). */
export const PAVED_COVER = 0.85
/** The lanes kept clear of it (m): a service road's width and its ink edges. */
const LANE_M = ROAD_WIDTH.service + 0.8
/** A shelter's length along its canopy and its depth towards its lane (m), and its roof's height. */
const SHELTER_L = 6
const SHELTER_D = 1.8
const SHELTER_H = 2.7

/** A flat strip `width` m wide along `line` ([[x, y]]), `z` m up, as triangles in the scene's frame (x, up, -y). */
function strip(line, width, z) {
	const pos = []
	for (let i = 1; i < line.length; i++) {
		const [a, b] = [line[i - 1], line[i]]
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
		// (Each piece a little longer at both ends, so that the joins at bends have no gap.)
		const d = [((b[0] - a[0]) / len) * (width / 2), ((b[1] - a[1]) / len) * (width / 2)]
		const n = [-d[1], d[0]]
		const p = [[a[0] - d[0] + n[0], a[1] - d[1] + n[1]], [a[0] - d[0] - n[0], a[1] - d[1] - n[1]], [b[0] + d[0] - n[0], b[1] + d[1] - n[1]], [b[0] + d[0] + n[0], b[1] + d[1] + n[1]]]
		for (const k of [0, 1, 2, 0, 2, 3]) pos.push(p[k][0], z, -p[k][1])
	}
	const g = new THREE.BufferGeometry()
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
	return g
}

/**
 * The station's ground for models.js's ground pass, each to be drawn in this order: { canopies: their roofs' slabs,
 * lanes: the lanes' strips (both for the depth buffer only), paved: the paving, with colour }.
 */
export function stationGround(canopySlabs) {
	const lanes = BUS_STATION.lanes.map((l) => strip(l, LANE_M, 0.06))
	const shape = new THREE.Shape(BUS_STATION.paved.map(([x, y]) => new THREE.Vector2(x, y)))
	const paved = new THREE.ShapeGeometry(shape)
	paved.rotateX(-Math.PI / 2)
	paved.translate(0, 0.03, 0)
	const c = new THREE.Color(PAVED)
	paved.setAttribute('color', new THREE.Float32BufferAttribute(new Array(paved.attributes.position.count).fill([c.r, c.g, c.b]).flat(), 3))
	return { canopies: canopySlabs, lanes, paved }
}

/**
 * The nine shelters as boxes: [{ x, y, z (m, the box's middle), width (along), depth (across), height, angle (rad,
 * along from east), paint }], each with its back on the shelter's mapped place (on its canopy's edge) and its open
 * side to its lane, along the canopy.
 */
export function shelterBoxes() {
	const boxes = []
	for (const bay of BUS_STATION.bays) {
		const [sx, sy] = bay.shelter
		// Along the nearest canopy's long side, and towards the bay's stop on its lane.
		const canopy = BUS_STATION.canopies.reduce((best, c) => {
			const d = Math.min(...c.map(([x, y]) => Math.abs(y - sy)))
			return d < best[0] ? [d, c] : best
		}, [Infinity])[1]
		const long = [0, 1, 2, 3].map((i) => [canopy[i], canopy[(i + 1) % 4]]).reduce((m, e) => (Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]) > Math.hypot(m[1][0] - m[0][0], m[1][1] - m[0][1]) ? e : m))
		let u = [long[1][0] - long[0][0], long[1][1] - long[0][1]]
		const ul = Math.hypot(...u)
		u = [u[0] / ul, u[1] / ul]
		if (u[0] < 0) u = [-u[0], -u[1]]
		const toStop = [bay.stop[0] - sx, bay.stop[1] - sy]
		const v = toStop[0] * -u[1] + toStop[1] * u[0] >= 0 ? [-u[1], u[0]] : [u[1], -u[0]]
		const angle = Math.atan2(u[1], u[0])
		/** A box `across` m from the shelter's back towards its lane and `along` m from its middle. */
		const box = (along, across, z, width, depth, height, paint) => boxes.push({ x: sx + u[0] * along + v[0] * across, y: sy + u[1] * along + v[1] * across, z, width, depth, height, angle, paint })
		box(0, SHELTER_D / 2, SHELTER_H + 0.06, SHELTER_L, SHELTER_D + 0.3, 0.12, '#d3d7d9')
		box(0, 0.06, 0.25 + 1.0, SHELTER_L - 0.3, 0.06, 2.0, '#86a0aa')
		for (const a of [-1, 1]) for (const across of [0.06, SHELTER_D]) box(a * (SHELTER_L / 2 - 0.15), across, SHELTER_H / 2, 0.1, 0.1, SHELTER_H, '#4f565a')
		box(0, 0.4, 0.46, SHELTER_L - 1.6, 0.42, 0.07, '#8a7356')
		for (const a of [-1, 1]) box(a * (SHELTER_L / 2 - 1.1), 0.4, 0.21, 0.08, 0.36, 0.42, '#4f565a')
	}
	return boxes
}
