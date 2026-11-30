// The upstream sources, each fetched and reduced to what the model needs. Nothing here keeps state.
import { SOURCES, UA } from './config.mjs'
import { toXY, FT, KT, ELEV_M } from '../public/shared/geo.js'

async function get(url, as = 'json', ms = 12_000) {
	let res
	try {
		res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : 'text/plain' }, signal: AbortSignal.timeout(ms) })
	} catch (e) {
		throw new Error(`${new URL(url).host} could not be reached (${e.cause?.code ?? e.name})`)
	}
	if (res.status === 404 && as === 'json') return undefined
	if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
	return as === 'json' ? res.json() : res.text()
}

const reg = (r) => (r ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') || undefined

/**
 * Aircraft from one ADS-B network (the ADSBexchange v2 shape both use), as position reports in local metres:
 * { hex, callsign, reg, type, cat, t (when the position was heard, ms), x, y, altFt (pressure altitude; undefined on
 * the ground), ground, gs (m/s), trk (degrees), vs (m/s), src }.
 */
export async function adsb(name) {
	const j = await get(SOURCES[name])
	// Ages are counted from the moment the network made its answer, which it states and which can be seconds before
	// the answer arrives here. Its clock is trusted only if it roughly agrees with this one.
	const here = Date.now()
	const theirs = typeof j.now === 'number' ? (j.now < 1e11 ? j.now * 1000 : j.now) : undefined
	const now = theirs !== undefined && theirs <= here + 500 && here - theirs < 30_000 ? Math.round(theirs) : here
	const out = []
	for (const a of j.ac ?? j.aircraft ?? []) {
		if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue
		const [x, y] = toXY(a.lat, a.lon)
		const ground = a.alt_baro === 'ground'
		const altFt = ground ? undefined : typeof a.alt_baro === 'number' ? a.alt_baro : typeof a.alt_geom === 'number' ? a.alt_geom : undefined
		if (!ground && altFt === undefined) continue
		const trk = a.track ?? a.true_heading ?? a.mag_heading ?? a.nav_heading
		out.push({
			hex: a.hex,
			callsign: /^[A-Z0-9]{2,8}$/.test((a.flight ?? '').trim()) ? a.flight.trim() : undefined,
			reg: reg(a.r),
			type: a.t,
			cat: a.category,
			t: now - Math.round((a.seen_pos ?? a.seen ?? 0) * 1000),
			x,
			y,
			altFt,
			ground,
			gs: typeof a.gs === 'number' ? a.gs * KT : ground ? 0 : undefined,
			trk: typeof trk === 'number' ? trk : undefined,
			vs: ((a.baro_rate ?? a.geom_rate ?? 0) * FT) / 60,
			src: name,
		})
	}
	return out
}

/** Height above the field in metres for a pressure altitude in feet, corrected for the day's pressure. */
export const aboveField = (altFt, qnh = 1013.25) => Math.max(0, (altFt + (qnh - 1013.25) * 27) * FT - ELEV_M)

const IST = 5.5 * 3600_000
/** "202611300130" as UTC, in ms. */
const stamp = (s) => (typeof s === 'string' && s.length >= 12 ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)) : undefined)
/** The same written in Indian time, as the feed's milestones are (its scheduled and estimated times are UTC). */
const stampIST = (s) => {
	const t = stamp(s)
	return t === undefined ? undefined : t - IST
}
/** The airport's calendar date (IST) for a moment, as the feed names its days. */
export const feedDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10).replaceAll('-', '')

/**
 * One day's arrivals or departures from the airport's feed, as flights:
 * { id, kind: 'arr' | 'dep', flight, airline, code, reg, place, city, terminal, gate, belt, sched, est, status, final,
 *   rotation, ms: { tfo, fir, fnl, lan, onb, aobt, atot } }.
 * `ms` holds the airport's own milestones: for an arrival, took off from origin, entered Indian airspace, on final,
 * landed, on block; for a departure, off block and took off.
 */
