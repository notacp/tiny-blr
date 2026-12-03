// Ground textures, drawn in code: apron concrete laid in slabs, asphalt, and mown grass. Each is a small picture that
// repeats, made once at TEXTURE_PPM pixels per metre from a fixed seed, so the map comes out the same every time (the
// bake depends on it). The base map fills its ground with them as canvas patterns scaled to metres.

/** Texture resolution, in pixels per metre: the baked map's own (HANDOFF §4.1). */
const TEXTURE_PPM = 8
/** Concrete slabs on the aprons, in metres square, as BLR's (and most airports') are poured. */
const SLAB_M = 7.5
/** How many slabs across each concrete tile is, so that the repeat is not seen. */
const SLABS = 6
/** Asphalt and grass tiles, in metres square. */
const ASPHALT_M = 40
const GRASS_M = 48
/** The tile of scattered tufts and stones, in metres square (not a multiple of the others, so repeats do not line up). */
const SCATTER_M = 56
/** The width of one mown stripe on the grass, in metres. */
const MOWN_M = 12

/** A random number generator giving the same numbers for the same seed. */
function seeded(seed) {
	let a = seed >>> 0 || 1
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

const canvas = (size) => {
	const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size })
	return [c, c.getContext('2d')]
}
const rgb = ([r, g, b], k = 0, a = 1) => `rgb(${Math.round(r * (1 + k))} ${Math.round(g * (1 + k))} ${Math.round(b * (1 + k))} / ${a})`
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))

/** Fine grain over a whole tile: `n` specks per square metre, each lighter or darker by up to `k`. */
function grain(g, size, rnd, base, n, k) {
	const count = Math.round((n * size * size) / TEXTURE_PPM ** 2)
	for (let i = 0; i < count; i++) {
		g.fillStyle = rgb(base, (rnd() - 0.5) * 2 * k, 0.6)
		g.fillRect(Math.floor(rnd() * size), Math.floor(rnd() * size), 1, 1)
	}
}

/** Apron concrete: slabs each a shade apart, dark joints between them, a few stains. */
function concrete(colour, seed) {
	const base = hex(colour)
	const slab = SLAB_M * TEXTURE_PPM
	const size = slab * SLABS
	const [c, g] = canvas(size)
	const rnd = seeded(seed)
	for (let i = 0; i < SLABS; i++)
		for (let j = 0; j < SLABS; j++) {
			g.fillStyle = rgb(base, (rnd() - 0.5) * 0.06)
			g.fillRect(i * slab, j * slab, slab, slab)
		}
	grain(g, size, rnd, base, 6, 0.08)
	// Stains: oil and rubber where vehicles stand and turn.
	for (let k = 0; k < 3; k++) {
		const x = rnd() * size
		const y = rnd() * size
		const r = (0.5 + rnd() * 1.5) * TEXTURE_PPM
		const grad = g.createRadialGradient(x, y, 0, x, y, r)
		grad.addColorStop(0, 'rgb(40 36 30 / 0.09)')
		grad.addColorStop(1, 'rgb(40 36 30 / 0)')
		g.fillStyle = grad
		g.beginPath()
		g.ellipse(x, y, r * 1.6, r * (0.4 + rnd() * 0.4), rnd() * Math.PI, 0, 7)
		g.fill()
	}
	// The joints: sawn lines between the slabs.
	g.fillStyle = 'rgb(60 54 46 / 0.2)'
	for (let i = 0; i < SLABS; i++) {
		g.fillRect(i * slab, 0, 1, size)
		g.fillRect(0, i * slab, size, 1)
	}
	return c
}

/** Asphalt: dark aggregate grain and a few patched repairs a shade off. */
function asphalt(colour, seed) {
	const base = hex(colour)
	const size = ASPHALT_M * TEXTURE_PPM
	const [c, g] = canvas(size)
	const rnd = seeded(seed)
	g.fillStyle = rgb(base)
	g.fillRect(0, 0, size, size)
	for (let k = 0; k < 4; k++) {
		g.fillStyle = rgb(base, (rnd() - 0.5) * 0.12, 0.7)
		g.fillRect(rnd() * size, rnd() * size, (3 + rnd() * 9) * TEXTURE_PPM, (2 + rnd() * 6) * TEXTURE_PPM)
	}
	grain(g, size, rnd, base, 14, 0.18)
	return c
}

