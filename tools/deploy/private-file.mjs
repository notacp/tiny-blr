// A short-lived file for what must not be left on the disk: the feed keys, on their way to Wrangler (deploy.mjs).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Runs `use(file, dir)`, which must not return before it is done with the file (spawnSync), with `text` in a file only
 * this user can read, and deletes its folder after, also when Ctrl-C or a closed terminal stops what `use` runs: by
 * default the signal would end this process too, before the deletion. Returns what `use` does.
 */
export function withPrivateFile(text, use) {
	const wait = () => {}
	for (const s of SIGNALS) process.on(s, wait)
	const dir = mkdtempSync(path.join(tmpdir(), 'tiny-blr-'))
	try {
		const file = path.join(dir, 'secrets.json')
		writeFileSync(file, text, { mode: 0o600 })
		return use(file, dir)
	} finally {
		rmSync(dir, { recursive: true, force: true })
		for (const s of SIGNALS) process.off(s, wait)
	}
}
