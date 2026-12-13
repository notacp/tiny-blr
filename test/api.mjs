// The Worker's /api/ routes (worker/api.mjs, docs/LAUNCH.md §2): the limit per address, its 429s, what happens with
// no address, no limiter or a failing one, the object slow or failing, the answers shared between askers, and that only
// /api/* runs the Worker. Then the object itself (worker/field.mjs, in Node with stand-ins): however many watch, the
// feeds are asked as often as for one. And the visitors simulated (tools/launch/visitors.mjs). Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { createApi, LIMITED_S, LIVE_MAX_MS, BOARD_MS } from '../worker/api.mjs'
import { simulate } from '../tools/launch/visitors.mjs'

register('./support/hooks.mjs', import.meta.url)

let t = Date.UTC(2026, 11, 12, 6)
const now = () => t
/** A stand-in object: answers each route, counting; `mode` makes it fail, hang or answer slowly. */
function object() {
	const o = { asked: [], mode: 'ok', until: () => t + 13_000 }
	o.FIELD = {
		idFromName: (n) => n,
		get: () => ({
			fetch: async (url, init) => {
				const route = new URL(url).pathname
				o.asked.push(route)
				o.signals = [...(o.signals ?? []), init?.signal]
				if (o.mode === 'hang') return new Promise(() => {})
				if (o.mode === 'throw') throw new Error('object gone /secret/path')
				if (o.mode === '500') return new Response('stack at /secret/path', { status: 500 })
				const body = route === '/live' ? { hosted: true, aircraft: [], now: 1 } : route === '/board' ? { arrivals: [], departures: [] } : { count: { fetches: 1 } }
				return new Response(JSON.stringify(body), { headers: { 'X-Until': String(o.until()) } })
			},
		}),
	}
	return o
}
/** A stand-in limiter: `limit` a minute per key. */
function limiter(limit = 120) {
	const n = new Map()
	return {
		keys: n,
		limit: async ({ key }) => {
			const k = `${key}@${Math.floor(t / 60_000)}`
			n.set(k, (n.get(k) ?? 0) + 1)
			return { success: n.get(k) <= limit }
		},
	}
}
const ask = (api, env, path, { method = 'GET', ip = '198.51.100.7' } = {}) => api.fetch(new Request(`https://tiny-blr.test${path}`, { method, headers: ip ? { 'cf-connecting-ip': ip } : {} }), env)

// Routes: GET and HEAD answered; other methods 405 with Allow; unknown /api/ paths 404, as JSON, not kept.
{
	const o = object()
	const env = { FIELD: o.FIELD, PER_ADDRESS: limiter() }
	const api = createApi({ airport: '{"runways":[]}', now })
	for (const p of ['/api/live', '/api/board', '/api/health', '/api/airport']) {
		assert.equal((await ask(api, env, p)).status, 200, `GET ${p}`)
		assert.equal((await ask(api, env, p, { method: 'HEAD' })).status, 200, `HEAD ${p}`)
	}
	const post = await ask(api, env, '/api/live', { method: 'POST' })
	assert.equal(post.status, 405)
	assert.equal(post.headers.get('Allow'), 'GET, HEAD')
	const missing = await ask(api, env, '/api/nothing')
	assert.equal(missing.status, 404)
	assert.equal(missing.headers.get('Cache-Control'), 'no-store')
	assert.deepEqual(await missing.json(), { error: 'Not found.' })
	const map = await ask(api, env, '/api/airport?v=3')
	assert.equal(map.headers.get('Cache-Control'), 'public, max-age=3600', 'the map is still kept by browsers')
	assert.deepEqual(await map.json(), { runways: [] })
	// The live answer: `now` stamped afresh for each asker; the object's other fields as it said.
	t += 1000
	const live = await (await ask(api, env, '/api/live?have=a:1')).json()
	assert.equal(live.now, t, 'now stamped at the answer')
	assert.equal(live.hosted, true)
	// Health carries this instance's limit counts (counts only).
	const health = await (await ask(api, env, '/api/health')).json()
	assert.equal(health.worker.limiter, 'on')
	assert.equal(health.count.fetches, 1)
}

