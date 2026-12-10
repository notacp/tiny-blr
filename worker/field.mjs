// The airport, as one Durable Object (docs/HOSTING.md §4.1): it holds the World, asks the feeds while someone watches,
// and keeps what it learns in its own storage. It works in alarms, each kept short for Cloudflare's 10 ms of CPU: one
// takes a poll in (World.ingest, with the aircraft put off), then each brings one aircraft up to date or re-plans one
// (World.updateNext), PIECE_MS apart; between them it looks up routes and who aircraft are, one fetch at a time.
import { DurableObject } from 'cloudflare:workers'
import { World } from '../src/world.mjs'
import * as feeds from '../src/feeds.mjs'
import { slim } from '../src/live.mjs'
import { EVERY, IDLE_MS, ADSB_LOL_PER_DAY, ADSB_LOL_HOURS, ADSB_LOL_BUSY, ADSB_LOL_QUIET, ADSB_LOL_RESERVE, ADSB_LOL_REST_MS, AIRCRAFT_FILE_MS } from '../src/config.mjs'
import airport from './build/airport.json'
import authored from '../authored/vobl-stands.json'

/** Between one alarm's piece and the next, in ms. */
const PIECE_MS = 100
/** Between look-ups (a route, who an aircraft is), in ms, while nothing else is waiting. */
const LOOKUP_MS = 1500
/** What is kept in storage is written this often, in ms. */
const SAVE_MS = 15_000
/** The page's answer is the same for every viewer for this long, in ms. */
const LIVE_MS = 2000
/** Each alarm's CPU is noted (under wrangler dev, where the clock moves while code runs) this many at most. */
const NOTED = 20_000

const rules = new Map(Object.entries(authored.stands).filter(([, r]) => Array.isArray(r?.blocks)))
const known = (v) => (v && !v.none ? v : null)

