// Run before reading keys or building. Keep dry runs available on review branches.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export function checkCheckout(root, args) {
	if (args.some((a) => a !== '--yes')) throw Error('only --yes is supported')
	const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim()
	if (args.includes('--yes') && git('branch', '--show-current') !== 'main') throw Error('production requires a checkout of main')
	const dirty = git('status', '--porcelain', '--untracked-files=all', '--', 'worker', 'public', 'src', 'authored', 'tools/deploy', 'tools/insights')
	if (dirty) throw Error('uncommitted deployment files\n' + dirty)
	// Ignored files such as .env are still copied by the static asset builder.
	const extra = git('ls-files', '--others', '--ignored', '--exclude-standard', '--', 'public', ':!public/tiles', ':!public/tiles-styled')
	if (extra) throw Error('unexpected ignored public files\n' + extra)
	return git('log', '-1', '--format=%h %s').slice(0, 90)
}

// What map.mjs builds the map from that is not in Git. It makes do without most of them, so a deploy from a checkout
// that lacks one would quietly put a poorer map live, or insights that answer nobody.
export function checkInputs(root) {
	for (const f of ['data/airport.json', 'data/xplane-vobl.json', 'data/stand-fixes.json', 'data/learned-routes.json', 'local/insights/owner.pem']) {
		if (!statSync(path.join(root, f), { throwIfNoEntry: false })?.size) throw Error('missing ' + f)
	}
}

// Tile sets live outside Git. A clean checkout alone cannot reproduce the painted airport.
export function checkTiles(root) {
	for (const name of ['tiles', 'tiles-styled']) {
		const dir = path.join(root, 'public', name)
		const { tiles } = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
		if (!Array.isArray(tiles) || !tiles.length || !tiles.flat().length) throw Error('empty ' + name)
		for (const [level, ids] of tiles.entries()) for (const id of ids) {
			if (!/^-?\d+_-?\d+$/.test(id)) throw Error('invalid tile id in ' + name)
			const file = path.join(dir, String(level), id + '.webp')
			const st = statSync(file)
			if (!st.isFile() || !st.size) throw Error('missing tile ' + file)
		}
	}
}