/** Grass: mown stripes a shade apart, mottled. */
function grass(colour, seed) {
	const base = hex(colour)
	const size = GRASS_M * TEXTURE_PPM
	const [c, g] = canvas(size)
	const rnd = seeded(seed)
	const stripe = MOWN_M * TEXTURE_PPM
	for (let x = 0; x < size; x += stripe) {
		g.fillStyle = rgb(base, (x / stripe) % 2 ? 0.035 : -0.035)
		g.fillRect(x, 0, stripe, size)
	}
	for (let k = 0; k < 60; k++) {
		const x = rnd() * size
		const y = rnd() * size
		const r = (1 + rnd() * 4) * TEXTURE_PPM
		g.fillStyle = rgb(base, (rnd() - 0.5) * 0.12, 0.18)
		g.beginPath()
		g.ellipse(x, y, r, r * 0.7, rnd() * Math.PI, 0, 7)
		g.fill()
	}
	grain(g, size, rnd, base, 4, 0.12)
	return c
}

/**
 * What lies scattered on open ground, on a clear tile: dry tufts and low scrub in `colour` (a few strokes each, some
 * with a soft shadow), and pale stones. Laid over earth and grass alike.
 */
function scatter(colour, seed) {
	const base = hex(colour)
	const size = SCATTER_M * TEXTURE_PPM
	const [c, g] = canvas(size)
	const rnd = seeded(seed)
	g.lineCap = 'round'
	// Tufts: about one to every 60 m², in loose groups.
	for (let k = 0; k < (SCATTER_M * SCATTER_M) / 60; k++) {
		const [x, y] = [rnd() * size, rnd() * size]
		for (let n = 1 + Math.floor(rnd() * 3); n > 0; n--) {
			const [tx, ty] = [x + (rnd() - 0.5) * 3 * TEXTURE_PPM, y + (rnd() - 0.5) * 3 * TEXTURE_PPM]
			const r = (0.25 + rnd() * 0.45) * TEXTURE_PPM
			g.fillStyle = 'rgb(60 50 40 / 0.12)'
			g.beginPath()
			g.ellipse(tx + r * 0.5, ty + r * 0.6, r * 1.2, r * 0.6, 0, 0, 7)
			g.fill()
			g.strokeStyle = rgb(base, (rnd() - 0.5) * 0.3, 0.75)
			g.lineWidth = Math.max(1, 0.1 * TEXTURE_PPM)
			g.beginPath()
			for (let b = 0; b < 5; b++) {
				const a = -Math.PI / 2 + (rnd() - 0.5) * 2.2
				g.moveTo(tx, ty)
				g.lineTo(tx + Math.cos(a) * r * (0.7 + rnd() * 0.6), ty + Math.sin(a) * r * (0.7 + rnd() * 0.6))
			}
			g.stroke()
		}
	}
	// Stones, fewer and paler.
	for (let k = 0; k < (SCATTER_M * SCATTER_M) / 150; k++) {
		const r = (0.1 + rnd() * 0.2) * TEXTURE_PPM
		g.fillStyle = 'rgb(232 222 200 / 0.7)'
		g.beginPath()
		g.ellipse(rnd() * size, rnd() * size, r, r * 0.7, rnd() * Math.PI, 0, 7)
		g.fill()
	}
	return c
}

const made = new Map()
/**
 * A pattern for `ctx` of ground `kind` ('concrete', 'asphalt', 'grass' or 'scatter') in `colour`, laid in metres along compass
 * bearing `grainDeg` (the slabs and mown stripes run that way). For use under a transform in ground metres.
 */
export function groundPattern(ctx, kind, colour, grainDeg = 0) {
	const key = `${kind}|${colour}`
	if (!made.has(key)) made.set(key, { concrete, asphalt, grass, scatter }[kind](colour, [...key].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)))
	const p = ctx.createPattern(made.get(key), 'repeat')
	// Ground metres are x east and y north; the tile's x runs along the grain.
	p.setTransform(new DOMMatrix().rotate(90 - grainDeg).scale(1 / TEXTURE_PPM))
	return p
}