export class Field extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env)
		this.world = new World(structuredClone(airport), {}, rules)
		this.world.deferred = new Set()
		// The hosted page (docs/POSITIONS.md §3.2): drawn further behind, only between heard places. The gap to expect
		// between ground reports is adsb.lol's pace here (30 s until §3.4's pacing sets it from the allowance).
		this.world.hosted = true
		this.world.expectedGapMs = 30_000
		this.status = {}
		this.lastAsked = 0
		this.watching = 0
		this.nextPoll = 0
		this.nextWeather = 0
		this.nextNowcast = 0
		this.savedAt = Date.now()
		this.born = Date.now()
		this.live = undefined
		/** CPU per alarm, by kind, in ms: what the trial measures (docs/HOSTING.md §7.8). */
		this.cpu = { take: [], update: [], prepare: [], replan: [], lookup: [] }
		/** The pieces over 10 ms: when, which kind, which aircraft, how many it followed. */
		this.slow = []
		this.ready = ctx.blockConcurrencyWhile(() => this.load())
	}

	async load() {
		const s = this.ctx.storage
		const [state, learned, standFixes, routes, identities, lol] = await Promise.all(['state', 'learned', 'standFixes', 'routes', 'identities', 'lol'].map((k) => s.get(k)))
		const w = this.world
		if (learned) w.learned = learned
		if (standFixes) w.standFixes = standFixes
		this.routes = routes ?? {}
		for (const [k, v] of Object.entries(this.routes)) w.routes.set(k, known(v))
		this.identities = identities ?? {}
		for (const [k, v] of Object.entries(this.identities)) if (v) w.identity.set(k, v)
		this.aircraftFiles = new Map()
		this.lol = lol ?? { day: '', n: 0, last: 0, restUntil: 0 }
		if (state) w.restore(state, Date.now())
	}

	mark(name, ok, detail) {
		this.status[name] = { ok, at: Date.now(), ...detail }
	}

	note(kind, ms) {
		const a = this.cpu[kind]
		if (a.length < NOTED) a.push(ms)
	}

	watched(now) {
		return now - this.lastAsked < IDLE_MS
	}

	async fetch(req) {
		await this.ready
		const url = new URL(req.url)
		const now = Date.now()
		if (url.pathname === '/live') {
			// A page asking wakes the alarms if they rest.
			if (!this.watched(now)) this.watching = now
			this.lastAsked = now
			if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now)
			if (!this.live || now - this.live.at > LIVE_MS) this.live = { at: now, body: JSON.stringify({ feeds: this.status, watching: this.watching, ...slim(this.world.snapshot(now)) }) }
			return new Response(this.live.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
		}
		if (url.pathname === '/board') return Response.json(this.world.board(now))
		// Counts only: what it follows, how the feeds answer, and each kind of alarm's time (ms; under wrangler dev only,
		// where the clock moves while code runs).
		if (url.pathname === '/health') return Response.json({ adsbLol: { day: this.lol.day, asked: this.lol.n }, feeds: this.status, tracks: this.world.tracks.size, parked: this.world.parked.size, flights: this.world.flights.size, alarmMs: Object.fromEntries(Object.entries(this.cpu).map(([k, a]) => [k, summary(a)])), slow: this.slow })
		return new Response('', { status: 404 })
	}

	async alarm(info) {
		await this.ready
		const now = Date.now()
		const w = this.world
		const waiting = () => w.waiting()
		// One line a turn, for Cloudflare's logs (wrangler tail): what it did, for whom, and whether it is a retry of
		// one that failed. Its CPU time is Cloudflare's own figure for the turn.
		const told = { kind: 'idle', retry: info?.retryCount ?? 0, tracks: w.tracks.size }
		try {
			await this.turn(now, told)
		} finally {
			console.log(JSON.stringify({ alarm: told.kind, id: told.id, retry: told.retry, tracks: told.tracks }))
		}
	}

	async turn(now, told) {
		const w = this.world
		const waiting = () => w.waiting()
		if (now >= this.nextPoll && this.watched(now)) {
			told.kind = 'take'
			this.nextPoll = now + EVERY.adsb
			const reports = await this.positions(now)
			const t = Date.now()
			w.ingest(reports, Date.now())
			this.note('take', Date.now() - t)
		} else if (waiting()) {
			const t = Date.now()
			const who = w.replanDue.values().next().value ?? w.deferred.values().next().value
			w.updateNext(now)
			const ms = Date.now() - t
			this.note(w.lastPiece ?? 'update', ms)
			Object.assign(told, { kind: w.lastPiece ?? 'none', id: who?.reg ?? who?.hex })
			if (ms > 10 && this.slow.length < 200) this.slow.push({ at: now, kind: w.lastPiece, id: who?.reg ?? who?.hex, ms, tracks: w.tracks.size, age_s: Math.round((now - this.born) / 1000) })
		} else if (now >= this.nextWeather) {
			this.nextWeather = now + EVERY.metar
			told.kind = 'weather'
			await this.job('weather', async () => w.setMetar(await feeds.metar()))
		} else if (now >= this.nextNowcast) {
			this.nextNowcast = now + EVERY.nowcast
			told.kind = 'nowcast'
			await this.job('nowcast', async () => w.setNowcast(await feeds.nowcast()))
		} else {
			const t = Date.now()
			told.kind = 'lookup'
			await this.lookup(now)
			this.note('lookup', Date.now() - t)
		}
		if (now - this.savedAt > SAVE_MS) {
			this.savedAt = now
			await this.ctx.storage.put({ state: w.dump(now), learned: w.learned, standFixes: w.standFixes, lol: this.lol })
		}
		// Resting once nobody has asked for IDLE_MS and nothing is left half done; the next page asking wakes it.
		if (!this.watched(Date.now()) && !waiting()) return
		const next = waiting() ? now + PIECE_MS : Math.min(this.nextPoll, now + LOOKUP_MS)
		await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1))
	}

	async job(name, fn) {
		try {
			await fn()
			this.mark(name, true, {})
		} catch (e) {
			this.mark(name, false, { error: e.message })
		}
	}

	/** The position feeds, as server.mjs asks them: adsb.fi each time, adsb.lol at the pace its daily share allows. */
	async positions(now) {
		const lol = this.lol
		const day = new Date(now).toISOString().slice(0, 10)
		if (lol.day !== day) Object.assign(lol, { day, n: 0, restUntil: 0 })
		const left = ADSB_LOL_PER_DAY - lol.n
		const even = (ADSB_LOL_HOURS * 3600_000) / ADSB_LOL_PER_DAY
		const pace = left < ADSB_LOL_PER_DAY * ADSB_LOL_RESERVE || !this.world.busy(now) ? ADSB_LOL_QUIET : ADSB_LOL_BUSY
		const ask = left > 0 && now >= lol.restUntil && now - lol.last >= Math.max(EVERY.adsb - 500, even * pace)
		const names = ask ? ['adsbLol', 'adsbFi'] : ['adsbFi']
		if (ask) Object.assign(lol, { n: lol.n + 1, last: now })
		const results = await Promise.allSettled(names.map((n) => feeds.adsb(n)))
		const reports = []
		results.forEach((r, i) => {
			if (r.status === 'fulfilled') {
				reports.push(...r.value)
				this.mark(names[i], true, { n: r.value.length })
			} else {
				this.mark(names[i], false, { error: r.reason.message })
				if (names[i] === 'adsbLol' && /answered 429/.test(r.reason.message)) lol.restUntil = Date.now() + (r.reason.retryAfter ? r.reason.retryAfter * 1000 : ADSB_LOL_REST_MS)
			}
		})
		return reports
	}

	/** One look-up a turn, as server.mjs's lookups and identify do: a route not yet known, else who an aircraft is. */
	async lookup(now) {
		const w = this.world
		for (const [c, src] of w.wrongWay ?? []) this.routes[c] = { none: true, at: now, turned: src }
		w.wrongWay?.clear()
		const next = [...w.tracks.values()].map((t) => t.callsign).find((c) => c && /^[A-Z]{2,3}\d/.test(c) && feeds.routeDue(this.routes[c], now))
		if (next) {
			await this.job('routes', async () => {
				this.routes[next] = (await feeds.route(next)) ?? { none: true, at: now }
				w.routes.set(next, known(this.routes[next]))
				await this.ctx.storage.put('routes', this.routes)
			})
			return
		}
		const hex = [...w.tracks.values()].map((t) => t.hex).find((h) => h && /^[0-9a-f]{6}$/.test(h) && !(h in this.identities))
		if (!hex) return
		await this.job('aircraft', async () => {
			const prefix = hex.slice(0, 3)
			let f = this.aircraftFiles.get(prefix)
			if (!f || now - f.at > AIRCRAFT_FILE_MS) this.aircraftFiles.set(prefix, (f = { at: now, rows: await feeds.aircraftFile(prefix) }))
			this.identities[hex] = f.rows.get(hex) ?? null
			if (this.identities[hex]) w.identity.set(hex, this.identities[hex])
			await this.ctx.storage.put('identities', this.identities)
		})
	}
}

const summary = (a) => {
	if (!a.length) return { n: 0 }
	const s = a.slice().sort((x, y) => x - y)
	const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
	return { n: a.length, median: q(0.5), p99: q(0.99), worst: s.at(-1), over10: a.filter((x) => x > 10).length }
}
