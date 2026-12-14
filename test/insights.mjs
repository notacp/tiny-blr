import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { channel } from '../public/shared/measure.js'
import { Counts, counters, insights, STORE, HOURS } from '../worker/insights.mjs'
import { verifier, signature } from '../tools/insights/key.mjs'
import { traffic } from '../tools/insights/data.mjs'
import { page } from '../tools/insights/server.mjs'

const now = Date.UTC(2026, 11, 14, 9)
const H = 3600000
const key = generateKeyPairSync('ed25519').privateKey
const pub = verifier(key)
const rows = new Map()
let alarm = null
const storage = {
	async transaction(fn) {
		return fn(this)
	},
	async get(k) {
		return structuredClone(rows.get(k))
	},
	async put(k, v) {
		rows.set(k, v)
	},
	async delete(k) {
		rows.delete(k)
	},
	async list({ prefix, limit = Infinity }) {
		return new Map(
			[...rows]
				.filter(([k]) => k.startsWith(prefix))
				.sort()
				.slice(0, limit),
		)
	},
	async setAlarm(t) {
		alarm = t
	},
	async getAlarm() {
		return alarm
	},
}
const counts = new Counts(storage)
const origin = 'https://tiny-blr.test'
let limited = false
const env = {
	FIELD: {
		idFromName: (n) => n,
		get(n) {
			assert.equal(n, STORE)
			return { fetch: (url, init) => counts.fetch(new Request(url, init), now) }
		},
	},
	PER_ADDRESS: { limit: async () => ({ success: !limited }) },
}
const headers = { 'CF-Connecting-IP': '192.0.2.1', Origin: origin, 'Sec-Fetch-Site': 'same-origin' }
const open = ['open', 'phone', 'social', 1]
const end = ['end', 20, 5, 9, 13, 2, 3, 0]
function write(v, extra = {}, t = now) {
	const body = JSON.stringify(v)
	const r = new Request(origin + '/api/visit', {
		method: 'POST',
		headers: { ...headers, 'content-length': String(body.length), ...extra },
		body,
	})
	r.cf = { country: 'IN' }
	return insights(r, env, pub, t)
}
const read = (token, p = pub) =>
	insights(new Request(origin + '/api/insights', { headers: { ...headers, Authorization: token } }), env, p, now)
assert.equal(channel('https://t.co/a?private'), 'social')
assert.equal(channel('https://notx.com/'), 'other')
assert.equal(channel(''), 'direct')
assert.equal(counters(['open', 'phone', 'raw.example.org', 1], 'IN'), undefined)
assert.equal(counters(['end', 3, 1, -1, 2, 0, 0, 0]), undefined)
assert.equal(counters(['end', 30, 7, 4, -1, 0, 0, 0]), undefined)
assert.equal(counters(['end', 2, 1, 2, 2, 0, 0, 0, 'extra']), undefined)
assert.equal((await write(['end', 1801, 1, 2, 2, 1, 1, 0])).status, 400)
for (const extra of [{ Origin: 'https://elsewhere.test' }, { 'Sec-Fetch-Site': 'cross-site' }, { DNT: '1' }, { 'Sec-GPC': '1' }])
	assert.equal((await write(open, extra)).status, 403)
assert.equal((await write(open, { 'content-length': '999' })).status, 413)
limited = true
assert.equal((await write(open)).status, 429)
limited = false
assert.equal((await read('')).status, 403)
assert.equal((await read(signature(key, now - 61000))).status, 403)
assert.equal((await read(signature(generateKeyPairSync('ed25519').privateKey, now))).status, 403)
assert.equal((await read('', null)).status, 404)
assert.equal(rows.size, 0)
for (const v of [open, end, ['open', 'desktop', 'direct', 0], ['end', 4, -1, -1, -1, 0, 0, 1]])
	assert.equal((await write(v)).status, v[0] === 'open' ? 200 : 204)
const reply = await read(signature(key, now))
assert.equal(reply.status, 200)
assert.match(reply.headers.get('Cache-Control'), /no-store/)
const { rows: body, watching } = await reply.json()
assert.equal(watching, 2)
assert.equal((await (await write(['pulse'])).json()).watching, 3)
const restarted = new Counts(storage)
const active = async (t) => (await (await restarted.fetch(new Request('https://counts/read'), t)).json()).watching
assert.equal(await active(now + 59999), 3)
assert.equal(await active(now + 60000), 0)
assert.equal(alarm, now + 60000)
await restarted.alarm(alarm)
assert.equal(rows.has('presence'), false)
assert.equal(alarm, now + HOURS * H)
await counts.fetch(new Request('https://counts/add', { method: 'POST', body: '{"views":1}' }), now + H)
alarm = null
await counts.alarm(now + HOURS * H)
assert.equal(rows.size, 1)
assert.equal(alarm, now + (HOURS + 1) * H)
await counts.alarm(alarm)
assert.equal(rows.size, 0)

const row = (scriptName, status, requests, errors, t = now) => ({
	dimensions: { scriptName, status, datetimeHour: new Date(t).toISOString() },
	sum: { requests, errors },
})
const a = traffic(
	{
		workers: [
			row('other', 'success', 5, 0),
			row('tiny-blr', 'success', 7, 0),
			row('tiny-blr', 'exception', 1, 1),
			row('tiny-blr', 'success', 32, 0, now - 24 * H),
		],
		objects: [row('tiny-blr', 'clientDisconnected', 2, 2)],
	},
	now,
)
assert.deepEqual(a.quota, [
	['workers', 13, 100000],
	['objects', 2, 100000],
])
assert.deepEqual(a.hours[now], { workers: 8, objects: 2, errors: 1, disconnects: 2 })
assert.equal(traffic(null, now), null)
assert.ok(!page({ unsafe: '</script><script>alert(1)' }).includes('</script><script>alert(1)'))
console.log('insights: ok')
