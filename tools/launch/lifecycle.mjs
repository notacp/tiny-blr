// The hosted object's whole life, simulated: the real worker/field.mjs (and so the real World) in Node, with stand-in
// storage that keeps its alarm, an object put away after a rest and started afresh from what it stored (as Cloudflare
// does, docs/LAUNCH.md §4), the Worker's own shared answer (worker/api.mjs), feeds answered from a recording at the
// recording's own times, and pages that ask every 15 s and draw as public/app.js draws. Nothing is asked of the network.
// For measuring how soon a visitor sees real aircraft after the object has rested (docs/LAUNCH.md §10), and for
// test/lifecycle.mjs.
// usage: [ROOT=checkout] node tools/launch/lifecycle.mjs [--polls file.ndjson] [--plan plan.json (cases(), default FIXTURE_PLAN)]
//        [--evict s, default 140] [--grace s] [--empty] [--json out.json]
//        prints a table of first-aircraft times by idle duration, before (grace 0) and with the grace given.
import { register } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { toLatLon } from '../../public/shared/geo.js'
import { at } from '../../public/shared/line.js'
import { fadeAt } from '../../public/shared/skips.js'

register('../../test/support/hooks.mjs', import.meta.url)
// ROOT=dir: the checkout whose object (worker/, src/) is run, to compare one revision with another on the same input.
const root = process.env.ROOT ? new URL(`file://${process.env.ROOT.replace(/\/?$/, '/')}`) : new URL('../../', import.meta.url)
const { Field } = await import(new URL('worker/field.mjs', root).href)
const { createApi } = await import(new URL('worker/api.mjs', root).href)

/** How often the hosted page asks, in ms (public/app.js HOSTED_POLL_MS). */
const PAGE_MS = 15_000
/** Seconds after the visit's first ask at which the aircraft on the page are counted. */
export const MARKS = [15, 30, 60, 90, 180]
/** An aircraft drawn at a time more than this after it was last heard (ms) is old, not live: World HOSTED_MAX_MS. */
const STALE_MS = 150_000
/** An adsb.lol answer leaves out an aircraft it has not heard for this long, in ms. */
const HEARD_MS = 60_000

/** The polls of a recording (one JSON line each, as data/positions.ndjson) in which adsb.lol answered, oldest first. */
export const readPolls = (file) =>
	readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l))
		.filter((p) => p.reports.some((r) => r.src === 'adsbLol'))
		.sort((a, b) => a.now - b.now)

/**
 * adsb.lol's answer at `now` (ms), from a recording: the newest recorded poll at or before `now`, its adsb.lol reports
 * put back into the ADS-B Exchange v2 shape src/feeds.mjs reads, each at the time it was really heard (seen_pos).
 * `polls` sorted by time; `empty`: the feed answers with no aircraft.
 */
function answerAt(polls, now, empty) {
	let lo = -1
	for (let a = 0, b = polls.length - 1; a <= b; ) {
		const m = (a + b) >> 1
		if (polls[m].now <= now) (lo = m), (a = m + 1)
		else b = m - 1
	}
	const p = lo >= 0 && now - polls[lo].now < HEARD_MS && !empty ? polls[lo] : undefined
	const ac = (p?.reports ?? [])
		.filter((r) => r.src === 'adsbLol' && now - r.t < HEARD_MS && r.t <= now)
		.map((r) => {
			const [lat, lon] = toLatLon(r.x, r.y)
			return { hex: r.hex, flight: r.callsign, r: r.reg, t: r.type, category: r.cat, lat, lon, alt_baro: r.ground ? 'ground' : r.altFt, gs: r.gs / 0.514444, track: r.trk, baro_rate: ((r.vs ?? 0) * 60) / 0.3048, nac_p: r.acc, seen_pos: (now - r.t) / 1000 }
		})
	return { now: now / 1000, total: ac.length, ac }
}

/**
 * Storage as a Durable Object's: values kept as structured clones, the alarm kept with them, every read and write
 * counted with its size (bytes of JSON, roughly what SQLite stores). `failNext`: the next put throws once, as a
 * write that does not happen when the object is stopped partway.
 */
