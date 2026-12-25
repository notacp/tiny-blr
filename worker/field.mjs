// The airport, as one Durable Object (docs/HOSTING.md §4.1): it holds the World, asks the feeds while someone watches,
// and keeps what it learns in its own storage. It works in alarms, as few as it can (docs/POSITIONS.md §3.3): one
// when a source is due, which takes the poll in (World.ingest, with the aircraft put off), then brings aircraft up to
// date and re-plans them (World.updateNext) until a budget of route searches is spent, and, all done, looks up routes
// and who aircraft are and fetches the weather when due. Only when the budget runs out first does another alarm
// follow, PIECE_MS later, to go on.
import { Counts, STORE } from './insights.mjs'
import { DurableObject } from 'cloudflare:workers'
import { World } from '../src/world.mjs'
import { Buses } from '../src/buses.mjs'
import { Pacing } from '../src/pacing.mjs'
import * as feeds from '../src/feeds.mjs'
import { slim } from '../src/live.mjs'
import { lolGap } from '../src/pace.mjs'
import { EVERY, IDLE_MS, AIRCRAFT_FILE_MS, FLOOR_MS, KEYS, ADSB_LOL_RESERVE } from '../src/config.mjs'
import airport from './build/airport.json'
import authored from '../authored/vobl-stands.json'
// Which of BMTC's routes are the airport's Vayu Vajra service, and their names (ODbL, credited on the page).
import bmtcRoutes from '../authored/bmtc-routes.json'

/** Between an alarm that ran out of budget and the next, in ms. */
const PIECE_MS = 100
/**
 * Each alarm's work, counted in route searches done from scratch (the graph counts them): a search is about 0.3 to
 * 0.6 ms in Node, 3 or 4 in a deployed object; the pieces that make none take a hundredth of a millisecond. The
 * deployed clock does not move inside an alarm, so the budget is in work, not time. Pieces go on until this many
 * have been made.
 */
const SEARCHES_PER_ALARM = 3
/**
 * The buses' work in one alarm (src/buses.mjs work(): a report that leads to a new way 20, one that does not 1, a step
 * of their drive one a bus moved, a part of the road graph 100). Deployed at 200 (17 Dec 2026), Cloudflare measured
 * these alarms at 3 ms CPU (median), 12 at the 99th percentile, 17 at most: over the 8 ms aimed at, so halved. A
 * pull's work then takes some 10 alarms (median), each BUS_PIECE_MS apart, done in about as long as at 200 and 2 s:
 * work finished late (PAGE_AHEAD_S) stays rare (2 pulls of 1,153 over a day's recording; 155 at 2 s apart).
 * Alarms count against the free plan's 100,000 requests a day (docs/LAUNCH.md §6).
 */
const BUS_WORK_PER_ALARM = 100
const BUS_PIECE_MS = 1000
/** The moment a pull's work cuts the buses' lines at, this much (s) later than it came: the time that work takes. */
const BUS_SLACK_S = 45
/** Look-ups (a route, who an aircraft is) in one alarm, at most, once every aircraft is up to date. */
const LOOKUPS_PER_ALARM = 4
/** What is kept in storage is written this often, in ms. */
const SAVE_MS = 15_000
/** The page's answer is the same for every viewer for this long, in ms. */
const LIVE_MS = 2000
/** The longest the Worker hands out one /api/live answer, in ms (worker/index.mjs; docs/POSITIONS.md §3.3). */
const KEPT_MS = 30_000
/** The hosted pace of each source, in ms, where it is slower than the source's floor (FLOOR_MS): FlyItalyADSB every 20 s. */
const PACE_MS = { flyItaly: 20_000 }
/**
 * A rest no longer than this, in ms, does not start the watch afresh ("watching since" on the panel): a viewer's tab
 * hidden for a few minutes stops its fetches (public/app.js), the object rests a minute later and may be put away,
 * and the viewer coming back is the same watch. (On 11 Dec it was started afresh three times in 12 minutes so.)
 */
const WATCH_GAP_MS = 10 * 60_000
/**
 * After the last page asks, the sources go on being asked for this long, in ms, at the same pace, by the same alarms,
 * from the same count (docs/LAUNCH.md §10): a viewer back within it (a tab hidden for a few minutes, a page reloaded)
 * finds the aircraft already drawn, not a map that fills only a delay later. Set by IDLE_GRACE_MS (wrangler.toml); 0
 * turns it off, and the object rests a minute after the last ask, as before.
 */
