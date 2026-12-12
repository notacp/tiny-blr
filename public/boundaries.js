// Standing details above both the baked and vector map. The kerbs, panels,
// rails and posts share a box mesh. The yard equipment is a second batch.
import * as THREE from './vendor/three.min.js'
import { storedVehicles } from './aircraft3d.js'
import { boundaryRuns, yardFrame, yardEquipment, yardLamps } from './shared/layout.js'

export function boundaries(airport, scene, material, grounded, neem) {
	const trees = []
	const boxes = []
	const add = (x, y, z, width, depth, height, angle, paint) => {
		boxes.push({ x, y, z, width, depth, height, angle, paint })
	}
	for (const { kind, x, y, dx, dy, len } of boundaryRuns(airport)) {
		const angle = Math.atan2(dy, dx)
		const box = (d, offset, z, w, depth, h, paint) => add(x + d * dx - dy * offset, y + d * dy + dx * offset, z, w, depth, h, angle, paint)
		const mid = len / 2
		if (kind === 'verge') {
			// A narrow planting bed, a kerb on either side and stretches of
			// clipped hedge. Leave breaks between plantings.
			box(mid, 0, 0.05, len, 4, 0.1, '#69694b')
			box(mid, 1.8, 0.8, len, 0.28, 1.3, '#666755')
			box(mid, 1.8, 1.5, len, 0.45, 0.16, '#e4dabe')
			// Vary gaps and heights deterministically along each stretch.
			for (let d = 7; d < len - 5; d += 17 + 6 * Math.sin(x + d)) {
				trees.push({ x: x + dx * d, y: y + dy * d, h: 6.4 + 1.5 * Math.cos(y + d) })
			}
			for (const side of [-1.8, 1.8]) box(mid, side, 0.18, len, 0.35, 0.36, '#d4c6a8')
			const count = Math.ceil(len / 6)
			const step = len / count
			for (let i = 0; i < count; i++) {
				const h = 1.2 + 0.22 * Math.sin(i * 7.4)
				box((i + 0.5) * step, 0, h / 2, step * (i % 6 ? 0.99 : 0.75), 2.6, h, ['#738249', '#819050', '#6c8048'][i % 3])
			}
			continue
		}
		const wall = kind === 'wall'
		const h = wall ? 2.25 : 0.42
		box(mid, 0, 0.13, len, 1.6, 0.26, '#8b816d')
		box(mid, 0, h / 2, len, 0.54, h, '#827f70')
		box(mid, 0, h + 0.08, len, 0.78, 0.16, '#e4dabe')
		for (const z of wall ? [2.75] : [1.1, 1.95, 2.75]) box(mid, 0, z, len, 0.11, 0.12, '#505650')
		const count = Math.ceil(len / 7.5)
		for (let i = 0; i <= count; i++) {
			box(len * i / count, 0, 1.47, 0.50, 0.72, 2.94, '#696d61')
		}
	}

	const yard = airport.parking?.map(yardFrame).find(Boolean)
	let equipment
	if (yard) {
		for (let i = 0; i < 61; i++) add(...yard.at(2 + i * 3, 49.5), 0.26, 3 * yard.sx, 0.74, 0.52, 0, i % 2 ? '#45494a' : '#e4b653')
		for (const p of yardLamps(airport)) {
			add(...p, 3.6, 0.3, 0.3, 7.2, 0, '#5f6669')
			add(...p, 7.2, 2.7, 0.9, 0.46, 0, '#4f5558')
			add(...p, 7.48, 2.5, 0.8, 0.1, 0, '#b3b6ae')
		}
		equipment = grounded(new THREE.InstancedMesh(storedVehicles(yardEquipment(yard)), material, 1))
		equipment.setMatrixAt(0, new THREE.Matrix4())
		equipment.userData.shade.frustumCulled = true
		scene.add(equipment)
	}
	if (!boxes.length) return
	// The scenery material multiplies vertex and instance colours. BoxGeometry
	// has no colour channel of its own, so give the panels a white base.
	const cube = new THREE.BoxGeometry()
	cube.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cube.attributes.position.count * 3).fill(1), 3))
	const mesh = new THREE.InstancedMesh(cube, material, boxes.length)
	const m = new THREE.Matrix4()
	const scale = new THREE.Vector3()
	const tint = new THREE.Color()
	boxes.forEach(({ x, y, z, width, depth, height, angle, paint }, i) => {
		mesh.setMatrixAt(i, m.makeRotationY(angle).scale(scale.set(width, height, depth)).setPosition(x, z, -y))
		mesh.setColorAt(i, tint.setStyle(paint))
	})
	scene.add(mesh)
	let planting
	if (trees.length) {
		planting = new THREE.InstancedMesh(neem, material, trees.length)
		trees.forEach(({ x, y, h }, i) => {
			planting.setMatrixAt(i, m.makeRotationY(i * 2.4).scale(scale.set(h, h, h)).setPosition(x, 0, -y))
			planting.setColorAt(i, tint.setScalar(0.92 + 0.15 * Math.sin(i * 3.9)))
		})
		scene.add(planting)
	}
	return (s) => {
		if (planting) planting.visible = s >= 0.12
		mesh.visible = s >= 0.12
		if (equipment) equipment.visible = equipment.userData.shade.visible = s >= 0.22
	}
}
