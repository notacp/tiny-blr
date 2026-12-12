// Renders each measured aircraft's plan, side and front views as flat silhouettes at a known scale, from the same
// code the page uses (public/aircraft3d.js), for laying over the manufacturers' three-view drawings
// (tools/models/audit.py, docs/AIRFRAMES.md).
//
// Orthographic, 0.02 m a pixel unless --mpp says otherwise. Each pixel holds the label of the part seen there, nearest
// the viewer: 0 nothing, 1 fuselage, 2 fin, 3 wing, 4 tailplane, 5 nacelle or pylon, 6 wingtip device, 7 landing gear,
// 8 wing-to-body fairing. Orientation, as the drawings have it: plan seen from above with the nose to the left (so the
// right wing up); side seen from the left, nose to the left; front seen from ahead. Gear down, flaps and spoilers in,
// as parked.
//
// usage: node tools/models/silhouette.mjs [--out out/aircraft-audit/model] [--mpp 0.02] [--public DIR] [TYPE ...]
// Writes <out>/<TYPE>-<view>.png (8-bit labels) and <out>/<TYPE>.json (scale, where pixel 0,0 is, the type's numbers).
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

// The page's code reads a file with fetch and paints liveries on a canvas: give it both, without a browser.
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
	const u = String(url)
	if (u.startsWith('file:')) {
		const text = fs.readFileSync(fileURLToPath(u), 'utf8')
		return { ok: true, json: async () => JSON.parse(text), text: async () => text }
	}
	return realFetch(url)
}
const noop = new Proxy(function () {}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : noop), apply: () => noop, set: () => true })
globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h } getContext() { return noop } }

