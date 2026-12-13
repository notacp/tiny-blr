// Renders the mask of every baked tile: white where something stands on the ground (buildings, houses, masts, lamp
// posts; not the trees or parked cars, which come from the bake), black where the ground shows. compose.py uses it to take the ground from the bake and
// only what stands on it from the restyle (docs/SEAMS.md §3.2). Writes out/mask/{i}_{j}.png.
//
// usage: with the bake server running (as for bake.mjs)
//   node tools/bake/mask.mjs [--port 8899] [--only i_j,...]
// Tiles already on disk are kept: delete out/mask to render again (after the buildings or trees change). Uses the
// GPU where there is one (a visible window, a fraction of a second a tile); --software for a machine without.
import { chromium } from 'playwright'
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { save } from './pyramid.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'out/mask')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const software = args.includes('--software')
const exists = (f) => access(f).then(() => true, () => false)
const only = opt('only')?.split(',')
const tiles = JSON.parse(await readFile(path.join(root, 'public/tiles/manifest.json'), 'utf8')).tiles[0].filter((t) => !only || only.includes(t))

const browser = await chromium.launch({ headless: software, args: software ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [] })
// Drawn at twice the tile's size, then scaled down, as the bake is.
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 2 })
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.maskTile, null, { timeout: 30_000 })
// The trees and houses are made a moment after the page starts.
await page.waitForTimeout(1500)
let n = 0
for (const t of tiles) {
	const file = path.join(out, `${t}.png`)
	if (!(await exists(file))) await save(file, await page.evaluate(([i, j]) => window.tiny.maskTile(i, j), t.split('_').map(Number)))
	if (++n % 200 === 0 || n === tiles.length) console.log(`${n}/${tiles.length} masks`)
}
await browser.close()
