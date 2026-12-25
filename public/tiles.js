// The baked map tiles (tools/bake), drawn as textured rectangles in a WebGL canvas of their own under the 3D layer.
//
// A tile (i, j) at level z covers tileM[0] × 2^z metres across the view and tileM[1] × 2^z up it, so in the view's own
// axes (metres across, metres up) the tiles are a plain grid, and the camera is a rectangle over it. Panning and
// zooming only move that rectangle: nothing is painted again, and the pictures are decoded off the main thread.
import * as THREE from './vendor/three.min.js'
import { TILT } from './view.js'

/** How far into a restyled tile it fades into the plain one beside unrestyled neighbours, as a share of the tile. */
const FEATHER = 0.4
/** Tiles are asked for this far beyond the window on every side, as a share of it, so that a drag finds them there. */
const PAD = 0.3
/** At most this many new pictures are handed to the GPU in one frame (each upload takes a millisecond or so). */
const UPLOADS_PER_FRAME = 2
/** At most this many pictures are fetched at once: the browser would queue more, and a queued one cannot be reordered. */
const FETCHES = 6
/** How long after a tile fails to load a still view asks for it again (ms). */
const RETRY_MS = 10_000
/**
 * Decoded tiles kept on the GPU, in MB, for a window of CAP_FOR_PX device pixels (1728 × 1117 at 2×), and less for a
 * smaller one, but never under CAP_MIN_MB. Beyond it the tiles longest out of view are let go.
 */
const CAP_MB = 400
const CAP_FOR_PX = 1728 * 1117 * 4
const CAP_MIN_MB = 128
/** The night's tint over the tiles, as basemap.js lays it over the painted map: this colour at 0.72 × night. */
const NIGHT = [10 / 255, 17 / 255, 40 / 255]

