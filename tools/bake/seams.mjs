// NOT USED ANY MORE (docs/SEAMS.md §3.4): compose.py takes the ground from the bake, so the blocks' joins need no
// repair, and what this pass added was part of the problem. It refuses to run; kept for the record of what was done.
// The seam pass: where two restyled blocks meet, the image model painted each on its own, so tones and textures can
// change abruptly at the join. For each join between two restyled blocks this takes the window centred on it (a tile
// either side, two tiles along it), asks the model to make it one continuous picture without moving anything, checks
// it as restyle.mjs does, and lays the result back over a band along the join, faded out either side, so the blocks'
// own detail away from the join is kept. Vertical joins first, then horizontal ones.
//
// usage: with the bake server running, after restyle.mjs
//   node tools/bake/seams.mjs [--only bi_bj,...] [--joins file] [--port 8899]
// --only limits it to joins between blocks in that list; --joins to the joins named in the file, one a line, as
// seams-done.txt names them (bi_bj|bi+1_bj or bi_bj/bi_bj+1). A copy of public/tiles-styled/0 is kept in
// out/seams-before/ first. Costs one fal call per join.
throw new Error('This pass is retired: see docs/SEAMS.md §3.4. The tiles are made by restyle.mjs and compose.py.')
import { chromium } from 'playwright'
import { readFile, writeFile, access, mkdir, cp } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pyramid, save } from './pyramid.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dir = path.join(root, 'public/tiles-styled')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`)
	return i >= 0 ? args[i + 1] : fallback
}
const MODEL = 'google/nano-banana-2.1/edit'
const PROMPT = (vertical) =>
	[
		`This picture is two pieces of one map illustration joined down the ${vertical ? 'middle, left and right' : 'middle, top and bottom'};`,
		'the ground, grass and earth change tone and texture abruptly at the join. Repaint it as one continuous illustration',
		'with no visible join: carry the ground tones and textures smoothly across the middle. All ground is flat and level: no',
		'pits, holes, mounds, dunes, ditches or relief. Keep every building, roof, road,',
		'runway, taxiway, apron, line, marking, car and tree exactly where it is, at the same size, shape and colour, in the same',
		'style (flat colours, smooth shading, thin dark outlines). Do not add or remove anything. No text, no border.',
	].join(' ')
const DRIFT_MIN = 0.3
const DRIFT_SLACK = 0.03
const OPEN_GROUND_ENERGY = 12
const OPEN_GROUND_ADDED = 25
const TRIES = 3
const CALL_MS = 300_000

const env = Object.fromEntries((await readFile(path.join(root, '.env'), 'utf8').catch(() => '')).split('\n').filter((l) => /^\s*[A-Z_]+\s*=/.test(l)).map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const key = process.env.FAL_KEY ?? env.FAL_KEY
if (!key) throw new Error('FAL_KEY is not set (.env or the environment)')
const exists = (f) => access(f).then(() => true, () => false)
const tile = (i, j) => path.join(dir, '0', `${i}_${j}.webp`)
const url = async (f) => ((await exists(f)) ? `data:image/webp;base64,${(await readFile(f)).toString('base64')}` : null)

// The restyled blocks: those with all four tiles styled.
const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))
const have = new Set(manifest.tiles[0])
const blocks = new Set([...have].map((t) => t.split('_').map((v) => Math.floor(Number(v) / 2)).join('_')).filter((b) => {
	const [i, j] = b.split('_').map(Number)
	return [[2 * i, 2 * j], [2 * i + 1, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j + 1]].every(([a, c]) => have.has(`${a}_${c}`))
}))
const only = opt('only')?.split(',')
const inScope = (b) => blocks.has(b) && (!only || only.includes(b))
// Joins: a vertical one between block (bi, bj) and (bi+1, bj) is the window of tiles 2bi+1..2bi+2 by 2bj..2bj+1;
// a horizontal one between (bi, bj) and (bi, bj+1) is tiles 2bi..2bi+1 by 2bj+1..2bj+2.
const joins = []
for (const b of blocks) {
	const [bi, bj] = b.split('_').map(Number)
	if (inScope(b) && inScope(`${bi + 1}_${bj}`)) joins.push({ name: `${b}|${bi + 1}_${bj}`, i: 2 * bi + 1, j: 2 * bj, vertical: true })
	if (inScope(b) && inScope(`${bi}_${bj + 1}`)) joins.push({ name: `${b}/${bi}_${bj + 1}`, i: 2 * bi, j: 2 * bj + 1, vertical: false })
}
if (opt('joins')) {
	const named = new Set((await readFile(opt('joins'), 'utf8')).split('\n').filter(Boolean))
	joins.splice(0, joins.length, ...joins.filter((j) => named.has(j.name)))
}
joins.sort((a, b) => Number(b.vertical) - Number(a.vertical))
// Joins already done (kept or rejected) are not sent again, so that a run stopped part way can be resumed.
const donePath = path.join(dir, 'seams-done.txt')
const done = new Set((await readFile(donePath, 'utf8').catch(() => '')).split('\n').filter(Boolean))
const before = joins.length
joins.splice(0, joins.length, ...joins.filter((j) => !done.has(j.name)))
if (before > joins.length) console.log(`${before - joins.length} joins already done`)
console.log(`${joins.length} joins between ${[...blocks].filter(inScope).length} restyled blocks (about $${(joins.length * 0.065).toFixed(2)})`)

