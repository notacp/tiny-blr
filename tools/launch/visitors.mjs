// Many visitors at once, simulated: each one the page's own loops (public/shared/net.js: /api/live every 15 s, the
// Flights board while open, the waits after a failure) asking the Worker's own /api/ code (worker/api.mjs), on a clock
// of its own, with a stand-in object (answering in OBJECT_MS of real time) and a stand-in limit (counted in whole
// minutes per key, as wrangler.toml sets it). Nothing leaves this process. It says how many asks each route had, how
// many were turned away (429) or failed otherwise, how many reached the object, and how long the Worker took (real ms,
// the stand-in object's wait included; no network).
// usage: node tools/launch/visitors.mjs: the table of docs/LAUNCH.md §5.
import { pathToFileURL } from 'node:url'
import { createApi } from '../../worker/api.mjs'
import { createPoller, getJson } from '../../public/shared/net.js'

/** The stand-in object's answer time, in real ms. */
export const OBJECT_MS = 20
const HOSTED_POLL_MS = 15_000
const BOARD_MS = 20_000
const BOARD_EMPTY_MS = 5 * 60_000

/** A clock of its own: timers run in order of when they fall due, each once whatever it started has been answered. */
function fakeClock(start = Date.UTC(2026, 11, 12, 6)) {
	const timers = new Map()
	let seq = 1
	const c = {
		t: start,
		now: () => c.t,
		setTimeout: (fn, ms) => (timers.set(seq, { at: c.t + Math.max(0, ms || 0), fn, id: seq }), seq++),
		clearTimeout: (id) => timers.delete(id),
		pending: new Set(),
		/** Runs every timer falling due up to `until`, each after what the last one started has settled. */
		async run(until) {
			for (;;) {
				let due
				for (const x of timers.values()) if (x.at <= until && (!due || x.at < due.at || (x.at === due.at && x.id < due.id))) due = x
				if (!due) break
				timers.delete(due.id)
				c.t = Math.max(c.t, due.at)
				due.fn()
				// (What the answers set going, timers included, runs before the next timer is looked for.)
				do {
					while (c.pending.size) await Promise.all([...c.pending])
					for (let k = 0; k < 3; k++) await new Promise((r) => setImmediate(r))
				} while (c.pending.size)
			}
			c.t = until
		},
	}
	return c
}

/**
 * One simulated period. `visitors`: how many; `arrive`: 'together' or 'staggered' (spread evenly over `spreadMs`);
 * `stayMs`: how long each stays; `flights`: the share with the Flights panel open throughout; `oneAddress`: all behind
 * one address (else each its own); `limit`: the limit per key a minute (0: no limiter); `isolates`: how many Worker
 * instances the visitors are spread over; `hammer`: one more asker, /api/live every 250 ms from an address of its own.
 */
