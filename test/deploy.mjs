// The post-deploy checks (tools/deploy/checks.mjs, docs/LAUNCH.md §8) on made-up answers: a version without the feed
// keys or the Durable Object fails, as the stray upload of 12 Dec 2026 would have; a health answer without adsb.lol's
// key, with the limit missing or a source down fails; stale or no aircraft fail. And worker/wrangler.toml names the
// keys as required. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checkCheckout, checkInputs, checkTiles } from '../tools/deploy/preflight.mjs'
import { checkBindings, checkHealth, checkLive, REQUIRED_SECRETS, FRESH_S } from '../tools/deploy/checks.mjs'

const failed = (list) => list.filter((c) => !c.ok).map((c) => c.what)

// The keys' file goes when Ctrl-C stops the deploy: the signal reaches the whole process group, as from a terminal.
{
	const tmp = mkdtempSync(path.join(tmpdir(), 'deploy-test-'))
	const code = `import { spawnSync } from 'node:child_process'
		import { withPrivateFile } from ${JSON.stringify(new URL('../tools/deploy/private-file.mjs', import.meta.url).href)}
		withPrivateFile('a key', (file) => spawnSync(process.execPath, ['-e', "console.log('up'); setTimeout(() => {}, 20000)"], { stdio: 'inherit' }))`
	const child = spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, env: { ...process.env, TMPDIR: tmp }, stdio: ['ignore', 'pipe', 'inherit'] })
	await new Promise((r) => child.stdout.once('data', r))
	assert.equal(readdirSync(tmp).length, 1, 'the file is there while Wrangler runs')
	process.kill(-child.pid, 'SIGINT')
	await new Promise((r) => child.once('close', r))
	assert.deepEqual(readdirSync(tmp), [], 'and gone once it is stopped')
	rmSync(tmp, { recursive: true })
}

// Bindings: the good version of 12 Dec (f6a5541b) passes; the stray one (no bindings at all) and a deploy that lost
// its keys (a512d2ff) fail, by name.
const good = [
	{ type: 'secret_text', name: 'ADSB_LOL_KEY' },
	{ type: 'assets', name: 'ASSETS' },
	{ type: 'plain_text', name: 'FEEDS' },
	{ type: 'durable_object_namespace', name: 'FIELD' },
	{ type: 'secret_text', name: 'FLYITALYADSB_KEY' },
	{ type: 'ratelimit', name: 'PER_ADDRESS' },
	{ type: 'plain_text', name: 'UA_CONTACT' },
]
assert.deepEqual(failed(checkBindings(good)), [])
assert.equal(failed(checkBindings([])).length, 5, 'the stray upload: nothing there')
assert.deepEqual(failed(checkBindings(good.filter((b) => b.type !== 'secret_text'))), REQUIRED_SECRETS.map((n) => `secret ${n} is set`))
assert.deepEqual(failed(checkBindings(good.map((b) => (b.name === 'ADSB_LOL_KEY' ? { ...b, type: 'plain_text' } : b)))), ['secret ADSB_LOL_KEY is set'], 'a key as a plain variable is not a secret')
// Nothing a check says carries a value.
assert.ok(checkBindings(good).every((c) => !/value|=/.test(c.what)))