// The limit: 120 a minute per route and address; the 121st is a 429 with Retry-After, no-store, a short JSON error, and
// it never reaches the object. Another route, or another address, is counted apart. A new minute starts afresh.
{
	t = Date.UTC(2026, 11, 12, 7)
	const o = object()
	o.until = () => t // nothing kept: every allowed ask reaches the object
	const env = { FIELD: o.FIELD, PER_ADDRESS: limiter(120) }
	const api = createApi({ airport: '{}', now })
	for (let i = 0; i < 120; i++) assert.equal((await ask(api, env, '/api/live')).status, 200, `ask ${i + 1}`)
	const before = o.asked.length
	const r = await ask(api, env, '/api/live?have=x')
	assert.equal(r.status, 429, 'the 121st in a minute')
	assert.equal(r.headers.get('Retry-After'), String(LIMITED_S))
	assert.equal(r.headers.get('Cache-Control'), 'no-store')
	assert.match((await r.json()).error, /Too many requests/)
	assert.equal(o.asked.length, before, 'a request turned away never reaches the object')
	assert.equal((await ask(api, env, '/api/board')).status, 200, 'the board is counted apart from live')
	assert.equal((await ask(api, env, '/api/live', { ip: '198.51.100.8' })).status, 200, 'another address is counted apart')
	t += 60_000
	assert.equal((await ask(api, env, '/api/live')).status, 200, 'a new minute')
	assert.equal(api.counts.limited, 1)
	// Query strings do not make a route of their own.
	assert.ok([...env.PER_ADDRESS.keys.keys()].every((k) => /^(live|board):198\.51\.100\.[78]@\d+$/.test(k)), [...env.PER_ADDRESS.keys.keys()].join(' '))
}

// No address header (only off Cloudflare), no limiter (a deployment without the binding), or a limiter that fails:
// the asker is let through, never all of them under one key, and it is counted so that /api/health shows it.
{
	const o = object()
	const lim = limiter(1)
	const api = createApi({ airport: '{}', now })
	for (let i = 0; i < 5; i++) assert.equal((await ask(api, { FIELD: o.FIELD, PER_ADDRESS: lim }, '/api/live', { ip: '' })).status, 200, 'no address: let through')
	assert.equal(lim.keys.size, 0, 'no shared key for those with no address')
	for (let i = 0; i < 5; i++) assert.equal((await ask(api, { FIELD: o.FIELD }, '/api/live')).status, 200, 'no limiter: let through')
	const broken = { limit: async () => { throw new Error('limiter down') } }
	assert.equal((await ask(api, { FIELD: o.FIELD, PER_ADDRESS: broken }, '/api/live')).status, 200, 'a failing limiter lets through')
	assert.equal(api.counts.unlimited, 10)
	assert.equal(api.counts.limiterErrors, 1)
	const health = await (await ask(api, { FIELD: o.FIELD }, '/api/health')).json()
	assert.equal(health.worker.limiter, 'missing', 'a missing binding shows in /api/health')
}

// The object slow, failing or gone: a 503 with Retry-After within the time allowed, nothing private in it, and the
// next asker asks afresh (no answer is left waiting for ever, no failure is handed on).
for (const mode of ['hang', 'throw', '500']) {
	const o = object()
	o.mode = mode
	const env = { FIELD: o.FIELD, PER_ADDRESS: limiter() }
	const api = createApi({ airport: '{}', now, answerMs: 50 })
	const start = performance.now()
	const r = await ask(api, env, '/api/live')
	assert.ok(performance.now() - start < 1000, `${mode}: answered in time`)
	assert.equal(r.status, 503, mode)
	assert.equal(r.headers.get('Cache-Control'), 'no-store')
	assert.ok(Number(r.headers.get('Retry-After')) > 0)
	const text = await r.text()
	assert.ok(!text.includes('secret'), `${mode}: nothing private`)
	o.mode = 'ok'
	const again = await ask(api, env, '/api/live')
	assert.equal(again.status, 200, `${mode}: the next asker gets a fresh answer`)
	if (mode === 'hang') assert.equal(o.signals[0]?.aborted, true, 'the timed-out ask is cancelled, not left running')
	assert.equal(o.signals[1]?.aborted, false, 'an ask that was answered is not cancelled')
	assert.equal(o.asked.length, 2)
}

// The request that started an ask is cancelled (its visitor gone), so neither its object fetch nor its own timer ever
// settles (simulated: that timer swallowed). Those sharing it are answered 503 within answerMs + 1 s, and once that
// time has passed a new asker asks afresh rather than waiting on it.
{
	t = Date.UTC(2026, 11, 12, 7, 30)
	const o = object()
	o.mode = 'hang'
	const env = { FIELD: o.FIELD }
	const api = createApi({ airport: '{}', now, answerMs: 50 })
	const realSetTimeout = globalThis.setTimeout
	globalThis.setTimeout = (fn, ms, ...a) => (ms === 50 ? 0 : realSetTimeout(fn, ms, ...a))
	const start = performance.now()
	const stuck = await ask(api, env, '/api/board', { ip: '' })
	globalThis.setTimeout = realSetTimeout
	assert.equal(stuck.status, 503, 'a sharer of a dead ask is answered')
	assert.ok(performance.now() - start < 2000, 'within answerMs + 1 s')
	o.mode = 'ok'
	t += 1100
	assert.equal((await ask(api, env, '/api/board', { ip: '' })).status, 200, 'the next asker asks afresh')
	assert.equal(o.asked.length, 2)
}