const VERTEX = `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
// uOpen: 1 for each side (left, right, top, bottom) on which the tile fades out over FEATHER of its width.
const FRAGMENT = `
uniform sampler2D uMap;
uniform vec4 uOpen;
uniform float uNight;
varying vec2 vUv;
void main() {
	vec4 c = texture2D(uMap, vec2(vUv.x, 1.0 - vUv.y));
	float a = 1.0;
	a *= mix(1.0, clamp(vUv.x / ${FEATHER}, 0.0, 1.0), uOpen.x);
	a *= mix(1.0, clamp((1.0 - vUv.x) / ${FEATHER}, 0.0, 1.0), uOpen.y);
	a *= mix(1.0, clamp((1.0 - vUv.y) / ${FEATHER}, 0.0, 1.0), uOpen.z);
	a *= mix(1.0, clamp(vUv.y / ${FEATHER}, 0.0, 1.0), uOpen.w);
	gl_FragColor = vec4(mix(c.rgb, vec3(${NIGHT.join(', ')}), uNight), c.a * a);
}`

/**
 * Sets up the tile layer on `canvas`. `sets` are the tile sets, the preferred first and the fullest (the plain bake)
 * last: [{ dir, m: its manifest, have: Set of 'z/i_j' }]. Returns { draw, load, stats }, or undefined without WebGL.
 */
export function createTiles(canvas, sets) {
	let renderer
	try {
		renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false })
	} catch {
		return undefined
	}
	renderer.setClearColor(0x000000, 0)
	const m = sets.at(-1).m
	const plain = sets.at(-1)
	const top = m.tiles.length - 1
	const scene = new THREE.Scene()
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2)
	camera.position.z = 1
	// A unit square with its corner at the origin: a tile's mesh is this, moved and scaled.
	const square = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)
	const night = { value: 0 }
	/**
	 * 'dir/z/i_j' -> { ready: a promise settled when it can be drawn (or was given up), mesh: once its picture is on
	 * the GPU, ctl: while it is being fetched, wanted: the frame it was last asked for in (Infinity: until it has
	 * loaded, whatever the view), d: how far from the middle of the view (m), seen: the frame it was last drawn in }
	 */
	const tiles = new Map()
	let frame = 0
	let fetching = 0
	const mb = (m.px * m.px * 4) / 2 ** 20
	/** Pictures decoded and waiting for their turn to go to the GPU. */
	const arrived = []
	let dirty = true
	/** The wait before tiles that failed are asked for again, while there is one. */
	let retry
	let last = ''
	let size = ''

	const setFor = (key) => sets.find((s) => s.have.has(key))
	/**
	 * The sides (left, right, top, bottom; 1 or 0) on which tile (i, j) of level z of `set` fades into the plain one
	 * under it: a restyled tile beside plain ones does, so that the edge of what has been restyled is not a hard line.
	 */
	const openSides = (set, z, i, j) => (set !== plain && plain.have.has(`${z}/${i}_${j}`) ? [[-1, 0], [1, 0], [0, 1], [0, -1]].map(([a, b]) => +!set.have.has(`${z}/${i + a}_${j + b}`)) : [0, 0, 0, 0])

	/**
	 * Asks for a tile's picture, `d` metres from the middle of the view (`d` undefined: wanted whatever the view).
	 * Its `ready` settles when it can be drawn, or when it has left the view first.
	 */
	function load(set, z, i, j, d) {
		const id = `${set.dir}/${z}/${i}_${j}`
		let t = tiles.get(id)
		if (!t) {
			t = { id, set, z, i, j, wanted: 0 }
			t.ready = new Promise((done) => (t.done = done))
			tiles.set(id, t)
		}
		t.d = d ?? 0
		t.wanted = d === undefined ? Infinity : Math.max(t.wanted, frame)
		return t
	}

	/** Fetches the wanted tiles, those nearest the middle of the view first, and gives up those that have left it. */
	function pump() {
		for (const t of tiles.values()) {
			if (t.mesh || t.arrived || t.wanted >= frame) continue
			t.ctl?.abort()
			if (!t.ctl) drop(t)
		}
		while (fetching < FETCHES) {
			let next
			for (const t of tiles.values()) if (!t.mesh && !t.ctl && !t.arrived && (!next || t.d < next.d)) next = t
			if (!next) return
			const t = next
			t.ctl = new AbortController()
			fetching++
			fetch(`/${t.id}.webp?v=${encodeURIComponent(t.set.m.made ?? '')}`, { signal: t.ctl.signal })
				.then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
				.then((b) => createImageBitmap(b))
				.then((bitmap) => {
					t.arrived = true
					arrived.push({ t, bitmap })
				})
				// Given up or failed: forgotten, so that it is asked for afresh if the view wants it again.
				.catch((e) => {
					drop(t)
					// (Failed, in a view that may not move again: looked at afresh a little later. One wait for all that fail:
					// a wait each would have them asked for without pause while the tiles cannot be had.)
					if (e.name !== 'AbortError') retry ??= setTimeout(() => {
						retry = undefined
						dirty = true
					}, RETRY_MS)
				})
				.finally(() => {
					fetching--
					t.ctl = undefined
					pump()
				})
		}
	}

	/** Forgets a tile: its picture leaves the GPU. */
	function drop(t) {
		if (t.mesh) {
			t.mesh.material.uniforms.uMap.value.dispose()
			t.mesh.material.dispose()
			scene.remove(t.mesh)
		}
		tiles.delete(t.id)
		t.done()
	}

	/** The most MB of decoded tiles kept for a window `W` × `H` CSS px at `dpr`. */
	const capFor = (W, H, dpr) => Math.max(CAP_MIN_MB, Math.min(CAP_MB, (CAP_MB * W * H * dpr * dpr) / CAP_FOR_PX))

	/** Lets go of the tiles longest out of view (never the coarsest level) until those kept are within the cap. */
	function trim(W, H, dpr) {
		const cap = capFor(W, H, dpr)
		const held = [...tiles.values()].filter((t) => t.mesh)
		let over = held.length * mb - cap
		if (over <= 0) return
		for (const t of held.filter((t) => t.z < top && t.seen < frame).sort((a, b) => a.seen - b.seen)) {
			if (over <= 0) break
			drop(t)
			over -= mb
		}
	}

	/** Puts a decoded picture on the GPU and makes the tile's mesh. */
	function upload({ t, bitmap }) {
		const { set, z, i, j } = t
		const map = new THREE.Texture(bitmap)
		map.generateMipmaps = false
		map.minFilter = map.magFilter = THREE.LinearFilter
		map.needsUpdate = true
		const open = openSides(set, z, i, j)
		t.faded = open.some(Boolean)
		const mesh = new THREE.Mesh(square, new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { uMap: { value: map }, uOpen: { value: new THREE.Vector4(...open) }, uNight: night }, transparent: t.faded, depthTest: false, depthWrite: false }))
		const [mx, my] = [m.tileM[0] * 2 ** z, m.tileM[1] * 2 ** z]
		mesh.position.set(i * mx, j * my, 0)
		mesh.scale.set(mx, my, 1)
		// Coarser levels under finer ones; at one level, the plain tile under the restyled one.
		mesh.renderOrder = (top - z) * 2 + (set === plain ? 0 : 1)
		mesh.visible = false
		mesh.frustumCulled = false
		scene.add(mesh)
		renderer.initTexture(map)
		bitmap.close()
		t.mesh = mesh
		t.seen = frame
		t.arrived = false
		dirty = true
		t.done()
	}

	/**
	 * Shows the tile (i, j) of level z from `from` (the tile sets to look in), or while it loads the nearest coarser
	 * tile over the same ground that has. Says whether anything was shown.
	 */
	function show(z, i, j, from, d, ask = true) {
		const key = `${z}/${i}_${j}`
		const set = from.find((s) => s.have.has(key))
		const t = set && (ask ? load(set, z, i, j, d) : tiles.get(`${set.dir}/${key}`))
		if (t?.mesh) {
			if (t.faded) show(z, i, j, [plain], d)
			t.mesh.visible = true
			t.seen = frame
			return true
		}
		return z < top && show(z + 1, Math.floor(i / 2), Math.floor(j / 2), from, d, false)
	}

	// The coarsest level is small and always kept: whatever else is still loading, there is something to show.
	m.tiles[top].forEach((name) => {
		const [i, j] = name.split('_').map(Number)
		load(setFor(`${top}/${name}`), top, i, j)
	})
	pump()

	return {
		/**
		 * Draws the tiles that `view` shows (when anything changed since the last time), in a window `W` × `H` CSS px at
		 * `dpr`, `night` 0 to 1. Returns whether the tile sets cover the view and its margin: then the painted map is
		 * not needed under them.
		 */
		draw(view, W, H, dpr, nightNow) {
			if (size !== `${W} ${H} ${dpr}`) {
				size = `${W} ${H} ${dpr}`
				renderer.setPixelRatio(dpr)
				renderer.setSize(W, H, false)
				dirty = true
			}
			for (let n = 0; n < UPLOADS_PER_FRAME && arrived.length; n++) upload(arrived.shift())
			// The coarsest level that is still as sharp as the screen.
			let z = 0
			while (z < top && m.ppm / 2 ** (z + 1) >= view.scale * dpr) z++
			const [mx, my] = [m.tileM[0] * 2 ** z, m.tileM[1] * 2 ** z]
			const hw = W / 2 / view.scale
			const hh = H / 2 / (view.scale * TILT)
			const range = [Math.floor((view.cx - hw * (1 + 2 * PAD)) / mx), Math.floor((view.cx + hw * (1 + 2 * PAD)) / mx), Math.floor((view.cy - hh * (1 + 2 * PAD)) / my), Math.floor((view.cy + hh * (1 + 2 * PAD)) / my)]
			let covered = true
			for (let i = range[0]; i <= range[1] && covered; i++) for (let j = range[2]; j <= range[3] && covered; j++) covered = !!setFor(`${z}/${i}_${j}`)
			const tint = nightNow > 0.05 ? 0.72 * nightNow : 0
			const key = `${view.cx} ${view.cy} ${view.scale} ${tint}`
			if (key === last && !dirty) return covered
			last = key
			dirty = false
			for (const t of tiles.values()) if (t.mesh) t.mesh.visible = false
			frame++
			for (let i = range[0]; i <= range[1]; i++) for (let j = range[2]; j <= range[3]; j++) show(z, i, j, sets, Math.hypot((i + 0.5) * mx - view.cx, (j + 0.5) * my - view.cy))
			pump()
			trim(W, H, dpr)
			night.value = tint
			camera.left = view.cx - hw
			camera.right = view.cx + hw
			camera.bottom = view.cy - hh
			camera.top = view.cy + hh
			camera.updateProjectionMatrix()
			renderer.render(scene, camera)
			return covered
		},

		/** Whether the tiles show the ground at map metres x east, y north (at their finest level). */
		has(x, y) {
			const k = (m.up * Math.PI) / 180
			return !!setFor(`0/${Math.floor((x * Math.cos(k) - y * Math.sin(k)) / m.tileM[0])}_${Math.floor((x * Math.sin(k) + y * Math.cos(k)) / m.tileM[1])}`)
		},

		/**
		 * Asks for the tile 'z/i_j' of the best set that has it, and the plain one under it where that shows through (a
		 * tile that does not fade covers it whole). Resolves when they can be drawn.
		 */
		load(key) {
			const [z, i, j] = key.split(/[/_]/).map(Number)
			const best = setFor(key)
			const from = !best ? [] : openSides(best, z, i, j).some(Boolean) ? [best, plain] : [best]
			const all = Promise.all(from.map((set) => load(set, z, i, j).ready))
			pump()
			return all
		},

		/** Whether the tiles held and on their way fill what is kept: one more asked for ahead of need would push one out. */
		full: (W, H, dpr) => tiles.size * mb >= capFor(W, H, dpr),

		/** For the console and tools/harness/perf.mjs: tiles on the GPU, their decoded size in MB, and those still loading. */
		stats: () => {
			const on = [...tiles.values()].filter((t) => t.mesh).length
			return { tiles: on, mb: Math.round(on * mb), loading: tiles.size - on }
		},
	}
}
