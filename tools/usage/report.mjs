// The owner's usage report (docs/LAUNCH.md §6): how much of today's free Cloudflare allowance the account has used,
// Tiny BLR's own part of it, the last hour's rate, where that leads by the reset, and what to do at 70, 85 and 95%.
// Read-only: one query to Cloudflare's GraphQL Analytics API. Nothing here runs on the public page.
//
// usage: node tools/usage/report.mjs                    the report (needs CF_ACCOUNT_ID and CF_API_TOKEN)
//        node tools/usage/report.mjs --dry-run          prints the query it would send, sends nothing
//        node tools/usage/report.mjs --fixture f.json   the report from a saved answer instead of asking
//        node tools/usage/report.mjs --alert            also warns, once per step and UTC day (state in local/)
//        --now ISO-time                                 as if it were then (with --fixture)
//        --site URL                                     with --alert, also check the site's /api/health (one request
//                                                       a run; default https://tiny-blr.notacp.workers.dev; none: off)
// CF_API_TOKEN: an API token with only Account > Account Analytics > Read, for this account. Keep it in your own
// environment (e.g. local/usage.env, never committed), never on the page or in the Worker.
// USAGE_WEBHOOK (optional, off unless set): a URL each warning is POSTed to as JSON { text }; without it, warnings
// are printed. TINY_SCRIPT: the Worker's name (default tiny-blr).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assess, format, alertsDue, SITE_DOWN } from './usage.mjs'
import { checkHealth } from '../deploy/checks.mjs'

const HOUR = 3_600_000
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const STATE_FILE = path.join(root, 'local/usage-alerts.json')

/** The query: the account's Worker requests by script and hour, and its Durable Object requests by hour, today (UTC). */
export function query(now) {
	const day = new Date(now - (now % 86_400_000))
	return {
		query: `query ($account: String!, $start: Time!, $end: Time!, $date: Date!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workers: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $start, datetime_leq: $end }) { sum { requests errors } dimensions { scriptName datetimeHour } }
    objects: durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: { date_geq: $date }) { sum { requests } dimensions { datetimeHour } }
  } }
}`,
		variables: { account: process.env.CF_ACCOUNT_ID ?? '<CF_ACCOUNT_ID>', start: day.toISOString(), end: new Date(now).toISOString(), date: day.toISOString().slice(0, 10) },
	}
}

/**
 * The figures from an answer to query(): per metric { used, lastHour, newest, sampled }, and Tiny BLR's own Worker
 * requests. Anything missing is undefined, never 0. Only rows from today (UTC) are counted.
 */
export function summarise(answer, now, script = 'tiny-blr') {
	const acc = answer?.data?.viewer?.accounts?.[0]
	const dayStart = now - (now % 86_400_000)
	const lastHourStart = now - (now % HOUR) - HOUR
	const of = (rows) => {
		if (!Array.isArray(rows)) return {}
		const today = rows.filter((r) => Date.parse(r.dimensions?.datetimeHour) >= dayStart)
		const hours = today.map((r) => Date.parse(r.dimensions.datetimeHour))
		return {
			used: today.reduce((a, r) => a + (r.sum?.requests ?? 0), 0),
			lastHour: today.filter((r) => Date.parse(r.dimensions.datetimeHour) === lastHourStart).reduce((a, r) => a + (r.sum?.requests ?? 0), 0),
			newest: hours.length ? Math.max(...hours) + HOUR : undefined,
			sampled: true,
		}
	}
	const workers = of(acc?.workers)
	const objects = of(acc?.objects)
	const site = Array.isArray(acc?.workers) ? acc.workers.filter((r) => r.dimensions?.scriptName === script && Date.parse(r.dimensions.datetimeHour) >= dayStart).reduce((a, r) => a + (r.sum?.requests ?? 0), 0) : undefined
	return { workerRequests: acc ? workers : {}, objectRequests: acc ? objects : {}, site, errors: answer?.errors?.map((e) => e.message) }
}

