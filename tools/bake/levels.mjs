// Builds again the coarser tiles over some level-0 tiles of a tile set, after those were baked or composed again: each
// parent from its four children, drawn in the bake page (tiny.joinTiles), as pyramid.mjs does for a whole set. Bumps the
// manifest's `made`, which the page puts in every tile's address, so that no browser keeps the old pictures.
//
// usage: with the bake server running (as for bake.mjs)
//   node tools/bake/levels.mjs --dir public/tiles --only i_j,... [--port 8899]
// --dir is the tile set (public/tiles, or a copy of it); --only the level-0 tiles that changed.
import { chromium } from 'playwright'
import { readFile, writeFile, access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { save } from './pyramid.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const dir = path.resolve(root, opt('dir', 'public/tiles'))
const only = opt('only')?.split(',').filter(Boolean)
if (!only?.length) throw new Error('--only i_j,... : the level-0 tiles that changed')
const exists = (f) => access(f).then(() => true, () => false)
const read = async (file) => ((await exists(file)) ? `data:image/webp;base64,${(await readFile(file)).toString('base64')}` : null)
const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.joinTiles, null, { timeout: 30_000 })
let changed = only
const written = []
for (let z = 1; z < manifest.tiles.length; z++) {
	const have = new Set(manifest.tiles[z])
	changed = [...new Set(changed.map((t) => t.split('_').map((v) => Math.floor(Number(v) / 2)).join('_')))].filter((t) => have.has(t))
	for (const p of changed) {
		const [i, j] = p.split('_').map(Number)
		const kids = await Promise.all([[2 * i, 2 * j], [2 * i + 1, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j + 1]].map(([a, b]) => read(path.join(dir, String(z - 1), `${a}_${b}.webp`))))
		await save(path.join(dir, String(z), `${p}.webp`), await page.evaluate((urls) => window.tiny.joinTiles(urls), kids))
		written.push(`${z}/${p}`)
	}
}
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, made: new Date().toISOString() }))
console.log(`${dir}: ${written.length} coarser tiles made again (${written.join(' ')}); manifest's made bumped`)
await browser.close()
