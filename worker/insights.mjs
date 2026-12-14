// A separate named object in the existing namespace. Never route these messages to the airport.
import { addressKey } from './api.mjs'

export const STORE = 'tiny-blr-insights-v1'
const HOUR = 3600000
export const HOURS = 168
const reply = (status, data) =>
	new Response(data ? JSON.stringify(data) : null, {
		status,
		headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' },
	})

// Only a fixed vocabulary and bounded whole seconds cross the object boundary.
export function counters(v, country) {
	if (!Array.isArray(v)) return
	if (v.length === 1 && v[0] === 'pulse') return { pulse: 1 }
	if (v[0] === 'open' && v.length === 4) {
		const [, device, source, first] = v
		if (!['phone', 'desktop'].includes(device) || !['direct', 'search', 'social', 'other'].includes(source) || ![0, 1, 2].includes(first))
			return
		const result = { views: 1, [device]: 1, [source]: 1, first: Number(first === 1), unknown: Number(first === 2) }
		if (/^[A-Z]{2}$/.test(country ?? '') && country !== 'XX') result['country_' + country] = 1
		return result
	}
	if (v[0] !== 'end' || v.length !== 8) return
	const [, seconds, map, flight, moving, follows, actions, error] = v
	if (
		!v.slice(1).every(Number.isInteger) ||
		seconds < 0 ||
		seconds > 1800 ||
		map < -1 ||
		map > seconds ||
		flight < -1 ||
		flight > seconds ||
		(flight >= 0 && (map < 0 || flight < map)) ||
		moving < -1 ||
		moving > seconds ||
		(moving >= 0 && (flight < 0 || moving < flight)) ||
		follows < 0 ||
		follows > 50 ||
		actions < 0 ||
		actions > 100 ||
		![0, 1].includes(error)
	)
		return
	return {
		ends: 1,
		seconds,
		maps: Number(map >= 0),
		mapTime: Math.max(0, map),
		flights: Number(flight >= 0),
		flightTime: Math.max(0, flight),
		moving: Number(moving >= 0),
		moveTime: Math.max(0, moving),
		follows,
		actions,
		failed: error,
	}
}

export async function insights(req, env, publicKey, now = Date.now()) {
	const url = new URL(req.url)
	const read = url.pathname === '/api/insights'
	if (!publicKey || url.search) return reply(404)
	if (req.method !== (read ? 'GET' : 'POST')) return reply(405)
	try {
		if (
			!read &&
			(req.headers.get('Origin') !== url.origin ||
				req.headers.get('Sec-Fetch-Site') !== 'same-origin' ||
				req.headers.get('DNT') === '1' ||
				req.headers.get('Sec-GPC') === '1')
		)
			return reply(403)
		const ip = addressKey(req.headers.get('CF-Connecting-IP'))
		if (!ip || !(await env.PER_ADDRESS.limit({ key: 'insights-' + (read ? 'read' : 'write') + ':' + ip })).success) return reply(429)
		let body
		if (read) {
			const auth = req.headers.get('Authorization')?.match(/^Signature (\d{13})\.([\w+/]{86}==)$/)
			if (!auth || Math.abs(now - Number(auth[1])) > 60000) return reply(403)
			const key = await crypto.subtle.importKey('jwk', publicKey, 'Ed25519', false, ['verify'])
			const signature = Uint8Array.from(atob(auth[2]), (c) => c.charCodeAt(0))
			if (!(await crypto.subtle.verify('Ed25519', key, signature, new TextEncoder().encode(STORE + '.' + auth[1])))) return reply(403)
		} else {
			if (!/^\d{1,3}$/.test(req.headers.get('Content-Length') ?? '') || Number(req.headers.get('Content-Length')) > 100) return reply(413)
			const counts = counters(await req.json().catch(() => null), req.cf?.country)
			if (!counts) return reply(400)
			body = JSON.stringify(counts)
		}
		const store = env.FIELD.get(env.FIELD.idFromName(STORE))
		return await store.fetch('https://counts/' + (read ? 'read' : 'add'), { method: req.method, body })
	} catch {
		return reply(503)
	}
}

const bucket = (now) => Math.floor(now / HOUR)
const key = (n) => 'hour:' + n
// One total per second over the trailing minute. Persist the small ring across evictions.
// The alarm clears it after the final check-in, even when nobody visits again.
function recent(entries, now) {
	const second = Math.floor(now / 1000)
	return new Map((entries ?? []).filter(([s]) => s > second - 60 && s <= second))
}
const total = (slots) => [...slots.values()].reduce((sum, n) => sum + n, 0)
export class Counts {
	constructor(storage) {
		this.storage = storage
	}
	async fetch(req, now = Date.now()) {
		const s = this.storage
		const hour = bucket(now)
		if (req.url === 'https://counts/read' && req.method === 'GET') {
			const rows = await s.list({ prefix: 'hour:' })
			const watching = total(recent(await s.get('presence'), now))
			return reply(200, {
				watching,
				rows: [...rows].map(([k, v]) => [Number(k.slice(5)) * HOUR, v]).filter(([t]) => t > (hour - HOURS) * HOUR),
			})
		}
		if (req.url !== 'https://counts/add' || req.method !== 'POST') return reply(404)
		const counts = await req.json()
		const watching = await s.transaction(async (txn) => {
			let next = (hour + HOURS) * HOUR
			let n
			if (counts.pulse || counts.views) {
				const slots = recent(await txn.get('presence'), now)
				const sec = Math.floor(now / 1000)
				slots.set(sec, (slots.get(sec) ?? 0) + 1)
				await txn.put('presence', [...slots])
				next = now + 60000
				n = total(slots)
			}
			if (!counts.pulse) {
				const row = (await txn.get(key(hour))) ?? {}
				for (const [k, v] of Object.entries(counts)) row[k] = (row[k] ?? 0) + v
				await txn.put(key(hour), row)
			}
			const alarm = await txn.getAlarm()
			if (alarm === null || alarm > next) await txn.setAlarm(next)
			return n
		})
		return watching === undefined ? reply(204) : reply(200, { watching: watching < 2 ? null : Math.min(watching, 100) })
	}
	async alarm(now = Date.now()) {
		await this.storage.transaction(async (txn) => {
			let next = Infinity
			const presence = await txn.get('presence')
			const slots = recent(presence, now)
			if (slots.size) next = (Math.max(...slots.keys()) + 60) * 1000
			else if (presence) await txn.delete('presence')
			// Keys are fixed-width epoch hours. Only inspect the oldest until it is current.
			for (;;) {
				const oldest = (await txn.list({ prefix: 'hour:', limit: 1 })).keys().next().value
				if (!oldest) break
				const expires = (Number(oldest.slice(5)) + HOURS) * HOUR
				if (expires > now) {
					next = Math.min(next, expires)
					break
				}
				await txn.delete(oldest)
			}
			if (Number.isFinite(next)) await txn.setAlarm(next)
		})
	}
}