const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(name)
	if (i < 0) return fallback
	const v = args[i + 1]
	args.splice(i, 2)
	return v
}
// --public DIR: another copy of public/ (an earlier commit's, say), for a before-and-after.
const pub = path.resolve(opt('--public', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public')))
const THREE = await import(path.join(pub, 'vendor', 'three.min.js'))
const { buildAircraft } = await import(path.join(pub, 'aircraft3d.js'))
const { AIRFRAMES } = await import(path.join(pub, 'shared', 'airframes.js'))
const out = opt('--out', 'out/aircraft-audit/model')
const mpp = Number(opt('--mpp', 0.02))
const types = args.length ? args : Object.keys(AIRFRAMES)
fs.mkdirSync(out, { recursive: true })

// Paint with a colour of its own for each slot, so that a part's vertex colour says what it is.
const PAINT = { body: '#ffffff', belly: '#400000', tail: '#600000', winglet: '#600000', engine: '#800000', text: '#000000', name: '', title: '' }
const LABEL = { fuselage: 1, fin: 2, wing: 3, tailplane: 4, nacelle: 5, winglet: 6, gear: 7, fairing: 8 }
// The body's parts by vertex colour (red channel, as three.js stores it: linear, 0 to 255), from aircraft3d.js
// COLOURS and PAINT above. Others are the wing's.
const red = (h) => Math.round(new THREE.Color(h).r * 255)
const BODY = new Map([
	[red('#400000'), 'fairing'], [red('#600000'), 'winglet'], [red('#800000'), 'nacelle'],
	...['#e3e6ea', '#9aa2ad', '#2a3038', '#cfd5dc', '#c9d0d9'].map((h) => [red(h), 'nacelle']),
])

/** Projects a model-frame point (x forward, y up, z right) into a view: [across, up, towards the viewer], metres. */
const VIEWS = {
	plan: (x, y, z) => [-x, z, y],
	side: (x, y, z) => [-x, y, -z],
	front: (x, y, z) => [-z, y, x],
}

function png(w, h, data) {
	const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
	const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
	const chunk = (type, body) => {
		const len = Buffer.alloc(4)
		len.writeUInt32BE(body.length)
		const tb = Buffer.concat([Buffer.from(type), body])
		const c = Buffer.alloc(4)
		c.writeUInt32BE(crc(tb))
		return Buffer.concat([len, tb, c])
	}
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(w, 0)
	ihdr.writeUInt32BE(h, 4)
	ihdr[8] = 8 // bit depth
	ihdr[9] = 0 // greyscale
	const raw = Buffer.alloc((w + 1) * h)
	for (let r = 0; r < h; r++) data.copy(raw, r * (w + 1) + 1, r * w, r * w + w)
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** Every triangle of the parked model, in the model frame, with its label. */
function triangles(type) {
	const a = buildAircraft(type, 'A3', PAINT)
	const tris = []
	const add = (g, labelOf) => {
		if (!g) return
		const p = g.getAttribute('position')
		const c = g.getAttribute('color')
		const index = g.getIndex()
		const n = index ? index.count : p.count
		for (let i = 0; i < n; i += 3) {
			const v = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k))
			const label = labelOf(v[0], c)
			tris.push([v.map((j) => [p.getX(j), p.getY(j), p.getZ(j)]), label])
		}
	}
	add(a.fuselage, () => LABEL.fuselage)
	add(a.fin, () => LABEL.fin)
	add(a.gear, () => LABEL.gear)
	add(a.noseGear, () => LABEL.gear)
	const tailFrom = -a.shape.L / 2 + 0.27 * a.shape.L
	add(a.body, (j, c) => {
		const kind = BODY.get(Math.round(c.getX(j) * 255)) ?? 'wing'
		if (kind === 'wing' && a.body.getAttribute('position').getX(j) < tailFrom) return LABEL.tailplane
		return LABEL[kind]
	})
	return { tris, shape: a.shape }
}

/** Fills the triangles into a label image, nearest the viewer winning. */
function render(tris, project) {
	const pts = tris.map(([v, label]) => [v.map((q) => project(...q)), label])
	let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity]
	for (const [v] of pts) for (const [u, w] of v) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, w); v1 = Math.max(v1, w) }
	const pad = 0.5
	u0 -= pad; v0 -= pad; u1 += pad; v1 += pad
	const W = Math.ceil((u1 - u0) / mpp)
	const H = Math.ceil((v1 - v0) / mpp)
	const label = Buffer.alloc(W * H)
	const depth = new Float32Array(W * H).fill(-Infinity)
	for (const [[a, b, c], lab] of pts) {
		// Pixel centres: column i is at u0 + (i + 0.5) mpp, row r at v1 − (r + 0.5) mpp.
		const P = [a, b, c].map(([u, w, d]) => [(u - u0) / mpp - 0.5, (v1 - w) / mpp - 0.5, d])
		const area = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
		if (Math.abs(area) < 1e-9) continue
		const i0 = Math.max(0, Math.ceil(Math.min(P[0][0], P[1][0], P[2][0])))
		const i1 = Math.min(W - 1, Math.floor(Math.max(P[0][0], P[1][0], P[2][0])))
		const r0 = Math.max(0, Math.ceil(Math.min(P[0][1], P[1][1], P[2][1])))
		const r1 = Math.min(H - 1, Math.floor(Math.max(P[0][1], P[1][1], P[2][1])))
		for (let r = r0; r <= r1; r++)
			for (let i = i0; i <= i1; i++) {
				const w0 = ((P[1][0] - i) * (P[2][1] - r) - (P[2][0] - i) * (P[1][1] - r)) / area
				const w1 = ((P[2][0] - i) * (P[0][1] - r) - (P[0][0] - i) * (P[2][1] - r)) / area
				const w2 = 1 - w0 - w1
				if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue
				const d = w0 * P[0][2] + w1 * P[1][2] + w2 * P[2][2]
				const k = r * W + i
				if (d > depth[k]) { depth[k] = d; label[k] = lab }
			}
	}
	return { W, H, label, u0, v1 }
}

for (const type of types) {
	const { tris, shape } = triangles(type)
	const meta = { type, mpp, views: {}, shape: { S: shape.S, L: shape.L, R: shape.R, Rz: shape.Rz, zc: shape.zc, H: shape.finTop, engines: shape.engines ?? [], tip: shape.tip, noseGear: AIRFRAMES[type]?.noseGear, base: AIRFRAMES[type]?.base, track: shape.track, wheels: shape.wheels, bodyGear: shape.bodyGear, belly: shape.zc - shape.Rz } }
	for (const [view, project] of Object.entries(VIEWS)) {
		const { W, H, label, u0, v1 } = render(tris, project)
		fs.writeFileSync(path.join(out, `${type}-${view}.png`), png(W, H, label))
		// Where the middle of pixel (0, 0) is, in the view's metres (across, up).
		meta.views[view] = { width: W, height: H, u0: u0 + mpp / 2, v0: v1 - mpp / 2 }
	}
	fs.writeFileSync(path.join(out, `${type}.json`), JSON.stringify(meta, null, '\t') + '\n')
	console.log(type, Object.entries(meta.views).map(([v, m]) => `${v} ${m.width}×${m.height}`).join(', '))
}
