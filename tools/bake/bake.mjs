// Bakes the static map into tiles: the painted ground and the 3D buildings, cars and masts, in the map's own camera at
// 8 px/m, with no traffic. Writes public/tiles/{level}/{i}_{j}.webp and public/tiles/manifest.json, which the page
// lays over its painted map (HANDOFF §4.1, Phase 3). Level 0 is full detail; each level above halves it.
//
// usage: start a server first, then
//   AIRPORT=data/airport.json node tools/harness/serve.mjs   (the real map; serve.mjs alone uses the test fixture's)
//   node tools/bake/bake.mjs [--region minX,minY,maxX,maxY] [--port 8899] [--out dir] [--only i_j,...]
// --region is in ground metres (x east, y north); the default is the whole airfield. Tiles already on disk are kept:
// delete public/tiles to bake again. Uses software WebGL, about a few seconds a tile.
// --out writes the tiles elsewhere (the shipped set untouched); --only bakes just those level-0 tiles, with no coarser
// levels or manifest, to compare with the set on disk and stage the ones that changed.
import { chromium } from 'playwright'
import { writeFile, access } from 'node:fs/promises'
import { pyramid, save } from './pyramid.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const out = path.resolve(root, opt('out', 'public/tiles'))
const only = opt('only')?.split(',')
const TILE_PX = 1024

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
// Drawn at twice the tile's size, then scaled down: smoother edges than the page's own antialiasing gives.
const page = await browser.newPage({ viewport: { width: TILE_PX, height: TILE_PX }, deviceScaleFactor: 2 })
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.bakeTile, null, { timeout: 30_000 })
const region = opt('region')?.split(',').map(Number)
const { range, up, tileM, ppm } = await page.evaluate((region) => {
	const t = window.tiny
	return { range: t.tileRange(region ?? t.airport.box), up: t.view.up, tileM: t.TILE_M, ppm: 8 }
}, region)
// --range i0,i1,j0,j1 (tile indices) widens the baked area beyond the region, e.g. to fill out the outer blocks.
const extra = opt('range')?.split(',').map(Number)
const [i0, i1, j0, j1] = extra ? [Math.min(range[0], extra[0]), Math.max(range[1], extra[1]), Math.min(range[2], extra[2]), Math.max(range[3], extra[3])] : range
const exists = (f) => access(f).then(() => true, () => false)
// Level 0
const levels = [[]]
let n = 0
const t0 = Date.now()
const names = only ?? Array.from({ length: i1 - i0 + 1 }, (_, a) => Array.from({ length: j1 - j0 + 1 }, (_, b) => `${i0 + a}_${j0 + b}`)).flat()
const total = names.length
for (const name of names) {
	const [i, j] = name.split('_').map(Number)
	const file = path.join(out, '0', `${i}_${j}.webp`)
	if (!(await exists(file))) await save(file, await page.evaluate(([i, j]) => window.tiny.bakeTile(i, j), [i, j]))
	levels[0].push(name)
	if (++n % 10 === 0 || n === total) console.log(`level 0: ${n}/${total} tiles, ${((Date.now() - t0) / n / 1000).toFixed(1)} s each`)
}

if (only) {
	for (const p of problems) console.log(`page error: ${p}`)
	await browser.close()
	process.exit(0)
}
// Coarser levels, each tile from four of the level below.
levels.push(...(await pyramid(page, out, levels[0])).slice(1))

await writeFile(path.join(out, 'manifest.json'), JSON.stringify({ up, ppm, px: TILE_PX, tileM, tiles: levels, made: new Date().toISOString() }))
console.log(`wrote ${out}/manifest.json`)
for (const p of problems) console.log(`page error: ${p}`)
await browser.close()
