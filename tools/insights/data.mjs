import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import { owner, signature } from './key.mjs'
import { SITE } from '../deploy/verify.mjs'
import { query } from '../usage/report.mjs'
import { LIMITS } from '../usage/usage.mjs'
const HOUR = 3600000
const options = () => ({ redirect: 'error', signal: AbortSignal.timeout(12000) })

// Only return Tiny BLR's hourly totals and account-wide daily quota use. No other script names.
export function traffic(acc, now) {
	const day = now - (now % (24 * HOUR))
	if (!Array.isArray(acc?.workers) || !Array.isArray(acc.objects)) return null
	const hours = {}
	const quota = []
	for (const [kind, key] of [
		['workers', 'workerRequests'],
		['objects', 'objectRequests'],
	]) {
		let used = 0
		if (acc[kind].length >= 10000) return null
		for (const { dimensions: d, sum } of acc[kind]) {
			const t = Date.parse(d.datetimeHour)
			if (!Number.isFinite(t) || !Number.isFinite(sum.requests)) return null
			if (t >= day) used += sum.requests
			if (d.scriptName !== 'tiny-blr') continue
			const row = (hours[t] ??= { workers: 0, objects: 0, errors: 0, disconnects: 0 })
			row[kind] += sum.requests
			if (d.status === 'clientDisconnected') row.disconnects += sum.requests
			else row.errors += sum.errors ?? 0
		}
		quota.push([kind, used, LIMITS[key]])
	}
	// Active time is returned in microseconds. Estimate at the project's 128 MB allocation.
	if (Array.isArray(acc.duration) && acc.duration.every((r) => Number.isFinite(r.sum?.activeTime))) {
		const seconds = acc.duration.reduce((sum, r) => sum + r.sum.activeTime, 0) / 1e6
		quota.push(['duration', Math.round(seconds * 0.128), 13000])
	}
	const latest = Math.max(...Object.keys(hours).map(Number))
	return { hours, quota, stale: now - latest > 4 * HOUR }
}

async function cloud(now) {
	const { CF_ACCOUNT_ID, CF_API_TOKEN } = parseEnv(readFileSync(new URL('../../local/usage.env', import.meta.url), 'utf8'))
	if (!CF_ACCOUNT_ID || !CF_API_TOKEN) return null
	const q = query(now)
	q.variables.account = CF_ACCOUNT_ID
	q.variables.start = new Date(now - (now % HOUR) - 167 * HOUR).toISOString()
	q.variables.since = q.variables.start.slice(0, 10)
	q.query = `query ($account: String!, $start: Time!, $end: Time!, $date: Date!, $since: Date!) {
		viewer { accounts(filter: { accountTag: $account }) {
			workers: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $start, datetime_leq: $end }) {
				sum { requests errors } dimensions { scriptName datetimeHour status }
			}
			objects: durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: { date_geq: $since }) {
				sum { requests errors } dimensions { scriptName datetimeHour status }
			}
			duration: durableObjectsPeriodicGroups(limit: 24, filter: { date_geq: $date }) {
				sum { activeTime } dimensions { datetimeHour }
			}
		} }
	}`
	const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
		...options(),
		method: 'POST',
		headers: { Authorization: 'Bearer ' + CF_API_TOKEN, 'Content-Type': 'application/json' },
		body: JSON.stringify(q),
	})
	if (!r.ok) return null
	const j = await r.json()
	return j.errors?.length ? null : traffic(j.data?.viewer?.accounts?.[0], now)
}

async function visitors(now) {
	const key = owner()
	if (!key) return { status: 'disabled' }
	const r = await fetch(SITE + '/api/insights', { ...options(), headers: { Authorization: signature(key, now) } })
	if (r.status === 404) return { status: 'pending' }
	if (!r.ok) return { status: 'unavailable' }
	const { rows, watching } = await r.json()
	if (!Array.isArray(rows)) return { status: 'unavailable' }
	return { status: 'active', watching, hours: Object.fromEntries(rows) }
}

async function health() {
	// /live would wake the feeds and spend the owner's daily allowance.
	const r = await fetch(SITE + '/api/health', options())
	if (!r.ok) return null
	const h = await r.json()
	if (!Number.isInteger(h.tracks) || !h.feeds || !h.worker) return null
	const feeds = ['adsbLol', 'flyItaly', 'weather', 'routes'].map((k) => [k, h.feeds[k]?.ok ?? null, h.feeds[k]?.at ?? null])
	return {
		tracks: h.tracks,
		feeds,
		limiter: h.worker.limiter === 'on' && !h.worker.limiterErrors,
		asked: h.adsbLol?.asked,
		day: h.adsbLol?.day,
		limit: h.adsbLol?.of,
		grace: h.adsbLol?.grace,
	}
}

export async function snapshot() {
	const now = Date.now()
	const [cf, site, views] = await Promise.all([
		cloud(now).catch(() => null),
		health().catch(() => null),
		visitors(now).catch(() => ({ status: 'unavailable' })),
	])
	return { now, cf, site, views }
}