// IPv6 is counted by its /64; IPv4 whole.
{
	const { addressKey } = await import('../worker/api.mjs')
	assert.equal(addressKey('198.51.100.7'), '198.51.100.7')
	assert.equal(addressKey('2001:db8:0:1:aaaa::1'), addressKey('2001:db8:0:1:ffff:ffff:ffff:ffff'), 'one /64, one key')
	assert.notEqual(addressKey('2001:db8:0:1::1'), addressKey('2001:db8:0:2::1'))
	assert.equal(addressKey(null), undefined)
	assert.equal(addressKey('::ffff:198.51.100.7'), '::ffff:198.51.100.7', 'IPv4 written as IPv6: whole')
}

// Shared answers: 50 asking together reach the object once; until X-Until (at most 30 s) the same answer; then afresh.
// The board and health are kept BOARD_MS. A failure is not kept.
{
	t = Date.UTC(2026, 11, 12, 8)
	const o = object()
	const env = { FIELD: o.FIELD, PER_ADDRESS: limiter(1000) }
	const api = createApi({ airport: '{}', now })
	const all = await Promise.all(Array.from({ length: 50 }, (_, i) => ask(api, env, '/api/live', { ip: `198.51.100.${i}` })))
	assert.ok(all.every((r) => r.status === 200))
	assert.equal(o.asked.filter((r) => r === '/live').length, 1, '50 together: the object asked once')
	t += 12_000
	await ask(api, env, '/api/live')
	assert.equal(o.asked.filter((r) => r === '/live').length, 1, 'kept until X-Until')
	t += 2000
	await ask(api, env, '/api/live')
	assert.equal(o.asked.filter((r) => r === '/live').length, 2, 'asked afresh after X-Until')
	// An X-Until far ahead is held to 30 s.
	o.until = () => t + 3_600_000
	t += 14_000
	await ask(api, env, '/api/live')
	const n = o.asked.length
	t += LIVE_MAX_MS - 1
	await ask(api, env, '/api/live')
	assert.equal(o.asked.length, n, 'kept up to 30 s')
	t += 2
	await ask(api, env, '/api/live')
	assert.equal(o.asked.length, n + 1, 'never longer than 30 s')
	// The board: shared for BOARD_MS.
	await Promise.all(Array.from({ length: 20 }, () => ask(api, env, '/api/board')))
	t += BOARD_MS - 1
	await ask(api, env, '/api/board')
	assert.equal(o.asked.filter((r) => r === '/board').length, 1, 'the board kept')
	t += 2
	await ask(api, env, '/api/board')
	assert.equal(o.asked.filter((r) => r === '/board').length, 2, 'the board asked afresh')
	// A failed answer shared by those waiting for it, but not kept.
	o.mode = '500'
	t += 60_000
	const failed = await Promise.all(Array.from({ length: 5 }, () => ask(api, env, '/api/live')))
	assert.ok(failed.every((r) => r.status === 503))
	const k = o.asked.length
	o.mode = 'ok'
	assert.equal((await ask(api, env, '/api/live')).status, 200)
	assert.equal(o.asked.length, k + 1, 'a failure is not kept')
}

// Only /api/* runs the Worker: the page, its code, tiles and models are static files, outside the limit.
{
	const toml = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8')
	assert.match(toml, /^run_worker_first = \["\/api\/\*"\]$/m)
	assert.match(toml, /^\[\[ratelimits\]\]\nname = "PER_ADDRESS"\nnamespace_id = "\d+"\n\n {2}\[ratelimits\.simple\]\n {2}limit = \d+\n {2}period = (10|60)$/m)
	const index = readFileSync(new URL('../worker/index.mjs', import.meta.url), 'utf8')
	assert.match(index, /startsWith\('\/api\/'\)\) return api\.fetch/)
	assert.match(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /<link rel="icon" href="data:,">/, 'no /favicon.ico ask to run the Worker')
}

