// The open ground between Terminal 2 and taxiway G. The infield map groups
// several bright soil classes into one flat colour. Here we have enough open
// ground to see the changes in vegetation within those 30 m zones.
import { VERGE } from './shared/layout.js'

// Map metres, rounded out to the vegetation grid. The boundary follows the
// service roads, apron and planted verge. It affects the ground paint only.
export const FIELD = [300, -680, 1910, -20]
const outline = [...VERGE, [340, -638], [1880, -648], [1884, -90], [1750, -90],
	[1640, -163], [1625, -272], [1440, -272], [1410, -233], [1348, -216]]

// A small, repeatable field of values interpolated between random points.
// It breaks up the edges of the 10 m vegetation samples at close zoom.
function noise(width, height, step) {
	const cols = Math.ceil(width / step) + 1
	let seed = 7153
	const points = Float32Array.from({ length: cols * (Math.ceil(height / step) + 1) }, () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
		return seed / 2147483648 - 1
	})
	return (i, j) => {
		const x = i / step, y = j / step
		const k = Math.floor(y) * cols + Math.floor(x)
		const u = x % 1, v = y % 1
		return (points[k] * (1 - u) + points[k + 1] * u) * (1 - v)
			+ (points[k + cols] * (1 - u) + points[k + cols + 1] * u) * v
	}
}

// The annual median from tools/ground/green.py. Tile users already have
// the finished terrain, so only the baker and vector map need this source.
export async function loadField() {
	const img = new Image()
	img.src = '/ground/green.png'
	const meta = await fetch('/ground/green.json').then((r) => r.json())
	await img.decode()
	const [x, y, east, north] = FIELD
	const width = east - x, height = north - y
	const [west, , , top] = meta.extent
	const step = meta.mPerPx
	const canvas = Object.assign(document.createElement('canvas'), { width, height })
	const g = canvas.getContext('2d')
	g.imageSmoothingQuality = 'high'
	g.drawImage(img, (x - west) / step, (top - north) / step, width / step, height / step, 0, 0, width, height)
	const pixels = g.getImageData(0, 0, width, height)
	const p = pixels.data
	// A fixed grain in ground metres, independent of the tile or camera.
	// Keep dry soil warm, moving through straw to the project's grass colour
	// around the same 0.30 threshold used by tools/ground/plots.py.
	const broad = noise(width, height, 23), fine = noise(width, height, 4)
	const clamp = (v) => Math.max(0, Math.min(1, v))
	for (let j = 0; j < height; j++) {
		for (let i = 0; i < width; i++) {
			const k = 4 * (j * width + i)
			const a = broad(i, j), b = fine(i, j)
			const ndvi = p[k] / 255 + 0.018 * a + 0.009 * b
			const straw = clamp((ndvi - 0.09) / 0.13)
			const grass = clamp((ndvi - 0.26) / 0.085)
			const red = clamp((0.085 - ndvi) / 0.065)
			const grain = 5 * a + 3 * b + (Math.floor((j + i * 0.01) / 12) % 2 ? 3 : -3)
			p[k] = 224 - 36 * straw - 42 * grass - 13 * red + grain
			p[k + 1] = 202 - 20 * straw + 3 * grass - 26 * red + grain
			p[k + 2] = 159 - 39 * straw + 8 * grass - 20 * red + grain
			p[k + 3] = 226
		}
	}
	g.putImageData(pixels, 0, 0)
	// Blend back to the regular map at the edges. A narrow grass margin
	// follows the road and planting, with no new paths through the field.
	g.setTransform(1, 0, 0, -1, -x, north)
	g.beginPath()
	for (const point of outline) g.lineTo(...point)
	g.closePath()
	g.lineJoin = 'round'
	g.filter = 'blur(5px)'
	g.strokeStyle = 'rgba(147, 163, 93, 0.65)'
	g.lineWidth = 28
	g.stroke()
	g.globalCompositeOperation = 'destination-in'
	g.fill()
	// The designed landscape stops at the terminal road. Draw before the
	// pavement so the drive and its turning loop stay unobstructed.
	g.globalCompositeOperation = 'source-over'
	g.filter = 'none'
	g.beginPath()
	for (const point of [...VERGE.slice(0, 8), [852, -206], [918, -206], [969, -186],
		[991, -68], [1148, -53], [1305, -56], [1336, -90], [1336, -195]]) g.lineTo(...point)
	g.closePath()
	g.clip()
	g.fillStyle = '#aabe85'
	g.fill()
	g.fillStyle = '#a2b77b'
	for (let u = 840; u < 1360; u += 24) g.fillRect(u, -250, 12, 215)
	g.beginPath()
	for (const point of VERGE) g.lineTo(...point)
	g.strokeStyle = '#90a86a'
	g.lineWidth = 18
	g.stroke()
	return canvas
}
