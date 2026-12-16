// Packs every GLB in assets/models into one file the page reads with one fetch: public/models/vehicles.json
// (docs/MODELS.md §2.3). usage: node tools/models/pack.mjs
// For each model: { p: positions (mm), n: normals (hundredths), c: each vertex's place in `colours`, i: triangles,
// colours: ['#rrggbb', …], beacon: [x, y, z] (m) }, and for a model with parts the page moves or lights (partOf):
// k: each vertex's part times 16 plus its wheel's place in `hubs`, hubs: [[x, y, z], …] each wheel's middle (mm). The GLB's frame (y up, x forward) is the page's model frame, so
// nothing is turned here. Vertices are kept as the GLB has them, split where normals or colours differ.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const from = path.join(root, 'assets/models')
const to = path.join(root, 'public/models/vehicles.json')
/**
 * Triangles a model may have: docs/MODELS.md §3 had 800 for trucks and buses; raised to 1,600 on 16 Dec 2026 (the
 * owner allows it where it shows, within docs/SMOOTHNESS.md §6) for the road vehicles drawn close: the Dzire (996)
 * and the Switch bus (1,456).
 */
const MOST_TRIANGLES = 1600
const NO_BEACON = ['belt_loader_boom', 'catering_truck_box', 'baggage_cart', 'container_dolly', 'car_saloon', 'car_dzire', 'car_swift', 'car_creta', 'car_innova', 'bus_switch_eiv12', 'bus_volvo_8400', 'bus_tata_starbus_ev', 'city_bus']

/**
 * The part a mesh is, by the name its model script gives it (tools/models/car_dzire.py, bus_switch_eiv12.py), for the
 * page's road traffic shader (public/models.js): 1 a front wheel (it turns and steers), 2 a rear wheel (it turns), 3 a
 * head lamp, 4 a tail lamp (it lights when braking), 5 and 6 the left and right indicator, 7 and 8 a door's rear and
 * front leaf (they slide apart), 9 a number plate (yellow on a cab). 0 the rest. A wheel's face is its wheel's part,
 * about the same middle.
 */
const partOf = (name) => (/^wheel front/.test(name) ? 1 : /^wheel rear/.test(name) ? 2 : /^lamp head/.test(name) ? 3 : /^lamp tail/.test(name) ? 4 : /^lamp indicator.* 1$/.test(name) ? 5 : /^lamp indicator.* -1$/.test(name) ? 6 : /^door .* leaf 0$/.test(name) ? 7 : /^door .* leaf 1$/.test(name) ? 8 : /^plate /.test(name) ? 9 : 0)

/** A glTF accessor's numbers as rows, read from the GLB's one binary chunk. */
function rows(gltf, bin, index) {
	const a = gltf.accessors[index]
	const view = gltf.bufferViews[a.bufferView]
	const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type]
	const [bytes, read, one] = { 5121: [1, 'getUint8', 255], 5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 1], 5126: [4, 'getFloat32', 1] }[a.componentType]
	const stride = view.byteStride ?? bytes * width
	const data = new DataView(bin.buffer, bin.byteOffset + (view.byteOffset ?? 0) + (a.byteOffset ?? 0))
	return Array.from({ length: a.count }, (_, k) => Array.from({ length: width }, (_, j) => data[read](k * stride + j * bytes, true) / (a.normalized ? one : 1)))
}

/** A linear colour share as an sRGB byte: glTF's vertex colours are linear, the page's palette is written in sRGB. */
const srgb = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))