const GRACE_MS = 0
/**
 * adsb.lol asks made in that time, at most, each UTC day: a tenth of the keyed allowance, so that viewers keep the rest.
 * None is made once only the reserve (ADSB_LOL_RESERVE) of the day's count is left.
 */
const GRACE_ASKS_PER_DAY = 100
/** Each alarm's CPU is noted (under wrangler dev, where the clock moves while code runs) this many at most. */
const NOTED = 20_000
/** Polls kept by record(), the newest: at one about every 13 s, about 7 hours. */
const REC_POLLS = 2000

const rules = new Map(Object.entries(authored.stands).filter(([, r]) => Array.isArray(r?.blocks)))
const known = (v) => (v && !v.none ? v : null)

export class Field extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env)
		if (ctx.id?.equals(env.FIELD.idFromName(STORE))) {
			this.counts = new Counts(ctx.storage)
			return
		}
		this.world = new World(structuredClone(airport), {}, rules)
		this.world.deferred = new Set()
		// The hosted page (docs/POSITIONS.md §3.2): drawn further behind, only between heard places. The gap to expect
		// between ground reports is adsb.lol's pace while busy (positions()).
		this.world.hosted = true
		this.world.expectedGapMs = 30_000
		// The page draws its answer up to KEPT_MS late, fetched every 15 s (public/app.js): lines are kept back that far.
		this.world.lateMs = KEPT_MS + 15_000
		// Which sources are asked (FEEDS, wrangler.toml) and their keys, from the Worker's own settings.
		this.feeds = (env.FEEDS ?? 'adsbLol,flyItaly').split(',').map((n) => n.trim()).filter((n) => n in FLOOR_MS)
		this.keys = Object.fromEntries(Object.entries(KEYS).map(([n, k]) => [n, env[k.name] || undefined]))
		// adsb.lol's asks a day: what its key is known to allow (ADSB_LOL_PER_DAY, wrangler.toml) when that is set, else
		// 1,000 with a key (an adhoc key's allowance) and 500 without. On 15 Dec 2026 it answered 429 at the 501st ask
		// with a key set, and the rest it asked for lasted to the end of the UTC day (docs/POSITIONS.md §3.4).
		const allowed = Number(env.ADSB_LOL_PER_DAY)
		this.perDay = allowed > 0 ? Math.floor(allowed) : this.keys.adsbLol ? 1000 : 500
		this.graceMs = Math.max(0, Number(env.IDLE_GRACE_MS ?? GRACE_MS) || 0)
		this.status = {}
		this.lastAsked = 0
		this.watching = 0
		this.nextPoll = 0
		this.nextWeather = 0
		this.nextNowcast = 0
		/** BMTC's buses (src/buses.mjs): asked once a minute, only while a page asks, and kept in memory only. */
		// (Its road graph built a part at a time, by the alarms: BUS_WORK_PER_ALARM.)
		this.buses = new Buses(airport.roads, { lazy: true, airport: bmtcRoutes.airport, names: bmtcRoutes.names })
		this.nextBuses = 0
		/** How many made-up cars are out, and how fast the public roads go (src/pacing.mjs); in memory only. */
		this.pacing = new Pacing()
		this.savedAt = Date.now()
		this.born = Date.now()
		this.live = undefined
		/** CPU per alarm, in ms (wrangler dev only): taking a poll in, the pieces, look-ups (mostly the network's wait). */
		this.cpu = { take: [], pieces: [], lookup: [], buses: [] }
		/** Alarms and page fetches since it woke, and route searches made in alarms, for the request count. */
		this.count = { since: Date.now(), alarms: 0, fetches: 0, polls: 0, extra: 0, searches: 0 }
		/** Whether it has rested (or been started afresh) and taken in no poll since: fetch() then leaves out old lines. */
		this.stale = false
		this.ready = ctx.blockConcurrencyWhile(() => this.load())
	}

	async load() {
		const s = this.ctx.storage
		const [state, learned, standFixes, routes, identities, lol, watch] = await Promise.all(['state', 'learned', 'standFixes', 'routes', 'identities', 'lol', 'watch'].map((k) => s.get(k)))
		const w = this.world
		if (learned) w.learned = learned
		if (standFixes) w.standFixes = standFixes
		this.routes = routes ?? {}
		for (const [k, v] of Object.entries(this.routes)) w.routes.set(k, known(v))
		this.identities = identities ?? {}
		for (const [k, v] of Object.entries(this.identities)) if (v) w.identity.set(k, v)
		this.aircraftFiles = new Map()
		this.lol = lol ?? { day: '', n: 0, last: 0, until: 0 }
		/** Each position source's last ask and rest (feeds.positions); adsb.lol's is `lol`, kept. */
		this.asked = { adsbLol: this.lol }
		// Since when it has watched, and when a page last asked: kept, so that an object put away while resting and
		// started afresh carries on the same watch.
		this.watching = watch?.since ?? 0
		this.lastAsked = watch?.asked ?? 0
		this.gatheringSince = watch?.gatheringSince ?? this.watching
		if (state) w.restore(state, Date.now())
		this.stale = !!state
	}

	mark(name, ok, detail) {
		this.status[name] = { ok, at: Date.now(), ...detail }
	}

	note(kind, ms) {
		const a = this.cpu[kind]
		if (a.length < NOTED) a.push(ms)
	}

	/** Whether a page has asked lately. (The Worker asks at most every KEPT_MS, and a page every 15 s after that.) */
	viewed(now) {
		return now - this.lastAsked < Math.max(IDLE_MS, KEPT_MS + 30_000)
	}

	/**
	 * Whether the sources are asked: while a page asks, and for the grace after (GRACE_MS) while that day's grace asks
	 * and adsb.lol's count outside its reserve last. Its end is a rest like any other.
	 */
	watched(now) {
		if (this.viewed(now)) return true
		// (A count kept from an earlier UTC day is today's 0; a clock that has stepped back holds no grace open.)
		const lol = this.lol
		const today = lol.day === new Date(now).toISOString().slice(0, 10)
		const since = now - this.lastAsked
		return since >= 0 && since < this.graceMs && (today ? (lol.grace ?? 0) : 0) < GRACE_ASKS_PER_DAY && (today ? lol.n : 0) < this.perDay * (1 - ADSB_LOL_RESERVE)
	}

	async fetch(req) {
		if (this.counts) return this.counts.fetch(req)
		await this.ready
		const url = new URL(req.url)
		const now = Date.now()
		this.count.fetches++
		if (url.pathname === '/live') {
			// A page asking wakes the alarms if they rest, and asks the sources at once (as their paces allow).
			const woken = !this.watched(now)
			if (woken) {
				// A short break can keep the same watch in the history panel. The display still needs
				// new positions until its clock catches up to this wake, even if the watch is older.
				this.gatheringSince = now
				if (!this.watching || now - this.lastAsked > WATCH_GAP_MS) this.watching = now
				this.nextPoll = 0
			}
			this.lastAsked = now
			if (woken) await this.ctx.storage.put('watch', { since: this.watching, gatheringSince: this.gatheringSince, asked: now })
			if (woken || (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now)
			// (`hosted`: the page fetches less often; `kept`: the longest the Worker hands this out, which the page draws
			// further behind by; public/app.js.)
			if (woken || !this.live || now - this.live.at > LIVE_MS) {
				const snap = slim(this.world.snapshot(now))
				// After a rest, until a poll is taken in: a line ending before the time the page draws would only hold an
				// aircraft where it was before the rest, old, not live (docs/LAUNCH.md §10). Left out of every answer until
				// then, not only the first: the wake's poll can wait seconds on the feed.
				if (this.stale && now - (this.world.tookIn ?? now) > 60_000) {
					const drawn = (now - this.world.delayMs - this.world.lateMs) / 1000
					snap.aircraft = snap.aircraft.filter((a) => a.path?.at(-1)?.[0] >= drawn)
				}
				this.live = { at: now, body: JSON.stringify({ feeds: this.status, watching: this.watching, gatheringSince: this.gatheringSince, hosted: true, kept: KEPT_MS, ...snap, buses: this.buses.snapshot(now), traffic: this.pacing.update(now, { events: this.world.events, speeds: this.buses.speeds, watching: this.watching || now }) }) }
			}
			// How long the Worker may hand this answer out (worker/index.mjs): until the next poll is taken in, at most 30 s,
			// at least LIVE_MS.
			const until = Math.max(now + LIVE_MS, Math.min((this.nextPoll || now) + 1000, now + KEPT_MS))
			return new Response(this.live.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Until': String(until) } })
		}
		if (url.pathname === '/board') return Response.json(this.world.board(now))
		// Counts only: what it follows, how the feeds answer, how many alarms and fetches it has had, and each kind of
		// alarm's time (ms; under wrangler dev only, where the clock moves while code runs).
		if (url.pathname === '/health') return Response.json({ adsbLol: { day: this.lol.day, asked: this.lol.n, of: this.perDay, key: !!this.keys.adsbLol, restUntil: (this.lol.until ?? 0) > now ? this.lol.until : undefined, grace: this.lol.grace ?? 0, graceMs: this.graceMs }, count: this.count, feeds: this.status, tracks: this.world.tracks.size, parked: this.world.parked.size, flights: this.world.flights.size, alarmMs: Object.fromEntries(Object.entries(this.cpu).map(([k, a]) => [k, summary(a)])) })
		return new Response('', { status: 404 })
	}

	async alarm(info) {
		if (this.counts) return this.counts.alarm()
		await this.ready
		const now = Date.now()
		const w = this.world
		this.count.alarms++
		// One line a turn, for Cloudflare's logs (wrangler tail): what it did, how many pieces and route searches, and
		// whether it is a retry of one that failed. Its CPU time is Cloudflare's own figure for the turn.
		const told = { kind: 'idle', retry: info?.retryCount ?? 0, tracks: w.tracks.size, pieces: 0, searches: 0 }
		try {
			await this.turn(now, told)
		} finally {
			console.log(JSON.stringify({ alarm: told.kind, pieces: told.pieces, searches: told.searches, lookups: told.lookups, buses: told.buses, retry: told.retry, tracks: told.tracks }))
		}
	}

	async turn(now, told) {
		const w = this.world
		if (now >= this.nextPoll && this.watched(now)) {
			told.kind = 'poll'
			this.count.polls++
			const asked = this.lol.n
			const got = await this.positions(now)
			const t = Date.now()
			w.ingest(got.reports, t)
			this.stale = false
			this.pace(now, this.lol.n !== asked)
			if (this.env.RECORD === '1') this.record(t, got)
			this.note('take', Date.now() - t)
		} else if (w.waiting()) {
			told.kind = 'more'
			this.count.extra++
		}
		// The pieces, until the budget of route searches is spent: most make none and cost almost nothing. (At the time
		// after the poll's answer came: the clock moves across a fetch.)
		const t = Date.now()
		const s0 = w.g.stats.searches
		while (w.waiting() && w.g.stats.searches - s0 < SEARCHES_PER_ALARM) {
			w.updateNext(t)
			told.pieces++
		}
		told.searches = w.g.stats.searches - s0
		this.count.searches += told.searches
		if (told.pieces) this.note('pieces', Date.now() - t)
		// All up to date: what waits on the network, in the same alarm.
		if (!w.waiting() && this.watched(now)) {
			if (now >= this.nextWeather) {
				this.nextWeather = now + EVERY.metar
				await this.job('weather', async () => w.setMetar(await feeds.metar()))
			}
			if (now >= this.nextNowcast) {
				this.nextNowcast = now + EVERY.nowcast
				await this.job('nowcast', async () => w.setNowcast(await feeds.nowcast()))
			}
			// The buses' feed only in an alarm that did nothing else of weight (its answer, the city's, takes a few ms to
			// read); what follows from it, a part each later alarm (below).
			if (now >= this.nextBuses && this.viewed(now) && told.kind !== 'poll' && !told.pieces) {
				this.nextBuses = now + EVERY.buses
				told.kind = 'buses'
				await this.job('buses', async () => {
					const got = await feeds.buses()
					this.buses.receive(got.buses, Date.now(), got.at, { slack: BUS_SLACK_S })
				})
			}
			const t = Date.now()
			told.lookups = 0
			while (told.lookups < LOOKUPS_PER_ALARM && (await this.lookup(now))) told.lookups++
			if (told.lookups) this.note('lookup', Date.now() - t)
		}
		// The buses' work, a part, in an alarm whose aircraft were already up to date and that did not ask the feed.
		if (this.buses.busy() && told.kind !== 'poll' && told.kind !== 'buses' && !told.pieces) {
			const t = Date.now()
			const late = this.buses.lateRuns
			this.buses.work(BUS_WORK_PER_ALARM, now)
			told.buses = this.buses.lateRuns > late ? 'late' : true
			this.note('buses', Date.now() - t)
		}
		// Resting once nobody has asked for IDLE_MS and nothing is left half done; the next page asking wakes it. All is
		// written first: the object may be put away while it rests.
		const resting = !this.watched(Date.now()) && !w.waiting()
		if (resting) this.stale = true
		if (resting || now - this.savedAt > SAVE_MS) {
			this.savedAt = now
			// Each key put is a row written (the free plan allows 100,000 a day): what was learned only when it has changed.
			const kept = { state: w.dump(now), lol: this.lol, watch: { since: this.watching, gatheringSince: this.gatheringSince, asked: this.lastAsked } }
			if (w.learnedDirty) kept.learned = w.learned
			if (w.standFixesDirty) kept.standFixes = w.standFixes
			await this.ctx.storage.put(kept)
			w.learnedDirty = w.standFixesDirty = false
		}
		if (resting) return
		// (The buses' feed due but not asked, this alarm having had other work: an alarm of its own, PIECE_MS on.)
		const busesDue = now >= this.nextBuses && this.viewed(now) && told.kind !== 'buses'
		// (And awake when the buses' feed falls due, while a page asks: the aircraft may be polled less often.)
		const nextPoll = this.viewed(now) && this.nextBuses > now ? Math.min(this.nextPoll, this.nextBuses) : this.nextPoll
		const next = w.waiting() || busesDue ? now + PIECE_MS : this.buses.busy() && this.viewed(now) ? Math.min(nextPoll, now + BUS_PIECE_MS) : nextPoll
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

	/**
	 * The position sources that are due, each at its own pace: adsb.lol's worked out afresh from what is left of the
	 * UTC day and of its count (src/pace.mjs, in pace()), the others at their floor (FLOOR_MS) or the server's turn,
	 * the longer.
	 */
	async positions(now) {
		const lol = this.lol
		const day = new Date(now).toISOString().slice(0, 10)
		if (lol.day !== day) {
			Object.assign(lol, { day, n: 0, until: 0, grace: 0, why: undefined })
			// One line a day: whether the keys are there (never what they are).
			console.log(JSON.stringify({ day, adsbLolKey: !!this.keys.adsbLol, flyItalyKey: !!this.keys.flyItaly, feeds: this.feeds }))
		}
		// adsb.lol when the gap set after its last answer has passed (pace()), and only while some of its count is left.
		const got = await feeds.positions(this.feeds, this.keys, this.asked, now, this.mark.bind(this), (n) => n === 'adsbLol' ? now >= (lol.due ?? 0) && lol.n < this.perDay : now - (this.asked[n]?.last ?? 0) >= (PACE_MS[n] ?? 0))
		// (Its count is kept at once: an object started afresh must not forget what it has used today.)
		if (got.asked.includes('adsbLol')) {
			lol.n++
			if (!this.viewed(now)) lol.grace = (lol.grace ?? 0) + 1
			// Why it rests, kept with the rest: an object started afresh has forgotten the answer but must still say so.
			lol.why = (lol.until ?? 0) > now ? this.status.adsbLol?.error : undefined
			await this.ctx.storage.put('lol', lol)
		}
		return got
	}

	/**
	 * What a poll received, kept to be replayed (tools/replay.mjs --polls), only when RECORD is 1: under wrangler dev,
	 * in worker/.dev.vars, never deployed. One line per poll as npm start writes data/positions.ndjson ({ now, reports },
	 * every source's reports as it sent them, before any merging, each marked with its source in `src`), plus the
	 * sources asked. Kept in the object's own SQLite (table rec, the last REC_POLLS); tools/data/hosted-rec.mjs writes
	 * them out.
	 */
	record(now, got) {
		// (After the poll is taken in and paced: a failure here must not fail the alarm, which would be retried and ask
		// the sources again.)
		try {
			const sql = this.ctx.storage.sql
			sql.exec('CREATE TABLE IF NOT EXISTS rec (id INTEGER PRIMARY KEY, line TEXT)')
			sql.exec('INSERT INTO rec (line) VALUES (?)', JSON.stringify({ now, asked: got.asked, reports: got.reports }))
			sql.exec('DELETE FROM rec WHERE id <= (SELECT MAX(id) FROM rec) - ?', REC_POLLS)
		} catch (e) {
			console.log(JSON.stringify({ record: 'failed', error: e.message }))
		}
	}

	/**
	 * After a poll is taken in, while what was heard is fresh enough to say whether anything moves (World.busy): when
	 * adsb.lol is next due (src/pace.mjs, from its last ask), when the next poll is, and the panel's word on adsb.lol.
	 */
	pace(now, lolAsked = true) {
		const lol = this.lol
		const busy = this.world.busy(now)
		const gap = lolGap(now, lol.n, busy, this.perDay)
		// (Kept with its count: started afresh, the object keeps adsb.lol's pace. A turn that asked nothing, as an object's
		// first after a restart may be while its aircraft are not yet heard again, must not put the next ask off by a quiet
		// field's gap.)
		// A turn that asked nothing may bring the next ask sooner (another source heard the field wake), never later.
		lol.due = lolAsked || lol.due === undefined ? lol.last + gap : Math.min(lol.due, lol.last + gap)
		// The page is drawn behind by 1.5 times the gap expected between ground reports, which adsb.lol alone gives.
		if (this.feeds.includes('adsbLol')) {
			this.world.expectedGapMs = lolGap(now, lol.n, true, this.perDay)
			this.status.adsbLol = { ...this.status.adsbLol, ...(lol.n < this.perDay ? { asked: lol.n, of: this.perDay, gap } : { ok: false, spent: true, error: 'today’s allowance is used; back at 05:30 IST' }) }
			// Resting because adsb.lol said so (a 429's Retry-After, or an hour after a 403): said on the panel and in
			// /health with the time it ends (IST), so that a rest is never mistaken for a source that answers.
			if ((lol.until ?? 0) > now) {
				const why = `resting until ${new Date(lol.until + 5.5 * 3600_000).toISOString().slice(11, 16)} IST`
				this.status.adsbLol = { ...this.status.adsbLol, ok: false, at: this.status.adsbLol?.at ?? now, why, error: `${lol.why ?? 'adsb.lol asked to be left alone'}; ${why}` }
			}
		}
		// The next poll: when the first source is due again.
		const due = this.feeds.filter((n) => !(KEYS[n]?.needed && !this.keys[n])).map((n) => {
			const s = this.asked[n] ?? { last: 0, until: 0 }
			return Math.max(n === 'adsbLol' ? lol.due : s.last + Math.max(FLOOR_MS[n], EVERY.adsb, PACE_MS[n] ?? 0), s.until ?? 0)
		})
		this.nextPoll = due.length ? Math.min(...due) : now + 60_000
	}

	/** One look-up, as server.mjs's lookups and identify do: a route not yet known, else who an aircraft is. False when none waits. */
	async lookup(now) {
		const w = this.world
		// A route shown the wrong way round is unknown from now, in the model too, and stays so if the object is put away.
		if (w.wrongWay?.size) {
			for (const [c, src] of w.wrongWay) {
				this.routes[c] = { none: true, at: now, turned: src }
				w.routes.set(c, null)
			}
			w.wrongWay.clear()
			await this.job('routes', () => this.ctx.storage.put('routes', this.routes))
		}
		const next = [...w.tracks.values()].map((t) => t.callsign).find((c) => c && /^[A-Z]{2,3}\d/.test(c) && feeds.routeDue(this.routes[c], now))
		if (next) {
			await this.job('routes', async () => {
				this.routes[next] = (await feeds.route(next, undefined, false)) ?? { none: true, at: now } // (adsbdb never here: NOTICE)
				w.routes.set(next, known(this.routes[next]))
				await this.ctx.storage.put('routes', this.routes)
			})
			// (A failed look-up is not tried again in the same alarm.)
			return this.status.routes?.ok
		}
		const hex = [...w.tracks.values()].map((t) => t.hex).find((h) => h && /^[0-9a-f]{6}$/.test(h) && !(h in this.identities))
		if (!hex) return false
		await this.job('aircraft', async () => {
			const prefix = hex.slice(0, 3)
			let f = this.aircraftFiles.get(prefix)
			if (!f || now - f.at > AIRCRAFT_FILE_MS) this.aircraftFiles.set(prefix, (f = { at: now, rows: await feeds.aircraftFile(prefix) }))
			this.identities[hex] = f.rows.get(hex) ?? null
			if (this.identities[hex]) w.identity.set(hex, this.identities[hex])
			await this.ctx.storage.put('identities', this.identities)
		})
		return this.status.aircraft?.ok
	}
}

const summary = (a) => {
	if (!a.length) return { n: 0 }
	const s = a.slice().sort((x, y) => x - y)
	const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
	return { n: a.length, median: q(0.5), p99: q(0.99), worst: s.at(-1), over10: a.filter((x) => x > 10).length }
}
