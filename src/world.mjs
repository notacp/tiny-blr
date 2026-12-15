// The model's picture of the airport: which aircraft there are, what each is doing, and the one continuous line
// each is drawn along.
//
// Position reports are sparse on the ground here (often a minute or two apart), so an aircraft is never drawn
// from reports alone. From its last report it follows a plan: a landing flares, rolls out and taxis to a stand, a
// departure is pushed back, taxis to the runway in use and takes off.
//
// The page draws a fixed few seconds in the past (DELAY_MS). What it has already drawn is never changed. When a new
// report shows the plan was wrong, the line is re-laid from where the aircraft is drawn to where it really is: along
// the taxiways if it is on the ground, a little faster than it would taxi, or held back if it had run ahead. So what
// is drawn never jumps, never slides over the grass and never runs backwards.
import { makeGraph, RUNWAY } from './graph.mjs'
import { groundChecks } from './ground.mjs'
import { taxiHistory } from './taxi-history.mjs'
import { aboveField } from './feeds.mjs'
import { thin, fillet, length, drive, ease, lay, slowing, takeoff, at, pointAt, walk } from './paths.mjs'
import { dist, unit, bearing, angDiff, clamp } from '../public/shared/geo.js'
import { flightNumber, size } from '../public/shared/types.js'
import { footprint, overlap } from '../public/shared/footprint.js'
export { footprint, overlap }
import { readFileSync } from 'node:fs'

/**
 * BLR's published rules for which stands must stay empty while another is used (authored/vobl-stands.json, from India's
 * eAIP): Map of stand to { blocks: [stands], when: 'any' | 'widebody' }. Empty where the file is missing. Passed to a
 * World for the real airport only; a made-up airfield's stand numbers would match them by chance.
 */
/** BLR's stands with visual docking guidance (the eAIP's AD 2.9 list); the others are marshalled. Empty when missing. */
export const VOBL_DOCKING = (() => {
	try {
		return JSON.parse(readFileSync(new URL('../authored/vobl-stands.json', import.meta.url), 'utf8')).dockingGuidance ?? []
	} catch {
		return []
	}
})()

export const VOBL_STAND_RULES = (() => {
	try {
		// A Map, so that a stand named like an object property ('constructor') finds nothing rather than a function.
		const stands = JSON.parse(readFileSync(new URL('../authored/vobl-stands.json', import.meta.url), 'utf8')).stands
		return new Map(Object.entries(stands).filter(([, r]) => Array.isArray(r?.blocks)))
	} catch {
		return new Map()
	}
})()
/** A stand moves to where aircraft are seen standing once this many different aircraft agree. */
const CALIBRATE_MIN = 3
/** ...within this many metres of their middle (median), and only if that middle is within CALIBRATE_MAX_M of the map's. */
const CALIBRATE_SPREAD_M = 8
const CALIBRATE_MAX_M = 30
/** The positions kept per stand, the most recent aircraft's. */
const STAND_FIXES_PER = 12

/**
 * Moves each stand of `airport` (and its node in the taxi graph, so that paths still end on it) to where aircraft
 * have been seen standing still on it, from `fixes` ({ [stand]: { [hex]: [x, y] } }, gathered by World): where
 * CALIBRATE_MIN aircraft agree within CALIBRATE_SPREAD_M and the shift is under CALIBRATE_MAX_M. OSM's stand points can
 * be some metres off where aircraft really stop. Returns how many stands moved.
 */
export function calibrateStands(airport, fixes = {}) {
	let moved = 0
	for (const s of airport.stands) {
		const seen = Object.values(fixes[s.ref] ?? {})
		if (seen.length < CALIBRATE_MIN) continue
		const mid = [seen.reduce((t, p) => t + p[0], 0) / seen.length, seen.reduce((t, p) => t + p[1], 0) / seen.length]
		const spread = seen.map((p) => dist(p, mid)).sort((a, b) => a - b)[seen.length >> 1]
		if (spread > CALIBRATE_SPREAD_M || dist(mid, s.pos) > CALIBRATE_MAX_M) continue
		s.pos = [Math.round(mid[0] * 10) / 10, Math.round(mid[1] * 10) / 10]
		if (s.node !== undefined && airport.graph?.nodes[s.node]) airport.graph.nodes[s.node] = [...s.pos]
		moved++
	}
	return moved
}

/** The wingspan (m) below which an aircraft fits a stand of each ICAO size letter. */
export const SIZE_SPAN_M = { A: 15, B: 24, C: 36, D: 52, E: 65, F: 80 }
/** Wingspan (m) from which an aircraft is code D or wider, a widebody in the stand rules. */
const CODE_D_M = 36
const wide = (type, cat) => size(type, cat).span > CODE_D_M
/** Whether an aircraft fits a stand of ICAO size letter `letter` (its span, as `size()` has it, under the letter's). */
export const fitsLetter = (letter, type, cat) => size(type, cat).span < SIZE_SPAN_M[letter]

/** The page draws this far behind real time, and the line is left alone up to this long after what is being drawn. */
export const DELAY_MS = 12_000
const FREEZE_MS = 3_500
/**
 * docs/LAWS.md §3, the skip: where no lawful way takes an aircraft from where it is drawn to where it was heard, it is
 * not drawn moving. It rests where it is, fades out over SKIP_FADE_MS, and is drawn again (fading in) on its truth no
 * sooner than SKIP_MS after it began to fade. The page reads the skips sent with each aircraft (snapshot).
 */
const SKIP_FADE_MS = 1000
/** Phases by where they may be (fitPhases, docs/LAWS.md law 4). */
const FLYING_PHASES = new Set(['climb', 'approach', 'final', 'overflight', 'in the air'])
const ROLLING_PHASES = new Set(['taxi-in', 'taxi-out', 'holding', 'on the ground'])
const RUNWAY_PHASES = new Set(['landing', 'lined up', 'take-off'])
/** m/s: the fastest a report's height may be taken to change (law 8's 30, less room for the curve that joins it). */
const CLIMB_MAX_MS = 25
const SKIP_MS = 2000
/**
 * Hosted, an aircraft whose reports have stopped stands where it was last heard (docs/POSITIONS.md §3.2). Heard rolling
 * there and quiet for longer than STALE_MS, it is faded out (§3) if an aircraft heard since is to be drawn within
 * CLEAR_M of where it stands: the newer report says the way is clear, and it has gone on unheard. (VT-ICT, heard once on
 * taxiway Q and held there while VT-YAK, heard further on, was drawn through it.) It fades out FADE_AHEAD_MS before the
 * other comes that near. A report of it coming before it fades cancels the fade.
 */
const STALE_MS = 20_000
const CLEAR_M = 40
/**
 * m: standing this near a stand's stop mark it is on the stand, not in the way, whoever passes close by (aircraft taxi
 * past stands all the time). On the lane beside the stands it can be in the way (VT-NHM, quiet on the lane by stands
 * 89 and 90, where VT-IBB was heard passing; 13 Dec recording).
 */
const STAND_CLEAR_OF_M = 20
const FADE_AHEAD_MS = 5000
/**
 * Degrees: the furthest an airliner's nose wheel steers from the line of its body (75° on an A320 or a 737). A way that
 * would need more cannot be driven: the main wheels, trailing, would have to slide sideways or roll back (drivable).
 */
const STEER_MAX_DEG = 75
const TURN_MAX_DEG = 450
/** m/s: heard moving faster than this, it was rolling, not standing (STALE_MS). */
const ROLLING_MS = 2
/** The hosted page draws at least and at most this far behind, in ms (World.followGaps). */
const HOSTED_MIN_MS = 45_000
const HOSTED_MAX_MS = 150_000
/** In the air the hosted page coasts an aircraft on straight from its last report for this long, in ms, then drops it. */
const HOSTED_COAST_MS = 20_000
/**
 * m: a coast does not sink below this (or below where it was heard, if lower): flying straight on at the rate it was
 * coming down, it would otherwise reach the ground short of anywhere it lands, and stand there, said to be on final
 * (VT-IYH, 4 Dec stretch, hosted, ground every 90 s: on 09L, sideways, for a minute and a half). Where the coast ends
 * it fades out (§3), unless it is heard again first (prune).
 */
const COAST_FLOOR_M = 60
/** Taxi speed on a taxiway and along a runway, and the speed a landing has slowed to when it turns off, in m/s. */
const TAXI_MS = 10
const RUNWAY_MS = 15
const EXIT_MS = 13
/** How hard (m/s²) a landing heard only once it is well down the runway slows on its roll-out (1.5 otherwise). */
const BRAKE_LATE_MS2 = 2.2
/** A landing touches down this far beyond the runway's threshold (m). */
const TOUCHDOWN_M = 400
/**
 * An aircraft heard in the air, lined up on final, is never put lower than a path this steep (degrees) down to where it
 * would touch down. Pressure altitude near the field can read at or below the field's own height (QNH unknown, so
 * taken as standard; 25 ft steps), and was drawing arrivals rolling along the ground a kilometre short of 09R (VT-IRO
 * on 3 Dec, over the highway). The ILS is 3°: 2° only lifts readings that must be wrong.
 */
const FLOOR_DEG = 2
/**
 * A departure waits this far short of the runway's edge, and those behind it this far apart, in m. It is never played
 * lining up or taking off from its plan alone: only a report on the runway or in the air shows it going.
 */
const HOLD_SHORT_M = 20
const QUEUE_M = 60
/** A plan stops this far (m) behind an aircraft standing on its way, beyond half the length of each. */
const BEHIND_M = 10
/** One that reports itself slowing is planned to stop at the rate it slows, but at least this hard (m/s²). */
const SLOWING_MS2 = 0.4
/** Drawn ahead of where it is now reported standing, by up to this (m), it waits there instead of turning back. */
const WAIT_AHEAD_M = 120
/** How close (m) an aircraft on a stand may come to a taxiway's centreline before the stand counts as too small for it. */
const STAND_CLEAR_M = 15
/**
 * The fastest an aircraft on the ground is hurried along to where it has just been heard, in m/s: 15 (54 km/h), under
 * law 3's 60 km/h for taxiing with room for the curve laid through the points to run a little over (at 16 it was drawn
 * at 61 km/h: VT-NCH, VT-YBG). The fastest reported taxiing in the recordings is 14.7 m/s.
 */
const CATCH_UP_MS = 15
/** How much of each aircraft's past is kept and sent to the page, in ms. */
const HISTORY_MS = 150_000
/** A stand is taken to hold the aircraft standing within this of it, and to square it up within the lesser, in metres. */
const STAND_NEAR = 45
const STAND_SNAP = 30
/** A parked aircraft not seen to leave is kept this long, in ms: long enough for a night stop. */
const PARKED_MAX_MS = 16 * 3600_000
/**
 * An aircraft left on a stand by its plan alone (not seen to stop: ground coverage at BLR is thin) is a guess, kept
 * only as long as a turnaround usually lasts: 3 h for a narrowbody, 6 h for a widebody. One that arrived for the night
 * (from NIGHT_FROM_H to NIGHT_TO_H, Indian time) is kept until NIGHT_TO_H next morning.
 */
const ASSUMED_MS = { narrow: 3 * 3600_000, wide: 6 * 3600_000 }
const NIGHT_FROM_H = 21
const NIGHT_TO_H = 9
const IST_MS = 5.5 * 3600_000

/** Until when a parked aircraft is kept, from when it parked (ms), whether it was assumed, and its type and category. */
export function parkedUntil(since, assumed, type, cat) {
	if (!assumed) return since + PARKED_MAX_MS
	const turn = since + (wide(type, cat) ? ASSUMED_MS.wide : ASSUMED_MS.narrow)
	const local = new Date(since + IST_MS)
	const hour = local.getUTCHours()
	if (hour < NIGHT_FROM_H && hour >= NIGHT_TO_H) return turn
	// The next NIGHT_TO_H in India after it parked.
	const morning = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hour >= NIGHT_FROM_H ? 1 : 0), NIGHT_TO_H) - IST_MS
	return Math.max(turn, morning)
}
/** The least position accuracy (NACp) a ground report needs to move an aircraft already placed: 9 is within 30 m. */
const GROUND_NACP_MIN = 9
/** Aircraft count as close at hand below this height (m above the field) and within this distance (m). */
const BUSY_LOW_M = 1000
const BUSY_NEAR_M = 25_000
const MIN = 60_000

const dot = (a, b) => a[0] * b[0] + a[1] * b[1]
const median = (a) => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : undefined)

export class World {
	constructor(airport, learned = {}, standRules = new Map(), history = airport.taxiHistory) {
		this.standRules = standRules
		this.airport = airport
		this.g = makeGraph(airport.graph)
		this.usage = taxiHistory(this.g, history)
		this.ground = groundChecks(airport, this.g)
		this.stands = airport.stands.filter((s) => s.node !== undefined)
		this.taxiways = airport.taxiways ?? []
		this.ends = airport.runways.flatMap((r) => r.ends.map((e, i) => ({ ...e, runway: r.ref, width: r.width, far: r.ends[1 - i].pos, length: dist(e.pos, r.ends[1 - i].pos) })))
		this.terminals = airport.buildings.filter((b) => b.kind === 'terminal' && b.name).map((b) => ({ name: b.name, at: [b.poly.reduce((s, p) => s + p[0], 0) / b.poly.length, b.poly.reduce((s, p) => s + p[1], 0) / b.poly.length] }))
		/** hex -> track */
		this.tracks = new Map()
		/** registration -> an aircraft standing on a stand that is no longer heard */
		this.parked = new Map()
		this.flights = new Map()
		this.byReg = new Map()
		this.byNumber = new Map()
		/** gate -> { stand: times seen }, learned from arrivals that were followed onto a stand. */
		this.learned = learned
		/** Where aircraft have stood still on each stand: { [stand]: { [hex]: [x, y] } }, for calibrateStands. */
		this.standFixes = {}
		this.standFixesDirty = false
		this.learnedDirty = false
		this.rwUse = {}
		this.metar = undefined
		this.events = []
		/**
		 * Tracks still to be brought up to date, and then re-planned, when the host does them one at a time
		 * (updateNext): set `deferred` to a Set. Unset, each poll does them all at once.
		 */
		this.deferred = undefined
		/**
		 * Hosted (docs/POSITIONS.md §3.2, set by worker/): reports are far apart, so the page draws further behind
		 * (delayMs, which follows the gaps between ground reports) and only ever between places an aircraft was heard:
		 * no plan is played beyond its last report on the ground, nor more than a short straight coast in the air.
		 */
		this.hosted = false
		this.delayMs = DELAY_MS
		/**
		 * How much further behind than delayMs the page draws, in ms: the hosted page, its answer handed out up to 30 s
		 * late and fetched every 15 s, 45 s (worker/field.mjs). Lines are kept back to there, and on the ground not dropped
		 * before it.
		 */
		this.lateMs = 0
		/** Recent gaps between an aircraft's ground reports, in ms, for the hosted delay. */
		this.gaps = []
		/** The gap the host expects between its ground reports, from its sources' pace (ms): the delay is never less. */
		this.expectedGapMs = undefined
		this.replanDue = new Set()
		/** callsign -> where it flies (see feeds.route), or null when that is not known. */
		this.routes = new Map()
		/** Who each transponder belongs to, by its address (VRS standing data, looked up by the server). */
		this.identity = new Map()
		/** Taxi times the model has watched for itself: { at, min }. */
		this.seenTaxi = { in: [], out: [] }
		this.cap = (p) => (this.onPavement(p) ? RUNWAY_MS : TAXI_MS)
	}

	setMetar(m) {
		// `since`: when this report was first read (it is fetched again every few minutes, mostly unchanged).
		if (m) m.since = this.metar?.raw === m.raw ? (this.metar.since ?? m.at) : m.at
		this.metar = m
	}

	/** Open-Meteo's estimate (feeds.nowcast): only for what the page draws between two METARs. */
	setNowcast(n) {
		this.nowcast = n
	}

	setFlights(list) {
		this.flights = new Map(list.map((f) => [f.id, f]))
		this.byReg = new Map()
		this.byNumber = new Map()
		for (const f of list) {
			if (f.reg) this.byReg.set(f.reg, [...(this.byReg.get(f.reg) ?? []), f])
			if (f.flight) this.byNumber.set(f.flight, [...(this.byNumber.get(f.flight) ?? []), f])
		}
	}

	// Geometry helpers

	/** The runway ends whose pavement `p` is on, if any. */
	onPavement(p) {
		for (let i = 0; i < this.ends.length; i += 2) {
			const e = this.ends[i]
			const dir = unit(e.hdg)
			const rel = [p[0] - e.pos[0], p[1] - e.pos[1]]
			const along = dot(rel, dir)
			if (Math.abs(rel[0] * dir[1] - rel[1] * dir[0]) < e.width / 2 + 14 && along > -60 && along < e.length + 60) return [e, this.ends[i + 1]]
		}
		return undefined
	}

	/** The runway end an aircraft at `p` going `dir` degrees is using, if it is on that runway's pavement. */
	runwayAt(p, dir, now) {
		const pair = this.onPavement(p)
		if (!pair) return undefined
		if (dir === undefined) return pair.find((e) => e.id.startsWith(this.activeDir(now ?? Date.now()))) ?? pair[0]
		return Math.abs(angDiff(dir, pair[0].hdg)) < 90 ? pair[0] : pair[1]
	}

	/** The least height (m) an airborne fix `f` lined up on final can be at: FLOOR_DEG down to its touchdown point; 0 when not on final. */
	glideFloor(f) {
		const end = this.finalFor(f)
		if (!end) return 0
		const short = TOUCHDOWN_M - dot([f.x - end.pos[0], f.y - end.pos[1]], unit(end.hdg))
		return Math.max(0, short) * Math.tan((FLOOR_DEG * Math.PI) / 180)
	}

	/** The runway end an airborne aircraft is lined up to land on, if any. */
	finalFor(f) {
		let best
		let bestAcross = Infinity
		for (const e of this.ends) {
			const dir = unit(e.hdg)
			const rel = [f.x - e.pos[0], f.y - e.pos[1]]
			const along = dot(rel, dir)
			const across = Math.abs(rel[0] * dir[1] - rel[1] * dir[0])
			if (along < -24_000 || along > 500 || across > 160 + 0.06 * Math.abs(along)) continue
			if (f.trk !== undefined && Math.abs(angDiff(f.trk, e.hdg)) > 22) continue
			if (f.z > 1500 || f.vs > 1.5) continue
			if (across < bestAcross) {
				bestAcross = across
				best = e
			}
		}
		return best
	}

	/**
	 * The stand an aircraft standing at `p` is on: the nearest within `max` m that the published rules let it use beside
	 * what is already parked (not closed by a neighbour, and not one that, used by it, needs a taken neighbour empty);
	 * the plain nearest when none fits. On a widebody stand that overlaps two smaller ones, a large aircraft then takes
	 * the wide stand rather than one of the small ones beside an occupied neighbour.
	 */
	standFor(tr, p, max = STAND_NEAR) {
		const near = this.stands.map((s) => [dist(p, s.pos), s]).filter(([d]) => d < max).sort((a, b) => a[0] - b[0])
		if (near.length < 2 || !this.standRules.size) return near[0]?.[1]
		const taken = this.occupied(tr)
		const closed = this.closedStands(tr)
		const meWide = wide(tr.type, tr.cat)
		const fits = ([, s]) => {
			if (closed.has(s.ref)) return false
			const r = this.standRules.get(s.ref)
			return !(r && (r.when === 'any' || meWide) && r.blocks.some((b) => taken.has(b)))
		}
		return (near.find(fits) ?? near[0])[1]
	}

