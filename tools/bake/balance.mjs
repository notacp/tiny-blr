// NOT USED ANY MORE (docs/SEAMS.md §3.4): compose.py takes the ground from the bake, so the blocks' joins need no
// repair, and what this pass added was part of the problem. It refuses to run; kept for the record of what was done.
// The colour pass: restyled blocks were painted one at a time, so neighbouring blocks can differ in overall tone, which
// shows as square patches when the map is seen from afar. The plain bake under them has no such steps. For each
// restyled tile this takes its mean colour less the plain tile's (its offset), smooths those offsets across the
// map (a Gaussian over tiles, BLUR_TILES), and shifts the tile so that its offset becomes the smooth one: the
// restyle's look is kept, its steps from tile to tile are not. The shift is set at each tile corner (the mean of the
// tiles that share it) and varies bilinearly between them, so neighbouring tiles meet with no step. Then the coarser
// levels are made again.
//
// usage: with the bake server running (for the coarser levels)
//   node tools/bake/balance.mjs [--dry] [--port 8899]
// --dry prints what it would do. A copy of public/tiles-styled/0 is kept in out/balance-before/ first.
// Needs ImageMagick (`magick`).
throw new Error('This pass is retired: see docs/SEAMS.md §3.4. The tiles are made by restyle.mjs and compose.py.')
import { chromium } from 'playwright'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, cp, mkdir, access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cpus } from 'node:os'
import { pyramid } from './pyramid.mjs'

const run = promisify(execFile)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const styled = path.join(root, 'public/tiles-styled')
const plain = path.join(root, 'public/tiles/0')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
/** How far (in tiles, 128 m each) the offsets are smoothed over, and the largest shift made, per channel (0-255). */
const BLUR_TILES = 3
const MAX_SHIFT = 28

const exists = (f) => access(f).then(() => true, () => false)
/** `fn` over `items`, a few at a time. */
async function each(items, fn, n = cpus().length) {
	let next = 0
	await Promise.all(Array.from({ length: n }, async () => {
		while (next < items.length) await fn(items[next++])
	}))
}
const mean = async (file) => {
	const { stdout } = await run('magick', [file, '-scale', '1x1!', '-depth', '16', 'txt:-'])
	const m = stdout.match(/\((\d+(?:\.\d+)?),(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/)
	return [+m[1], +m[2], +m[3]].map((v) => v / 257)
}

const manifest = JSON.parse(await readFile(path.join(styled, 'manifest.json'), 'utf8'))
const tiles = []
for (const name of manifest.tiles[0]) if (await exists(path.join(plain, `${name}.webp`))) tiles.push(name)
console.log(`${tiles.length} restyled tiles with a plain tile under them`)

// Each tile's offset from the plain bake.
const offset = new Map()
await each(tiles, async (name) => {
	const [a, b] = await Promise.all([mean(path.join(styled, '0', `${name}.webp`)), mean(path.join(plain, `${name}.webp`))])
	offset.set(name, a.map((v, k) => v - b[k]))
})

// Smoothed over the map: a Gaussian over the restyled tiles near each one.
const at = (i, j) => offset.get(`${i}_${j}`)
const R = Math.ceil(BLUR_TILES * 2)
const shift = new Map()
for (const name of tiles) {
	const [i, j] = name.split('_').map(Number)
	const sum = [0, 0, 0]
	let w = 0
	for (let di = -R; di <= R; di++)
		for (let dj = -R; dj <= R; dj++) {
			const o = at(i + di, j + dj)
			if (!o) continue
			const k = Math.exp(-(di * di + dj * dj) / (2 * BLUR_TILES * BLUR_TILES))
			for (let c = 0; c < 3; c++) sum[c] += o[c] * k
			w += k
		}
	shift.set(name, sum.map((s, c) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, s / w - offset.get(name)[c]))))
}
// At each tile corner, the mean shift of the restyled tiles that share it. Corner (i, j) is the south-west one of
// tile (i, j); tiles are drawn with j growing northwards.
const corner = (i, j) => {
	const near = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]].map(([a, b]) => shift.get(`${a}_${b}`)).filter(Boolean)
	return [0, 1, 2].map((c) => near.reduce((s, v) => s + v[c], 0) / near.length)
}
const sizes = [...shift.values()].map((v) => Math.hypot(...v)).sort((a, b) => a - b)
console.log(`shift (RGB distance): median ${sizes[sizes.length >> 1].toFixed(1)}, 90% ${sizes[Math.floor(sizes.length * 0.9)].toFixed(1)}, largest ${sizes.at(-1).toFixed(1)}`)
if (args.includes('--dry')) process.exit(0)

await mkdir(path.join(root, 'out'), { recursive: true })
if (!(await exists(path.join(root, 'out/balance-before')))) await cp(path.join(styled, '0'), path.join(root, 'out/balance-before'), { recursive: true })
// The shift as a picture, mid-grey (50 %) meaning none, laid over the tile by adding it and taking away the grey.
const grey = (v) => `rgb(${v.map((c) => Math.max(0, Math.min(100, 50 + (c / 255) * 100)).toFixed(3) + '%').join(',')})`
let done = 0
await each(tiles, async (name) => {
	const [i, j] = name.split('_').map(Number)
	const file = path.join(styled, '0', `${name}.webp`)
	const { stdout } = await run('magick', ['identify', '-format', '%w', file])
	const n = Number(stdout) - 1
	// Image rows grow southwards: the top-left pixel is the tile's north-west corner.
	const points = [[0, 0, corner(i, j + 1)], [n, 0, corner(i + 1, j + 1)], [0, n, corner(i, j)], [n, n, corner(i + 1, j)]]
	const sparse = points.map(([x, y, v]) => `${x},${y} ${grey(v)}`).join(' ')
	await run('magick', [file, '(', '+clone', '-sparse-color', 'Bilinear', sparse, ')', '-compose', 'Mathematics', '-define', 'compose:args=0,1,1,-0.5', '-composite', '-quality', '92', file])
	if (++done % 200 === 0) console.log(`${done} tiles`)
})

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.joinTiles, null, { timeout: 30_000 })
const levels = await pyramid(page, styled, manifest.tiles[0])
await writeFile(path.join(styled, 'manifest.json'), JSON.stringify({ ...manifest, tiles: levels, made: new Date().toISOString() }))
await browser.close()
console.log(`${done} tiles balanced`)