/** What /api/health (undefined: no answer) says is wrong with the site itself, whatever its feeds do. */
export const siteFaults = (h) => checkHealth(h).filter((c) => !c.ok && !/^(adsb\.lol|FlyItalyADSB) (answering|not refusing)/.test(c.what)).map((c) => c.what)
/** adsb.lol's refusal while the Worker rests after it; undefined when none is known (it may only not have been asked). */
export const refusal = (h) => (h?.adsbLol?.restUntil ? h.feeds?.adsbLol?.error ?? 'resting' : undefined)

async function main() {
	const args = process.argv.slice(2)
	const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined)
	const now = opt('now') ? Date.parse(opt('now')) : Date.now()
	const q = query(now)
	if (args.includes('--dry-run')) return console.log(JSON.stringify(q, null, 2))
	let answer
	if (opt('fixture')) answer = JSON.parse(readFileSync(opt('fixture'), 'utf8'))
	else {
		if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) {
			console.error('Set CF_ACCOUNT_ID and CF_API_TOKEN (Account Analytics: Read), or use --fixture or --dry-run.')
			process.exit(2)
		}
		try {
			const res = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(q), signal: AbortSignal.timeout(20_000) })
			answer = await res.json().catch(() => ({ errors: [{ message: `HTTP ${res.status}, not JSON` }] }))
			if (!res.ok) answer.errors ??= [{ message: `HTTP ${res.status}` }]
		} catch (e) {
			answer = { errors: [{ message: e?.name === 'TimeoutError' ? 'no answer in 20 s' : 'Cloudflare could not be reached' }] }
		}
	}
	const s = summarise(answer, now, process.env.TINY_SCRIPT ?? 'tiny-blr')
	const assessed = ['workerRequests', 'objectRequests'].map((k) => assess(k, s[k], now))
	// The site itself, with --alert: is the API there, the limit on, adsb.lol's key in use and not refused? (Not with --fixture.)
	const site = opt('site') ?? 'https://tiny-blr.notacp.workers.dev'
	let siteFailed, refused
	if (args.includes('--alert') && !opt('fixture') && site !== 'none') {
		let h
		try {
			const r = await fetch(`${site}/api/health`, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'tiny-blr-usage' } })
			h = r.ok ? await r.json() : undefined
		} catch {}
		siteFailed = siteFaults(h)
		refused = refusal(h)
		console.log(siteFailed.length ? `Site: FAILING: ${siteFailed.join('; ')}` : 'Site: /api/health ok (limit on, adsb.lol key in use)')
		console.log(refused ? `adsb.lol: REFUSING: ${refused}` : 'adsb.lol: not known to be refusing')
	}
	console.log(format(assessed, { now, site: s.site }))
	if (s.errors?.length) console.log(`Cloudflare said: ${s.errors.join('; ')}`)
	if (s.errors?.length || assessed.some((a) => a.unknown)) process.exitCode = 1
	if (!args.includes('--alert')) return
	let state
	try {
		state = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
	} catch {}
	const { due, next } = alertsDue(state, assessed, now, siteFailed, refused)
	const delivered = []
	for (const d of due) {
		const old = d.a?.stale ? ` (figures ${Math.round((now - d.a.newest) / 3_600_000)} h old: at least this much)` : ''
		const text = !d.a ? `Tiny BLR: ${d.tier.act}${d.why ? ` (${d.why})` : ''}` : `Tiny BLR: ${d.a.pct.toFixed(0)}% of today's ${d.key === 'workerRequests' ? 'Worker' : 'Durable Object'} requests used${old} (${d.tier.level}). ${d.tier.act}`
		if (!process.env.USAGE_WEBHOOK) {
			console.log(`WARNING: ${text}`)
			delivered.push(d.key)
			continue
		}
		try {
			const r = await fetch(process.env.USAGE_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) })
			if (r.ok) delivered.push(d.key)
			else console.error(`The warning could not be delivered (HTTP ${r.status}); it is tried again next run.`)
		} catch {
			console.error('The warning could not be delivered; it is tried again next run.')
		}
	}
	// (A fixture is not today's real usage: what it warned of is not marked as sent.)
	if (opt('fixture')) return
	mkdirSync(path.dirname(STATE_FILE), { recursive: true })
	writeFileSync(STATE_FILE, JSON.stringify(next(delivered)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