export async function flights(day, kind) {
	const j = await get(SOURCES.flights(day, kind === 'arr' ? 'Arrival' : 'Departure'), 'json', 25_000)
	const out = []
	for (const f of j.data ?? []) {
		if (f.isDeleted) continue
		const other = kind === 'arr' ? f.originAirport : f.destinationAirport
		const here = kind === 'arr' ? f.destinationAirport : f.originAirport
		const m = f.acdm ?? {}
		const ms = {}
		for (const k of ['tfo', 'fir', 'fnl', 'lan', 'onb', 'aobt', 'atot']) {
			const t = stampIST(m[k])
			if (t !== undefined) ms[k] = t
		}
		out.push({
			id: String(f.uniqueIdentifier ?? f.id ?? f._id),
			kind,
			flight: f.flightNumber,
			airline: f.airline?.displayName ?? f.airline?.name,
			code: f.airline?.code,
			reg: reg(f.aircraftRegistrationNumber),
			place: other?.code,
			city: other?.city ?? other?.alternateCityName,
			terminal: here?.terminal || (f.terminal ? `T${f.terminal}` : undefined),
			gate: f.gates?.[0]?.gateNumber,
			belt: f.baggageBelts?.[0]?.beltNumber,
			sched: stamp(f.scheduledDate),
			est: stamp(f.estimatedDate),
			status: f.flightStatus?.displayName ?? f.flightStatus?.name,
			final: !!f.flightStatus?.isFinal,
			rotation: f.rotationKey,
			ms,
		})
	}
	return out
}

/** The latest weather report for the field: { raw, at, wind: { dir, kt, gust }, visM, wx, cloud, temp, dew, qnh }. */
export async function metar() {
	const raw = (await get(SOURCES.metar, 'text')).trim().split('\n')[0] ?? ''
	const out = { raw, at: Date.now() }
	const wind = /\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/.exec(raw)
	if (wind) out.wind = { dir: wind[1] === 'VRB' ? undefined : +wind[1], kt: +wind[2], ...(wind[3] ? { gust: +wind[3] } : {}) }
	const vis = /\bKT\s+(?:\d{3}V\d{3}\s+)?(\d{4}|CAVOK)\b/.exec(raw)
	if (vis) out.visM = vis[1] === 'CAVOK' ? 10_000 : +vis[1]
	out.wx = raw.match(/(?<=\s)[-+]?(?:VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|GR|GS|BR|FG|FU|HZ|DU|SA|SQ|TS)+(?=\s)/g) ?? []
	out.cloud = raw.match(/\b(?:FEW|SCT|BKN|OVC)\d{3}(?:CB|TCU)?\b/g) ?? []
	const temp = /\b(M?\d{2})\/(M?\d{2})\b/.exec(raw)
	if (temp) [out.temp, out.dew] = [temp[1], temp[2]].map((v) => (v[0] === 'M' ? -+v.slice(1) : +v))
	const qnh = /\bQ(\d{4})\b/.exec(raw)
	if (qnh) out.qnh = +qnh[1]
	return out
}

/**
 * Where a callsign flies: { flight, airline, from: { code, city }, to: { code, city } }, or null when it is not
 * known. Routes belong to callsigns, not to days, so an answer is kept for good.
 */
export async function route(callsign) {
	const r = (await get(SOURCES.route(callsign)))?.response?.flightroute
	if (!r) return null
	const place = (a) => a && { code: a.iata_code, city: a.municipality, name: a.name }
	// The data is keyed by callsign alone and some of it is stale: a route that does not touch Bengaluru is not this flight's.
	if (r.origin?.iata_code !== 'BLR' && r.destination?.iata_code !== 'BLR') return null
	const abroad = [r.origin, r.destination].some((a) => a?.country_iso_name && a.country_iso_name !== 'IN')
	return { flight: r.callsign_iata, airline: r.airline?.name, from: place(r.origin), to: place(r.destination), ...(abroad ? { abroad } : {}) }
}