export function storage() {
	const kept = new Map()
	const s = { kept, alarm: null, reads: 0, writes: 0, bytesWritten: 0, failNext: false }
	s.api = {
		get: async (k) => {
			s.reads++
			return structuredClone(kept.get(k))
		},
		put: async (k, v) => {
			if (s.failNext) {
				s.failNext = false
				throw new Error('stopped partway')
			}
			const all = typeof k === 'string' ? { [k]: v } : k
			for (const [a, b] of Object.entries(all)) {
				s.writes++
				s.bytesWritten += JSON.stringify(b ?? null).length
				kept.set(a, structuredClone(b))
			}
		},
		delete: async (k) => kept.delete(k),
		getAlarm: async () => s.alarm,
		setAlarm: async (t) => (s.alarm = t),
		deleteAlarm: async () => (s.alarm = null),
	}
	return s
}

/**
 * Runs the object through `visits` ([{ at, for, hidden: [[from, to], …], onAnswer(answer, clock) }], ms) against `polls`,
 * from `start` to `end` (ms). `evictMs`: an object that has had no request and no alarm for this long is put away, and the next request or
 * alarm starts it afresh from storage (Cloudflare: 70 to 140 s, or about 10 s for one that may hibernate).
 * `restarts`: moments (ms) the object is stopped whatever it is doing (a deploy, a moved object), losing what it has
 * not yet written. `env`: the Worker's settings. `empty`: the feed has no aircraft. `store`: storage to start from (for
 * an object that already has state, and to carry one run on into another). Returns each visit's page, as measured,
 * and the counts. `handoff`: the object is not let go at `end`; the result's `serve(req)` answers /api/ from then on
 * with the clock running in real time from `end` (tools/launch/hosted.mjs MODE=return), alarms and putting away as
 * before.
 */
export async function lifecycle({ polls, visits, start, end, evictMs = 140_000, restarts = [], env = {}, empty = false, store = storage(), stepMs = 100, handoff = false }) {
	let clock = start
	const realNow = Date.now
	const realFetch = globalThis.fetch
	const realLog = console.log
	const asked = {}
	const counts = { alarms: 0, objectFetches: 0, starts: 0, evictions: 0, restarts: 0, feedAsks: 0 }
	let field = null
	let lastActive = clock
	const wake = () => {
		if (!field) {
			counts.starts++
			field = new Field({ blockConcurrencyWhile: (fn) => fn(), storage: store.api }, { FEEDS: 'adsbLol', ADSB_LOL_KEY: 'stand-in', ...env })
		}
		lastActive = clock
		return field
	}
	const env2 = { FIELD: { idFromName: (n) => n, get: () => ({ fetch: async (url) => (counts.objectFetches++, wake().fetch(new Request(url))) }) } }
	const api = createApi({ airport: '{}', now: () => clock })
	const pages = visits.map((v) => ({ ...v, next: v.at, answer: undefined, gotAt: 0, shown: undefined, out: newOut() }))
	Date.now = () => clock
	console.log = () => {}
	globalThis.fetch = async (url) => {
		const u = new URL(String(url?.url ?? url))
		asked[u.hostname] = (asked[u.hostname] ?? 0) + 1
		if (u.hostname === 'api.adsb.lol') {
			counts.feedAsks++
			return new Response(JSON.stringify(answerAt(polls, clock, empty)), { headers: { 'Content-Type': 'application/json' } })
		}
		return new Response('', { status: 404 })
	}
	const restartsLeft = restarts.slice().sort((a, b) => a - b)
	const step = async () => {
			if (restartsLeft.length && clock >= restartsLeft[0]) {
				restartsLeft.shift()
				if (field) (field = null), counts.restarts++
			}
			if (field && clock - lastActive > evictMs) (field = null), counts.evictions++
			if (store.alarm !== null && store.alarm <= clock) {
				store.alarm = null
				counts.alarms++
				const f = wake()
				try {
					await f.alarm({ retryCount: 0 })
				} catch {
					// (A failed alarm is tried again by Cloudflare: here, at once.)
					store.alarm = clock + 1
				}
				lastActive = clock
			}
			for (const pg of pages) {
				const shownNow = clock >= pg.at && clock < pg.at + pg.for && !(pg.hidden ?? []).some(([a, b]) => clock >= a && clock < b)
				if (shownNow && clock >= pg.next) {
					pg.next = clock + PAGE_MS
					const r = await api.fetch(new Request('https://tiny-blr.test/api/live', { headers: { 'cf-connecting-ip': '198.51.100.1' } }), env2)
					if (r.status === 200) (pg.answer = JSON.parse(await r.text())), (pg.gotAt = clock), pg.onAnswer?.(pg.answer, clock)
				} else if (!shownNow && clock >= pg.at && pg.next < clock) pg.next = clock
				if (shownNow && pg.answer && (clock - pg.at) % 1000 < stepMs) look(pg, clock)
			}
	}
	const restore = () => {
		Date.now = realNow
		globalThis.fetch = realFetch
		console.log = realLog
	}
	try {
		for (; clock <= end; clock += stepMs) await step()
	} catch (e) {
		restore()
		throw e
	} finally {
		if (!handoff) restore()
	}
	const lol = store.kept.get('lol')
	const out = { visits: pages.map((p) => p.out), counts: { ...counts, asked, reads: store.reads, writes: store.writes, bytesWritten: store.bytesWritten, stateBytes: JSON.stringify(store.kept.get('state') ?? null).length, lolAsked: lol?.n }, store }
	if (!handoff) return out
	// From here the clock stands at `end` until the first ask, then runs in real time, stepped every stepMs; each /api/
	// ask is answered at it, one at a time.
	pages.length = 0
	let t0
	const now = () => (t0 === undefined ? clock : (clock = end + (realNow() - t0)))
	let busy = Promise.resolve()
	const timer = setInterval(() => (busy = busy.then(() => (now(), step()))), stepMs)
	const serve = (req) => (busy = busy.then(() => ((t0 ??= realNow()), now(), api.fetch(req, env2))))
	return { ...out, counts, serve, stop: () => (clearInterval(timer), restore()) }
}

