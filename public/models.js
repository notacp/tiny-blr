// Draws the aircraft, tugs and jet bridges as 3D models, in a WebGL layer over the map and in the map's own view.
//
// The map is seen from 45° above in parallel projection (view.js): a point's height and its distance up the view
// both move it up the screen by the same amount. An orthographic camera tilted 45° down makes exactly that picture,
// so the models line up with the painted map to the pixel, and the depth buffer can hide them behind the buildings.
//
// Each model is drawn in three passes, as a toy on a table would look: a shadow cast on the ground away from the sun,
// a dark outline (the model drawn again inside out and a little swollen), and the model itself, lit in three flat
// tones. The buildings go into the depth buffer only, first, so that whatever stands behind one is hidden by it.
import * as THREE from './vendor/three.min.js'
import { buildAircraft, buildTug, buildBridges, buildBuildings, buildMasts, buildService, carsFor, carShape, propeller, shapeOf } from './aircraft3d.js'

const TILT = Math.SQRT1_2
const D = Math.PI / 180
/** The outline's width in CSS pixels. */
const OUTLINE_PX = 1.1

const OUTLINE_VERTEX = `
uniform float uWidth;
void main() {
	vec3 p = position + normalize(normal) * uWidth;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
const OUTLINE_FRAGMENT = `
uniform vec3 uColour;
void main() { gl_FragColor = vec4(uColour, 1.0); }`

/** A soft round glow, for lamps and their pools of light. */
function glowTexture() {
	const cv = document.createElement('canvas')
	cv.width = cv.height = 64
	const g = cv.getContext('2d')
	const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
	r.addColorStop(0, 'rgba(255,255,255,1)')
	r.addColorStop(0.25, 'rgba(255,255,255,0.75)')
	r.addColorStop(1, 'rgba(255,255,255,0)')
	g.fillStyle = r
	g.fillRect(0, 0, 64, 64)
	const t = new THREE.CanvasTexture(cv)
	t.colorSpace = THREE.SRGBColorSpace
	return t
}

const LAMPS = {
	navL: { colour: '#ff4a3d', size: 1.6 },
	navR: { colour: '#58f08a', size: 1.6 },
	tail: { colour: '#fff7e0', size: 1.3 },
	beacon: { colour: '#ff3b30', size: 2.2 },
	beaconLow: { colour: '#ff3b30', size: 1.8 },
	strobeL: { colour: '#ffffff', size: 3.2 },
	strobeR: { colour: '#ffffff', size: 3.2 },
	landing: { colour: '#fff4d6', size: 3.4 },
	taxi: { colour: '#fff4d6', size: 2.4 },
}

/**
 * Sets up the layer on `canvas`. Returns { update(items, env), resize(W, H, dpr) }, or undefined where WebGL is not
 * to be had (the page then draws its flat aircraft instead).
 */
export function createModels(canvas, airport) {
	let renderer
	try {
		renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false })
	} catch (e) {
		console.warn('No WebGL: drawing flat aircraft.', e)
		return undefined
	}
	renderer.setClearColor(0x000000, 0)
	renderer.sortObjects = true
	const scene = new THREE.Scene()
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 40_000)
	const sun = new THREE.DirectionalLight(0xffffff, 2.2)
	scene.add(sun, sun.target)
	const ambient = new THREE.AmbientLight(0xffffff, 1.1)
	scene.add(ambient)

	// Three flat tones: shade, half-light and full light.
	const tones = new THREE.DataTexture(new Uint8Array([105, 172, 255]), 3, 1, THREE.RedFormat)
	tones.minFilter = tones.magFilter = THREE.NearestFilter
	tones.needsUpdate = true
	const painted = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: tones })
	const liveries = new Map()
	const liveryMaterial = (tex) => {
		if (!liveries.has(tex)) liveries.set(tex, new THREE.MeshToonMaterial({ map: tex, gradientMap: tones }))
		return liveries.get(tex)
	}
	const outline = new THREE.ShaderMaterial({ vertexShader: OUTLINE_VERTEX, fragmentShader: OUTLINE_FRAGMENT, side: THREE.BackSide, uniforms: { uWidth: { value: 0.05 }, uColour: { value: new THREE.Color('#1c2432') } } })
	const shadowMaterial = () =>
		new THREE.MeshBasicMaterial({ color: '#0e1624', transparent: true, opacity: 0.25, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp })
	const glow = glowTexture()
	const lampMaterials = Object.fromEntries(Object.entries(LAMPS).map(([k, l]) => [k, new THREE.SpriteMaterial({ map: glow, color: l.colour, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })]))
	const poolMaterial = new THREE.MeshBasicMaterial({ map: glow, color: '#fff1cc', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 })
	const poolGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
	const discMaterial = new THREE.MeshBasicMaterial({ color: '#4a5562', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })

	/** A mesh with its outline, the outline as wide in pixels whatever the zoom. */
	const outlined = (geometry, material, owner) => {
		const mesh = new THREE.Mesh(geometry, material)
		const edge = new THREE.Mesh(geometry, outline)
		edge.onBeforeRender = () => {
			outline.uniforms.uWidth.value = owner.edge
			outline.uniformsNeedUpdate = true
		}
		return [mesh, edge]
	}

	// What stays put: the buildings with their roof furniture, crisp lines along their edges, the jet bridges, the
	// floodlight masts and the cars in the car parks.
	const fixed = { edge: 0.1 }
	const buildingGeometry = buildBuildings(airport.buildings)
	const buildings = new THREE.Mesh(buildingGeometry, painted)
	const edges = new THREE.LineSegments(new THREE.EdgesGeometry(buildingGeometry, 35), new THREE.LineBasicMaterial({ color: '#46505e', transparent: true, opacity: 0.55 }))
	scene.add(buildings, edges)
	const bridges = new THREE.Group()
	bridges.add(...outlined(buildBridges(airport.jetBridges ?? []), painted, fixed))
	scene.add(bridges)
	const masts = buildMasts(airport.aprons ?? [])
	const mastMesh = new THREE.Mesh(masts.geometry, painted)
	scene.add(mastMesh)
	const lampHeads = new THREE.Points(
		new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(masts.heads.flatMap(([x, y, z]) => [x, z, -y]), 3)),
		new THREE.PointsMaterial({ map: glow, color: '#ffe6b0', size: 16, sizeAttenuation: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
	)
	scene.add(lampHeads)
	const parked = carsFor(airport.parking ?? [])
	const cars = new THREE.InstancedMesh(carShape(), painted, Math.max(1, parked.length))
	cars.count = parked.length
	{
		const m = new THREE.Matrix4()
		const q = new THREE.Quaternion()
		const c = new THREE.Color()
		parked.forEach((car, i) => {
			q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), car.angle)
			m.compose(new THREE.Vector3(car.x, 0, -car.y), q, new THREE.Vector3(1, 1, 1))
			cars.setMatrixAt(i, m)
			cars.setColorAt(i, c.setStyle(car.colour))
		})
		cars.instanceMatrix.needsUpdate = true
		if (cars.instanceColor) cars.instanceColor.needsUpdate = true
	}
	scene.add(cars)
	const services = new Map()
	/** The ground vehicles round a parked aircraft of a kind, one of a few layouts. */
	const serviceFor = (kind, key, seed) => {
		const k = `${key}|${seed}`
		if (!services.has(k)) services.set(k, buildService(kind.shape, seed * 977 + 31) ?? null)
		return services.get(k)
	}

	const tugGeometry = buildTug()
	const kinds = new Map()
	/** The model of a type in a livery, built once and shared. */
	const kindOf = (type, cat, paint) => {
		const key = `${type}|${cat}|${paint.name}|${paint.tail}|${paint.body}`
		if (!kinds.has(key)) kinds.set(key, buildAircraft(type, cat, paint))
		return kinds.get(key)
	}

	const shown = new Map()
	function make(it) {
		const kind = kindOf(it.type, it.cat, it.paint)
		const s = kind.shape
		const o = { kind, s, edge: 0.05, shadows: [], lamps: [] }
		o.root = new THREE.Group()
		o.tilt = new THREE.Group()
		o.tilt.rotation.order = 'ZXY'
		o.tilt.position.set(s.mainX - s.noseX, 0, 0)
		o.model = new THREE.Group()
		o.model.position.set(-s.mainX, 0, 0)
		o.root.add(o.tilt)
		o.tilt.add(o.model)
		const [fus, fusEdge] = outlined(kind.fuselage, liveryMaterial(kind.livery), o)
		const [body, bodyEdge] = outlined(kind.body, painted, o)
		o.gear = new THREE.Group()
		o.gear.add(...outlined(kind.gear, painted, o))
		o.model.add(fus, fusEdge, body, bodyEdge, o.gear)
		o.casters = [fus, body, ...o.gear.children.filter((m) => m.material !== outline)]
		o.props = kind.props.map((p) => {
			const { blades, disc } = propeller(p.r)
			const hub = new THREE.Group()
			hub.position.set(p.x, p.z, -p.y)
			const b = new THREE.Mesh(blades, painted)
			const d = new THREE.Mesh(disc, discMaterial)
			hub.add(b, d)
			o.model.add(hub)
			return { blades: b, disc: d }
		})
		for (const l of kind.lights) {
			const sprite = new THREE.Sprite(lampMaterials[l.kind])
			sprite.position.set(l.at[0], l.at[2], -l.at[1])
			sprite.renderOrder = 5
			o.model.add(sprite)
			o.lamps.push({ ...l, sprite })
		}
		o.pools = ['landing', 'taxi'].map((kind) => {
			const m = new THREE.Mesh(poolGeometry, poolMaterial)
			m.userData.kind = kind
			o.root.add(m)
			return m
		})
		let hash = 0
		for (const ch of String(it.id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
		const crew = serviceFor(kind, `${it.type}|${it.cat}`, hash % 5)
		o.crew = new THREE.Group()
		if (crew) o.crew.add(...outlined(crew, painted, o))
		o.root.add(o.crew)
		const tug = new THREE.Group()
		tug.add(...outlined(tugGeometry, painted, o))
		tug.position.set(2.6, 0, 0)
		o.root.add(tug)
		o.tug = tug
		o.shadow = shadowMaterial()
		for (const src of o.casters) {
			const m = new THREE.Mesh(src.geometry, o.shadow)
			m.matrixAutoUpdate = false
			m.matrixWorldAutoUpdate = false
			m.renderOrder = 1
			scene.add(m)
			o.shadows.push({ m, src })
		}
		const tm = new THREE.Mesh(tugGeometry, o.shadow)
		tm.matrixAutoUpdate = tm.matrixWorldAutoUpdate = false
		scene.add(tm)
		o.shadows.push({ m: tm, src: tug.children[0], tug: true })
		scene.add(o.root)
		return o
	}
	function drop(o) {
		scene.remove(o.root)
		for (const { m } of o.shadows) scene.remove(m)
		o.shadow.dispose()
	}

	const S = new THREE.Matrix4()
	let W = 1
	let H = 1

	return {
		resize(w, h, dpr) {
			W = w
			H = h
			renderer.setPixelRatio(dpr)
			renderer.setSize(w, h, false)
		},

		/**
		 * Draws `items` ({ id, x, y, z, hdg, pitch, roll, gear, type, cat, paint, lit, running, towed, blink }) as the
		 * view `view` shows them. `env` is { view, night: 0..1, sun: { el, az }, shadow: { k } }.
		 */
		update(items, { view, night, sun: sunAt, shadow }) {
			const s = view.scale
			// The camera
			const r = new THREE.Vector3(view.r[0], 0, -view.r[1])
			const u = new THREE.Vector3(view.u[0], 0, -view.u[1])
			const target = r.clone().multiplyScalar(view.cx).add(u.clone().multiplyScalar(view.cy))
			const up = u.clone().add(new THREE.Vector3(0, 1, 0)).multiplyScalar(TILT)
			const forward = u.clone().sub(new THREE.Vector3(0, 1, 0)).multiplyScalar(TILT)
			camera.left = -W / 2 / s
			camera.right = W / 2 / s
			camera.top = H / 2 / s
			camera.bottom = -H / 2 / s
			camera.position.copy(target).addScaledVector(forward, -20_000)
			camera.up.copy(up)
			camera.lookAt(target)
			camera.updateProjectionMatrix()

			// The light: the sun by day; by night a dim blue sky and the apron floodlights.
			const el = Math.max(sunAt.el, 8) * D
			const toSun = new THREE.Vector3(Math.sin(sunAt.az * D) * Math.cos(el), Math.sin(el), -Math.cos(sunAt.az * D) * Math.cos(el))
			sun.position.copy(toSun)
			// (three.js divides by π: these give about 0.95 in full light, 0.8 in half light and 0.7 in shade.)
			sun.intensity = 1.45 * (1 - night) + 0.35 * night
			sun.color.set(night > 0.5 ? '#9fb3d9' : '#fff6e8')
			ambient.intensity = 1.6 * (1 - night) + 0.75 * night
			ambient.color.set(night > 0.5 ? '#7d8fb8' : '#ffffff')
			// The shadow falls along the sun's rays onto the ground; at night, faintly straight down.
			const l = shadow.k > 0.05 ? toSun : new THREE.Vector3(0, 1, 0)
			S.set(1, -l.x / l.y, 0, 0, 0, 0, 0, 0.03, 0, -l.z / l.y, 1, 0, 0, 0, 0, 1)
			const shade = shadow.k > 0.05 ? 0.12 + 0.2 * shadow.k : 0.12

			bridges.visible = s > 0.12
			fixed.edge = OUTLINE_PX / s
			edges.visible = s > 0.2
			mastMesh.visible = s > 0.25
			lampHeads.visible = night > 0.3
			lampHeads.material.size = Math.max(6, Math.min(26, 30 * s))
			cars.visible = s > 0.3

			const seen = new Set()
			for (const it of items) {
				let o = shown.get(it.id)
				if (o && o.key !== `${it.type}|${it.cat}|${it.paint.name}`) {
					drop(o)
					o = undefined
				}
				if (!o) {
					o = make(it)
					o.key = `${it.type}|${it.cat}|${it.paint.name}`
					shown.set(it.id, o)
				}
				seen.add(it.id)
				const sh = o.s
				// From far out an aircraft would be a couple of pixels long: it is never drawn shorter than this.
				const k = Math.max(1, 15 / (sh.L * s))
				o.edge = OUTLINE_PX / (s * k)
				o.root.position.set(it.x, it.z, -it.y)
				o.root.rotation.y = (90 - it.hdg) * D
				o.root.scale.setScalar(k)
				o.tilt.rotation.z = (it.pitch ?? 0) * D
				o.tilt.rotation.x = (it.roll ?? 0) * D
				// Wheels fold up into the body.
				const g = it.gear ?? 1
				o.gear.visible = g > 0.04
				o.gear.scale.y = Math.max(0.05, g)
				o.gear.position.y = (1 - g) * sh.zc * 0.55
				for (const p of o.props) {
					p.disc.visible = it.running
					p.blades.visible = !it.running
				}
				o.tug.visible = !!it.towed && s > 0.25
				o.crew.visible = !!it.serviced && s > 0.45 && !it.ghost
				// Lamps
				const lit = it.lit ?? {}
				const t = it.blink ?? 0
				const beat = t % 1.1 < 0.14
				const tick = t % 1.2
				const strobe = tick < 0.05 || (tick > 0.12 && tick < 0.17)
				for (const lamp of o.lamps) {
					const kind = lamp.kind
					const on =
						kind.startsWith('nav') || kind === 'tail' ? lit.nav && night > 0.2
						: kind.startsWith('beacon') ? lit.beacon && beat
						: kind.startsWith('strobe') ? lit.strobe && strobe
						: kind === 'landing' ? lit.landing && (night > 0.3 || it.z < 600)
						: kind === 'taxi' ? (lit.taxi || lit.landing) && night > 0.3
						: false
					lamp.sprite.visible = !!on && !it.ghost
					if (on) {
						const size = Math.max(LAMPS[kind].size * (night > 0.3 ? 1 : 0.6), (night > 0.3 ? 7 : 4) / s) / k
						lamp.sprite.scale.set(size, size, 1)
					}
				}
				for (const pool of o.pools) {
					const on = night > 0.3 && it.z < 120 && (pool.userData.kind === 'landing' ? lit.landing : lit.taxi)
					pool.visible = !!on
					if (on) {
						const big = pool.userData.kind === 'landing'
						pool.scale.set(big ? 70 : 34, 1, big ? 40 : 20)
						pool.position.set(big ? 70 : 30, -it.z / k + 0.1, 0)
					}
				}
				o.shadow.opacity = shade * Math.max(0, 1 - it.z / 900) * (it.ghost ? 0.5 : 1)
			}
			for (const [id, o] of shown) if (!seen.has(id)) {
				drop(o)
				shown.delete(id)
			}

			scene.updateMatrixWorld()
			for (const o of shown.values())
				for (const { m, src, tug } of o.shadows) {
					m.visible = o.shadow.opacity > 0.01 && src.visible !== false && (!tug || o.tug.visible) && (src.parent?.visible ?? true)
					m.matrixWorld.multiplyMatrices(S, src.matrixWorld)
				}
			renderer.render(scene, camera)
		},

		/** How many models are built, for looking at from the console. */
		stats: () => ({ kinds: kinds.size, shown: shown.size, calls: renderer.info.render.calls }),
	}
}

export { shapeOf }
