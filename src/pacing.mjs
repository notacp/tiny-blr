// How many made-up cars are out, and how fast the public roads go, from what the model has seen: the same for every
// viewer, worked out by the server and sent with each answer (as `traffic`), eased so that nothing jumps.
//
// How many: drop-offs come before departures and pick-ups after landings. Without the airport's feed the model knows
// only the take-offs and landings it has watched (World.events), so the departures of the next hours are taken to go
// at the rate of the last hour's, and the landings that bring pick-ups now are those of 15 to 45 minutes ago. Blended
// with the hour's usual share (public/traffic.js outShare) by how much the model has seen: how long it has been
// watching (after a rest, too little) and how many take-offs and landings it counted (a model asking its sources
// seldom, as the hosted one does, hears fewer than there are).
// How fast: BMTC's buses moving on the access and trunk roads (src/buses.mjs speeds), their median over the last half
// hour against the free-flow speed, one factor for every public road. It is sent as a clock (`t` ms, its reading `tau`
// s, `rate`) that the page runs forward, so that a change of speed never moves a vehicle: every made-up vehicle's place
// is a function of the time (public/traffic.js vehicleAt), and on a public road that time is this clock's.
import { outShare } from '../public/traffic.js'

/**
 * The corridor's free-flow speed (m/s): the median speed of BMTC's buses moving on it from 02:00 to 05:00 IST (13.2 to
 * 13.6 m/s, 113 speeds; data/buses.ndjson, 15 to 16 Dec 2026; node tools/replay-buses.mjs --speeds).
 */
export const FREE_FLOW_MS = 13.5
/** The speeds counted: those of the last half hour (ms), at least this many of them. */
const SPEEDS_MS = 30 * 60_000
const SPEEDS_LEAST = 5
/** The roads' rate against free flow is held between these. */
const RATE = [0.45, 1]
/**
 * Take-offs and landings an hour (both counted) at which every car is out: about Bengaluru's busiest hours as the
 * model sees them (35 in the one fully watched hour of data/positions.ndjson, 10:00 IST on 30 Nov 2026).
 */
const BUSIEST = 40
/** The flights' share is trusted fully from this many take-offs and landings counted (moves), less below. */
const MOVES_TRUSTED = 20
/** The fewest cars out, as a share, however quiet the airport. */
const QUIETEST = 0.2
/** How fast the share and the rate may change, a minute. */
const SHARE_PER_MIN = 0.02
const RATE_PER_MIN = 0.02
const MIN = 60_000

export class Pacing {
	constructor() {
		/** The share now, and the clock: { t (ms), tau (s, its reading at t), rate }. */
		this.share = undefined
		this.clock = undefined
	}

	/** The moves that bring cars at `now` (ms), from `events` (World.events): the last hour's take-offs, and twice the landings of 15 to 45 minutes ago. */
	static moves(now, events) {
		const n = (kind, from, to) => events.filter((e) => e.kind === kind && e.at > now - from * MIN && e.at <= now - to * MIN).length
		return n('took off', 60, 0) + 2 * n('landed', 45, 15)
	}

	/** The share the flights call for at `now` (ms), from `events` (World.events). */
	static flights(now, events) {
		return Math.min(1, QUIETEST + ((1 - QUIETEST) * Pacing.moves(now, events)) / BUSIEST)
	}

	/** The rate the buses call for, from `speeds` (Buses.speeds) at `now`; 1 with too few of them. */
	static rate(now, speeds) {
		const v = speeds.filter((s) => s.t > now - SPEEDS_MS).map((s) => s.v).sort((a, b) => a - b)
		if (v.length < SPEEDS_LEAST) return 1
		return Math.max(RATE[0], Math.min(RATE[1], v[v.length >> 1] / FREE_FLOW_MS))
	}

	/**
	 * Brought up to `now` (ms): `events` (World.events), `speeds` (Buses.speeds), `watching` (since when the model has been
	 * watching, ms). Returns what the page is sent: { share, clock: { t, tau, rate } }.
	 */
	update(now, { events = [], speeds = [], watching = now }) {
		const seen = Math.max(0, Math.min(1, (now - watching) / (60 * MIN))) * Math.min(1, Pacing.moves(now, events) / MOVES_TRUSTED)
		const want = outShare(now) * (1 - seen) + Pacing.flights(now, events) * seen
		const rate = Pacing.rate(now, speeds)
		if (this.clock === undefined || now < this.clock.t) {
			this.share = want
			this.clock = { t: now, tau: now / 1000, rate }
		} else {
			const min = (now - this.clock.t) / MIN
			const step = (x, to, most) => x + Math.max(-most * min, Math.min(most * min, to - x))
			this.share = step(this.share, want, SHARE_PER_MIN)
			// The clock runs on at its rate to now, then takes the new one.
			this.clock = { t: now, tau: this.clock.tau + ((now - this.clock.t) / 1000) * this.clock.rate, rate: step(this.clock.rate, rate, RATE_PER_MIN) }
		}
		return { share: +this.share.toFixed(4), clock: { t: this.clock.t, tau: +this.clock.tau.toFixed(3), rate: +this.clock.rate.toFixed(4) } }
	}
}