function newOut() {
	return { delay: undefined, delayEnd: undefined, firstAny: undefined, firstParked: undefined, firstLive: undefined, firstMoving: undefined, staleHeld: 0, falseLive: 0, saidNone: 0, said: [], at: {} }
}

/**
 * What the page draws at `clock`, as public/app.js draws it: its clock set by the answer's `now`, drawn behind by the
 * delay it was sent plus `kept` and its own 15 s (followed by at most 0.1 s a second), an aircraft drawn only once
 * the time drawn reaches its line's start, parked aircraft drawn as soon as they come. Counted from the visit's first
 * ask, in s. An aircraft last heard long before the time drawn (STALE_MS) is drawn, but not live: `held`.
 */
function look(pg, clock) {
	const d = pg.answer
	const want = (d.delay ?? 12) + (d.kept !== undefined ? (d.kept + PAGE_MS) / 1000 : 0)
	pg.shown = pg.shown === undefined ? want : pg.shown + Math.max(-0.1, Math.min(0.1, want - pg.shown))
	const t = (d.now + clock - pg.gotAt) / 1000 - pg.shown
	const s = Math.round((clock - pg.at) / 1000)
	const o = pg.out
	o.delay ??= d.delay
	o.delayEnd = d.delay
	let live = 0
	let moving = 0
	let held = 0
	const starts = []
	for (const ac of d.aircraft) {
		const p = ac.path
		if (!p?.length) continue
		starts.push(p[0][0])
		if (t < p[0][0] || fadeAt(ac.skips, t) === 0) continue
		// Last heard further before the time drawn than the hosted page is ever behind (World HOSTED_MAX_MS): an old line
		// held at its end, not live traffic.
		if (!(ac.heard >= t * 1000 - STALE_MS)) {
			held++
			continue
		}
		live++
		if (at(p, t, 1).v > 2) moving++
	}
	const parked = d.parked?.length ?? 0
	const items = live + held + parked
	// The page's own word on the live line (public/app.js renderHud), from the same answer.
	const drawn = (d.now + clock - pg.gotAt) - pg.shown * 1000
	const first = starts.length ? Math.min(...starts) * 1000 : undefined
	const word = first > drawn && !items ? 'catching' : !starts.length && !items && (d.gatheringSince ?? d.watching) > drawn ? 'gathering' : !items ? 'none' : 'live'
	if (o.said.at(-1)?.[1] !== word) o.said.push([s, word])
	if (word === 'none') o.saidNone++
	if (held) o.staleHeld++
	if (word === 'live' && !live && !parked) o.falseLive++
	if (items && o.firstAny === undefined) o.firstAny = s
	if (parked && o.firstParked === undefined) o.firstParked = s
	if (live && o.firstLive === undefined) o.firstLive = s
	if (moving && o.firstMoving === undefined) o.firstMoving = s
	for (const m of MARKS) if (s === m) o.at[m] = { live, moving, held, parked }
}