	/** A word for where fix `f` is: 'stand 14', 'runway 09L', 'taxiway B', 'on the apron', 'on approach', 'in the climb'. */
	whereWord(f) {
		if (!f.ground && f.z > 3) return (f.vs ?? 0) < -1 ? 'on approach' : (f.vs ?? 0) > 1 ? 'in the climb' : 'in the air'
		const p = [f.x, f.y]
		const end = this.runwayAt(p, f.trk)
		if (end) return `runway ${end.id}`
		const stand = this.standNear(p, STAND_SNAP)
		if (stand && !stand.ref.startsWith('#')) return `stand ${stand.ref}`
		// The nearest named taxiway within 30 m of it.
		let best
		let bd = 30
		for (const t of this.taxiways) {
			if (!t.ref) continue
			for (let i = 1; i < t.line.length; i++) {
				const [a, b] = [t.line[i - 1], t.line[i]]
				const v = [b[0] - a[0], b[1] - a[1]]
				const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1]) / (v[0] * v[0] + v[1] * v[1] || 1)))
				const d = Math.hypot(p[0] - a[0] - v[0] * k, p[1] - a[1] - v[1] * k)
				if (d < bd) [bd, best] = [d, t.ref]
			}
		}
		return best ? `taxiway ${best}` : 'on the apron'
	}

	/**
	 * The route to show for track `tr`: its callsign's, unless that runs the wrong way for what the aircraft has been
	 * seen to do: one that has left its stand or taken off here must have a route that leaves Bengaluru, and one
	 * that is coming down to land or has landed (and is not yet on its stand) a route that ends here. Otherwise it is
	 * the return leg's number or stale, and is not shown. An aircraft only guessed to be arriving or leaving (first
	 * heard far out) is not judged, nor one on its stand or first heard on the ground, where the crew may already show
	 * the next leg's callsign.
	 * Once it has taken off or landed here under that callsign, the callsign is noted in `wrongWay`, for the server
	 * to look it up again as unknown.
	 */
	routeFor(tr) {
		const rt = this.routes.get(tr.callsign)
		if (!rt) return undefined
		const obs = tr.obs ?? {}
		const last = tr.fixes?.at(-1)
		const descending = last?.ground === false && (last.vs ?? 0) < -1
		const wrong = !rt.via && ((tr.role === 'dep' && (obs.aobt || obs.atot) && rt.from?.code !== 'BLR') || (tr.role === 'arr' && !tr.firstGround && !obs.onb && (obs.lan || descending) && rt.to?.code !== 'BLR'))
		if (!wrong) return rt
		if (obs.atot || obs.lan) (this.wrongWay ??= new Map()).set(tr.callsign, rt.src ?? 'vrs')
		return undefined
	}

	standNear(p, max = STAND_NEAR) {
		let best
		let bd = max
		for (const s of this.stands) {
			const d = dist(p, s.pos)
			if (d < bd) {
				bd = d
				best = s
			}
		}
		return best
	}

	/** The graph node to start a route from: the nearest, counting one behind the aircraft as 45 m further away. */
	nodeFor(p, dir, max = 130) {
		const nodes = this.g.nodes
		let best = -1
		let bd = max
		for (let i = 0; i < nodes.length; i++) {
			const rel = [nodes[i][0] - p[0], nodes[i][1] - p[1]]
			let d = Math.hypot(rel[0], rel[1])
			if (d >= bd) continue
			if (dir && d > 6 && dot(rel, dir) < 0) d += 45
			if (this.g.kindOf[i] === 2) d += 30
			if (d < bd) {
				bd = d
				best = i
			}
		}
		return best
	}

	/**
	 * For routing an aircraft at `here` rolling along `dir` (a unit vector) at `speed`: which taxiway links it may take.
	 * A rolling aircraft does not turn back on itself; it goes on to the next turning and comes round.
	 */
	onward(here, dir, speed) {
		if (!dir || !(speed > 2.5)) return undefined
		const nodes = this.g.nodes
		const reach = 40 + speed * 12
		const allow = (u, w) => dist(nodes[u], here) > reach || dot([nodes[w][0] - nodes[u][0], nodes[w][1] - nodes[u][1]], dir) > -8
		// What it depends on, exactly, so that the graph may keep the routes it allows (graph.mjs route).
		allow.key = `onward ${here[0]} ${here[1]} ${dir[0]} ${dir[1]} ${reach}`
		return allow
	}

	/**
	 * A route for an aircraft at `here` going `dir` at `speed`, from node `from` to node `to`: one that carries on the
	 * way it is going, unless that is far longer than the shortest. Then the shortest is given, marked `back`: the
	 * aircraft would have to turn round to take it, which says it is probably not going there at all.
	 */
	routeOn(from, to, here, dir, speed, opts) {
		const free = this.g.route(from, to, opts)
		const allow = this.onward(here, dir, speed)
		if (!allow || !free) return free
		// The shortest already goes on the way it is going: searching again within the rule would find it again.
		if (free.path.every((u, i) => i === 0 || allow(free.path[i - 1], u))) return free
		const on = this.g.route(from, to, { ...opts, allow })
		if (on && on.len <= free.len * 1.5 + 250) return on
		return { ...free, back: true }
	}

	/**
	 * Route `r` (from routeOn) for `tr` at `here` going `dir` at `speed`, or, if it goes through a fork too sharp for its
	 * nose wheel (drivable), the route from `from` to `to` searched again counting the turns, as joins are (graph.mjs
	 * taxi), when that one can be driven. Only for the route a plan takes: checking every candidate costs too much.
	 * (VT-YAK, taxiing in to stand 107, was planned through an acute fork, past it and back, at 1 m/s.)
	 */
	drivableRoute(tr, r, from, to, here, dir, speed, opts) {
		const wb = size(tr.type, tr.cat).wheelbase
		// (Checked as it is laid: its corners rounded, as the line through them is. Its own bends only: the swing out of
		// the way it was heard going is rounded by the line's start, laid with the speed and track heard.)
		const ok = (path) => this.drivable(fillet(thin(this.taxiFrom(here, dir, path)), 30), undefined, wb)
		if (!r || r.back || ok(r.path)) return r
		const turning = this.g.taxi(from, to, { ...opts, usage: this.usage, allow: this.onward(here, dir, speed), turnCost: 200 })
		// (taxi() names no taxiways: the names the card shows are the shortest route's.)
		return turning && turning.len <= r.len * 1.5 + 250 && ok(turning.path) ? { ...turning, via: r.via } : r
	}

	/**
	 * An aircraft at `p` going `dir` (a unit vector) at `v0` m/s, with nowhere known to go, rolls on a short way along
	 * its taxiway and stops: timed points from `t0`.
	 */
	rollOn(p, dir, v0, t0) {
		const far = (v0 * v0) / 1.2 + 25
		let pts = [p, dir ? [p[0] + dir[0] * far, p[1] + dir[1] * far] : p]
		const from = this.nodeFor(p, dir)
		if (from >= 0 && dir) {
			// Along the taxiway it is on: from link to link, each time the one most nearly straight ahead.
			const nodes = this.g.nodes
			const way = [p]
			let u = from
			let heading = dir
			let gone = dist(p, nodes[u])
			if (dot([nodes[u][0] - p[0], nodes[u][1] - p[1]], dir) > 0) way.push(nodes[u])
			for (let k = 0; k < 40 && gone < far; k++) {
				let best
				let straightest = 0.5
				for (const e of this.g.adj[u]) {
					if (e.kind === 2 || e.len < 0.5) continue
					const c = dot([(nodes[e.to][0] - nodes[u][0]) / e.len, (nodes[e.to][1] - nodes[u][1]) / e.len], heading)
					if (c > straightest) {
						straightest = c
						best = e
					}
				}
				if (!best) break
				heading = [(nodes[best.to][0] - nodes[u][0]) / best.len, (nodes[best.to][1] - nodes[u][1]) / best.len]
				gone += best.len
				u = best.to
				way.push(nodes[u])
			}
			if (way.length > 1) pts = way
		}
		// No further than it needs to come to rest.
		const cut = [pts[0]]
		let left = far
		for (let i = 1; i < pts.length && left > 0; i++) {
			const l = dist(pts[i - 1], pts[i])
			cut.push(l <= left ? pts[i] : [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * left) / l, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * left) / l])
			left -= l
		}
		return drive(cut, t0, { v0, v1: 0, cap: this.cap }).slice(1)
	}

	/** '09' or '27': the direction in use, from what was last seen to land or take off, else from the wind. */
	activeDir(now) {
		const seen = [this.rwUse.dep, this.rwUse.arr].filter((u) => u && now - u.at < 60 * MIN).sort((a, b) => b.at - a.at)[0]
		if (seen) return seen.id.slice(0, 2)
		const w = this.metar?.wind
		if (w?.dir !== undefined && w.kt >= 4) return Math.abs(angDiff(w.dir, 90)) < 90 ? '09' : '27'
		return '09'
	}

	/**
	 * The runway end a departure at graph node `from` is routed to. Departures here usually all use one runway, the
	 * one last seen used, or the northern one when none has been seen. But an aircraft that keeps closing on another
	 * end as it taxis, and not on that one, is going to the other.
	 */
	depEnd(from, now, going, tr) {
		const dir = this.activeDir(now)
		const usual = this.rwUse.dep && now - this.rwUse.dep.at < 45 * MIN && this.rwUse.dep.id.startsWith(dir) ? this.rwUse.dep.id : dir === '09' ? '09L' : '27R'
		let best
		let least = Infinity
		for (const e of this.ends) {
			const r = going ? this.routeOn(from, e.node, ...going, { runwayCost: 6 }) : this.g.route(from, e.node, { runwayCost: 6 })
			if (!r) continue
			const cost = r.len * (e.id === usual ? 0.25 : e.id.startsWith(dir) ? 1 : 3) - 3 * (tr?.closed?.[`e:${e.id}`] ?? 0)
			if (cost < least) {
				least = cost
				best = e
			}
		}
		return best ?? this.ends[0]
	}

	/**
	 * Notes how much nearer to each stand and each runway end the aircraft has come, by taxiway, since it was last
	 * heard: where it is going is somewhere it keeps getting nearer to.
	 */
	closing(tr) {
		const last = tr.fixes.at(-1)
		if (!last.ground || tr.spread?.t === last.t) return
		const p = [last.x, last.y]
		const prev = tr.spread
		if (prev && dist(prev.p, p) < 15) return
		const from = this.nodeFor(p)
		if (from < 0) return
		tr.spread = { t: last.t, p, D: this.g.spread(from, { runwayCost: 3 }) }
		if (!prev) return
		const moved = dist(prev.p, p)
		tr.closed ??= {}
		const add = (key, node) => {
			const d = prev.D[node] - tr.spread.D[node]
			if (Number.isFinite(d)) tr.closed[key] = (tr.closed[key] ?? 0) + clamp(d, -1.2 * moved, 1.2 * moved)
		}
		for (const st of this.stands) add(`s:${st.ref}`, st.node)
		for (const e of this.ends) add(`e:${e.id}`, e.node)
	}

	/**
	 * Whether anything is moving at or near the field: taxiing, or in the air low and close (landing or taking off),
	 * heard within the last minute. The server asks adsb.lol more often then.
	 */
	busy(now) {
		for (const tr of this.tracks.values()) {
			const last = tr.fixes.at(-1)
			if (!last || now - last.t > MIN) continue
			if (last.ground ? last.gs > 1 : last.z < BUSY_LOW_M && Math.hypot(last.x, last.y) < BUSY_NEAR_M) return true
		}
		return false
	}

	/**
	 * Every aircraft standing on a stand or bound for one, other than `except`: { id, stand, p, hdg, type, cat, parked }.
	 * One bound for a stand is counted as on it, nose wheel on the mark.
	 */
	occupants(except) {
		const out = []
		for (const [id, pk] of this.parked) if (pk.hex !== except?.hex && !(except?.reg && pk.reg === except.reg)) out.push({ id, stand: pk.stand, p: [pk.x, pk.y], hdg: pk.hdg, type: pk.type, cat: pk.cat, parked: pk })
		for (const t of this.tracks.values()) {
			if (t.hex === except?.hex) continue
			const ref = t.stand ?? t.target
			const s = ref && this.stands.find((x) => x.ref === ref)
			if (s) out.push({ id: t.hex, stand: ref, p: s.pos, hdg: s.hdg, type: t.type, cat: t.cat })
		}
		return out
	}

	/** Whether `tr` standing on stand `s` would overlap an aircraft on a stand beside it (wingtips included). */
	clashes(tr, s, occupants = this.occupants(tr)) {
		const mine = footprint(s.pos, s.hdg, tr.type, tr.cat)
		return occupants.some((o) => o.stand !== s.ref && dist(o.p, s.pos) < 120 && overlap(mine, footprint(o.p, o.hdg, o.type, o.cat)))
	}

	/**
	 * Takes off the stands the parked aircraft that `tr`, now on stand `s`, shows cannot still be there: any on the same
	 * stand, and any whose wing would overlap its own. What is known of `tr` is newer than what is known of them.
	 */
	evict(tr, s) {
		const mine = footprint(s.pos, s.hdg, tr.type, tr.cat)
		for (const [id, pk] of this.parked) {
			if (pk.hex === tr.hex || (tr.reg && pk.reg === tr.reg)) continue
			if (pk.stand === s.ref || (dist([pk.x, pk.y], s.pos) < 120 && overlap(mine, footprint([pk.x, pk.y], pk.hdg, pk.type, pk.cat)))) this.parked.delete(id)
		}
	}

	/**
	 * Whether stand `s` is too small for an aircraft of `type`/`cat`: a widebody whose outline there would reach a
	 * taxiway that an A320's would not. (OpenStreetMap does not say which stands take widebodies; where even an A320
	 * seems to reach a taxiway, the map's lines run through the stand and it is not judged.) Worked out once per pair.
	 */
	tooSmall(s, type, cat) {
		// Where the stand's size letter is known (src/xplane.mjs), that decides: it takes no wingspan above its letter's.
		if (SIZE_SPAN_M[s.size]) return !fitsLetter(s.size, type, cat)
		if (!wide(type, cat) || s.hdg === undefined) return false
		const key = `${s.ref} ${type ?? cat}`
		this.smallFor ??= new Map()
		if (this.smallFor.has(key)) return this.smallFor.get(key)
		const near = (this.taxiPts ??= this.taxiways.flatMap((t) => t.line.flatMap((b, i) => {
			if (!i) return [b]
			const a = t.line[i - 1]
			const n = Math.ceil(dist(a, b) / 4)
			return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n])
		}))).filter((p) => dist(p, s.pos) < 120)
		const reaches = (fp) => near.some((p) => fp.some((q) => {
			const d = [p[0] - q.o[0], p[1] - q.o[1]]
			return Math.abs(dot(d, q.f)) < q.a + STAND_CLEAR_M && Math.abs(dot(d, q.r)) < q.b + STAND_CLEAR_M
		}))
		const small = reaches(footprint(s.pos, s.hdg, type, cat)) && !reaches(footprint(s.pos, s.hdg, 'A320'))
		this.smallFor.set(key, small)
		return small
	}

	occupied(except) {
		const out = new Set()
		for (const p of this.parked.values()) out.add(p.stand)
		for (const t of this.tracks.values()) {
			if (t.hex === except?.hex) continue
			if (t.stand) out.add(t.stand)
			if (t.target) out.add(t.target)
		}
		return out
	}

	/**
	 * Stands that the rules close while others are in use: those a used stand blocks (always, or only while a
	 * widebody stands on it). `except` is the track asking, whose own stand does not count.
	 */
	closedStands(except) {
		const out = new Set()
		const close = (ref, type, cat) => {
			const r = this.standRules.get(ref)
			if (r && (r.when === 'any' || wide(type, cat))) for (const b of r.blocks) out.add(b)
		}
		for (const p of this.parked.values()) close(p.stand, p.type, p.cat)
		for (const t of this.tracks.values()) {
			if (t.hex === except?.hex) continue
			for (const ref of new Set([t.stand, t.target])) if (ref) close(ref, t.type, t.cat)
		}
		return out
	}

	/**
	 * The stand an arrival is expected to park on: the one its gate has led to before, else a free one by its terminal;
	 * and always one it has kept getting nearer to, not one it has passed or turned away from.
	 */
	targetStand(tr, ok = () => true) {
		const taken = this.occupied(tr)
		const byRef = (ref) => this.stands.find((s) => s.ref === ref)
		const closed = (s) => tr.closed?.[`s:${s.ref}`] ?? 0
		// Free, not closed by a neighbour's use, and not one whose own use would need a taken neighbour emptied.
		const closedByRules = this.closedStands(tr)
		const meWide = wide(tr.type, tr.cat)
		const others = this.occupants(tr)
		// ...and not so close to an aircraft on the next stand that the wings would overlap.
		const fits = (s) => {
			const r = this.standRules.get(s.ref)
			return !(r && (r.when === 'any' || meWide) && r.blocks.some((b) => taken.has(b))) && !this.clashes(tr, s, others) && !this.tooSmall(s, tr.type, tr.cat)
		}
		const open = this.stands.filter((s) => !taken.has(s.ref) && !closedByRules.has(s.ref) && fits(s) && !s.ref.startsWith('#'))
		const most = open.reduce((m, s) => Math.max(m, closed(s)), -Infinity)
		const likely = (s) => s && closed(s) >= most - 120
		if (tr.target && !taken.has(tr.target) && likely(byRef(tr.target)) && ok(byRef(tr.target))) return byRef(tr.target)
		const f = tr.flight
		const seen = f?.gate && this.learned[f.gate]
		if (seen) {
			const ref = Object.entries(seen).sort((a, b) => b[1] - a[1]).map(([r]) => r).find((r) => !taken.has(r) && likely(byRef(r)) && ok(byRef(r)))
			if (ref) return byRef((tr.target = ref))
		}
		const last = tr.fixes.at(-1)
		// With no gate from the airport: international flights and the Air India group use Terminal 2, the rest Terminal 1.
		const rt = this.routes.get(tr.callsign)
		const guess = rt?.abroad || ['AIC', 'AXB', 'SDG'].includes((tr.callsign ?? '').slice(0, 3)) || !/^(IGO|AKJ|SEJ|LLR|GOA)/.test(tr.callsign ?? 'IGO') ? 'Terminal 2' : 'Terminal 1'
		const want = f?.terminal?.replace(/^T/, 'Terminal ') ?? guess
		const anchor = this.terminals.find((t) => t.name === want)?.at ?? this.terminals[0]?.at ?? [last.x, last.y]
		const free = open.filter(likely).sort((a, b) => dist(a.pos, anchor) - dist(b.pos, anchor)).slice(0, 45).filter(ok).slice(0, 14)
		if (!free.length) {
			tr.target = undefined
			return undefined
		}
		let h = 0
		for (const c of tr.hex) h = (h * 31 + c.charCodeAt(0)) >>> 0
		// Among these, the stands its airline is known to use (src/xplane.mjs), where any are.
		const airline = (tr.callsign ?? '').slice(0, 3).toLowerCase()
		const own = free.filter((s) => s.airlines?.includes(airline))
		const pool = own.length ? own : free
		const pick = pool[h % pool.length]
		tr.target = pick.ref
		return pick
	}

	// Flights

	/** Whether a track first seen on the ground has just arrived (its landing was missed) or is waiting to leave. */
	groundRole(tr, now) {
		// Its callsign says which leg it is on: one that ends here has just landed, one that starts here is leaving.
		const rt = this.routes.get(tr.callsign)
		if (rt?.to?.code === 'BLR') return 'arr'
		if (rt?.from?.code === 'BLR') return 'dep'
		// First heard rolling along a runway: a landing is slowing, and is slower than a take-off would be that far along.
		const first = tr.fixes[0]
		const last = tr.fixes.at(-1)
		const end = first.gs > 15 ? this.runwayAt([first.x, first.y], first.dir, now) : undefined
		if (end) {
			if (tr.fixes.length > 1 && Math.abs(last.gs - first.gs) > 2) return (tr.rolled = last.gs < first.gs ? 'arr' : 'dep')
			if (tr.rolled) return tr.rolled
			const along = dot([first.x - end.pos[0], first.y - end.pos[1]], unit(end.hdg))
			return first.gs < 0.9 * Math.sqrt(2 * 1.9 * Math.max(0, along)) - 8 ? 'arr' : 'dep'
		}
		// Else by which way it is going. Taxiways flow one way at a time: the way to the runway in use and the way to
		// the stands rarely start in the same direction, and the aircraft is already going one of them.
		if (last.dir !== undefined && last.gs > 2.5) {
			const from = this.nodeFor([last.x, last.y], unit(last.dir))
			const agrees = (to) => {
				const r = from >= 0 && to !== undefined ? this.g.route(from, to, { runwayCost: 4 }) : undefined
				if (!r || r.path.length < 3) return 0
				const q = this.g.nodes[r.path[Math.min(4, r.path.length - 1)]]
				const d = dist(q, [last.x, last.y]) || 1
				return dot(unit(last.dir), [(q[0] - last.x) / d, (q[1] - last.y) / d])
			}
			const out = agrees(this.depEnd(from, now, undefined, tr)?.node)
			const tr2 = { ...tr, flight: undefined }
			const back = agrees(this.targetStand(tr2)?.node)
			tr.target = tr2.target
			if (out - back > 0.6) return (tr.flow = 'dep')
			if (back - out > 0.6) return (tr.flow = 'arr')
		}
		if (tr.flow) return tr.flow
		// Or by where it has got to: an arrival closes on the stands, a departure leaves them behind.
		const toStands = (f) => this.stands.reduce((m, st) => Math.min(m, dist([f.x, f.y], st.pos)), Infinity)
		const d0 = (tr.startedFromStands ??= toStands(first))
		const d1 = toStands(last)
		if (d1 < d0 - 80) return 'arr'
		if (d1 > d0 + 80) return 'dep'
		const arrived = (this.byReg.get(tr.reg) ?? []).some((f) => f.kind === 'arr' && f.ms.lan && now - f.ms.lan < 40 * MIN && (!f.ms.onb || now - f.ms.onb < 8 * MIN))
		return arrived ? 'arr' : 'dep'
	}

	matchFlight(tr, now) {
		const want = tr.role
		if (want !== 'arr' && want !== 'dep') return undefined
		const number = flightNumber(tr.callsign)
		const cands = [...(this.byReg.get(tr.reg) ?? []), ...((number && this.byNumber.get(number)) || [])].filter((f) => f.kind === want)
		let best
		let bd = 4 * 60 * MIN
		for (const f of cands) {
			const ref = want === 'arr' ? (f.ms.onb ?? f.ms.lan ?? f.est ?? f.sched) : (f.ms.atot ?? f.ms.aobt ?? f.est ?? f.sched)
			if (ref === undefined) continue
			let d = Math.abs(ref - now)
			// An arrival already on block is not the flight of an aircraft still in the air.
			if (want === 'arr' && f.ms.onb && !tr.fixes.at(-1).ground) d += 2 * 60 * MIN
			if (d < bd) {
				bd = d
				best = f
			}
		}
		return best
	}

	// Reports

	/** Takes one round of position reports from every network; where two heard the same aircraft, the fresher wins. */
	ingest(reports, now) {
		// Nothing was taken in for a while (the server rests when no page is open): what was being drawn is stale, and
		// every aircraft starts afresh from where it is now heard.
		const rested = this.tookIn && now - this.tookIn > 60_000
		// A hosted viewer can still be watching the previous poll. Keep
		// its ground line until the entire display delay has elapsed.
		const stillDrawn = this.hosted && now - this.tookIn <= this.delayMs + this.lateMs
		if (rested) {
			// Gaps between reports that span the rest are the server's pause, not the feed's pace (addFix): whenever each
			// aircraft is next heard, in this poll or a later one. (In memory through a 5-minute rest, VTIBW, 80192c and
			// VTYBG each added a gap of about 300 s, and 80192c, heard only in the second poll after, 398 s: the delay rose
			// from 53 to 86 s, where the same return to an object put away starts at 45 s.)
			this.restFrom = this.tookIn
			// No page is drawing from before the rest: the delay is found afresh, whole, as on a first start or a restore
			// after the same rest (restore()), not stepped from the old gaps (61 to 135 s at once after 15 minutes).
			if (this.hosted && !stillDrawn) {
				this.gaps = []
				this.tookIn = undefined
			}
			for (const tr of this.tracks.values()) {
				if (stillDrawn && tr.fixes.at(-1)?.ground) continue
				tr.line = undefined
				// (A line laid afresh has no skips of the old one's.)
				tr.skips = undefined
			}
			// The same for those remembered from before a restart, whenever each is next heard (VTIYJ, the object put away
			// during a 15-minute rest and started afresh: drawn 21 km out where it was 12 minutes before, then across to
			// where it was heard, in 95 s; VTIRO the same, heard only in the second poll after the rest).
			// (An entry that is not a plain record, from broken storage, is left alone: ingest's own check passes it by.)
			for (const m of this.memo?.values() ?? []) {
				if (typeof m?.keep !== 'object' || m.keep === null) continue
				if (stillDrawn && m.keep.line?.at?.(-1)?.[3] === 0) continue
				m.keep.line = m.keep.skips = undefined
			}
		}
		if (this.hosted) this.followGaps(now)
		this.tookIn = now
		// Each aircraft is followed through one network for as long as that network keeps hearing it: two networks
		// rarely agree to the second on when a position was heard, and swapping between them would shake the aircraft.
		const fresh = new Map()
		for (const r of reports) {
			const had = fresh.get(r.hex)
			if (!had) {
				fresh.set(r.hex, r)
				continue
			}
			const usual = this.tracks.get(r.hex)?.src
			const pick = had.src === usual && had.t > r.t - 8000 ? had : r.src === usual && r.t > had.t - 8000 ? r : r.t > had.t ? r : had
			fresh.set(r.hex, pick)
		}
		const qnh = this.metar?.qnh
		for (const r of fresh.values()) {
			// Surface vehicles and the airfield's fixed test transponders are not aircraft.
			if (r.cat?.startsWith('C')) continue
			let tr = this.tracks.get(r.hex)
			if (!tr) {
				tr = { hex: r.hex, fixes: [], plan: { pts: [], phases: [], info: {} }, v: 0, heard: 0, firstGround: r.ground, born: now, obs: {} }
				this.tracks.set(r.hex, tr)
				// Known from before the server was restarted: it is still doing what it was.
				const memo = this.memo?.get(r.hex)
				if (memo && now - memo.at < 20 * MIN) {
				Object.assign(tr, memo.keep)
				if (!Array.isArray(tr.line) || tr.line.some((q) => !Array.isArray(q) || q.length < 7)) tr.line = undefined
			}
				// Heard again after being left on a stand: it is still the arrival it was, with what was seen of it.
				// (Kept by its registration, it is still found by its transponder address when heard without one.)
				const pk = (r.reg && this.parked.get(r.reg)) || this.parked.get(r.hex) || [...this.parked.values()].find((q) => q.hex === r.hex)
				if (pk && r.ground) {
					tr.obs = pk.obs ?? {}
					tr.target = pk.stand
					tr.callsign = pk.callsign
					// It is drawn from where it stood, unless it is now heard somewhere it must have gone to unwatched. Left on a
					// stand only by guesswork a short while ago, it is drawn leaving that stand for where it really is.
					const near = pk.assumed && now - pk.since < 10 * MIN ? 1500 : 150
					if (!rested && dist([r.x, r.y], [pk.x, pk.y]) < near) tr.line = [[now - this.delayMs - this.lateMs, pk.x, pk.y, 0, 0, 0, 0, pk.hdg]]
					if (pk.role === 'arr' && now - pk.since < 40 * MIN) tr.landedAt = tr.obs.lan ?? pk.since
				}
			}
			// A ground position the transponder itself rates as rough (NACp 8 or less: within 93 m at best) does not move an
			// aircraft that has a better one; it still places an aircraft heard for the first time.
			if (r.ground && r.acc !== undefined && r.acc < GROUND_NACP_MIN && tr.fixes.length) continue
			const who = this.identity.get(r.hex)
			Object.assign(tr, { callsign: r.callsign ?? tr.callsign, reg: r.reg ?? tr.reg ?? who?.reg, type: r.type ?? tr.type ?? who?.type, cat: r.cat ?? tr.cat, src: r.src })
			const fix = { t: r.t, x: r.x, y: r.y, z: r.ground ? 0 : aboveField(r.altFt, qnh), altFt: r.altFt, gs: r.gs, trk: r.trk, vs: r.vs, ground: r.ground }
			if (r.ground && !this.ground.position(fix, tr)) {
				if (!tr.fixes.length) this.tracks.delete(tr.hex)
				else if (tr.fixes.at(-1).ground) tr.heard = Math.max(tr.heard, r.t)
				continue
			}
			if (!r.ground) fix.z = Math.max(fix.z, this.glideFloor(fix))
			this.addFix(tr, fix, now)
		}
		for (const tr of [...this.tracks.values()]) {
			if (tr.synthetic) continue
			if (this.deferred) this.deferred.add(tr)
			else this.update(tr, now)
		}
		// One at a time, these come once all are up to date (updateNext): pruned before its news is taken in, an aircraft
		// whose line was running out would be dropped.
		if (this.deferred) return
		this.synthesise(now)
		this.prune(now)
	}

	addFix(tr, f, now) {
		const last = tr.fixes.at(-1)
		if (last && f.t <= last.t) {
			tr.heard = Math.max(tr.heard, f.t)
			return
		}
		tr.heard = f.t
		// A height that only a climb or sink beyond an airliner's could reach from the last is a bad height (docs/LAWS.md
		// §3, law 8): it is taken as far as CLIMB_MAX_MS allows. (VU-MPZ, placed by timing alone with no speed, its
		// position times repeated under newer heights: drawn sinking at 52 m/s.)
		if (last && !f.ground && !last.ground && f.t > last.t) {
			const most = (CLIMB_MAX_MS * (f.t - last.t)) / 1000
			if (Math.abs(f.z - last.z) > most) f.z = last.z + Math.sign(f.z - last.z) * most
		}
		if (last && f.ground && last.ground && f.t - last.t < 10 * MIN && !(last.t <= this.restFrom)) {
			this.gaps.push(f.t - last.t)
			if (this.gaps.length > 200) this.gaps.shift()
		}
		if (last && f.ground && last.ground) {
			const d = dist([f.x, f.y], [last.x, last.y])
			// Standing still. A surface position wanders by a few metres, which is not travel.
			if (d < 2 || (f.gs < 0.6 && d < 9)) {
				if (last.gs >= 1.2 && f.gs < 1.2) tr.dirty = true
				last.gs = f.gs
				// (And until when it was heard there: still standing then, it had not yet moved off.)
				last.until = f.t
				return
			}
		}
		// A speed and track can be stale: the networks pass on the last they heard, however old. They are doubted when
		// they are not those of something flying, or are far from what its last two positions say.
		let doubt = !f.ground && (f.gs === undefined || f.trk === undefined || (f.gs < 40 && tr.cat !== 'A7'))
		if (!doubt && !f.ground && last && f.t - last.t > 2500 && f.t - last.t < 60_000) {
			const d = dist([f.x, f.y], [last.x, last.y])
			const pace = d / ((f.t - last.t) / 1000)
			if (d > 250 && (Math.abs(angDiff(f.trk, bearing([last.x, last.y], [f.x, f.y]))) > 40 || f.gs < 0.5 * pace || f.gs > 2 * pace + 25)) doubt = true
		}
		if (doubt) {
			// Heard without its speed and track (some are placed only by timing their signal at several receivers): they
			// are read from how far it has come since last heard, evened out, as such positions wander.
			f.soft = true
			const dt = last ? (f.t - last.t) / 1000 : 0
			if (last && last.ground && dt > 1.5 && dt < 60) {
				// Just off the runway: it is going the way it has come, at flying speed.
				f.trk = bearing([last.x, last.y], [f.x, f.y])
				f.gs = Math.max(dist([f.x, f.y], [last.x, last.y]) / dt, 72)
				if (!f.vs) f.vs = clamp(f.z / dt, 0, 15)
			} else if (last && !last.ground && dt > 1.5 && dt < 90) {
				const had = last.gs > 1 && last.trk !== undefined
				const w = had ? unit(last.trk) : [0, 0]
				const vel = [w[0] * last.gs, w[1] * last.gs]
				const off = [f.x - (last.x + vel[0] * dt), f.y - (last.y + vel[1] * dt)]
				if (!had || Math.hypot(off[0], off[1]) > 2500) {
					// Nothing to go on but the two positions.
					vel[0] = (f.x - last.x) / dt
					vel[1] = (f.y - last.y) / dt
				} else {
					// It is taken part of the way from where it was expected to where it was heard, and its speed and track
					// are corrected a little by the difference.
					f.x -= off[0] * 0.55
					f.y -= off[1] * 0.55
					vel[0] += (off[0] * 0.25) / dt
					vel[1] += (off[1] * 0.25) / dt
				}
				f.gs = clamp(Math.hypot(vel[0], vel[1]), 0, 300)
				f.trk = f.gs > 1 ? bearing([0, 0], vel) : last.trk
				if (!f.vs) f.vs = clamp((f.z - last.z) / dt, -25, 25)
			} else {
				f.gs = last && !last.ground ? last.gs : 0
				f.trk = last && !last.ground ? last.trk : undefined
			}
		} else if (last && !last.soft && !f.ground && !last.ground) this.steady(f, last)
		// Which way it is going. On the ground that is the track it reports while it is rolling (standing, it reports
		// nothing of use), checked against the way it has come if it was heard a moment ago.
		const rolling = f.ground && f.gs > 2.5 && f.trk !== undefined ? f.trk : undefined
		f.dir = f.ground ? rolling : f.trk
		if (!f.ground && last?.ground && f.trk === undefined) f.trk = last.dir
		if (last) {
			const d = dist([f.x, f.y], [last.x, last.y])
			const dt = (f.t - last.t) / 1000
			if (f.ground) {
				const come = dt < 25 && d > 10 ? bearing([last.x, last.y], [f.x, f.y]) : undefined
				if (come !== undefined && (rolling === undefined || Math.abs(angDiff(rolling, come)) > 70)) f.dir = come
				else if (rolling === undefined && dt < 25) f.dir = last.dir ?? (last.ground ? undefined : last.trk)
			}
			// Too far to have flown or rolled there, or unheard in the air for so long that the way there is not known.
			if (!last.ground && (d > 400 + 1.6 * Math.max(last.gs, f.gs, 60) * dt || (dt > 75 && !f.ground && d > 300))) tr.line = undefined
			if (f.ground && !last.ground) {
				tr.landedAt = tr.obs.lan = f.t
				const e = this.runwayAt([f.x, f.y], last.trk, now) ?? this.runwayAt([last.x, last.y], last.trk, now)
				if (e) this.rwUse.arr = { id: e.id, at: f.t }
				this.events.push({ at: f.t, kind: 'landed', id: tr.reg ?? tr.hex, rw: e?.id })
			} else if (!f.ground && last.ground) {
				tr.liftedAt = tr.obs.atot = f.t
				if (tr.obs.aobt) this.seenTaxi.out.push({ at: f.t, min: (f.t - tr.obs.aobt) / MIN })
				const e = this.runwayAt([last.x, last.y], f.trk, now) ?? this.runwayAt([f.x, f.y], f.trk, now)
				if (e) this.rwUse.dep = { id: e.id, at: f.t }
				this.events.push({ at: f.t, kind: 'took off', id: tr.reg ?? tr.hex, rw: e?.id })
			}
		}
		this.usage.observe(last, f)
		tr.fixes.push(f)
		// Where and when this flight was first heard, for the card (docs/ROUTES.md §3.2).
		tr.obs.first ??= { t: f.t, where: this.whereWord(f) }
		if (tr.fixes.length > 60) tr.fixes.shift()
		tr.dirty = true
	}

	/**
	 * Steadies a position heard in the air. When a position was heard is known only to a second or so, which at
	 * cruising speed is a few hundred metres along its way; its speed and track are known well. So along its track the
	 * aircraft is put mostly where its speed says it has got to since last heard, and across it where it was heard.
	 */
	steady(f, last) {
		const dt = (f.t - last.t) / 1000
		if (dt <= 0 || dt > 30 || f.trk === undefined || last.trk === undefined) return
		const u = unit(f.trk)
		const w = unit(last.trk)
		const vel = [(u[0] * f.gs + w[0] * last.gs) / 2, (u[1] * f.gs + w[1] * last.gs) / 2]
		const off = [f.x - (last.x + vel[0] * dt), f.y - (last.y + vel[1] * dt)]
		const along = dot(off, u)
		// Further out than a timing error could put it: it is where it says it is.
		if (Math.abs(along) > 2.5 * Math.max(f.gs, 40)) return
		const less = along * 0.65
		f.x -= u[0] * less
		f.y -= u[1] * less
	}

	/** Works out what a track is doing and where it will go, after a round of reports. */
	update(tr, now) {
		const last = tr.fixes.at(-1)
		const p = [last.x, last.y]
		// Heard again: it is no longer parked, by its registration or (when it has none) its transponder address.
		this.parked.delete(tr.reg ?? tr.hex)
		if (tr.reg) this.parked.delete(tr.hex)
		// One transponder address is one aircraft (law 5): left on a stand under its registration and now heard without
		// one, it is no longer parked either (801970, 13 Dec recording: drawn twice, as 801970 and as VT-NOV, 20 minutes).
		for (const [k, q] of this.parked) if (q.hex === tr.hex) this.parked.delete(k)
		const syn = tr.reg && this.tracks.get(`syn:${tr.reg}`)
		if (syn) {
			if (!tr.line) Object.assign(tr, { line: syn.line, phases: syn.phases })
			this.tracks.delete(syn.hex)
		}

		this.closing(tr)

		// Role
		const was = tr.role
		if (!last.ground) {
			tr.final = this.finalFor(last) ?? (tr.final && now - last.t < 90_000 && last.vs < 2 ? tr.final : undefined)
			const near = Math.hypot(last.x, last.y) < 28_000
			if (tr.liftedAt || (tr.firstGround && last.vs > 0)) tr.role = 'dep'
			else if (tr.final || (last.vs < -1 && last.z < 3500)) tr.role = 'arr'
			else if (last.vs > 1.5 && last.z < 4500 && near && (!tr.role || tr.role === 'over')) tr.role = 'dep'
			else tr.role ??= 'over'
			const rt = this.routes.get(tr.callsign)
			if (tr.role === 'over' && rt && near) tr.role = rt.to?.code === 'BLR' && last.vs < 1 ? 'arr' : rt.from?.code === 'BLR' && last.vs > -1 ? 'dep' : 'over'
			tr.stand = undefined
		} else if (tr.landedAt || !tr.firstGround) tr.role = 'arr'
		else tr.role = this.groundRole(tr, now)
		if (was !== tr.role) tr.dirty = true

		const flight = this.matchFlight(tr, now)
		if (flight?.id !== tr.flight?.id || flight?.ms.atot !== tr.flight?.ms.atot) tr.dirty = true
		tr.flight = flight

		// Standing on a stand
		if (last.ground) {
			const still = last.gs < 0.8 && tr.heard - last.t > 15_000
			const s = still || last.gs < 0.4 ? this.standFor(tr, p) : undefined
			if (s?.ref !== tr.stand) tr.dirty = true
			// Where it really stands, for calibrating the stand: its latest still position, one per aircraft.
			if (s && still && last.gs < 0.4) {
				const at = (this.standFixes[s.ref] ??= {})
				const was = at[tr.hex]
				if (!was || dist(was, p) > 1) {
					delete at[tr.hex]
					at[tr.hex] = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]
					const keys = Object.keys(at)
					if (keys.length > STAND_FIXES_PER) delete at[keys[0]]
					this.standFixesDirty = true
				}
			}
			// What the model sees for itself: on its stand, and off it again.
			if (s && !tr.stand && tr.role === 'arr' && !tr.obs.onb) {
				tr.obs.onb = last.t
				if (tr.obs.lan) this.seenTaxi.in.push({ at: last.t, min: (last.t - tr.obs.lan) / MIN })
			}
			if (!s && tr.stand && last.gs > 0.8) {
				// Leaving a stand. An arrival that had parked starts its next flight here.
				if (tr.obs.onb || tr.role === 'arr') {
					tr.landedAt = undefined
					tr.firstGround = true
					tr.fixes = [last]
					tr.startedFromStands = undefined
					tr.target = undefined
					tr.closed = tr.spread = undefined
					tr.taught = false
					tr.obs = {}
					tr.role = 'dep'
				}
				tr.obs.aobt = last.t
			}
			tr.stand = s?.ref
			// Heard standing there: whatever was thought to stand there, or too close beside it, has gone unheard.
			if (s && still) this.evict(tr, s)
			if (s && flight?.kind === 'arr' && flight.gate && !tr.taught) {
				tr.taught = true
				const seen = (this.learned[flight.gate] ??= {})
				seen[s.ref] = (seen[s.ref] ?? 0) + 1
				this.learnedDirty = true
			}
		}

		// On the ground the plan is looked at again now and then even with nothing new heard, as how long an aircraft
		// has been quiet changes what it is taken to be doing. In the air only something new changes it, and so too once it
		// has been heard on the runway and is taking off.
		if (tr.dirty || (last.ground && tr.plan.info.go === undefined && now - (tr.plannedAt ?? 0) > 30_000)) {
			// One at a time (updateNext): the new plan in a turn of its own.
			if (this.deferred) this.replanDue.add(tr)
			else this.replan(tr, now)
		}
	}

	/** Works out what `tr` will do from its last report on, and re-lays the line it is drawn along. */
	replan(tr, now) {
		tr.plan = this.plan(tr, now)
		tr.plannedAt = now
		tr.dirty = false
		tr.v++
		const from = now - this.delayMs + FREEZE_MS
		tr.held = false
		this.splice(tr, now)
		this.ground.protect(tr, from)
		this.fitPhases(tr, from)
	}

	/**
	 * Makes what `tr` is said to be doing agree with where and how its line takes it, from `from` (ms) on (law 4): flying,
	 * a phase of flight; on the ground, a ground one; rolling fast on a runway, landing or taking off; landing, lining up
	 * or taking off only on a runway. A line joined, skipped or held takes the plan's phase at the join, which need not fit
	 * (VT-ILY, come back after a skip climbing away 5 km out, said to be taxiing; VT-EXV on its take-off roll at 202 km/h,
	 * said to be taxiing; VT-IZD on its landing roll, taxiing in).
	 */
	fitPhases(tr, from) {
		const line = tr.line
		const list = tr.phases
		if (!line?.length || !list?.length || tr.synthetic) return
		const said = (t) => list.filter((ph) => ph[0] <= t).at(-1)?.[1] ?? list[0][1]
		// (At its points and every 2 s between: hosted, one stretch can run from standing to flying.)
		const every = []
		for (let t = Math.max(from, line[0][0]); t < line.at(-1)[0]; t += 2000) every.push(t)
		const times = [...new Set([...list.map((ph) => ph[0]), ...line.map((q) => q[0]), ...every])].filter((t) => t >= from).sort((a, b) => a - b)
		const out = list.filter((ph) => ph[0] < from)
		let was = out.at(-1)?.[1]
		for (const t of times) {
			const q = at(line, t)
			let ph = said(t)
			const flying = q.p[2] > 1
			const runway = !flying && this.ground.surface.onRunway(q.p)
			const dep = tr.role === 'dep'
			if (flying && !FLYING_PHASES.has(ph)) ph = dep ? 'climb' : tr.role === 'arr' ? 'final' : 'overflight'
			else if (!flying && FLYING_PHASES.has(ph)) ph = runway && q.v > EXIT_MS ? (dep ? 'take-off' : 'landing') : dep ? 'taxi-out' : 'taxi-in'
			else if (runway && q.v > EXIT_MS && ROLLING_PHASES.has(ph)) ph = dep ? 'take-off' : 'landing'
			else if (!flying && !runway && RUNWAY_PHASES.has(ph)) ph = dep ? 'taxi-out' : 'taxi-in'
			if (ph !== was) out.push([t, ph])
			was = ph
		}
		tr.phases = out
	}

	/**
	 * The trees of routes a plan for `tr` will ask for (graph.mjs), searched now: from where it was last heard, going
	 * the way it went, at the costs taxiing out (6) and in (3) are planned at, and the distances `closing` reads.
	 */
	prepare(tr) {
		const last = tr.fixes.at(-1)
		const p = [last.x, last.y]
		const dir = last.dir === undefined ? undefined : unit(last.dir)
		const from = this.nodeFor(p, dir)
		if (from < 0) return
		const to = this.ends[0]?.node
		for (const runwayCost of [3, 6]) if (to !== undefined) this.routeOn(from, to, p, dir, last.gs, { runwayCost })
	}

	/**
	 * The hosted page's delay: 1.5 times the longest gap now expected between an aircraft's ground reports (their
	 * 90th percentile lately), no less than 45 s and no more than 150 s, moving towards that by no more than 5 s a
	 * minute, so that nothing drawn jumps.
	 */
	followGaps(now) {
		const g = this.gaps.slice().sort((a, b) => a - b)
		const p90 = Math.max(g.length ? g[Math.min(g.length - 1, Math.floor(0.9 * g.length))] : 0, this.expectedGapMs ?? 0)
		const want = clamp(1.5 * p90, HOSTED_MIN_MS, HOSTED_MAX_MS)
		const step = this.tookIn ? ((now - this.tookIn) / MIN) * 5000 : Infinity
		this.delayMs = this.tookIn ? this.delayMs + clamp(want - this.delayMs, -step, step) : want
	}

	/** How many pieces are waiting, when the host does them one at a time (updateNext). */
	waiting() {
		return (this.deferred?.size ?? 0) + this.replanDue.size
	}

	/**
	 * For a host that must keep each turn short (a Durable Object's alarm, worker/): with `deferred` set to a Set,
	 * ingest() only takes the reports in and notes each aircraft, and each call of this does one piece for one of
	 * them, at `now`, the longest waiting first, and notes which in `lastPiece`: for one due a new plan, on the ground,
	 * the route searches it will make ('prepare'), then the plan and its line re-laid ('replan'); else the rest of
	 * bringing one up to date ('update': its role, its stand, whether a new plan is due). Returns how many pieces are
	 * still waiting.
	 * What is drawn is never changed by the wait: a line is cut a few seconds ahead of what the page is drawing,
	 * whenever the new plan comes.
	 */
	updateNext(now) {
		const live = (tr) => this.tracks.get(tr.hex) === tr
		this.lastPiece = undefined
		// (A new plan and the re-laying of its line stay one piece: laid an alarm later, against others planned in
		// between, the line rolled back, 245 frames on the 4 Dec stretch.)
		for (const tr of this.replanDue) {
			if (!live(tr)) {
				this.replanDue.delete(tr)
				continue
			}
			// On the ground, the route searches its plan will make, first, in a turn of their own: the plan then finds
			// them kept (graph.mjs). Nothing else changes.
			const last = tr.fixes.at(-1)
			if (last.ground && tr.prepared !== last) {
				tr.prepared = last
				this.prepare(tr)
				this.lastPiece = 'prepare'
				return this.waiting()
			}
			this.replanDue.delete(tr)
			this.replan(tr, now)
			this.lastPiece = 'replan'
			break
		}
		// (A replan done, the last piece is often that one: then all is up to date, and it is pruned below. Returning from
		// it as before, the Worker almost never pruned: VTCIE, quiet in the air, was drawn hanging 9.8 km up for 4 minutes
		// after its coast, never faded, on the positions fixture through the real object.)
		if (this.lastPiece !== 'replan') {
			for (const tr of this.deferred) {
				this.deferred.delete(tr)
				if (!live(tr)) continue
				this.update(tr, now)
				this.lastPiece = 'update'
				break
			}
		}
		const left = this.waiting()
		if (!left) {
			this.synthesise(now)
			this.prune(now)
		}
		return left
	}

	/**
	 * What the aircraft is taken to do from its last report on: { start: where the report puts it, pts: timed points
	 * after that, phases: [time, name] for each stage, info: { stand, rw, via } }.
	 */
	plan(tr, now) {
		const out = this.planAhead(tr, now)
		if (!this.hosted) return out
		// Hosted: where it was heard, and nothing played beyond (on the ground), or a short straight coast (in the air).
		const last = tr.fixes.at(-1)
		const t = last.t
		const now_ = out.phases.filter((ph) => ph[0] <= t).at(-1)?.[1] ?? out.phases[0]?.[1] ?? (last.ground ? 'holding' : 'overflight')
		out.phases.splice(0, Infinity, [t, now_])
		out.pts.splice(0, Infinity)
		for (const k of ['go', 'holdAt', 'leave', 'waits', 'short']) delete out.info[k]
		if (!last.ground && last.gs > 1 && last.trk !== undefined) {
			const d = unit(last.trk)
			const s = HOSTED_COAST_MS / 1000
			out.pts.push([t + HOSTED_COAST_MS, last.x + d[0] * last.gs * s, last.y + d[1] * last.gs * s, Math.max(Math.min(last.z, COAST_FLOOR_M), last.z + (last.vs ?? 0) * s)])
		}
		return out
	}

	planAhead(tr, now) {
		const last = tr.fixes.at(-1)
		const p = [last.x, last.y]
		const pts = []
		const phases = []
		const info = {}
		const out = { start: [last.t, last.x, last.y, last.z], pts, phases, info }
		// Barometric height sometimes stays at field level for the first
		// airborne report. Keep a fast departure aligned with its runway
		// through rotation instead of projecting its noisy heading over grass.
		const departureRoll = !last.ground && tr.role === 'dep' && last.z < 1 && last.gs > 40 && this.runwayAt(p, last.trk, now)
		if (!last.ground && !departureRoll) {
			const end = tr.final
			if (end && tr.role === 'arr') {
				const dir = unit(end.hdg)
				const v = clamp(last.gs, 58, 90)
				let down = [end.pos[0] + dir[0] * TOUCHDOWN_M, end.pos[1] + dir[1] * TOUCHDOWN_M]
				// Heard already over the runway beyond where it would touch down: it lands a moment ahead of where it is, never
				// back behind it, and brakes harder to make an exit ahead (BRAKE_LATE_MS2).
				const late = dot([p[0] - down[0], p[1] - down[1]], dir) > -3 * v
				if (late) down = [p[0] + dir[0] * v, p[1] + dir[1] * v]
				const far = dist(p, down)
				const at = last.t + (far / v) * 1000
				phases.push([last.t, last.z < 900 ? 'final' : 'approach'])
				// The flare: over its last eight seconds the descent rounds off, and the wheels meet the runway softly.
				for (const s of [8, 5.5, 3.5, 2, 1, 0.4]) {
					const k = (v * s) / far
					if (k >= 1 || at - s * 1000 < last.t + 400) continue
					pts.push([at - s * 1000, down[0] + (p[0] - down[0]) * k, down[1] + (p[1] - down[1]) * k, last.z * k * (s / 8) ** 0.6])
				}
				pts.push([at, down[0], down[1], 0])
				info.rw = end.id
				this.arrive(tr, down, dir, v * 0.93, at, out, late ? BRAKE_LATE_MS2 : 1.5)
			} else {
				phases.push([last.t, tr.role === 'dep' ? 'climb' : tr.role === 'arr' ? 'approach' : 'overflight'])
				const dir = unit(last.trk ?? 0)
				// On, along its track, for 45 s, and to at least half a minute past now however old the report (but no more than
				// 5 min, whatever time a feed gives): a truth that ended before what is being drawn would leave it hanging still
				// in the air, and the line would turn round to it.
				const reach = clamp((now - last.t) / 1000 + 30, 45, 300)
				for (let s = 15; s < reach + 15; s += 15) pts.push([last.t + s * 1000, p[0] + dir[0] * last.gs * s, p[1] + dir[1] * last.gs * s, Math.max(0, last.z + last.vs * s)])
			}
			return out
		}
		if (tr.stand) {
			// Squared up on its stand, nose wheel on the mark.
			const s = this.stands.find((x) => x.ref === tr.stand)
			if (dist(p, s.pos) < STAND_SNAP) out.start = [last.t, s.pos[0], s.pos[1], 0, s.hdg]
			phases.push([last.t, 'parked'])
			info.stand = tr.stand
			return out
		}
		const end = departureRoll || this.runwayAt(p, last.dir, now)
		// Standing still and still heard: it stays where it is. Gone quiet, it is taken to move off again shortly.
		const quiet = now - tr.heard > 20_000
		// A departure last heard standing out on the taxiways, in a queue most likely, is not moved on unheard: it waits
		// where it surely is. One standing just off its stand (pushed back) is taken to move off.
		const stays = tr.role !== 'arr' && !this.standNear(p, 110)
		if (last.gs < 1.2 && (!quiet || stays)) {
			// It faces the way it reports, when it reports one, not the way it last moved.
			if (last.trk !== undefined) out.start.push(last.trk)
			phases.push([last.t, tr.role === 'arr' ? 'taxi-in' : 'holding'])
			return out
		}
		const t0 = last.gs < 1.2 ? tr.heard + 10_000 : last.t
		if (t0 > last.t) pts.push([t0, last.x, last.y, 0])
		if (tr.role === 'arr') {
			if (end && last.gs > 18) {
				info.rw = end.id
				this.arrive(tr, p, unit(end.hdg), last.gs, last.t, out)
			} else this.taxiIn(tr, p, t0, out)
		} else if (end && last.gs > 20) {
			// With no measured speed, addFix infers at least 72 m/s for flight.
			// On the runway allow roughly 15 s to accelerate to rotation instead.
			const startSpeed = departureRoll && last.soft ? Math.min(last.gs, 48) : last.gs
			const [run, lift] = takeoff(p, unit(end.hdg), last.t, startSpeed)
			phases.push([last.t, 'take-off'], [lift, 'climb'])
			pts.push(...run)
			info.rw = end.id
			Object.assign(info, { go: last.t })
		} else this.taxiOut(tr, p, t0, out, now)
		if (info.go === undefined && last.gs < 18) this.stopShort(tr, out, now)
		// Standing where it starts (gone quiet, it is taken to move off later): it faces the way it reports, else the way it
		// will go, from the start, so that it is not first drawn facing nowhere and swung round when it moves.
		if (last.gs < 1.2 && out.start[4] === undefined) {
			const go = pts.find((q) => dist([q[1], q[2]], p) > 5)
			const h = last.trk ?? (go && bearing(p, [go[1], go[2]]))
			if (h !== undefined) out.start[4] = h
		}
		return out
	}

	/**
	 * Cuts a taxi plan short where it should stop: behind the first aircraft heard standing on its way, and, when its
	 * reports show it slowing, where it would come to rest at the rate it is slowing (at least SLOWING_MS2). Changes `out`.
	 */
	stopShort(tr, out, now) {
		const last = tr.fixes.at(-1)
		const { pts, phases } = out
		if (!pts.length) return
		// Its way as places, from where it moves off (a quiet one waits a while first).
		let i0 = 0
		while (i0 < pts.length && dist([pts[i0][1], pts[i0][2]], [last.x, last.y]) < 0.5) i0++
		const t0 = i0 ? pts[i0 - 1][0] : last.t
		const way = [[last.x, last.y]]
		for (const q of pts.slice(i0)) if (q[3] < 1 && dist(way.at(-1), [q[1], q[2]]) > 0.5) way.push([q[1], q[2]])
		const total = length(way)
		let stop = Infinity
		const prev = tr.fixes.at(-2)
		if (!i0 && prev?.ground && last.gs < 7 && prev.gs - last.gs > 1.5 && last.t - prev.t < 60_000) {
			const a = Math.max((prev.gs - last.gs) / ((last.t - prev.t) / 1000), SLOWING_MS2)
			stop = last.gs ** 2 / (2 * a)
		}
		const L = size(tr.type, tr.cat).length
		// Its way every 4 m, found once (in one walk) for all the aircraft it may pass.
		const every4 = []
		const step = walk(way)
		const at4 = (k) => {
			while (every4.length <= k) every4.push(step(every4.length * 4))
			return every4[k]
		}
		for (const o of this.tracks.values()) {
			const f = o.fixes?.at(-1)
			if (o === tr || o.synthetic || o.stand || !f?.ground || f.gs >= 1.2 || now - o.heard > 5 * MIN) continue
			// The first place along its way that passes it (within 25 m), looked for every 4 m.
			let s = 0
			for (; s < Math.min(total, stop + 200); s += 4) if (dist(at4(s / 4), [f.x, f.y]) < 25) break
			// Right beside it already: that one is not in front of it.
			if (s < 10 || s >= total) continue
			stop = Math.min(stop, s - (L + size(o.type, o.cat).length) / 2 - BEHIND_M)
		}
		if (!(stop < total - 1)) return
		stop = Math.max(0, stop)
		const cut = [way[0]]
		for (let i = 1, run = 0; i < way.length; i++) {
			run += dist(way[i - 1], way[i])
			if (run >= stop) break
			cut.push(way[i])
		}
		cut.push(pointAt(way, stop))
		const run = stop > 1 ? drive(cut, t0, { v0: i0 ? 0 : last.gs, v1: 0, cap: this.cap }).slice(1) : []
		pts.splice(i0, Infinity, ...run)
		const end = run.at(-1)?.[0] ?? t0
		phases.splice(0, Infinity, ...phases.filter((ph) => ph[0] <= end), [end, 'holding'])
		out.info.short = true
		if (tr.role !== 'arr') out.info.waits = true
	}

	/** A landing from `p` at speed `v0` along `dir`: the roll-out, slowing at `brake` m/s², then the taxi to its stand. */
	arrive(tr, p, dir, v0, t0, out, brake = 1.5) {
		out.phases.push([t0, 'landing'])
		const run = slowing(p, dir, v0, EXIT_MS, brake, t0)
		out.pts.push(...run)
		const at = run.at(-1) ?? [t0, p[0], p[1], 0]
		const stand = this.targetStand(tr)
		const from = this.g.nearest([at[1], at[2]], 150, (i) => this.g.onRunway[i] === 1)
		if (!stand || from < 0) return
		const r = this.offRunway(from, stand.node, dir)
		if (!r) return
		// (Without the runway nodes it has already rolled past: it never steps back to one.)
		this.park(drive(this.taxiFrom([at[1], at[2]], dir, r.path), at[0], { v0: Math.min(v0, EXIT_MS), cap: this.cap, creep: 55 }).slice(1), stand, r, at[0], out)
	}

	/**
	 * The route off the runway for a landing rolling along `dir` (a unit vector), from runway node `from` to node `to`.
	 * It leaves the runway ahead of where it has slowed, never by turning back along it, and not by an exit angled back
	 * for landings the other way (a hairpin from the roll-out), unless there is no other.
	 */
	offRunway(from, to, dir) {
		const nodes = this.g.nodes
		const along = (a, b) => dot([nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]], dir)
		const backward = (a, b) => along(a, b) < -0.5 * dist(nodes[a], nodes[b])
		const reverse = (a, b) => this.g.onRunway[a] === 1 && this.g.onRunway[b] !== 1 && (backward(a, b) || this.g.adj[b].every((e) => e.to === a || backward(a, e.to)))
		const forward = (a, b, kind) => kind !== RUNWAY || along(a, b) > -1
		const ahead = (a, b, kind) => forward(a, b, kind) && !reverse(a, b)
		// (Both depend on the way it is going alone, so the graph may keep their routes.)
		forward.key = `forward ${dir[0]} ${dir[1]}`
		ahead.key = `ahead ${dir[0]} ${dir[1]}`
		return this.g.route(from, to, { runwayCost: 1.5, allow: ahead }) ?? this.g.route(from, to, { runwayCost: 1.5, allow: forward })
	}

	/**
	 * Hosted: a landing for `tr`, drawn at `hp` (`here`, at time `F`) in the air and now heard on the ground, where its
	 * truth `T` begins at `begins`: down the approach to the runway it was lined up for (else the one in use), the
	 * touchdown, the roll-out, an exit ahead and the taxi route to where it was heard, arriving no sooner than it was
	 * heard there. { pts (timed, the last its arrival where it was heard), phases }, or nothing when no runway fits.
	 */
	landFrom(tr, hp, here, F, T, begins, now) {
		const air = tr.fixes.findLast((f) => !f.ground)
		const to = T(begins).p
		// The way it is drawn going, else the way it was last heard going.
		const way = here.dir ?? (air?.trk !== undefined ? unit(air.trk) : undefined)
		if (!way) return undefined
		const active = this.activeDir(now)
		let end = tr.final
		if (!end) {
			let least = Infinity
			for (const e of this.ends) {
				const u = unit(e.hdg)
				const across = Math.abs((hp[0] - e.pos[0]) * u[1] - (hp[1] - e.pos[1]) * u[0])
				// (The direction in use counts as 300 m nearer.)
				const d = across - (e.id.startsWith(active) ? 300 : 0)
				if (dot(way, u) > 0.7 && dot([hp[0] - e.pos[0], hp[1] - e.pos[1]], u) < e.length - 600 && d < least) {
					least = d
					end = e
				}
			}
		}
		if (!end) return undefined
		const u = unit(end.hdg)
		const along = (p) => dot([p[0] - end.pos[0], p[1] - end.pos[1]], u)
		const onLine = (s) => [end.pos[0] + u[0] * s, end.pos[1] + u[1] * s]
		const v = clamp(here.v > 30 ? here.v : (air?.gs ?? 70), 58, 90)
		// It touches down 400 m past the threshold, or, drawn already beyond that, a second ahead of where it is drawn.
		// (Drawn already down, rolling out: from where it is drawn.)
		const flying = here.p[2] > 1
		const sDown = flying ? Math.max(TOUCHDOWN_M, along(hp) + v) : along(hp)
		const down = flying ? onLine(sDown) : hp
		// Down the approach: onto the centreline halfway (no more than 3 km out) when drawn off it, then down it.
		const across = Math.abs((hp[0] - end.pos[0]) * u[1] - (hp[1] - end.pos[1]) * u[0])
		const way2 = across > 30 && sDown - along(hp) > 1500 ? [hp, onLine(Math.max((along(hp) + sDown) / 2, sDown - 3000)), down] : [hp, down]
		const L = length(way2)
		const tDown = flying ? F + (L / v) * 1000 : F
		const pts = []
		// Every 10 s and over the flare (its last 8 s, the descent rounding off as planAhead's), the height falling evenly.
		const secs = L / v
		const tens = Array.from({ length: Math.floor(secs / 10) }, (_, i) => (Math.floor(secs / 10) - i) * 10)
		for (const s of [...tens, 8, 5.5, 3.5, 2, 1, 0.4]) {
			if (s >= secs || !flying) continue
			const left = v * s
			const q = pointAt(way2, L - left)
			pts.push([tDown - s * 1000, q[0], q[1], here.p[2] * (left / L) * (s < 8 ? (s / 8) ** 0.6 : 1)])
		}
		if (flying) pts.push([tDown, ...down, 0])
		const phases = flying ? [[F, here.p[2] < 900 ? 'final' : 'approach'], [tDown, 'landing']] : [[F, 'landing']]
		// The places it was heard on the ground since, not yet drawn, the last where its truth begins: it goes through each,
		// no sooner than it was heard there.
		const heard = tr.fixes.filter((f) => f.ground && f.t > (air?.t ?? 0) && f.t > F && f.t < begins).map((f) => ({ p: [f.x, f.y], t: f.t, v: f.gs }))
		heard.push({ p: [to[0], to[1]], t: begins, v: 0 })
		let [pos, dir, t, v0, i] = [down, u, tDown, flying ? v * 0.93 : here.v, 0]
		if (this.onPavement(heard[0].p)?.includes(end) && along(heard[0].p) > sDown + 50) {
			// Heard still on the runway ahead: it rolls on to there.
			const g = heard[0]
			const arrive = Math.max(g.t, t + ((2 * (along(g.p) - sDown)) / (v0 + g.v)) * 1000)
			pts.push(...ease([down, g.p], t, arrive, v0, g.v))
			;[pos, t, v0, i] = [g.p, arrive, g.v, 1]
		} else {
			// Else it slows to leave by an exit ahead.
			const run = slowing(down, u, v0, EXIT_MS, 1.5, tDown)
			pts.push(...run)
			const off = run.at(-1) ?? [tDown, ...down, 0]
			;[pos, t, v0] = [[off[1], off[2]], off[0], EXIT_MS]
		}
		if (i < heard.length) phases.push([t, 'taxi-in'])
		for (let first = true; i < heard.length; i++, first = false) {
			const g = heard[i]
			const from = first ? this.g.nearest(pos, 150, (n) => this.g.onRunway[n] === 1) : this.nodeFor(pos, dir)
			const dest = this.g.nearest(g.p, 150)
			const r = from >= 0 && dest >= 0 ? (first ? this.offRunway(from, dest, dir) : this.g.route(from, dest, { runwayCost: 3 })) : undefined
			if (!r) return undefined
			// The route as far as where it passes closest to where it was heard, then there.
			const road = this.taxiFrom(pos, dir, r.path)
			let best = { d: dist(pos, g.p), i: 1, q: pos }
			for (let k = 1; k < road.length; k++) {
				const [a, b] = [road[k - 1], road[k]]
				const l = dist(a, b)
				const s = l > 0 ? clamp(dot([g.p[0] - a[0], g.p[1] - a[1]], [(b[0] - a[0]) / l, (b[1] - a[1]) / l]), 0, l) : 0
				const q = l > 0 ? [a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l] : a
				if (dist(q, g.p) < best.d) best = { d: dist(q, g.p), i: k, q }
			}
			const cut = [...road.slice(0, best.i), ...(dist(best.q, g.p) > 1 && dist(best.q, road[best.i - 1]) > 1 ? [best.q] : []), g.p]
			const taxi = drive(cut, t, { v0, v1: i === heard.length - 1 ? 0 : g.v, cap: this.cap }).slice(1)
			// Slower along the taxiways if it would be early.
			const ends = taxi.at(-1)?.[0] ?? t
			const k = ends < g.t ? (g.t - t) / Math.max(ends - t, 1) : 1
			pts.push(...taxi.map((q) => [t + (q[0] - t) * k, q[1], q[2], 0]))
			const [y, z] = cut.slice(-2)
			if (y && dist(y, z) > 0.5) dir = [(z[0] - y[0]) / dist(y, z), (z[1] - y[1]) / dist(y, z)]
			;[pos, t, v0] = [g.p, Math.max(ends, g.t), g.v]
		}
		return { pts, phases }
	}

	taxiIn(tr, p, t0, out) {
		const last = tr.fixes.at(-1)
		const dir = last.dir === undefined ? undefined : unit(last.dir)
		const from = this.nodeFor(p, dir)
		// To a stand it can reach the way it is going. If there is none, where it is going is not known.
		const ways = new Map()
		const reach = (s) => {
			if (!ways.has(s.ref)) ways.set(s.ref, this.routeOn(from, s.node, p, dir, last.gs, { runwayCost: 3 }))
			const r = ways.get(s.ref)
			return r && !r.back
		}
		const stand = from >= 0 ? this.targetStand(tr, reach) : undefined
		const r = stand && this.drivableRoute(tr, ways.get(stand.ref), from, stand.node, p, dir, last.gs, { runwayCost: 3 })
		if (!r) {
			out.phases.push([t0, 'taxi-in'])
			if (last.gs > 1.2) out.pts.push(...this.rollOn(p, dir, last.gs, t0))
			return
		}
		const way = this.taxiFrom(p, dir, r.path)
		// (Checked as it is laid: its corners rounded, as the line through them is.)
		const round = fillet(thin(way), 30)
		const bad = this.undrivableAt(round, undefined, size(tr.type, tr.cat).wheelbase)
		if (bad >= 0) {
			// No way to its stand that it can drive from here: it taxis as far as it can and stops; if it is heard no more,
			// it is put on its stand (prune).
			out.phases.push([t0, 'taxi-in'])
			const part = round.slice(0, Math.max(1, bad))
			if (part.length > 1) out.pts.push(...drive(part, t0, { v0: last.gs, v1: 0, cap: this.cap }).slice(1))
			else if (last.gs > 1.2) out.pts.push(...this.rollOn(p, dir, last.gs, t0))
			out.info.stand = stand.ref
			out.info.via = r.via.filter((v) => !v.includes('/'))
			return
		}
		this.park(drive(way, t0, { v0: last.gs, cap: this.cap, creep: 55 }).slice(1), stand, r, t0, out)
	}

	park(taxi, stand, r, t0, out) {
		out.phases.push([t0, 'taxi-in'])
		if (taxi.length) {
			taxi.at(-1)[4] = stand.hdg
			out.pts.push(...taxi)
			out.phases.push([taxi.at(-1)[0], 'parked'])
		}
		out.info.stand = stand.ref
		out.info.via = r.via.filter((v) => !v.includes('/'))
	}

	taxiOut(tr, p, t0, out, now) {
		const last = tr.fixes.at(-1)
		const dir = last.dir === undefined ? undefined : unit(last.dir)
		const from = this.nodeFor(p, dir)
		const end = from >= 0 ? this.depEnd(from, now, [p, dir, last.gs], tr) : undefined
		const r = end ? this.drivableRoute(tr, this.routeOn(from, end.node, p, dir, last.gs, { runwayCost: 6 }), from, end.node, p, dir, last.gs, { runwayCost: 6 }) : undefined
		// Already on the runway it is to leave from, near its start: it lines up where it is.
		const on = end && this.onPavement(p)?.find((e) => e.id === end.id)
		if (on) {
			const along = dot([p[0] - on.pos[0], p[1] - on.pos[1]], unit(on.hdg))
			if (along > -40 && along < 900) {
				out.phases.push([t0, 'taxi-out'])
				const spot = [on.pos[0] + unit(on.hdg)[0] * Math.max(along, 0), on.pos[1] + unit(on.hdg)[1] * Math.max(along, 0)]
				const lineUp = this.turnFirst([p, spot, [spot[0] + unit(on.hdg)[0] * 30, spot[1] + unit(on.hdg)[1] * 30]], dir ?? unit(on.hdg))
				const taxi = drive(lineUp, t0, { v0: last.gs, v1: 0, cap: () => 5 }).slice(1)
				out.pts.push(...taxi)
				this.depart({ ...on, pos: lineUp.at(-1) }, taxi.at(-1)?.[0] ?? t0, tr.flight?.ms.atot, out)
				return
			}
		}
		// Being near a stand does not establish that a tug is pushing.
		// Only backOut and pushOut lay a known pushback.
		out.phases.push([t0, 'taxi-out'])
		if (!r) return
		if (r.back) {
			// It is going the other way from every runway end it might be making for: it is left to roll to a stop.
			if (last.gs > 1.2) out.pts.push(...this.rollOn(p, dir, last.gs, t0))
			return
		}
		this.inTurn(tr, end, this.taxiFrom(p, dir, r.path), t0, last.gs, out)
		out.info.via = r.via.filter((v) => !v.includes('/'))
	}

	/**
	 * Taxis `tr` along `pts` (untimed, metres) from `t0`, going `v0` m/s, towards runway end `end`, and waits its turn:
	 * at the holding point, short of where the path first comes onto the runway, or further back behind those waiting for
	 * it there that were last heard nearer to it. It goes no further on its plan: it lines up and takes off only once it
	 * is heard on the runway or in the air. Records { rw, waits }.
	 */
	inTurn(tr, end, pts, t0, v0, out) {
		const total = length(pts)
		let edge = total
		const step = walk(pts)
		for (let d = 0; d < total; d += 5) {
			if (this.onPavement(step(d))?.includes(end)) {
				edge = d
				break
			}
		}
		const dH = Math.max(0, edge - HOLD_SHORT_M)
		const H = pointAt(pts, dH)
		const mine = dist(pts[0], H)
		const ahead = [...this.tracks.values()].filter((t) => {
			const i = t.plan?.info
			const f = t.fixes?.at(-1)
			return t !== tr && i?.rw === end.id && i.waits && f && dist([f.x, f.y], H) < mine
		})
		const dS = Math.max(0, dH - ahead.length * QUEUE_M)
		const cut = [pts[0]]
		for (let i = 1, run = 0; i < pts.length; i++) {
			run += dist(pts[i - 1], pts[i])
			if (run >= dS - 0.5) break
			cut.push(pts[i])
		}
		cut.push(pointAt(pts, dS))
		const toSlot = dS > 2 ? drive(cut, t0, { v0, v1: 0, cap: this.cap }).slice(1) : []
		out.pts.push(...toSlot)
		out.phases.push([toSlot.at(-1)?.[0] ?? t0, 'holding'])
		Object.assign(out.info, { rw: end.id, waits: true })
	}

	/**
	 * Lines up at `end` at `ready`, holds, and takes off: at the airport's own take-off time where it is known. Only for
	 * one heard on the runway, or moved by the airport's milestones alone (synthesise).
	 */
	depart(end, ready, atot, out) {
		const go = Math.max(ready + 20_000, (atot ?? ready + 60_000) - 40_000)
		out.info.go = go
		const [run, lift] = takeoff(end.pos, unit(end.hdg), go)
		// Waiting lined up, it faces down the runway (stated, so that the page need not guess before it rolls).
		out.pts.push([go, end.pos[0], end.pos[1], 0, end.hdg], ...run)
		out.phases.push([ready, 'lined up'], [go, 'take-off'], [lift, 'climb'])
		out.info.rw = end.id
	}

	/**
	 * A pushback off `stand` starting at `t0`, then the taxi out. The aircraft is pushed straight back along its
	 * lead-in line and its tail swung up the taxiway, so that it ends facing the way it will taxi. It waits there
	 * while its engines are started and the tug is taken away.
	 */
	pushOut(stand, from, hdg, t0, atot, now) {
		const lead = this.g.adj[stand.node][0].to
		const back = this.g.nodes[lead]
		const end = this.depEnd(lead, now)
		const r = this.g.route(lead, end.node, { runwayCost: 6 })
		const next = r && r.path.length > 1 ? this.g.nodes[r.path[1]] : undefined
		const facing = next ? bearing(back, next) : hdg + 90
		const way = unit(facing)
		const turn = angDiff(facing, hdg)
		const mid = [from[0] + (back[0] - from[0]) * 0.72, from[1] + (back[1] - from[1]) * 0.72]
		const stop = [back[0] - way[0] * 16, back[1] - way[1] * 16]
		const out = { start: [t0, from[0], from[1], 0, hdg], pts: [], phases: [[t0, 'pushback']], info: { stand: stand.ref } }
		let t = t0 + 8000 // the tug takes up the weight
		out.pts.push([t, from[0], from[1], 0, hdg])
		const legs = [[mid, hdg], [[(mid[0] + back[0]) / 2 - way[0] * 3, (mid[1] + back[1]) / 2 - way[1] * 3], hdg + turn * 0.3], [[back[0] - way[0] * 8, back[1] - way[1] * 8], hdg + turn * 0.75], [stop, hdg + turn]]
		let was = from
		for (const [q, h] of legs) {
			t += (dist(was, q) / 1.5) * 1000
			out.pts.push([t, q[0], q[1], 0, h])
			was = q
		}
		const started = t + 95_000
		out.pts.push([started, stop[0], stop[1], 0, hdg + turn])
		if (r) {
			const taxi = drive([stop, ...this.g.points(r.path)], started, { cap: this.cap }).slice(1)
			out.pts.push(...taxi)
			out.phases.push([started, 'taxi-out'])
			out.info.via = r.via.filter((v) => !v.includes('/'))
			this.depart(end, taxi.at(-1)?.[0] ?? started, atot, out)
		}
		return out
	}

	/**
	 * A pushback off `stand` from `from` (facing `hdg`) starting at `t0`, ending facing the way to `towards`: timed
	 * points with the heading stated at each, and where it ends up: { pts, end: { p, dir, v, t } }.
	 */
	backOut(stand, from, hdg, t0, towards) {
		const lead = this.g.adj[stand.node][0]?.to
		const back = lead === undefined ? [from[0] - unit(hdg)[0] * 40, from[1] - unit(hdg)[1] * 40] : this.g.nodes[lead]
		const facing = Math.abs(angDiff(bearing(back, towards), hdg)) > 120 ? bearing(back, towards) : hdg + 90 * Math.sign(angDiff(bearing(back, towards), hdg) || 1)
		const turn = angDiff(facing, hdg)
		const way = unit(facing)
		const stop = [back[0] - way[0] * 14, back[1] - way[1] * 14]
		const mid = [from[0] + (back[0] - from[0]) * 0.72, from[1] + (back[1] - from[1]) * 0.72]
		const pts = [[t0 + 6000, from[0], from[1], 0, hdg]]
		let t = t0 + 6000
		let was = from
		for (const [q, h] of [[mid, hdg], [[back[0] - way[0] * 6, back[1] - way[1] * 6], hdg + turn * 0.7], [stop, hdg + turn]]) {
			t += (dist(was, q) / 1.5) * 1000
			pts.push([t, q[0], q[1], 0, h])
			was = q
		}
		// The tug is taken off and the engines are already running: it is soon on its way.
		t += 25_000
		pts.push([t, stop[0], stop[1], 0, hdg + turn])
		return { pts, end: { p: stop, dir: unit(hdg + turn), v: 0, t } }
	}

	/**
	 * A parked aircraft that the airport says has pushed back, but that no receiver hears yet, is moved by its
	 * milestones alone: pushed off the stand at its off-block time, then taxied out as any departure.
	 */
	synthesise(now) {
		for (const pk of this.parked.values()) {
			const f = (this.byReg.get(pk.reg) ?? []).filter((x) => x.kind === 'dep' && x.ms.aobt && x.ms.aobt <= now && now - x.ms.aobt < 50 * MIN && (!x.ms.atot || now - x.ms.atot < 2 * MIN)).sort((a, b) => b.ms.aobt - a.ms.aobt)[0]
			const key = `syn:${pk.reg}`
			const had = this.tracks.get(key)
			if (!f) continue
			if (had && had.flight.ms.atot === f.ms.atot) continue
			const stand = this.stands.find((s) => s.ref === pk.stand)
			if (!stand) continue
			const plan = this.pushOut(stand, [pk.x, pk.y], pk.hdg ?? stand.hdg, f.ms.aobt, f.ms.atot, now)
			const tr = had ?? { hex: key, synthetic: true, reg: pk.reg, callsign: pk.callsign, type: pk.type, cat: pk.cat, role: 'dep', fixes: [{ t: f.ms.aobt, x: pk.x, y: pk.y, z: 0, gs: 0, ground: true }], obs: {}, v: 0, born: now }
			Object.assign(tr, { flight: f, plan, heard: now, v: tr.v + 1 })
			this.tracks.set(key, tr)
			this.splice(tr, now)
		}
		for (const tr of this.tracks.values()) if (tr.synthetic) tr.heard = now
	}

	// The line an aircraft is drawn along

	/**
	 * The way along the taxiways from `here`, going `dir`, to `target`: { pts, len }. Short local joins
	 * are checked on the final curve too. A missing route leaves the aircraft in place.
	 */
	connector(here, dir, target, speed = 0, wheelbase = 15) {
		const straight = dist(here, target)
		// Turning off its way by more than about 20 degrees where it starts: it leads off along the way it faces, so that
		// the corner is rounded like any other (drive) instead of kinking where the line is cut, or, standing, turning on
		// the spot.
		const lead = (pts) => {
			const k = pts.findIndex((q) => dist(q, here) > 24)
			if (!dir || k < 0) return pts
			const d = dot([(pts[k][0] - here[0]) / dist(pts[k], here), (pts[k][1] - here[1]) / dist(pts[k], here)], dir)
			return d > 0.94 || d < -0.2 ? pts : [here, [here[0] + dir[0] * 8, here[1] + dir[1] * 8], ...pts.slice(k)]
		}
		// (Before turnFirst: the arc it lays to turn round is not to be cut.)
		const direct = () => ({ pts: this.turnFirst(lead([here, target]), dir), len: straight })
		if (straight < 30) return direct()
		const a = this.nodeFor(here, dir)
		const b = this.g.nearest(target, 90)
		if (a >= 0 && a === b && straight < 45) return direct()
		if (a < 0 || b < 0 || a === b) return undefined
		const opts = { usage: this.usage, allow: this.onward(here, dir, speed) }
		let r = this.g.taxi(a, b, opts)
		// Parallel lead-outs can put the closest node on a one-way detour.
		// Try nearby nodes ahead before giving up. Never cut across the detour.
		if (!r || r.len > straight * 3 + 250) {
			const candidates = []
			for (let i = 0; i < this.g.nodes.length; i++) {
				const p = this.g.nodes[i]
				const d = dist(here, p)
				if (d > 30 || i === a || this.g.kindOf[i] === 2) continue
				if (dir && dot([p[0] - here[0], p[1] - here[1]], dir) < -1) continue
				candidates.push({ i, d })
			}
			for (const c of candidates.sort((x, y) => x.d - y.d).slice(0, 3)) {
				const alt = this.g.taxi(c.i, b, opts)
				if (alt && (!r || alt.len + c.d < r.len)) r = alt
				if (r && r.len <= straight * 3 + 250) break
			}
			if (!r || r.len > straight * 3 + 250) return undefined
		}
		const mid = this.g.points(r.path)
		// Neither end should double back to pick up a node it has already passed.
		// (Nor one a few metres from the next, whose corner could not be rounded.)
		// Nor step sideways onto a node a few metres to its side, drawn as it is a little off the middle of the taxiway:
		// VTIFZ, rolling west at 9 m/s 4 m south of a node on the taxiway it was on (positions fixture, 30 Nov 04:39:08),
		// was led square onto it, no join could be driven, and it faded out for 2 s with its departing vehicles.
		// Only for the local planner. Skipping that node with the hosted planner's delayed joins made VT-BXG
		// and VT-YBD overlap for a second in the hosted positions replay at 04:40:45.
		const aside = (p) => !this.hosted && dir && dist(p, here) < 12 && dist(p, here) > 0.5 && dot([p[0] - here[0], p[1] - here[1]], dir) < 0.7 * dist(p, here)
		while (mid.length > 1 && (dist(mid[0], mid[1]) < 3 || dot([mid[1][0] - mid[0][0], mid[1][1] - mid[0][1]], [mid[0][0] - here[0], mid[0][1] - here[1]]) < 0 || aside(mid[0]))) mid.shift()
		this.noHairpin(here, mid)
		while (mid.length > 1 && dot([target[0] - mid.at(-1)[0], target[1] - mid.at(-1)[1]], [mid.at(-1)[0] - mid.at(-2)[0], mid.at(-1)[1] - mid.at(-2)[1]]) < 0) mid.pop()
		const pts = this.turnFirst(lead(fillet(thin([here, ...mid, target]), 30)), dir)
		// The whole way, as it will be driven, must be one an aircraft can drive (VT-IIW, 30 Nov stretch: a route from a
		// node just ahead was led into with a hook of about 120° in 5 m, and the aircraft slid backwards round it).
		if (!this.drivable(pts, dir, wheelbase)) return undefined
		return { pts, len: length(pts) }
	}

	/**
	 * Whether `pts`, a way from an aircraft facing `dir` with the wheelbase given (m), can be driven. The nose wheel
	 * follows the way and the main wheels trail it, as the page moves it (public/motion.js); at no point may the nose
	 * wheel be steered more than STEER_MAX_DEG off the line of the body. And it turns no further than TURN_MAX_DEG in all.
	 */
	drivable(pts, dir, wheelbase = 15) {
		return this.undrivableAt(pts, dir, wheelbase) < 0
	}

	/** Where `pts` first cannot be driven (drivable): the index of the point it fails short of, or -1 if it can be. */
	undrivableAt(pts, dir, wheelbase = 15) {
		// (Plain vector sums, a metre at a time: this runs for every join and plan, on the Worker too.)
		const STEP = 1
		const cosMax = Math.cos((STEER_MAX_DEG * Math.PI) / 180)
		let rx, ry
		if (dir) [rx, ry] = [pts[0][0] - dir[0] * wheelbase, pts[0][1] - dir[1] * wheelbase]
		let [nx, ny] = pts[0]
		let turned = 0
		for (let i = 1; i < pts.length; i++) {
			const [a, b] = [pts[i - 1], pts[i]]
			const dx = b[0] - a[0]
			const dy = b[1] - a[1]
			const len = Math.hypot(dx, dy)
			if (len < 1e-6) continue
			if (i > 1) {
				const c = pts[i - 2]
				const ex = a[0] - c[0]
				const ey = a[1] - c[1]
				const el = Math.hypot(ex, ey)
				if (el > 1e-6) turned += (Math.acos(Math.max(-1, Math.min(1, (ex * dx + ey * dy) / (el * len)))) * 180) / Math.PI
			}
			const [ux, uy] = [dx / len, dy / len]
			const n = Math.ceil(len / STEP)
			for (let k = 1; k <= n; k++) {
				const s = Math.min(1, (k * STEP) / len)
				const px = a[0] + dx * s
				const py = a[1] + dy * s
				if (rx === undefined) [rx, ry] = [nx - ux * wheelbase, ny - uy * wheelbase]
				// The nose wheel steered off the body's line by more than it can be: body (rear to nose) against the way on.
				const bx = nx - rx
				const by = ny - ry
				const bl = Math.hypot(bx, by)
				if (bl > 1e-6 && (bx * ux + by * uy) / bl < cosMax) return i
				const qx = px - rx
				const qy = py - ry
				const ql = Math.hypot(qx, qy)
				rx = px - (qx / ql) * wheelbase
				ry = py - (qy / ql) * wheelbase
				nx = px
				ny = py
			}
		}
		return turned <= TURN_MAX_DEG ? -1 : pts.length - 1
	}

	/**
	 * A route from `p` that runs on a little and doubles back (a junction used to turn round, shortest by the graph,
	 * a hairpin no aircraft taxis) starts after it instead: the aircraft turns round on its own circle (turnFirst).
	 * Changes `mid`, the route's places.
	 */
	noHairpin(p, mid) {
		for (let i = 1; i < mid.length - 1 && dist(p, mid[i]) < 40; i++) {
			const u = [mid[i][0] - mid[i - 1][0], mid[i][1] - mid[i - 1][1]]
			const w = [mid[i + 1][0] - mid[i][0], mid[i + 1][1] - mid[i][1]]
			if (dot(u, w) < -0.5 * Math.hypot(...u) * Math.hypot(...w)) {
				mid.splice(0, i + 1)
				return
			}
		}
	}

	/** The way from `p`, facing `dir`, along route nodes `nodes`: without nodes it has already passed, turning first if need be. */
	taxiFrom(p, dir, nodes) {
		const mid = this.g.points(nodes)
		while (mid.length > 1 && (dist(mid[0], mid[1]) < 3 || dot([mid[1][0] - mid[0][0], mid[1][1] - mid[0][1]], [mid[0][0] - p[0], mid[0][1] - p[1]]) < 0)) mid.shift()
		this.noHairpin(p, mid)
		return this.turnFirst([p, ...mid], dir)
	}

	/**
	 * `pts` starting with a turn if its first leg goes back the way the aircraft at `pts[0]` is facing (`dir`): it rolls
	 * on a little and comes round on a tight circle, as an aircraft turns about on its own, never backing up.
	 */
	turnFirst(pts, dir) {
		if (!dir || pts.length < 2) return pts
		const p = pts[0]
		const k = pts.findIndex((q) => dist(q, p) > 8)
		if (k < 0) return pts
		const leg = [(pts[k][0] - p[0]) / dist(pts[k], p), (pts[k][1] - p[1]) / dist(pts[k], p)]
		if (dot(leg, dir) > -0.2) return pts
		// Round towards the side the way on lies.
		const side = Math.sign(dir[0] * leg[1] - dir[1] * leg[0]) || 1
		const R = 22
		const ahead = [p[0] + dir[0] * 6, p[1] + dir[1] * 6]
		const centre = [ahead[0] - side * dir[1] * R, ahead[1] + side * dir[0] * R]
		const start = Math.atan2(ahead[1] - centre[1], ahead[0] - centre[0])
		const arc = [p, ahead]
		const want = Math.atan2(leg[1], leg[0])
		for (let a = 0.25; a < Math.PI * 1.5; a += 0.25) {
			const ang = start + side * a
			arc.push([centre[0] + R * Math.cos(ang), centre[1] + R * Math.sin(ang)])
			// Facing the way on: from here it carries on.
			const facing = ang + side * Math.PI / 2
			if (Math.cos(facing - want) > 0.97) break
		}
		const rest = pts.slice(k).filter((q) => dot([q[0] - arc.at(-1)[0], q[1] - arc.at(-1)[1]], leg) > -5 || q === pts.at(-1))
		return [...arc, ...rest]
	}

	/**
	 * Re-lays the line an aircraft is drawn along after its plan has changed. Everything up to a few seconds past what
	 * the page is drawing stays as it is. From there the aircraft is brought onto what is now believed: straight to it
	 * in the air; on the ground along the taxiways, or, if it has run ahead of the truth on the truth's own road,
	 * slowed until the truth has caught it up.
	 */
	splice(tr, now, retry = false) {
		const last = tr.fixes.at(-1)
		const plan = [tr.plan.start, ...tr.plan.pts.filter((q) => q[0] > tr.plan.start[0])]
		let F = now - this.delayMs + FREEZE_MS
		if (!tr.line?.length) {
			tr.skips = undefined
			// Nothing is drawn of an aircraft in the air until it is known which way it is going.
			if (!last.ground && !(last.gs > 1)) return
			// First sight of it. In the air it is given a little past, so that it is flying when it comes into view.
			const dir = unit(last.trk ?? 0)
			tr.phases = tr.plan.phases
			// On the ground it is shown standing where it was heard until its line moves off, a few seconds on: it faces, from
			// the first, the way it then goes (rolling), or the way it reports (standing), not nowhere, to be swung round.
			// (Not on a take-off or landing run: it is drawn moving from the first there.)
			if (last.ground && plan[0][4] === undefined && last.gs < 20) {
				const p0 = [plan[0][1], plan[0][2]]
				const go = plan.find((q) => dist([q[1], q[2]], p0) > 5)
				const way = go && bearing(p0, [go[1], go[2]])
				const h = last.gs >= 1.2 ? (way ?? last.trk) : (last.trk ?? way)
				if (h !== undefined) plan[0] = [...plan[0].slice(0, 4), h]
			}
			// Hosted, one heard on the ground shortly before it was first heard flying is drawn from there, between the two
			// places it was heard: given a past of its own, it started behind the runway's end and, the page drawing before
			// that past began, was lined up from there round a loop (VT-IBK, 4 Dec stretch, ground every 90 s).
			const g = this.hosted && !last.ground ? tr.fixes.findLast((f) => f.ground && f.t > last.t - 120_000) : undefined
			if (!retry && g && tr.role === 'dep') {
				// Preserve the ground history, including while the host is displaying
				// the previous poll. A straight join to a fix in the air cuts the corner.
				tr.line = [[g.t, g.x, g.y, 0, 0, 0, 0, g.trk ?? g.dir ?? 0]]
				tr.phases = [[g.t, 'on the ground']]
				return this.splice(tr, now, true)
			}
			// Hosted, one first heard flying appears where it was heard, at the height and going the way heard, and nothing
			// before: a past of its own, taken back below the ground, stood it on the runway, said to be climbing, until the
			// page reached it (IGO6035, VT-IFR, 11 Dec).
			tr.line = lay(last.ground || this.hosted || tr.plan.info.go !== undefined ? plan : [[last.t - 25_000, last.x - dir[0] * last.gs * 25, last.y - dir[1] * last.gs * 25, Math.max(0, last.z - last.vs * 25)], ...plan])
			return
		}
		// Hosted, nothing has been drawn before the line starts (public/app.js): it is never cut, nor begun again, before then.
		if (this.hosted) F = Math.max(F, tr.line[0][0])
		// A pushback under way is never cut short: the line is left alone until the tug lets go.
		if (at(tr.line, F).h !== undefined)
			for (const q of tr.line) {
				if (q[0] <= F) continue
				if (q[7] === undefined || q[0] > F + 180_000) break
				F = q[0]
			}
		// A take-off run under way, for one now heard on the runway or flying, is never cut short either: the line is left
		// alone until a few seconds after it lifts off, and joins the truth in the air from there.
		const rolling = at(tr.line, F)
		if (tr.role === 'dep' && (!last.ground || tr.plan.info.go !== undefined) && rolling.p[2] < 1 && (rolling.v > 20 || (this.hosted && !last.ground))) {
			const lift = tr.line.find((q) => q[0] > F && q[3] > 1)
			if (lift && (lift[0] < F + 90_000 || (this.hosted && !last.ground))) F = Math.min(tr.line.at(-1)[0], lift[0] + 4000)
		}
		// Hosted, the truth on the ground is where it was heard, going as it was heard going: lines run through heard
		// places at the speed heard there, and stop only when the reports run out.
		const speed = last.ground && !this.ground.surface.onRunway([last.x, last.y]) ? Math.min(last.gs, CATCH_UP_MS) : last.gs
		const heardVel = this.hosted && last.ground && plan.length === 1 && speed > 1.2 && last.trk !== undefined ? [unit(last.trk)[0] * speed, unit(last.trk)[1] * speed, 0] : undefined
		const truth = lay(plan, heardVel)
		const T = (t) => at(truth, t)
		// What the line says it is doing goes with the line, so that the page's phase, place and speed agree: as drawn up
		// to F, then `extra` over the way across, then the truth's own from where the line joins it, at `from`.
		const phaseOf = (list, t) => list.filter((ph) => ph[0] <= t).at(-1)?.[1] ?? list[0]?.[1]
		const said = (from, extra = []) => {
			const old = tr.phases ?? tr.plan.phases
			const was = old.filter((ph, i, all) => ph[0] < F && (ph[0] > F - HISTORY_MS || !(all[i + 1]?.[0] <= F - HISTORY_MS)))
			// What it was doing up to F stays said even when no stage of it began before F: the list's first stage holds from
			// the first, so without this one beginning later (parked, at the end of the way across) was said from the start.
			// (VT-IIW, still taxiing 200 m to stand 14, was drawn parked and sent stairs and a bus.)
			if (!was.length && old.length) was.push([F - 1, phaseOf(old, F)])
			tr.phases = [...was, ...extra, [from, phaseOf(tr.plan.phases, from)], ...tr.plan.phases.filter((ph) => ph[0] > from)]
		}
		const pin = (q, t) => (q.h === undefined ? [t, ...q.p, ...q.vel] : [t, ...q.p, ...q.vel, q.h])
		// The line is cut at F, with the place and velocity it has there, and everything before is left as it is.
		const here = at(tr.line, F)
		const kept = tr.line.filter((q) => q[0] < F - 1 && q[0] > now - HISTORY_MS - (this.hosted ? this.delayMs + this.lateMs : 0))
		// Cut after its line ended, it has been drawn held where the line ended (at() holds it there, at rest), though the
		// last point may still carry a speed: that rest goes into the line, or the curve to F would run on past that place
		// and come back (VT-TYC, its line ending at 6.6 m/s, drawn rolling 43 m on and 17 s backwards; 13 Dec recording).
		const end = tr.line.at(-1)
		if (end[0] < F - 1 && Math.hypot(end[4], end[5], end[6]) > 0) kept.push([end[0] + 1, end[1], end[2], end[3], 0, 0, 0, ...end.slice(7)])
		kept.push(pin(here, F))
		const begins = truth[0][0]
		const hp = [here.p[0], here.p[1]]
		// Standing, it still faces the way it last moved, or the way the line says it was put.
		if (!here.dir) {
			if (here.h !== undefined) here.dir = unit(here.h)
			else
				for (let t = F - 500; t > F - 120_000 && t > tr.line[0][0]; t -= 1000) {
					const q = at(tr.line, t)
					if (q.h !== undefined && q.v < 0.3) {
						here.dir = unit(q.h)
						break
					}
					// Pushed back, it faces away from the way it went.
					if (q.dir) {
						here.dir = q.h !== undefined ? unit(q.h) : q.dir
						break
					}
				}
		}
		// Standing longer than that, or than its line's past is kept: the way it last faced, remembered.
		here.dir ??= tr.facing
		if (here.dir) tr.facing = here.dir
		let J
		let bridge = []
		const bridgePhases = []
		// Behind where it is drawn, close by, along the way it faces: the truth there is not to be reached by turning back.
		const behind = (q) => here.dir && dot([q.p[0] - hp[0], q.p[1] - hp[1]], here.dir) < -1 && dist(q.p, hp) < WAIT_AHEAD_M
		// Drawn standing or taxiing, it is now heard rolling down the runway or flying: it lines up from where it is drawn
		// and takes off, and joins the truth in the air, never turning back for it.
		const going = tr.role === 'dep' && (!last.ground || tr.plan.info.go !== undefined) && here.p[2] < 1 && here.v < 20 && this.goFrom(tr, hp, here, F)
		// Hosted, drawn flying and now heard on the ground: it lands, never flies straight down to where it was heard
		// (VT-YAV, heard on final and next on a taxiway, 11 Dec).
		// Or drawn on its landing roll still: it rolls out and goes through the places it was heard since.
		const landing = !going && this.hosted && last.ground && tr.role === 'arr' && (here.p[2] > 1 || (here.v > EXIT_MS && phaseOf(tr.phases ?? [], F) === 'landing')) && this.landFrom(tr, hp, here, F, T, begins, now)
		// No lawful way from where it is drawn to the truth: the skip (§3). It comes to rest where it is drawn, fades out,
		// and fades in on the truth, at the last report or SKIP_MS on, whichever is later. Never a straight line across.
		// Where it fades in after fading out at `S`: hosted, at the first place it was heard on the ground SKIP_MS or more
		// later, and on through every place heard since to the truth; else on the truth, no sooner than SKIP_MS on. (Not
		// only at the newest report: hosted, that is as far ahead as the page is behind, minutes unseen.)
		// It comes back facing the way it was heard going there (else the way its truth goes): nothing else says which way
		// a page opened then should draw it (VT-YBG, hosted, ground every 90 s, drawn facing along the unseen jump).
		const facing = (f, q) => q?.h ?? (f?.dir ?? (q?.dir ? bearing([0, 0], q.dir) : last.dir))
		const comeBack = (S) => {
			const since = this.hosted ? tr.fixes.filter((f) => f.ground === last.ground && f.t >= S + SKIP_MS && f.t < begins) : []
			if (!since.length) {
				const R = Math.max(S + SKIP_MS, begins)
				const q = T(R)
				const p = pin(q, R)
				const h = facing(R >= begins ? last : undefined, q)
				if (p.length < 8 && h !== undefined) p.push(h)
				return { R, pts: [p, ...truth.filter((q) => q[0] > R + 1)] }
			}
			// (In the air, where it was heard, at the height, speed and track heard; on the ground no faster than it catches up.)
			const heard = since.map((f, i) => {
				const v = f.dir !== undefined && f.gs > 0.5 ? unit(f.dir).map((c) => c * (f.ground ? Math.min(f.gs, CATCH_UP_MS) : f.gs)) : [0, 0]
				const h = i === 0 && f.ground ? facing(f) : undefined
				const q = [f.t, f.x, f.y, f.ground ? 0 : f.z, v[0], v[1], f.ground ? 0 : (f.vs ?? 0)]
				return h === undefined ? q : [...q, h]
			})
			return { R: since[0].t, pts: [...heard, ...truth] }
		}
		const hold = () => {
			this.wait(tr, kept, here, F, said, 1.2)
			const S = tr.line.at(-1)[0]
			const back = comeBack(S)
			// (It stays at rest where it is until it has faded out; only then, unseen, does the line go to where it comes back.)
			const rest = tr.line.at(-1)
			tr.line = [...tr.line, [S + SKIP_FADE_MS, rest[1], rest[2], rest[3], 0, 0, 0, ...rest.slice(7)], ...back.pts]
			said(back.R, [[F, 'on the ground']])
			this.skipped(tr, S, back.R, now)
			this.ground.stats.skips = (this.ground.stats.skips ?? 0) + 1
		}
		// Faded out now, and coming back later than F: it is not drawn until then, so it comes back where it is now heard
		// (never sooner than F), and is not joined from the unseen line in between.
		const inside = tr.skips?.find(([a, b]) => b !== null && a + SKIP_FADE_MS <= F && F < b)
		if (inside) {
			// (Kept as it was up to F, as every join is, though unseen: what the page has drawn is never changed.)
			const back = comeBack(Math.max(inside[0], F - SKIP_MS))
			const R = Math.max(back.R, F + SKIP_FADE_MS)
			tr.line = [...kept, ...back.pts.filter((q) => q[0] >= R)]
			if (tr.line.at(-1)[0] < R) {
				const p = pin(T(R), R)
				const h = facing(last, T(R))
				if (p.length < 8 && h !== undefined) p.push(h)
				tr.line.push(p)
			}
			inside[1] = tr.line.find((q) => q[0] > F)[0]
			said(inside[1])
			return
		}
		// A skip still open (its reports stopped; the third is the time of the last it was heard by then): nothing newer
		// heard, it stays as it is; heard again once faded out, it fades in where it is heard; heard again sooner, it goes
		// on as if it had not been missed.
		const open = tr.skips?.at(-1)
		if (open && open[1] === null && last.t <= open[2]) return
		if (open && open[1] === null && open[0] + SKIP_FADE_MS <= F) {
			const R = Math.max(F + SKIP_FADE_MS, begins)
			const p = pin(T(R), R)
			const h = facing(last, T(R))
			if (p.length < 8 && h !== undefined) p.push(h)
			// (Kept as it was up to F, though unseen since it faded: what the page has drawn is never changed.)
			tr.line = [...kept, p, ...truth.filter((q) => q[0] > R + 1)]
			open[1] = R
			said(R)
			return
		}
		if (open && open[1] === null) tr.skips.pop()
		// If no entrance connects the taxiway to a reported departure,
		// do not use an airborne interpolation to lift off from the taxiway.
		if (!going && !last.ground && here.p[2] < 1 && here.v < 20 && !this.ground.surface.onRunway(hp)) return hold()
		if (landing) {
			bridge = landing.pts.slice(0, -1)
			J = landing.pts.at(-1)[0]
		} else if (going) {
			bridge = going.pts
			const tb = bridge.at(-1)[0]
			const pb = [bridge.at(-1)[1], bridge.at(-1)[2]]
			const u = going.dir
			let ok = false
			for (const wait of [8, 12, 16, 22, 30, 40]) {
				J = Math.max(begins, tb + wait * 1000)
				if (wait > 8 && J > truth.at(-1)[0]) break
				const to = T(J).p
				const need = [(to[0] - pb[0]) / ((J - tb) / 1000), (to[1] - pb[1]) / ((J - tb) / 1000)]
				const pace = Math.hypot(need[0], need[1])
				ok = dot(need, u) > 0.35 * pace && pace < 1.6 * 82 && pace > 0.5 * 82
				if (ok) break
			}
			// Heard already far out (it took off while drawn waiting short of the runway): no climb-out from where it is drawn
			// would meet it, and it is simply drawn where it is.
			if (!ok && this.hosted) {
				// Keep the departure on its route if the aircraft is already further
				// ahead than we can reach. Join the airborne report late.
				const dest = T(J).p
				const delta = [dest[0] - pb[0], dest[1] - pb[1]]
				if (dot(delta, u) > 0 && dest[2] > 1) {
					J = Math.max(J, tb + Math.hypot(...delta) / 110 * 1000)
					ok = true
				}
			}
			if (!ok && this.hosted) {
				tr.line = [...kept, ...lay([[F, ...here.p], ...bridge], here.vel).slice(1)]
				said(tb, going.phases)
				tr.phases = tr.phases.filter((ph) => ph[0] < tb)
				return
			}
			if (!ok) {
				tr.line = undefined
				return this.splice(tr, now, true)
			}
		} else if (!last.ground || here.p[2] > 1 || (here.v > 20 && tr.role === 'dep')) {
			// In the air, or on a take-off run, one smooth curve takes it onto the truth, over long enough that it need not turn back or race.
			for (const wait of [0, 4, 8, 14, 22]) {
				J = Math.max(begins, F + 4000) + wait * 1000
				const to = T(J).p
				// A plausible horizontal catch-up can still require an impossible
				// climb. Allow room for the cubic to ease in and out of the join.
				if (tr.role === 'dep' && here.p[2] > 1 && here.p[2] < 300 && wait < 22) {
					const climb = (to[2] - here.p[2]) / ((J - F) / 1000)
					if (climb > 19 || (tr.plan.info.go !== undefined && climb < 0)) continue
				}
				const need = [(to[0] - hp[0]) / ((J - F) / 1000), (to[1] - hp[1]) / ((J - F) / 1000)]
				const pace = Math.hypot(need[0], need[1])
				if (here.v < 20 || (dot(need, here.dir) > 0.35 * pace && pace < 1.6 * here.v && pace > 0.5 * here.v)) break
				// Nowhere near where it was thought to be: no flight would take it there, and it is simply drawn where it is.
				if (wait === 22 && pace > 2 * Math.max(here.v, T(J).v, 60)) {
					// Late after a long taxi. Keep the runway history and allow time
					// for the climb rather than restarting the line mid-flight.
					if (this.hosted && tr.role === 'dep' && !last.ground && tr.liftedAt && here.p[2] > 1) {
						J = F + 1000 * Math.max(dist(hp, to) / 140, Math.abs(here.p[2] - to[2]) / 20, 22)
						break
					}
					tr.line = undefined
					return this.splice(tr, now, true)
				}
			}
		} else if (dist(T(Math.max(begins, F)).p, hp) < 15 && begins <= F + 2000 && !(behind(T(F)) && T(F).v < 0.5) && Math.hypot(here.vel[0] - T(F).vel[0], here.vel[1] - T(F).vel[1]) < 1.5) {
			// A few metres out: the truth is eased across to where it is drawn over the next half minute, instead of the
			// aircraft shuffling over to the truth.
			const off = [hp[0] - T(F).p[0], hp[1] - T(F).p[1]]
			// Already where it should be: the line simply carries on as the truth does.
			if (Math.hypot(off[0], off[1]) < 0.3 && Math.hypot(here.vel[0] - T(F).vel[0], here.vel[1] - T(F).vel[1]) < 0.3) {
				tr.line = [...kept, ...truth.filter((q) => q[0] > F + 1)]
				said(F)
				return
			}
			const W = 30_000
			const pts = []
			for (let t = F + 1000; t < F + W; t += 1500) {
				const q = T(t)
				const k = (t - F) / W
				const w = 1 - k * k * (3 - 2 * k)
				pts.push(q.h === undefined ? [t, q.p[0] + off[0] * w, q.p[1] + off[1] * w, q.p[2]] : [t, q.p[0] + off[0] * w, q.p[1] + off[1] * w, q.p[2], q.h])
			}
			const blended = lay([[F, ...here.p], ...pts, [F + W, ...T(F + W).p]], here.vel, T(F + W).vel).slice(1, -1)
			tr.line = [...kept, ...blended, pin(T(F + W), F + W), ...truth.filter((q) => q[0] > F + W + 1)]
			said(F)
			return
		} else {
			// Standing where it was heard standing until after F, it moves off no sooner (VT-TYC, heard at the holding
			// point 75 s past F, was drawn creeping onto 09L from F and lined up under VT-IMR's landing; 13 Dec recording).
			const stood = here.v < 0.5 ? tr.fixes.findLast((f) => f.ground && f.gs < 1 && f.t < begins && dist([f.x, f.y], hp) < 30) : undefined
			const until = Math.min(stood?.until ?? stood?.t ?? 0, begins - 2000)
			const held = until > F + 2000
			const rest = () => {
				const h = tr.line.findLast((q) => q[0] <= F && q[7] !== undefined && dist([q[1], q[2]], hp) < 1)?.[7] ?? here.h ?? (here.dir ? bearing([0, 0], here.dir) : undefined)
				return [h === undefined ? [until, ...hp, 0] : [until, ...hp, 0, h]]
			}
			// Has it run ahead? Then the truth, on its way, comes by where the aircraft is drawn, going the same way.
			let ahead
			const from = Math.max(begins, F)
			for (let t = from; t <= Math.min(from + 240_000, truth.at(-1)[0] + 2000); t += 2000) {
				const q = T(t)
				// (Level with it or ahead, not still behind: it is not to step back to meet it.)
				if (dist(q.p, hp) < 20 && !behind(q) && (!q.dir || !here.dir || dot(q.dir, here.dir) > 0.3)) {
					ahead = t
					break
				}
			}
			// One curve, from the speed it has to the truth's, runs past where it ends and comes back unless it covers more
			// than a third of the way at that speed (a cubic, ending at rest): too close for that, it stops ahead instead.
			const overshoots = (to, ms) => here.v > 1.5 && (here.v * ms) / 1000 > 3 * Math.max(dist(hp, to), 0.1)
			// (Still coming up from behind, the truth is waited for along its road, below, not met at once.)
			if (ahead !== undefined && ahead - F < 2500 && !behind(T(Math.max(begins, F)))) {
				J = Math.max(ahead, F + 800)
				// No sooner than a steady change of speed, from its own to the truth's there, covers the way: the truth can
				// still be up to 20 m ahead. (VTILY, 30 Nov 04:28, rolling at 3.2 m/s to the holding point: re-planned with F
				// 0.1 s before it was heard 10.7 m ahead, it covered them in 0.8 s and stopped dead.)
				for (let k = 0; k < 3; k++) J = Math.max(J, F + (2000 * dist(T(J).p, hp)) / Math.max(here.v + T(J).v, 1))
				if (overshoots(T(J).p, J - F) && T(J).v < here.v) return this.wait(tr, kept, here, F, said, 1.2)
			}
			else if (ahead !== undefined) {
				// The moment it passes closest, to within a quarter of a second.
				let closest = Infinity
				for (let t = Math.max(from, ahead - 2000); t <= ahead + 2000; t += 250) {
					const d = dist(T(t).p, hp)
					if (d < closest) {
						closest = d
						ahead = t
					}
				}
				// It rolls on slowly over the ground the truth has still to cover, and they meet a little further on.
				const meet = ahead + Math.min(ahead - F, 60_000)
				const road = [hp]
				const onward = T(ahead + 500).dir ?? here.dir
				for (let k = 1; k <= 12; k++) {
					const q = T(ahead + ((meet - ahead) * k) / 12).p
					// Only what lies ahead of it: it does not step back to pick up the road.
					if (!onward || dot([q[0] - hp[0], q[1] - hp[1]], onward) > 1 || road.length > 1) road.push(q)
				}
				const len = length(road)
				// The truth comes up level with it and stops, leaving it no road to roll on along: rolling, it slows to a stop
				// ahead and waits; standing, it meets the truth as the truth arrives. (Not a moment sooner: before then the
				// truth is still behind, as far back as where it was heard, and it would race back to it.)
				if (len < 3 && here.v > 1.5) return this.wait(tr, kept, here, F, said, 1.2)
				if (len < 3) {
					J = ahead
					if (held) bridge = rest()
				}
				else if (overshoots(road.at(-1), meet - F) && here.v * ((meet - F) / 1000) > 3 * len && T(meet).v < here.v) return this.wait(tr, kept, here, F, said, 1.2)
				else {
					bridge = ease(road, held ? until : F, meet, held ? 0 : here.v, T(meet).v).slice(0, -1)
					if (held) bridge.unshift(...rest())
					J = meet
				}
			} else if (behind(T(Math.max(begins, F + 2000))) && (T(Math.max(begins, F + 2000)).v < 3 || (dist([truth.at(-1)[1], truth.at(-1)[2]], hp) < 30 && dot([truth.at(-1)[1] - hp[0], truth.at(-1)[2] - hp[1]], here.dir) < 2))) {
				// The truth stands, or creeps, behind where it is drawn, or comes on but stops close by short of passing it: it stops
				// where it is (gently, or as the page's separation brakes if it is rolling) and waits there until the truth
				// comes by, or turns out to have gone elsewhere.
				return this.wait(tr, kept, here, F, said, here.v > 1.5 ? 1.2 : 0.6)
			} else {
				// Else it goes to join the truth, at the first moment it can be there without hurrying unduly.
				const hurry = (q) => (this.onPavement(q) ? 24 : CATCH_UP_MS)
				// Drawn standing on a stand, nose in: it is pushed back off it first.
				let from = { p: hp, dir: here.dir, v: here.v, t: F }
				let prelude = []
				let pushed = false
				const st = here.v < 0.5 ? this.standNear(hp, 12) : undefined
				if (st && dist(T(Math.max(begins, F + 2000)).p, st.pos) > 40) {
					const back = this.backOut(st, hp, here.h ?? st.hdg, F, T(Math.max(begins, F + 2000)).p)
					prelude = back.pts
					from = back.end
					pushed = true
				} else if (held) {
					prelude = rest()
					from = { ...from, v: 0, t: until }
				}
				// A stationary target stays the same while different arrival times are tested.
				let previousTarget, previousWay
				for (const wait of [0, 3, 6, 10, 15, 25, 40, 60, 90, 130, 180]) {
					J = Math.max(begins, from.t + 2000) + wait * 1000
					const target = T(J)
					if (!previousTarget || dist(previousTarget, target.p) > 0) {
						previousTarget = target.p
						previousWay = this.connector(from.p, from.dir, target.p.slice(0, 2), from.v, size(tr.type, tr.cat).wheelbase)
					}
					const way = previousWay
					if (!way) {
						if (wait !== 180 && J < truth.at(-1)[0]) continue
						return hold()
					}
					// Never where the truth is then coming at it head-on: it would arrive one way and go on the other, rolling
					// straight back. A later moment, with the truth past it, is reached going round.
					const [y, z] = way.pts.slice(-2)
					if (wait !== 180 && target.dir && y && dist(y, z) > 0.5 && dot([(z[0] - y[0]) / dist(y, z), (z[1] - y[1]) / dist(y, z)], target.dir) < -0.2) continue
					const F0 = from.t
					// Driven as a taxi is, slowing for its bends.
					const run = (pace) => [...prelude, ...drive(way.pts, F0, { v0: from.v, v1: target.v, cap: (q) => hurry(q) * pace, radius: 30 }).slice(prelude.length ? 1 : 0)]
					let best = run(1)
					let takes = best.at(-1)[0] - F
					if (takes > J - F && wait !== 180) continue
					// If that would get it there early, it takes its time instead.
					let lo = 0.1
					let hi = 1
					for (let k = 0; k < 9 && takes < (J - F) * 0.97; k++) {
						const mid = (lo + hi) / 2
						const r = run(mid)
						if (r.at(-1)[0] - F > J - F) lo = mid
						else {
							hi = mid
							best = r
							takes = r.at(-1)[0] - F
						}
					}
					J = Math.max(J, F + takes)
					if (J > truth.at(-1)[0]) {
						this.ground.stats.late++
						this.ground.stats.maxLagMs = Math.max(this.ground.stats.maxLagMs, J - truth.at(-1)[0])
					}
					if (pushed) bridgePhases.push([F, 'pushback'])
					// Still on its landing roll, it is landing until it has slowed to taxiing speed or left the runway, as the
					// line draws it (VT-TQH, drawn on 09R at 200 km/h, said to be taxiing in).
					const rolling = tr.role === 'arr' && from.v > EXIT_MS && this.ground.surface.onRunway(from.p)
					bridgePhases.push([from.t, rolling ? 'landing' : tr.role === 'arr' ? 'taxi-in' : 'taxi-out'])
					// A pushback keeps its own timing; what follows it is stretched to arrive on time.
					const F1 = prelude.length ? from.t : F
					const stretch = (J - F1) / Math.max(best.at(-1)[0] - F1, 1)
					if (rolling) {
						const slow = best.find((q, i) => i && q[0] > from.t && (!this.ground.surface.onRunway([q[1], q[2]]) || (dist([q[1], q[2]], [best[i - 1][1], best[i - 1][2]]) / Math.max((q[0] - best[i - 1][0]) / 1000, 1e-3)) / stretch < EXIT_MS))
						if (slow) bridgePhases.push([slow[0] <= F1 ? slow[0] : F1 + (slow[0] - F1) * stretch, 'taxi-in'])
					}
					bridge = best.slice(prelude.length ? 0 : 1, -1).map((q) => (q[0] <= F1 ? q : [F1 + (q[0] - F1) * stretch, q[1], q[2], 0]))
					break
				}
			}
		}
		const to = T(J)
		const join = pin(to, J)
		const across = lay([[F, ...here.p], ...bridge, [J, ...to.p]], here.vel, to.vel).slice(1, -1)
		tr.line = [...kept, ...across, join, ...truth.filter((q) => q[0] > J + 1)]
		said(J, going ? going.phases : landing ? landing.phases : bridgePhases)
	}


	/**
	 * Notes a skip of `tr` (§3): it fades out from `S` and in again at `R` (ms; R null while it is not yet heard again,
	 * when `heard` is when it was last heard). Those no longer in its line's kept past are forgotten.
	 */
	/**
	 * When (ms) an aircraft heard more recently than `tr` is to be drawn within CLEAR_M of where `tr`'s line ends, or
	 * over the ground it covers there, on the ground, from what the page has still to draw; undefined if none is. (VT-IBB,
	 * heard standing 43 m from where VT-NHM was last heard: nose to tail, two A320s overlap.)
	 */
	inTheWay(tr, now) {
		const end = tr.line.at(-1)
		const p = [end[1], end[2]]
		// Where it stands, as the ground it covers (footprint, as law 6 counts an overlap).
		const mine = footprint(p, end[7] ?? this.ground.bodyAt(tr, tr.line, end[0]) ?? 0, tr.type, tr.cat)
		const from = Math.max(now - this.delayMs + FREEZE_MS, end[0])
		for (const o of this.tracks.values()) {
			if (o === tr || o.synthetic || !o.line?.length || o.heard <= tr.heard || o.line.at(-1)[0] < from) continue
			// (Only a line that comes near at all is followed second by second: most never do.)
			if (!o.line.some((q, i) => q[0] >= from - 60_000 && dist([q[1], q[2]], p) < 600 + (i ? dist([q[1], q[2]], [o.line[i - 1][1], o.line[i - 1][2]]) : 0))) continue
			const o1 = o.line.at(-1)[0]
			// Every second, and then where its line ends, held there as its last point faces (a line laid to come back where
			// it was heard ends there: VT-IBB, standing 43 m from where VT-NHM was last heard, facing it).
			for (let t = Math.max(from, o.line[0][0]); t <= o1 + 1; t = t <= o1 ? Math.min(t + 1000, o1 + 1) : Infinity) {
				const q = at(o.line, t)
				if (q.p[2] >= 1 || dist(q.p, p) > CLEAR_M + 80) continue
				const h = q.h ?? (q.dir ? bearing([0, 0], q.dir) : o.facing ? bearing([0, 0], o.facing) : undefined)
				if (dist(q.p, p) < CLEAR_M || (h !== undefined && overlap(mine, footprint(q.p, h, o.type, o.cat)))) return Math.min(t, o1)
			}
		}
	}

	skipped(tr, S, R, now, heard) {
		tr.skips = [...(tr.skips ?? []).filter(([, b]) => b === null || b > now - HISTORY_MS - this.delayMs - this.lateMs), R === null ? [S, R, heard] : [S, R]]
	}

	/**
	 * Ends the line of `tr` at `kept` (cut at `F`, where it is drawn `here`), bringing it to rest straight ahead, slowing
	 * at `brake` m/s² (gently by default), doing what the truth is then doing (`said`, in splice).
	 */
	wait(tr, kept, here, F, said, brake = 0.6) {
		said(F)
		tr.phases = tr.phases.filter((ph) => ph[0] <= F)
		// Come to rest, it faces the way the truth reports, when it stands and reports one (plan()); else the way it faces
		// where it stops. A line at rest says which way it faces: a page opened then has nothing else to go by (VT-YBG,
		// hosted, ground every 90 s: drawn facing north, two wheels on the grass, where it stood facing 284°).
		const h = tr.plan.pts.length ? this.ground.bodyAt(tr, tr.line, F) : tr.plan.start[4]
		const rest = (t, p) => (h === undefined ? [t, ...p, 0, 0, 0, 0] : [t, ...p, 0, 0, 0, 0, h])
		tr.line = kept
		if (here.v < 0.3 || !here.dir) {
			if (h !== undefined) tr.line = [...kept, rest(F + 1000, here.p.slice(0, 2))]
			return
		}
		const s = (here.v * here.v) / (2 * brake)
		const stop = [here.p[0] + here.dir[0] * s, here.p[1] + here.dir[1] * s]
		const t1 = F + ((2 * s) / here.v) * 1000
		tr.line = [...kept, ...lay([[F, ...here.p], [t1, ...stop, 0]], here.vel).slice(1), ...(h === undefined ? [] : [rest(t1 + 1000, stop)])]
	}

	/**
	 * A line-up and take-off for `tr`, drawn at `hp` (`here`, at time `F`) short of the runway it has now been heard
	 * rolling along or climbing away from: onto the runway where it is drawn beside it, turning straight to the take-off
	 * heading, never back to the runway's end. { pts (timed, ending a few seconds after lift-off), dir, phases }, or
	 * nothing when no runway near it fits the way it went.
	 */
	goFrom(tr, hp, here, F) {
		const last = tr.fixes.at(-1)
		const rw = tr.plan.info.rw
		let end
		let off = rw && !last.ground ? Infinity : 400
		for (const e of this.ends) {
			if (rw ? e.id !== rw : last.trk === undefined || Math.abs(angDiff(e.hdg, last.trk)) > 45) continue
			const u = unit(e.hdg)
			const d = Math.abs((hp[0] - e.pos[0]) * u[1] - (hp[1] - e.pos[1]) * u[0])
			if (d < off) {
				off = d
				end = e
			}
		}
		if (!end) return undefined
		const u = unit(end.hdg)
		// Never off the ground before it was last heard on it: drawn far behind (hosted), F can be before that report, and
		// a take-off from F lifted off long before the truth, missed it, and was drawn from behind the runway's end (VT-IBK).
		const heard = this.hosted ? (tr.fixes.findLast((f) => f.ground)?.t ?? F) : F
		// Already lined up, on the centreline facing down the runway: it goes from where it is, rolling on if it is rolling
		// and heard to be away; else it stops there and goes when the truth does.
		if (off < 6 && here.dir && dot(here.dir, u) > 0.97) {
			const due = last.ground ? (tr.plan.info.go ?? F) : Math.max(F, heard)
			let p0 = hp
			let t0 = F
			let v0 = here.v
			const pre = []
			if (due > F + 2000 && v0 > 0.5) {
				const s = (v0 * v0) / 1.6
				p0 = [hp[0] + u[0] * s, hp[1] + u[1] * s]
				t0 = F + ((2 * s) / v0) * 1000
				pre.push([t0, ...p0, 0, end.hdg])
				v0 = 0
			}
			const go = Math.max(t0, due)
			if (go > t0 + 500) {
				if (!pre.length) pre.push([t0, ...p0, 0, end.hdg])
				pre.push([go, ...p0, 0, end.hdg])
				v0 = 0
			}
			const [run, lift] = takeoff(p0, u, go, v0)
			return { pts: [...pre, ...run.filter((q) => q[0] <= lift + 8000)], dir: u, phases: [[F, go > F + 500 ? 'lined up' : 'take-off'], [go, 'take-off'], [lift, 'climb']] }
		}
		const along = Math.max(0, dot([hp[0] - end.pos[0], hp[1] - end.pos[1]], u))
		const near = [end.pos[0] + u[0] * along, end.pos[1] + u[1] * along]
		// Enter the runway through a connected entrance, even when the last
		// surface report was far back on a parallel taxiway. The nearest first; where that cannot be driven into from
		// where it is, the next (VT-BWQ, rolling south from 09L's holding point: the nearest led down the west link to the
		// runway's end and a turn back of 155°, and it was faded out for 142 s instead of lining up from the east link).
		const start = this.nodeFor(hp, here.dir)
		const first = this.g.nearest(near, 100, (i) => this.g.onRunway[i])
		const others = off > 75 ? this.g.nodes.map((q, i) => i).filter((i) => i !== first && this.g.onRunway[i] && dist(this.g.nodes[i], near) < 150).sort((i, j) => dist(this.g.nodes[i], near) - dist(this.g.nodes[j], near)).slice(0, 5) : []
		const wb = size(tr.type, tr.cat).wheelbase
		let lineUp
		let route
		for (const entry of [first, ...others]) {
			route = off > 75 && this.g.taxi(start, entry, { usage: this.usage, allow: this.onward(hp, here.dir, here.v), runwayCost: 4 })
			if (off > 75 && !route) continue
			// Stop following the graph at the first runway node. Routing back along
			// the runway towards the projection of the old report would reverse the rollout.
			const spot = [...near]
			let way = [hp, spot]
			if (route) {
				const k = route.path.findIndex((i) => this.g.onRunway[i])
				const entryPoint = this.g.nodes[route.path[k]]
				const s = dot([entryPoint[0] - end.pos[0], entryPoint[1] - end.pos[1]], u)
				spot[0] = end.pos[0] + s * u[0]
				spot[1] = end.pos[1] + s * u[1]
				way = this.taxiFrom(hp, here.dir, route.path.slice(0, k + 1))
			}
			way.push([spot[0] + u[0] * 30, spot[1] + u[1] * 30])
			if (!route) way = this.turnFirst(way, here.dir ?? u)
			// A line-up it can drive, its corner onto the runway rounded if need be; else none (splice then skips, §3).
			// (VT-YAI, 30 Nov stretch, hosted: turned square onto 09L at its centreline, and rolled backwards round the corner.)
			if (!this.drivable(way, here.dir, wb)) {
				const round = fillet(way, 30)
				if (!this.drivable(round, here.dir, wb)) continue
				way = round
			}
			lineUp = way
			break
		}
		if (!lineUp) return undefined
		const opts = { v0: here.v, v1: 0, cap: route ? this.cap : () => 6 }
		// Standing, it leaves no sooner than it was last heard standing there, and lines up no sooner than it must to go
		// when the truth goes: lined up early, it stood on the runway under a landing (VT-TYC, drawn lined up on 09L for
		// 78 s while VT-IMR landed over it; it was heard at the holding point until 64 s before it was heard entering).
		let leave = F
		if (here.v < 0.5) {
			const stood = tr.fixes.findLast((f) => f.ground && f.gs < 1 && dist([f.x, f.y], hp) < 30)
			leave = Math.max(leave, stood?.until ?? stood?.t ?? 0)
			const want = Math.max(tr.plan.info.go ?? 0, last.ground ? 0 : heard)
			if (want) leave = Math.max(leave, want - 3000 - drive(lineUp, 0, opts).at(-1)[0])
		}
		const taxi = drive(lineUp, leave, leave > F ? { ...opts, v0: 0 } : opts).slice(1)
		const ready = taxi.at(-1)?.[0] ?? leave
		// Never before the truth goes: heard lining up, it is given its moment on the runway (depart).
		const go = Math.max(ready + 3000, tr.plan.info.go ?? 0, last.ground ? 0 : heard)
		const [run, lift] = takeoff(lineUp.at(-1), u, go)
		// (Facing as it was last said to face there: its remembered way of travel can be older.)
		const h = tr.line.findLast((q) => q[0] <= F && q[7] !== undefined && dist([q[1], q[2]], hp) < 1)?.[7] ?? here.h ?? (here.dir ? bearing([0, 0], here.dir) : undefined)
		const wait = leave > F + 500 ? [[leave, ...hp, 0, ...(h === undefined ? [] : [h])]] : []
		return { pts: [...wait, ...taxi.slice(0, -1), [ready, ...lineUp.at(-1), 0, end.hdg], [go, ...lineUp.at(-1), 0, end.hdg], ...run.filter((q) => q[0] <= lift + 8000)], dir: u, phases: [[F, wait.length ? 'holding' : 'taxi-out'], ...(wait.length ? [[leave, 'taxi-out']] : []), [ready, 'lined up'], [go, 'take-off'], [lift, 'climb']] }
	}

	prune(now) {
		for (const tr of this.tracks.values()) {
			const last = tr.fixes.at(-1)
			const quiet = now - tr.heard
			const lineEnd = tr.line?.at(-1)?.[0] ?? 0
			const planned = tr.plan.pts.length > 0
			const open = tr.skips?.at(-1)
			// Hosted, in the air at the end of its coast and not heard since: it fades out there (COAST_FLOOR_M).
			if (this.hosted && !tr.synthetic && !last.ground && tr.line?.length && tr.line.at(-1)[3] > 1 && !(open && (open[1] === null || open[1] >= lineEnd))) this.skipped(tr, Math.max(now - this.delayMs + FREEZE_MS, lineEnd), null, now, last.t)
			// Hosted, heard rolling on the ground, heard no more, and in the way of one heard since: it fades out (STALE_MS).
			// A fade so set that the page has not yet begun is set again, sooner, when the other's line now comes sooner:
			// VT-IBB, first laid to reach VT-NHM late, was laid afresh to come back (§3) where it was heard, 124 s sooner,
			// and the two were drawn overlapping until the fade set for the first line (13 Dec recording).
			const unbegun = open && open[1] === null && open[0] > now - this.delayMs + FREEZE_MS
			if (this.hosted && !tr.synthetic && last.ground && last.gs > ROLLING_MS && tr.line?.length && (unbegun || !(open && (open[1] === null || open[1] >= lineEnd))) && now - tr.heard > STALE_MS && !this.standNear([tr.line.at(-1)[1], tr.line.at(-1)[2]], STAND_CLEAR_OF_M)) {
				const when = this.inTheWay(tr, now)
				const S = when === undefined ? undefined : Math.max(now - this.delayMs + FREEZE_MS, lineEnd, when - FADE_AHEAD_MS)
				if (S !== undefined && !unbegun) this.skipped(tr, S, null, now, last.t)
				else if (S !== undefined && S < open[0]) open[0] = S
			}
			let drop = false
			if (tr.synthetic) {
				if (now > lineEnd + this.delayMs + this.lateMs) {
					drop = true
					this.parked.delete(tr.reg)
				}
			} else if (tr.held) {
				drop = quiet > 6 * MIN && now > lineEnd + this.delayMs + this.lateMs
			} else if (tr.stand) {
				if (quiet > 150_000) {
					const s = this.stands.find((x) => x.ref === tr.stand)
					const snap = dist([last.x, last.y], s.pos) < STAND_SNAP
					drop = this.settle(tr, tr.stand, snap ? s.pos : [last.x, last.y], snap ? s.hdg : (last.dir ?? s.hdg), false, now)
				}
			} else if (tr.plan.info.stand && tr.role === 'arr' && !tr.plan.info.short && !(this.hosted && !last.ground)) {
				// A landing followed to its stand by plan alone is left standing there. (Not hosted from the air, where no plan
				// is played: VT-YAV, quiet on final, was put on its stand, and then drawn taxiing out of it to where it was heard.)
				if (quiet > 75_000 && now > lineEnd + this.delayMs + this.lateMs) {
					const s = this.stands.find((x) => x.ref === tr.plan.info.stand)
					drop = this.settle(tr, s.ref, s.pos, s.hdg, true, now)
				}
			} else if (last.ground) drop = quiet > 90_000 && now > lineEnd + this.delayMs + this.lateMs && ((planned && !tr.plan.info.waits) || quiet > 6 * MIN)
			// In the air, heard or not, before the page reaches the end of its line (rounds come every 6 s or so): it would
			// stop dead and hang there. (Heard, its line always reaches further. Not counting lateMs: an answer is drawn up to
			// delayMs behind when it is handed out last.)
			else drop = now > lineEnd + this.delayMs - 8000
			if (drop) this.tracks.delete(tr.hex)
		}
		for (const [reg, pk] of this.parked) {
			const gone = (this.byReg.get(reg) ?? []).some((f) => f.kind === 'dep' && f.ms.atot && f.ms.atot > pk.since && now - f.ms.atot > 3 * MIN)
			if (gone || now > (pk.until ?? pk.since + PARKED_MAX_MS)) this.parked.delete(reg)
		}
		while (this.events.length > 400) this.events.shift()
	}

	settle(tr, stand, pos, hdg, assumed, now) {
		const s = this.stands.find((x) => x.ref === stand)
		if (s) this.evict(tr, { ...s, pos, hdg: hdg ?? s.hdg })
		// Kept by its registration, or its transponder address when it has none (it would otherwise vanish on landing).
		this.parked.set(tr.reg ?? tr.hex, { reg: tr.reg, hex: tr.hex, callsign: tr.callsign, type: tr.type, cat: tr.cat, role: tr.role, obs: tr.obs, stand, x: pos[0], y: pos[1], hdg: hdg ?? 0, since: now, until: parkedUntil(now, assumed, tr.type, tr.cat), assumed, flight: tr.flight?.id })
		return true
	}

	/** What is worth keeping across a restart: who is parked where, and what each aircraft being followed was doing. */
	dump(now) {
		return {
			at: now,
			taxiHistory: this.usage.dump(true),
			parked: [...this.parked.values()],
			tracks: [...this.tracks.values()].filter((t) => !t.synthetic).map((t) => [t.hex, { at: t.heard, keep: { role: t.role, landedAt: t.landedAt, liftedAt: t.liftedAt, firstGround: t.firstGround, obs: t.obs, target: t.target, line: t.line, phases: t.phases, held: t.held, skips: t.skips } }]),
			rwUse: this.rwUse,
			seenTaxi: this.seenTaxi,
			events: this.events,
			// The hosted delay and the gaps it follows (World.followGaps): started afresh, the page is drawn as far behind.
			delay: { ms: this.delayMs, gaps: this.gaps },
		}
	}

	restore(d, now) {
		if (!d) return
		this.usage.restore(d.taxiHistory)
		// Parked aircraft keep their own clock (prune drops them 16 h after they parked), so a server that was off
		// overnight still finds the apron as it left it; what was moving is only worth keeping for a few hours.
		for (const p of d.parked ?? []) if (now < (p.until ?? parkedUntil(p.since, p.assumed, p.type, p.cat))) this.parked.set(p.reg ?? p.hex, p)
		if (now - d.at > 6 * 60 * MIN) return
		this.memo = new Map(d.tracks ?? [])
		this.seenTaxi = d.seenTaxi ?? this.seenTaxi
		this.events = d.events ?? []
		if (now - d.at < 30 * MIN) this.rwUse = d.rwUse ?? {}
		// The delay is carried over only while a page may still be drawing from before (as ground lines are, ingest()):
		// after a longer rest it is found afresh from the reports, as on a first start. (Carried over a 15-minute rest,
		// six old gaps, one of 90 s, put it straight to 126 s, and the returning visitor waited half as long again.)
		// (Found afresh before tookIn is set: taken whole, as on a first start, not stepped from DELAY_MS.)
		if (this.hosted && d.delay) {
			if (Number.isFinite(d.delay.ms) && now - d.at <= d.delay.ms + this.lateMs) Object.assign(this, { delayMs: d.delay.ms, gaps: Array.isArray(d.delay.gaps) ? d.delay.gaps.filter(Number.isFinite) : [] })
			else this.followGaps(now)
			this.tookIn = d.at
		}
	}

	// What the page is sent

	snapshot(now) {
		const r1 = (v) => Math.round(v * 10) / 10
		const r2 = (v) => Math.round(v * 100) / 100
		const point = (q) => {
			const out = [r2(q[0] / 1000), r2(q[1]), r2(q[2]), r1(q[3]), r2(q[4]), r2(q[5]), r2(q[6])]
			if (q[7] !== undefined && q[7] !== null) out.push(r1(((q[7] % 360) + 360) % 360))
			return out
		}
		const flight = (f) => f && { id: f.id, kind: f.kind, flight: f.flight, airline: f.airline, code: f.code, place: f.place, city: f.city, terminal: f.terminal, gate: f.gate, belt: f.belt, sched: f.sched, est: f.est, status: f.status, ms: f.ms }
		const aircraft = []
		for (const tr of this.tracks.values()) {
			if (!tr.line?.length) continue
			const last = tr.fixes.at(-1)
			aircraft.push({
				id: tr.reg ?? tr.hex,
				hex: tr.synthetic ? undefined : tr.hex,
				callsign: tr.callsign,
				reg: tr.reg,
				type: tr.type,
				cat: tr.cat,
				role: tr.role,
				ground: last.ground,
				altFt: last.altFt,
				gs: r1(last.gs),
				heard: tr.synthetic ? undefined : tr.heard,
				// Where it was last heard (m), for the card and for checking that nothing is drawn beyond it.
				last: tr.synthetic ? undefined : [Math.round(last.x), Math.round(last.y)],
				src: tr.synthetic ? 'airport milestones' : tr.src,
				v: tr.v,
				path: tr.line.map(point),
				// §3's skips: faded out from the first time, in again at the second (s; null: not heard again yet).
				skips: tr.skips?.length ? tr.skips.map(([a, b]) => [r2(a / 1000), b === null ? null : r2(b / 1000)]) : undefined,
				phases: (tr.phases ?? tr.plan.phases).map(([t, name], i) => [i ? r1(t / 1000) : 0, name]).sort((a, b) => a[0] - b[0]),
				stand: tr.stand ?? tr.plan.info.stand,
				standGuessed: !tr.stand && !!tr.plan.info.stand,
				rw: tr.plan.info.rw,
				via: tr.plan.info.via,
				flight: flight(tr.flight),
				route: this.routeFor(tr),
				aircraft: this.identity.get(tr.hex) ?? undefined,
				seen: tr.obs,
			})
		}
		const parked = [...this.parked.values()].map((p) => ({ ...p, x: r1(p.x), y: r1(p.y), flight: flight(this.flights.get(p.flight)) }))
		return { now, delay: Math.round(this.delayMs) / 1000, aircraft, parked, runways: { dir: this.activeDir(now), arr: this.rwUse.arr, dep: this.rwUse.dep }, metar: this.metar, nowcast: this.nowcast, stats: this.stats(now), events: this.events.slice(-12) }
	}

	stats(now) {
		const day = 24 * 60 * MIN
		const fl = [...this.flights.values()]
		const hour = (t) => t && now - t < 60 * MIN && t <= now
		if (!fl.length) {
			// Without the airport's feed, what the model has watched for itself.
			for (const k of ['in', 'out']) this.seenTaxi[k] = this.seenTaxi[k].filter((x) => now - x.at < day)
			return {
				watched: true,
				taxiInMin: median(this.seenTaxi.in.map((x) => x.min)),
				taxiOutMin: median(this.seenTaxi.out.map((x) => x.min)),
				landedHour: this.events.filter((e) => e.kind === 'landed' && hour(e.at)).length,
				departedHour: this.events.filter((e) => e.kind === 'took off' && hour(e.at)).length,
				flights: 0,
			}
		}
		const taxiIn = fl.filter((f) => f.ms.onb && f.ms.lan && now - f.ms.onb < day).map((f) => (f.ms.onb - f.ms.lan) / MIN)
		const taxiOut = fl.filter((f) => f.ms.atot && f.ms.aobt && now - f.ms.atot < day).map((f) => (f.ms.atot - f.ms.aobt) / MIN)
		return {
			landed: taxiIn.length,
			departed: taxiOut.length,
			taxiInMin: median(taxiIn),
			taxiOutMin: median(taxiOut),
			landedHour: fl.filter((f) => hour(f.ms.lan)).length,
			departedHour: fl.filter((f) => hour(f.ms.atot)).length,
			flights: fl.length,
		}
	}

	/** Arrivals and departures around now, for the board. */
	board(now) {
		const row = (f) => ({ id: f.id, flight: f.flight, airline: f.airline, code: f.code, place: f.place, city: f.city, terminal: f.terminal, gate: f.gate, belt: f.belt, sched: f.sched, est: f.est, status: f.status, reg: f.reg, ms: f.ms })
		const when = (f) => (f.kind === 'arr' ? (f.ms.lan ?? f.est ?? f.sched) : (f.ms.atot ?? f.est ?? f.sched))
		const near = (kind) => [...this.flights.values()].filter((f) => f.kind === kind && when(f) > now - 25 * MIN && when(f) < now + 100 * MIN).sort((a, b) => when(a) - when(b)).slice(0, 40).map(row)
		return { now, arrivals: near('arr'), departures: near('dep') }
	}
}
