// Restyles the baked tiles as a painted illustration with an image model on fal.ai (HANDOFF §5 Phase 3, §9.1). Tiles
// go four at a time (a 2×2 block, one picture twice a tile across). The paintings are kept as they come in
// public/tiles-styled/painted/; the tiles the page shows are then made from them and the bake by compose.py, which
// takes only what stands on the ground from the painting, so that the blocks' joins do not show (docs/SEAMS.md). Each result is checked against its input for drift
// (buildings moved: the live aircraft would then pass through them) and kept only if it holds still. The prompt, model
// and seed of every block are kept beside it, so that any block can be made again.
//
// usage: bake first (bake.mjs), keep its server running, then
//   node tools/bake/restyle.mjs [--limit blocks] [--only bi_bj,...] [--parallel 4] [--port 8899]
// Needs FAL_KEY in .env. Costs money per block: see MODEL's price on fal.ai. Blocks already styled are skipped.
// Needs the masks too (node tools/bake/mask.mjs) and Python with Pillow and numpy, for compose.py.
import { chromium } from 'playwright'
import { readFile, writeFile, access, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { save } from './pyramid.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const from = path.join(root, 'public/tiles')
const args0 = process.argv.slice(2)
const outArg = args0.includes('--out') ? args0[args0.indexOf('--out') + 1] : undefined
/** Where the restyled tiles go: public/tiles-styled, or --out <dir> to try a style without replacing it. */
const out = path.resolve(root, outArg ?? 'public/tiles-styled')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}

/** The image model on fal.ai: Google's image editor (Gemini image, "Nano Banana"). */
const MODEL = 'google/nano-banana-2.1/edit'
/** --style clean: a crisp line-art map illustration (flat colours, thin dark outlines, no paint texture). */
const STYLE = args0.includes('--style') ? args0[args0.indexOf('--style') + 1] : 'painted'
const CLEAN = [
	'Redraw this image as a clean, precise isometric map illustration of a real airport, like a detailed technical',
	'illustration: realistic colours, flat fills with subtle smooth shading, and a thin crisp dark outline on every edge',
	'of every building, roof, wall, road, kerb, tree, car and marking. No paint texture, no grain, no brush strokes, no',
	'washes, no blur. Keep it sharp and orderly. It is one piece of a larger map, so treat it as a crop: keep the',
	'composition, scale and framing exactly the same. All ground is flat and level: no pits, holes, craters, mounds, dunes,',
	'ditches, dips or relief of any kind; the grass beside runways and taxiways is evenly mown and smooth. Keep every',
	'building, roof edge, road, taxiway, runway, apron,',
	'line and marking exactly where it is, at the same size and shape, in the same colours. Add small realistic detail',
	'where it belongs: rooftop units, vents and fans, windows, parked cars in car park bays, hatched crossings and arrows',
	'on roads, kerbs, planting, individual tree canopies. Keep every road and taxiway clear of vehicles. Keep aprons and',
	'stands bare concrete with only their painted markings: no jet bridges, gangways, vehicles, carts, equipment or',
	'objects on them, also not on the hatched boxes. Do not add aircraft, people, text, numbers or labels. No border.',
].join(' ')
const PAINTED = [
	'Repaint this image as a hand-drawn illustration of a miniature model airport seen from above at an angle, in a',
	'clean isometric map style: flat painted colours with soft shading, and a thin dark ink outline on every edge of every',
	'building, roof, wall, road, kerb, tree and car. It is one piece of a larger map, so treat it as a crop: keep the',
	'composition, scale and framing exactly the same. Keep every building, roof edge, road, taxiway, runway, apron, line',
	'and marking exactly where it is, at the same size and shape, and keep the same colours as the original.',
	'Paint open ground as crisp, clean-edged patches of dry grass, red earth and farm plots, in the same colours and',
	'places, with fine painted texture: never blurred or hazy. Give open ground inside the airport life: patches of worn',
	'and mown grass, low scrub and bushes, dry tufts, bare earth, faint dirt tracks and drainage lines, kept within the',
	'same patches and colours.',
	'Add small plausible detail where it belongs: units, vents, fans and skylights on roofs, windows on walls, parked cars',
	'in car park bays, arrows and crossings painted on roads, kerbs, planting and shrubs, texture on grass and concrete.',
	'Keep every road and taxiway clear: no cars, buses or vehicles on any road, lane or apron (traffic is drawn later).',
	'Keep it clean and tidy like a well-kept model, with only light wear. Do not add aircraft, people, figures, text,',
	'numbers, letters or labels of any kind. No border, no vignette.',
].join(' ')
/** --rural: for farmland and villages, where the model otherwise grows compounds, roads and car parks. */
const RURAL = args0.includes('--rural')
	? ' This piece is farmland with small villages: keep it rural. Do not add roads, tracks, car parks, compounds, factories or large buildings; houses stay small, few and where they are; water stays water and fields stay fields.'
	: ''