// The tiles are kept by the browser (public/_headers, copied into worker/dist by assets.mjs), and only the tiles: the
// manifests, whose `made` is in every tile's address, are asked for each time.
{
	const text = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
	const rules = [...text.matchAll(/^(\/\S*)\n  Cache-Control: (.+)$/gm)].map(([, at, value]) => ({ at: new RegExp(`^${at.replace(/:\w+/g, '[^/]+')}$`), value }))
	const cache = (p) => rules.filter((r) => r.at.test(p)).map((r) => r.value)
	for (const p of ['/tiles/0/-1_2.webp', '/tiles-styled/5/0_0.webp']) assert.deepEqual(cache(p), ['public, max-age=2592000, immutable'], p)
	for (const p of ['/', '/app.js', '/tiles/manifest.json', '/tiles-styled/manifest.json', '/ground/plots.json']) assert.deepEqual(cache(p), [], p)
	assert.match(readFileSync(new URL('../public/tiles.js', import.meta.url), 'utf8'), /\.webp\?v=\$\{encodeURIComponent\(t\.set\.m\.made/, 'a tile\'s address carries its set\'s `made`')
}

// Health.
const health = { adsbLol: { day: '2026-12-13', asked: 1, of: 1000 }, worker: { limiter: 'on', limited: 0, limiterErrors: 0 }, feeds: { adsbLol: { ok: true }, flyItaly: { ok: true } } }
assert.deepEqual(failed(checkHealth(health)), [])
assert.match(failed(checkHealth({ ...health, adsbLol: { ...health.adsbLol, of: 500 } }))[0], /adsb.lol key in use \(500/)
assert.match(failed(checkHealth({ ...health, worker: { limiter: 'missing' } }))[0], /request limit on \(missing\)/)
assert.match(failed(checkHealth({ ...health, feeds: { ...health.feeds, flyItaly: { ok: false, off: true, why: 'no key' } } }))[0], /FlyItalyADSB answering \(no key\)/)
assert.deepEqual(failed(checkHealth(undefined)), ['/api/health answers JSON'])

// Live: fresh aircraft pass; none, or none heard lately, fail; an error page fails.
const now = Date.UTC(2026, 11, 13, 9)
const live = { hosted: true, kept: 30_000, now, aircraft: [{ heard: now - 7000 }, { heard: now - 60_000 }, {}] }
assert.deepEqual(failed(checkLive(live, now)), [])
assert.match(failed(checkLive({ ...live, aircraft: [{ heard: now - (FRESH_S + 1) * 1000 }] }, now))[0], /newest report 181 s old/)
assert.deepEqual(failed(checkLive({ ...live, aircraft: [] }, now)), ['aircraft followed (0)', `newest report none (at most ${FRESH_S})`])
assert.deepEqual(failed(checkLive({ error: 'Not found.' })), ['/api/live answers as the page expects'])

assert.ok(failed(checkLive(live, now + 600_000)).length)
assert.ok(failed(checkLive({ ...live, aircraft: [{ heard: now + 60_000 }] }, now)).length)

// wrangler.toml names the keys as required, so that Wrangler refuses a deploy that would lack them.
const toml = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8')
assert.match(toml, new RegExp(`^\\[secrets\\]\\nrequired = \\[${REQUIRED_SECRETS.map((n) => `"${n}"`).join(', ')}\\]$`, 'm'))

// Local Git only. Do not invoke Wrangler, load credentials or contact a remote.
const root = mkdtempSync(path.join(tmpdir(), 'tiny-blr-preflight-'))
try {
	const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
	git('init', '-b', 'main')
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '--no-gpg-sign', '-m', 'test')
	assert.match(checkCheckout(root, ['--yes']), /test$/)
	assert.throws(() => checkCheckout(root, ['--yes', '--allow-dirty']), /only --yes/)
	git('switch', '-c', 'review')
	assert.throws(() => checkCheckout(root, ['--yes']), /requires a checkout of main/)
	assert.match(checkCheckout(root, []), /test$/)
	git('switch', 'main')
	mkdirSync(path.join(root, 'public'))
	writeFileSync(path.join(root, 'public', 'unexpected.js'), 'test')
	assert.throws(() => checkCheckout(root, ['--yes']), /uncommitted/)
	assert.throws(() => checkTiles(root), /manifest/)
	for (const name of ['tiles', 'tiles-styled']) {
		const dir = path.join(root, 'public', name)
		mkdirSync(path.join(dir, '0'), { recursive: true })
		writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ tiles: [['1_-1']] }))
		assert.throws(() => checkTiles(root), /1_-1.webp/)
		writeFileSync(path.join(dir, '0', '1_-1.webp'), 'test')
	}
	checkTiles(root)
	const inputs = ['data/airport.json', 'data/xplane-vobl.json', 'data/stand-fixes.json', 'data/learned-routes.json', 'local/insights/owner.pem']
	for (const f of inputs) {
		assert.throws(() => checkInputs(root), new RegExp(`missing ${f}`))
		mkdirSync(path.dirname(path.join(root, f)), { recursive: true })
		writeFileSync(path.join(root, f), 'test')
	}
	checkInputs(root)
} finally {
	rmSync(root, { recursive: true, force: true })
}

console.log('deploy: ok')