function pack(file) {
	const glb = readFileSync(file)
	assert.equal(glb.readUInt32LE(0), 0x46546c67, `${file} is not a GLB`)
	const jsonLength = glb.readUInt32LE(12)
	const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'))
	const bin = glb.subarray(20 + jsonLength + 8)
	const out = { p: [], n: [], c: [], i: [], colours: [], k: [], hubs: [] }
	// Each wheel's middle, from the tyre's own vertices (not its face's), by the wheel's name.
	const hub = new Map()
	for (const node of gltf.nodes) {
		if (node.mesh === undefined || !partOf(node.name) || partOf(node.name) > 2 || / face$/.test(node.name)) continue
		const [tx, ty, tz] = node.translation ?? [0, 0, 0]
		const pts = gltf.meshes[node.mesh].primitives.flatMap((prim) => rows(gltf, bin, prim.attributes.POSITION))
		const mid = [0, 1, 2].map((j) => (Math.min(...pts.map((q) => q[j])) + Math.max(...pts.map((q) => q[j]))) / 2 + [tx, ty, tz][j])
		hub.set(node.name, out.hubs.push(mid.map((v) => Math.round(v * 1000))) - 1)
	}
	for (const node of gltf.nodes) {
		assert.ok(!node.rotation && !node.scale && !node.matrix, `${file}: ${node.name} is turned or scaled; apply it in Blender`)
		const [tx, ty, tz] = node.translation ?? [0, 0, 0]
		if (node.name === 'beacon') out.beacon = [tx, ty, tz].map((v) => +v.toFixed(3))
		if (node.mesh === undefined) continue
		for (const prim of gltf.meshes[node.mesh].primitives) {
			const base = out.c.length
			const colour = rows(gltf, bin, prim.attributes.COLOR_0)
			const normal = rows(gltf, bin, prim.attributes.NORMAL)
			const part = partOf(node.name)
			const wheel = part === 1 || part === 2 ? hub.get(node.name.replace(/ face$/, '')) ?? 0 : 0
			rows(gltf, bin, prim.attributes.POSITION).forEach(([x, y, z], k) => {
				out.k.push(part * 16 + wheel)
				out.p.push(Math.round((x + tx) * 1000), Math.round((y + ty) * 1000), Math.round((z + tz) * 1000))
				out.n.push(...normal[k].map((v) => Math.round(v * 100)))
				const hex = '#' + colour[k].slice(0, 3).map((v) => srgb(v).toString(16).padStart(2, '0')).join('')
				if (!out.colours.includes(hex)) out.colours.push(hex)
				out.c.push(out.colours.indexOf(hex))
			})
			for (const [v] of rows(gltf, bin, prim.indices)) out.i.push(base + v)
		}
	}
	if (!out.k.some((v) => v)) {
		delete out.k
		delete out.hubs
	} else delete out.n // (A road vehicle with parts: the page works its normals out, the file is smaller by a fifth.)
	// What the page relies on.
	// A piece of a vehicle that the page moves on its own (a belt loader's boom), what is towed and the landside cars carry no beacon.
	assert.ok(out.beacon || NO_BEACON.includes(path.basename(file, '.glb')), `${file}: no beacon`)
	assert.ok(out.i.length / 3 <= MOST_TRIANGLES, `${file}: ${out.i.length / 3} triangles`)
	assert.ok(out.i.every((v) => v < out.c.length), `${file}: a triangle points past the vertices`)
	// (A model is a dozen colours at most; many more mean a texture's or a shading's came through instead of its own.)
	assert.ok(out.colours.length > 1 && out.colours.length < 16, `${file}: ${out.colours.length} colours; the vertex colours did not come through`)
	assert.ok(Math.min(...out.p.filter((_, k) => k % 3 === 1)) > -20, `${file}: part of it is under the ground`)
	return out
}

const models = {}
for (const f of readdirSync(from).filter((f) => f.endsWith('.glb')).sort()) {
	const m = (models[f.slice(0, -4)] = pack(path.join(from, f)))
	console.log(`${f}: ${m.i.length / 3} triangles, ${m.c.length} vertices, colours ${m.colours.join(' ')}, beacon ${m.beacon}`)
}
mkdirSync(path.dirname(to), { recursive: true })
writeFileSync(to, JSON.stringify(models))
console.log(`${path.relative(root, to)}: ${readFileSync(to).length} bytes`)