await mkdir(path.join(root, 'out'), { recursive: true })
if (!done.size) await cp(path.join(dir, '0'), path.join(root, 'out/seams-before'), { recursive: true })

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
await page.goto(`http://localhost:${opt('port', '8899')}/?bake=1`)
await page.waitForFunction(() => window.tiny?.featherSeam, null, { timeout: 30_000 })

let spent = 0
let kept = 0
for (const s of joins) {
	const four = [[s.i, s.j], [s.i + 1, s.j], [s.i, s.j + 1], [s.i + 1, s.j + 1]]
	const input = await page.evaluate((u) => window.tiny.block(u), await Promise.all(four.map(([a, c]) => url(tile(a, c)))))
	let res
	for (let attempt = 1; attempt <= TRIES && !res?.ok; attempt++) {
		try {
			res = await fetch(`https://fal.run/${MODEL}`, {
				method: 'POST',
				headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ prompt: PROMPT(s.vertical), image_urls: [input], resolution: '2K', output_format: 'png', num_images: 1 }),
				signal: AbortSignal.timeout(CALL_MS),
			})
			if (!res.ok && res.status < 500) break
		} catch (e) {
			console.log(`join ${s.name}: attempt ${attempt} failed (${e.name})`)
			res = undefined
		}
	}
	if (!res?.ok) {
		console.log(`join ${s.name}: fal answered ${res?.status ?? 'nothing'}; stopping`)
		break
	}
	spent++
	const raw = `data:image/png;base64,${Buffer.from(await (await fetch((await res.json()).images[0].url)).arrayBuffer()).toString('base64')}`
	const fixed = await page.evaluate(([a, c]) => window.tiny.matchColour(a, c), [input, raw])
	const d = await page.evaluate(([a, c]) => window.tiny.drift(a, c), [input, fixed])
	const ok = d.energy < OPEN_GROUND_ENERGY ? d.energyB - d.energy <= OPEN_GROUND_ADDED : d.at >= DRIFT_MIN && d.best - d.at <= DRIFT_SLACK
	await writeFile(donePath, `${s.name}\n`, { flag: 'a' })
	console.log(`join ${s.name}: ${ok ? 'kept' : 'REJECTED'}; edges ${d.at.toFixed(2)}, energy ${d.energy.toFixed(1)} -> ${d.energyB.toFixed(1)}`)
	if (!ok) {
		await save(path.join(root, 'out/seams-rejected', `${s.name.replace(/[|/]/g, '-')}.png`), fixed)
		continue
	}
	kept++
	const merged = await page.evaluate(([a, c, v]) => window.tiny.featherSeam(a, c, v), [input, fixed, s.vertical])
	const tiles = await page.evaluate((u) => window.tiny.unblock(u), merged)
	for (const [n, [a, c]] of four.entries()) await save(tile(a, c), tiles[n])
}
const levels = await pyramid(page, dir, manifest.tiles[0])
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, tiles: levels, made: new Date().toISOString() }))
console.log(`${spent} call(s) to ${MODEL}; ${kept} joins smoothed`)
await browser.close()