const PROMPT = (STYLE === 'clean' ? CLEAN : PAINTED) + RURAL
/** How well a result's edges must match its input's (drift() in app.js), and how far the best match may stray (px of 256). */
const DRIFT_MIN = 0.3
/** Attempts at each fal call, and how long each may take (ms). */
const TRIES = 3
const CALL_MS = 300_000
const DRIFT_SLACK = 0.03
/** Below this mean edge strength (drift()'s energy) a block is open ground, kept without the drift test. */
const OPEN_GROUND_ENERGY = 12
/** ...and is rejected if its restyle gains more edge strength than this: the model invented things on empty land. */
const OPEN_GROUND_ADDED = 25
/** Said of an open-ground block, which otherwise tempts the model to invent a town on it. */
const OPEN_GROUND_LINE = ' This piece shows only open ground: do not add any buildings, roads, streets, tracks, car parks, fences or structures of any kind; only give the ground its texture.'

const env = Object.fromEntries(
	(await readFile(path.join(root, '.env'), 'utf8').catch(() => ''))
		.split('\n')
		.filter((l) => /^\s*[A-Z_]+\s*=/.test(l))
		.map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]),
)
const key = process.env.FAL_KEY ?? env.FAL_KEY
if (!key) throw new Error('FAL_KEY is not set (.env or the environment)')

const exists = (f) => access(f).then(() => true, () => false)
const manifest = JSON.parse(await readFile(path.join(from, 'manifest.json'), 'utf8'))
const have = new Set(manifest.tiles[0])
const blocks = [...new Set(manifest.tiles[0].map((t) => t.split('_').map((v) => Math.floor(Number(v) / 2)).join('_')))]
const only = opt('only')?.split(',')
const todo = blocks.filter((b) => !only || only.includes(b)).slice(0, Number(opt('limit', Infinity)))

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.block, null, { timeout: 30_000 })

/** The tiles of block (bi, bj), in joinTiles' order. */
const kidsOf = (b) => {
	const [i, j] = b.split('_').map(Number)
	return [[2 * i, 2 * j], [2 * i + 1, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j + 1]].map(([a, c]) => `${a}_${c}`)
}
const asURL = async (file) => `data:image/webp;base64,${(await readFile(file)).toString('base64')}`

