// What the Cloudflare worker serves as static files (docs/HOSTING.md §4.1), copied into worker/dist (not committed):
// the page and its code, public/models, public/ground, public/vendor, the styled tiles the page loads
// (public/tiles-styled/{0..5} and its manifest), and the plain tiles (public/tiles/{0..5}): public/tiles.js asks for
// the plain tile as well as the styled one wherever the plain set has it (to fill and blend), so they all ship. Not painted/,
// rejected/, meta/ or the .txt lists. Reports files and MB, and any file over Cloudflare's 25 MiB.
// usage: node tools/deploy/assets.mjs
import { readdirSync, statSync, mkdirSync, copyFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const pub = path.join(root, 'public')
const dist = path.join(root, 'worker/dist')
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
const rel = (f) => path.relative(pub, f).split(path.sep).join('/')
const levels = /^[0-5]\/-?\d+_-?\d+\.webp$/
const picked = []
for (const f of walk(pub)) {
	const r = rel(f)
	if (r.startsWith('tiles-styled/')) {
		const sub = r.slice('tiles-styled/'.length)
		if (sub === 'manifest.json' || levels.test(sub)) picked.push(r)
	} else if (r.startsWith('tiles/')) {
		const sub = r.slice('tiles/'.length)
		if (sub === 'manifest.json' || levels.test(sub)) picked.push(r)
	} else if (!r.endsWith('.txt')) picked.push(r)
}
rmSync(dist, { recursive: true, force: true })
let bytes = 0
const big = []
for (const r of picked) {
	const from = path.join(pub, r)
	const size = statSync(from).size
	bytes += size
	if (size > 25 * 2 ** 20) big.push(`${r} (${(size / 2 ** 20).toFixed(1)} MiB)`)
	mkdirSync(path.dirname(path.join(dist, r)), { recursive: true })
	copyFileSync(from, path.join(dist, r))
}
console.log(`worker/dist: ${picked.length} files, ${(bytes / 2 ** 20).toFixed(0)} MB${big.length ? `; over 25 MiB: ${big.join(', ')}` : ''}${picked.length > 20_000 ? '; over 20,000 files' : ''}`)