/**
 * The cases of docs/LAUNCH.md §10, each as a fresh object, from `plan` (times in ms, or ISO strings):
 * - `warm`: [a, b]: one viewer from a for 16 minutes, the visitor measured arrives at b;
 * - `first`: a first start, nothing stored, the visitor at that time;
 * - `returns`: [[label, a, b], …]: a viewer watches 2 minutes from a, leaves, and comes back at b.
 * Each measured visit is watched for 3 minutes. Every visit must fall where the recording has traffic throughout
 * (holes in a recording would be read as a quiet airport).
 */
export async function cases(polls, plan, { evictMs = 140_000, env = {}, empty = false } = {}) {
	const ms = (x) => (typeof x === 'string' ? Date.parse(x) : x)
	const MIN = 60_000
	const V = 3 * MIN + 1000
	const out = {}
	const run = async (visits, start, extra = {}) => {
		const r = await lifecycle({ polls, visits, start, end: visits.at(-1).at + V, evictMs, env, empty, ...extra })
		return { ...r.visits.at(-1), feedAsks: r.counts.feedAsks, alarms: r.counts.alarms, starts: r.counts.starts }
	}
	if (plan.warm) {
		const [a, b] = plan.warm.map(ms)
		out.warm = await run([{ at: a, for: b - a + V }, { at: b, for: V }], a)
	}
	if (plan.first) out.first = await run([{ at: ms(plan.first), for: V }], ms(plan.first))
	for (const [label, a, b] of plan.returns ?? []) out[label] = await run([{ at: ms(a), for: 2 * MIN }, { at: ms(b), for: V }], ms(a))
	return out
}

/** For the committed fixture (tools/fixtures/positions.ndjson): traffic every 6 s from 03:36 to 03:44 and 04:37 to 04:41 UTC. */
export const FIXTURE_PLAN = {
	warm: ['2026-11-30T03:36:10Z', '2026-11-30T03:40:30Z'],
	first: '2026-11-30T03:40:30Z',
	returns: [
		['1 min', '2026-11-30T03:36:10Z', '2026-11-30T03:39:10Z'],
		['3 min', '2026-11-30T03:36:10Z', '2026-11-30T03:41:10Z'],
		['59 min', '2026-11-30T03:36:10Z', '2026-11-30T04:37:10Z'],
	],
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2)
	const opt = (n, f) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : f)
	const polls = readPolls(opt('polls', fileURLToPath(new URL('../fixtures/positions.ndjson', import.meta.url))))
	const evictMs = +opt('evict', 140) * 1000
	const grace = opt('grace')
	const plan = opt('plan') ? JSON.parse(readFileSync(opt('plan'), 'utf8')) : FIXTURE_PLAN
	const empty = args.includes('--empty')
	const runs = { before: await cases(polls, plan, { evictMs, empty, env: { IDLE_GRACE_MS: '0' } }) }
	if (grace !== undefined) runs.after = await cases(polls, plan, { evictMs, empty, env: { IDLE_GRACE_MS: String(+grace * 1000) } })
	const cell = (v) => (v === undefined ? '–' : String(v))
	console.log(`evict after ${evictMs / 1000} s idle; times in s from the visit's first ask; live/moving/held/parked at ${MARKS.join(', ')} s`)
	for (const [name, r] of Object.entries(runs)) {
		console.log(`\n${name}`)
		console.log('case | starts | delay s | any | parked | live | moving | held steps | "none" steps | false live | at marks')
		for (const [k, o] of Object.entries(r)) console.log([k, o.starts, `${Math.round(o.delay)}→${Math.round(o.delayEnd)}`, cell(o.firstAny), cell(o.firstParked), cell(o.firstLive), cell(o.firstMoving), o.staleHeld, o.saidNone, o.falseLive, MARKS.map((m) => (o.at[m] ? `${o.at[m].live}/${o.at[m].moving}/${o.at[m].held}/${o.at[m].parked}` : '–')).join(' ')].join(' | '))
	}
	if (opt('json')) writeFileSync(opt('json'), JSON.stringify(runs, null, 1))
}