let spent = 0
let stop = false
/** Restyles block `b`, unless it is done or a call has failed. */
async function one(b) {
	if (stop) return
	const kids = kidsOf(b)
	if ((await Promise.all(kids.filter((k) => have.has(k)).map((k) => exists(path.join(out, 'painted', `${k}.webp`))))).every(Boolean)) return
	const input = await page.evaluate((urls) => window.tiny.block(urls), await Promise.all(kids.map((k) => (have.has(k) ? asURL(path.join(from, '0', `${k}.webp`)) : null))))
	// A seed from the block's name, so the same block comes out the same.
	// Open ground (few edges in the bake) gets a line forbidding new structures.
	const open = (await page.evaluate((a) => window.tiny.drift(a, a), input)).energy < OPEN_GROUND_ENERGY
	const seed = [...b].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 17)
	const t0 = Date.now()
	let res
	// fal can be slow or drop a call: up to TRIES attempts, each given CALL_MS.
	for (let attempt = 1; attempt <= TRIES; attempt++) {
		try {
			res = await fetch(`https://fal.run/${MODEL}`, {
				method: 'POST',
				headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ prompt: PROMPT + (open ? OPEN_GROUND_LINE : ''), image_urls: [input], resolution: '2K', output_format: 'png', seed, num_images: 1 }),
				signal: AbortSignal.timeout(CALL_MS),
			})
			if (res.ok || res.status < 500) break
		} catch (e) {
			console.log(`block ${b}: attempt ${attempt} failed (${e.name}): ${e.message.slice(0, 120)}`)
			res = undefined
		}
	}
	if (!res) {
		console.log(`block ${b}: gave up after ${TRIES} attempts; left for the next run`)
		return
	}
	if (!res.ok) {
		console.log(`block ${b}: fal answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
		stop = true
		return
	}
	spent++
	const result = await res.json()
	const img = await fetch(result.images[0].url)
	// Back to the bake's palette, so that blocks painted apart still match (matchColour in app.js).
	const styled = await page.evaluate(([a, c]) => window.tiny.matchColour(a, c), [input, `data:image/png;base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`])
	const d = await page.evaluate(([a, c]) => window.tiny.drift(a, c), [input, styled])
	// A block of open ground has too few edges to measure drift by, and nothing on it that could drift: it is kept.
	// Farmland (--rural) gains furrows and hedges that lower the edge match without moving anything: only a shift fails it.
	const ok = d.energy < OPEN_GROUND_ENERGY ? d.energyB - d.energy <= OPEN_GROUND_ADDED : RURAL ? Math.hypot(...d.shift) <= 1 && d.at > 0.15 : d.at >= DRIFT_MIN && d.best - d.at <= DRIFT_SLACK
	const meta = { block: b, model: MODEL, prompt: PROMPT, seed, resolution: '2K', drift: d, ok, seconds: (Date.now() - t0) / 1000, made: new Date().toISOString() }
	await mkdir(path.join(out, 'meta'), { recursive: true })
	await writeFile(path.join(out, 'meta', `${b}.json`), JSON.stringify(meta, null, 1))
	console.log(`block ${b}: ${ok ? 'kept' : 'REJECTED (drift)'}; edges ${d.at.toFixed(2)} unshifted, best ${d.best.toFixed(2)} at [${d.shift}]; ${meta.seconds.toFixed(0)} s`)
	if (!ok) {
		await save(path.join(out, 'rejected', `${b}.png`), styled)
		return
	}
	const four = await page.evaluate((url) => window.tiny.unblock(url), styled)
	for (const [n, k] of kids.entries()) if (have.has(k)) await save(path.join(out, 'painted', `${k}.webp`), four[n])
}// A few blocks at a time: each call mostly waits on fal.
const queue = [...todo]
await Promise.all(Array.from({ length: Number(opt('parallel', 4)) }, async () => {
	while (queue.length && !stop) {
		const b = queue.shift()
		// One block's failure (a bad download, say) is reported and skipped, never the end of the run.
		await one(b).catch((e) => console.log(`block ${b}: failed: ${e.message.slice(0, 200)}`))
	}
}))

await browser.close()
// The tiles the page shows, their coarser levels and manifest, from every painting so far.
execFileSync('python3', [path.join(root, 'tools/bake/compose.py'), '--out', out], { stdio: 'inherit' })
// How well the blocks join (docs/SEAMS.md §4): it fails when the joins between blocks step harder than the picture does.
try {
	execFileSync('python3', [path.join(root, 'tools/bake/seamcheck.py'), '--styled', out], { stdio: 'inherit' })
} catch {
	console.log('SEAMS SHOW: the joins between blocks step harder than inside a block (see the table above)')
	process.exitCode = 1
}
console.log(`${spent} block(s) sent to ${MODEL}`)