// The object (worker/field.mjs) with stand-in storage and feeds: one viewer or a hundred, across four Worker
// instances, for ten minutes: the feeds are asked the same number of times.
{
	const { Field } = await import('../worker/field.mjs')
	const realFetch = globalThis.fetch
	const realNow = Date.now
	const run = async (viewers, isolates) => {
		let clock = Date.UTC(2026, 11, 12, 9)
		Date.now = () => clock
		const feeds = {}
		globalThis.fetch = async (url) => {
			const host = new URL(String(url?.url ?? url)).hostname
			feeds[host] = (feeds[host] ?? 0) + 1
			return new Response(JSON.stringify({ ac: [], now: clock, total: 0 }), { headers: { 'Content-Type': 'application/json' } })
		}
		const stored = new Map()
		let alarm = null
		const ctx = {
			blockConcurrencyWhile: (fn) => fn(),
			storage: {
				get: async (k) => stored.get(k),
				put: async (k, v) => (typeof k === 'string' ? stored.set(k, structuredClone(v)) : Object.entries(k).forEach(([a, b]) => stored.set(a, structuredClone(b)))),
				getAlarm: async () => alarm,
				setAlarm: async (at) => (alarm = at),
			},
		}
		const field = new Field(ctx, { FEEDS: 'adsbLol' })
		const env = { FIELD: { idFromName: (n) => n, get: () => ({ fetch: (url) => field.fetch(new Request(url)) }) } }
		const apis = Array.from({ length: isolates }, () => createApi({ airport: '{}', now: () => clock }))
		const start = clock
		const next = Array.from({ length: viewers }, (_, i) => start + Math.round((i * 15_000) / viewers))
		const log = console.log
		console.log = () => {}
		try {
			for (; clock < start + 600_000; clock += 100) {
				if (alarm !== null && alarm <= clock) {
					alarm = null
					await field.alarm({ retryCount: 0 })
				}
				for (let i = 0; i < viewers; i++)
					if (next[i] <= clock) {
						next[i] = clock + 15_000
						const r = await apis[i % isolates].fetch(new Request('https://tiny-blr.test/api/live', { headers: { 'cf-connecting-ip': `198.51.100.${i}` } }), env)
						assert.equal(r.status, 200)
					}
			}
		} finally {
			console.log = log
			globalThis.fetch = realFetch
			Date.now = realNow
		}
		return { feeds, objectFetches: field.count.fetches }
	}
	const one = await run(1, 1)
	const many = await run(100, 4)
	assert.ok(Object.values(one.feeds).reduce((a, b) => a + b, 0) > 0, 'the feeds were asked')
	assert.deepEqual(many.feeds, one.feeds, `feeds asked: one viewer ${JSON.stringify(one.feeds)}, a hundred ${JSON.stringify(many.feeds)}`)
	assert.ok(many.objectFetches <= 4 * (one.objectFetches + 2), `object fetches: ${one.objectFetches} for one, ${many.objectFetches} for a hundred over four instances`)
	console.log(`api: 10 minutes, feeds asked ${JSON.stringify(one.feeds)} for 1 viewer and for 100 over 4 Worker instances; the object fetched ${one.objectFetches} and ${many.objectFetches} times`)
}

// Visitors simulated (page loops against this Worker code): ordinary use is never turned away; a hammering client is,
// alone; behind one address, about 30 pages fit; a failing object is asked less and less often.
{
	const quiet = await simulate({ visitors: 10, oneAddress: true, flights: 1 })
	assert.equal(quiet.pagesFailed, 0, 'ten behind one address with Flights open: none turned away')
	assert.equal(Object.values(quiet.asks).reduce((a, x) => a + x.limited + x.failed, 0), 0)
	const many = await simulate({ visitors: 100, arrive: 'together' })
	assert.equal(many.pagesFailed, 0, 'a hundred arriving together, each its own address')
	assert.ok(many.object.live <= 50, `a hundred viewers: the object asked ${many.object.live} times in 10 minutes`)
	const hammered = await simulate({ visitors: 10, hammer: true })
	assert.equal(hammered.pagesFailed, 0, 'a hammering client does not turn others away')
	assert.ok(hammered.asks['/api/live'].limited > 0, 'the hammering client is turned away')
	const crowded = await simulate({ visitors: 25, oneAddress: true, arrive: 'together' })
	assert.equal(crowded.pagesFailed, 0, '25 pages behind one address fit')
	const down = await simulate({ visitors: 1, objectFails: true })
	assert.ok(down.asks['/api/live'].n <= 18 && down.asks['/api/live'].n >= 8, `a failing object, 10 minutes: ${down.asks['/api/live'].n} asks (40 when well)`)
}

console.log('api: ok')
