// The post-deploy checks (tools/deploy/checks.mjs, docs/LAUNCH.md §8) on made-up answers: a version without the feed
// keys or the Durable Object fails, as the stray upload of 12 Dec 2026 would have; a health answer without adsb.lol's
// key, with the limit missing or a source down fails; stale or no aircraft fail. And worker/wrangler.toml names the
// keys as required. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkBindings, checkHealth, checkLive, REQUIRED_SECRETS, FRESH_S } from '../tools/deploy/checks.mjs'

const failed = (list) => list.filter((c) => !c.ok).map((c) => c.what)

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
assert.deepEqual(failed(checkLive(live)), [])
assert.match(failed(checkLive({ ...live, aircraft: [{ heard: now - (FRESH_S + 1) * 1000 }] }))[0], /newest report 181 s old/)
assert.deepEqual(failed(checkLive({ ...live, aircraft: [] })), ['aircraft followed (0)', `newest report none (at most ${FRESH_S})`])
assert.deepEqual(failed(checkLive({ error: 'Not found.' })), ['/api/live answers as the page expects'])

// wrangler.toml names the keys as required, so that Wrangler refuses a deploy that would lack them.
const toml = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8')
assert.match(toml, new RegExp(`^\\[secrets\\]\\nrequired = \\[${REQUIRED_SECRETS.map((n) => `"${n}"`).join(', ')}\\]$`, 'm'))

console.log('deploy: ok')