export async function simulate({ visitors = 10, arrive = 'staggered', spreadMs = 5 * 60_000, stayMs = 10 * 60_000, flights = 0, oneAddress = false, limit = 120, isolates = 1, hammer = false, objectFails = false } = {}) {
	const clock = fakeClock()
	const t0 = clock.t
	const object = { live: 0, board: 0, health: 0 }
	const env = {
		FIELD: {
			idFromName: (n) => n,
			get: () => ({
				fetch: async (url) => {
					const route = new URL(url).pathname.slice(1)
					object[route]++
					await new Promise((r) => setTimeout(r, OBJECT_MS))
					if (objectFails) return new Response('', { status: 500 })
					const body = route === 'live' ? { feeds: {}, hosted: true, kept: 30_000, delay: 60, aircraft: [], now: clock.now() } : route === 'board' ? { now: clock.now(), arrivals: [], departures: [] } : { count: {} }
					return new Response(JSON.stringify(body), { headers: { 'X-Until': String(clock.now() + 13_000) } })
				},
			}),
		},
	}
	if (limit) {
		const counts = new Map()
		env.PER_ADDRESS = {
			limit: async ({ key }) => {
				const k = `${key}@${Math.floor(clock.now() / 60_000)}`
				counts.set(k, (counts.get(k) ?? 0) + 1)
				return { success: counts.get(k) <= limit }
			},
		}
	}
	const apis = Array.from({ length: isolates }, () => createApi({ airport: '{"map":true}', now: clock.now }))
	const asks = {}
	const latency = []
	const tally = (route, status) => {
		const a = (asks[route] ??= { n: 0, limited: 0, failed: 0 })
		a.n++
		if (status === 429) a.limited++
		else if (status !== 200) a.failed++
	}
	/** A visitor's fetch: the Worker's handler, timed, with Cloudflare's address header. */
	const fetcher = (who, api) => (url) => {
		const p = (async () => {
			const start = performance.now()
			const res = await api.fetch(new Request(`https://tiny-blr.test${url}`, { headers: { 'cf-connecting-ip': who } }), env)
			latency.push(performance.now() - start)
			tally(new URL(url, 'https://x').pathname, res.status)
			return res
		})()
		clock.pending.add(p)
		p.finally(() => clock.pending.delete(p))
		return p
	}
	const pages = []
	for (let i = 0; i < visitors; i++) {
		const at = t0 + (arrive === 'together' ? 0 : Math.round((i * spreadMs) / visitors))
		const who = oneAddress ? '192.0.2.1' : `198.51.100.${i % 256}`
		const fetchFn = fetcher(who, apis[i % isolates])
		const page = { gone: false, board: undefined, failed: 0 }
		const open = i < Math.round(visitors * flights)
		page.live = createPoller({
			clock,
			every: () => HOSTED_POLL_MS,
			hidden: () => page.gone,
			run: async () => {
				const r = await getJson('/api/live', { clock, fetchFn, valid: (d) => Array.isArray(d?.aircraft) })
				if (!r.ok) page.failed++
				return r
			},
		})
		page.boards = createPoller({
			clock,
			every: () => (page.board && !page.board.arrivals.length && !page.board.departures.length ? BOARD_EMPTY_MS : BOARD_MS),
			hidden: () => page.gone,
			active: () => open,
			run: async () => {
				const r = await getJson('/api/board', { clock, fetchFn, valid: (b) => Array.isArray(b?.arrivals) })
				if (r.ok) page.board = r.body
				return r
			},
		})
		clock.setTimeout(() => {
			fetchFn('/api/airport')
			page.live.kick()
			page.boards.kick()
		}, at - t0)
		clock.setTimeout(() => {
			page.gone = true
			page.live.stop()
			page.boards.stop()
		}, at - t0 + stayMs)
		pages.push(page)
	}
	if (hammer) {
		const fetchFn = fetcher('203.0.113.9', apis[0])
		const end = t0 + spreadMs + stayMs
		const again = () => clock.now() < end && (fetchFn('/api/live'), clock.setTimeout(again, 250))
		clock.setTimeout(again, 0)
	}
	await clock.run(t0 + (arrive === 'together' ? 0 : spreadMs) + stayMs + 1000)
	latency.sort((a, b) => a - b)
	const q = (p) => (latency.length ? Math.round(latency[Math.min(latency.length - 1, Math.floor(p * latency.length))] * 10) / 10 : 0)
	// pagesFailed: the visitors' pages that had an ask of /api/live fail or turned away (the hammering client is not one).
	return { asks, object, p50: q(0.5), p95: q(0.95), pagesFailed: pages.filter((p) => p.failed).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const rows = []
	for (const visitors of [1, 10, 50, 100])
		for (const arrive of ['staggered', 'together'])
			for (const [label, o] of [['own addresses', {}], ['one address', { oneAddress: true }], ['one address, Flights open', { oneAddress: true, flights: 1 }], ['own addresses + a hammering client', { hammer: true }]]) {
				const r = await simulate({ visitors, arrive, ...o })
				const all = Object.values(r.asks).reduce((a, x) => ({ n: a.n + x.n, limited: a.limited + x.limited, failed: a.failed + x.failed }), { n: 0, limited: 0, failed: 0 })
				rows.push(`| ${visitors} | ${arrive} | ${label} | ${all.n} | ${r.asks['/api/live']?.n ?? 0} | ${r.asks['/api/board']?.n ?? 0} | ${all.limited} | ${all.failed} | ${r.object.live + r.object.board} | ${r.p50} | ${r.p95} |`)
			}
	console.log('| visitors | arrival | addresses | Worker requests | live | board | 429 | other failures | reached the object | p50 ms | p95 ms |\n|---|---|---|---|---|---|---|---|---|---|---|\n' + rows.join('\n'))
}
