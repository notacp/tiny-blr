// The one way to deploy Tiny BLR (docs/LAUNCH.md §8). It refuses to ship work that is not committed, builds the map
// and the static files, uploads the feed keys WITH the new version (so a deploy can never run without them, whatever
// was uploaded to the Worker before), deploys, and then checks the live site (tools/deploy/verify.mjs).
//
// Why the keys go with each deploy: a new version copies its secrets from the Worker's latest version, not from the one
// serving visitors. On 12 Dec 2026 another tool had uploaded a version with no bindings or secrets to the same Worker
// name ten minutes before a deploy, and that deploy went live without the feed keys. worker/wrangler.toml also names
// them as required, so a deploy that would lack them fails instead (Wrangler, error 10057).
//
// usage: node tools/deploy/deploy.mjs           build, then a dry run: what would go up (nothing is changed)
//        node tools/deploy/deploy.mjs --yes     build, deploy, verify (needs the owner's yes: it changes production)
//        --allow-dirty                          ship uncommitted changes under worker/, public/, src/, authored/
// The keys are read from the environment, else from .env at the root (never printed, never committed): a private
// temporary file holds just the two keys for Wrangler and is deleted at once.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { REQUIRED_SECRETS } from './checks.mjs'
import { verify } from './verify.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const yes = args.includes('--yes')
const stop = (why) => {
	console.error(`Not deployed: ${why}`)
	process.exit(1)
}
const git = (...a) => execFileSync('git', a, { cwd: root }).toString().trim()

// 1. Only committed work: another session's edits in this checkout must not ship by accident.
const dirty = git('status', '--porcelain', '--', 'worker', 'public', 'src', 'authored').split('\n').filter((l) => l && !/^\?\? /.test(l))
if (dirty.length && !args.includes('--allow-dirty')) stop(`uncommitted changes would ship:\n${dirty.join('\n')}\nCommit them, or move them to a branch, or pass --allow-dirty.`)
const head = git('log', '-1', '--format=%h %s').slice(0, 90)

// 2. The keys, by name; their values are only ever written to the private file below.
const fromFile = {}
try {
	for (const line of readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
		const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
		if (m) fromFile[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
	}
} catch {}
const keys = Object.fromEntries(REQUIRED_SECRETS.map((n) => [n, process.env[n] || fromFile[n]]))
const missing = REQUIRED_SECRETS.filter((n) => !keys[n])
if (missing.length) stop(`no value for ${missing.join(', ')} in the environment or .env`)

// 3. Build.
for (const step of ['tools/deploy/map.mjs', 'tools/deploy/assets.mjs']) {
	const r = spawnSync(process.execPath, [path.join(root, step)], { stdio: 'inherit' })
	if (r.status !== 0) stop(`${step} failed`)
}

// 4. Deploy (or the dry run), the keys in a file only this user can read, gone straight after.
const dir = mkdtempSync(path.join(tmpdir(), 'tiny-blr-'))
const secretsFile = path.join(dir, 'secrets.json')
let r
try {
	writeFileSync(secretsFile, JSON.stringify(keys), { mode: 0o600 })
	const wranglerArgs = ['--yes', 'wrangler@4', 'deploy', '--secrets-file', secretsFile, '--message', head, ...(yes ? [] : ['--dry-run', '--outdir', path.join(dir, 'out')])]
	r = spawnSync('npx', wranglerArgs, { cwd: path.join(root, 'worker'), stdio: 'inherit', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } })
} finally {
	rmSync(dir, { recursive: true, force: true })
}
if (r.status !== 0) stop('Wrangler failed (above). Production is unchanged unless it says it deployed.')
if (!yes) {
	console.log(`\nDry run only: ${head}. To deploy: node tools/deploy/deploy.mjs --yes`)
	process.exit(0)
}

// 5. Verify the live site.
console.log('\nChecking the live site…')
const ok = await verify({})
if (!ok) {
	console.error('\nThe deploy went live but a check failed: docs/LAUNCH.md §8, "If the check fails" (rollback keeps the stored data).')
	process.exit(1)
}
