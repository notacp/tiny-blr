// The coarser levels of a tile set: each tile of level z from the four of level z − 1 under it, drawn in the bake page
// (tiny.joinTiles), until a level has four tiles or fewer. Shared by bake.mjs and restyle.mjs.
import { writeFile, readFile, access, mkdir } from 'node:fs/promises'
import path from 'node:path'

const exists = (f) => access(f).then(() => true, () => false)
const read = async (file) => ((await exists(file)) ? `data:image/webp;base64,${(await readFile(file)).toString('base64')}` : null)

/** Writes a data URL to `file`, making its folder. */
export async function save(file, url) {
	await mkdir(path.dirname(file), { recursive: true })
	await writeFile(file, Buffer.from(url.split(',')[1], 'base64'))
}

/** Builds levels 1 and up in `dir` from level 0's tiles `base` ('i_j' names); returns every level's names. */
export async function pyramid(page, dir, base) {
	const levels = [base]
	for (let z = 1; levels[z - 1].length > 4; z++) {
		levels[z] = [...new Set(levels[z - 1].map((t) => t.split('_').map((v) => Math.floor(Number(v) / 2)).join('_')))]
		for (const p of levels[z]) {
			const [i, j] = p.split('_').map(Number)
			const kids = await Promise.all([[2 * i, 2 * j], [2 * i + 1, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j + 1]].map(([a, b]) => read(path.join(dir, String(z - 1), `${a}_${b}.webp`))))
			await save(path.join(dir, String(z), `${p}.webp`), await page.evaluate((urls) => window.tiny.joinTiles(urls), kids))
		}
		console.log(`level ${z}: ${levels[z].length} tiles`)
	}
	return levels
}
