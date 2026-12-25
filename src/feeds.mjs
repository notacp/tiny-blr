// The upstream sources, each fetched and reduced to what the model needs. Nothing here keeps state.
import { SOURCES, UA, KEYS, FLOOR_MS, LEFT_OUT_MS, ADSB_LOL_REST_MS, ADSBDB, BBOX } from './config.mjs'
import { toXY, FT, KT, ELEV_M } from '../public/shared/geo.js'
import { AIRLINES } from '../public/shared/types.js'

/** `seen(headers)`, when given, is shown the answer's headers. */
async function get(url, as = 'json', ms = 12_000, extra = {}, seen) {
	let res
	try {
		res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : 'text/plain', ...extra }, signal: AbortSignal.timeout(ms) })
	} catch (e) {
		throw new Error(`${new URL(url).host} could not be reached (${e.cause?.code ?? e.name})`)
	}
	seen?.(res.headers)
	if (res.status === 404 && as === 'json') return undefined
	if (!res.ok) {
		const e = new Error(`${new URL(url).host} answered ${res.status}`)
		// A 403's own words say who is blocked. For the host's log only, never the message, which /api/health shows to
		// anyone: they may name the caller's address. Plain text, cut short, without the key should they repeat it.
		if (res.status === 403) {
			let said = (await res.text().catch(() => '')).slice(0, 2000).replace(/<[^>]*>/g, ' ')
			for (const v of Object.values(extra)) if (v) said = said.replaceAll(v.trim(), '[key]').replaceAll(encodeURIComponent(v.trim()), '[key]')
			e.said = said.replace(/\s+/g, ' ').trim().slice(0, 200)
		}
		e.status = res.status
		// How long the source asks to be left alone, in seconds, when it says.
		e.retryAfter = Number(res.headers.get('retry-after')) || undefined
		throw e
	}
	return as === 'json' ? res.json() : res.text()
}

const reg = (r) => (r ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') || undefined

/**
 * Aircraft from one ADS-B network (the ADSBexchange v2 shape all three use), as position reports in local metres:
 * { hex, callsign, reg, type, cat, t (when the position was heard, ms), x, y, altFt (pressure altitude; undefined on
 * the ground), ground, gs (m/s), trk (degrees), vs (m/s), src }. `key` is the source's key, passed in by the host
 * (KEYS says which header). FlyItalyADSB's count of asks this month (X-FIA-Used-Month, approximate: it does not
 * always rise) comes back as the list's `used`. `ask` fetches as get() does; tests pass their own.
 */
export async function adsb(name, key, ask = get) {
	let used
	const j = await ask(SOURCES[name], 'json', 12_000, key && KEYS[name] ? { [KEYS[name].header]: key } : {}, (h) => (used = Number(h.get('x-fia-used-month')) || undefined))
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
			acc: typeof a.nac_p === 'number' ? a.nac_p : undefined,
			src: name,
		})
	}
	if (used !== undefined) out.used = used
	return out
}

/**
 * Asks those of the position sources `names` that are due at `now`, and gives back { reports, asked, by: name ->
 * reports }. A source is due when it has its key where it needs one (`keys`: name -> key), is not left out after a
 * 403 nor resting after a 429, its floor (FLOOR_MS) has passed since it was last asked, and `ready(name)` says so
 * (adsb.lol's pace, the host's). `st` is the host's record of each, kept between calls: name -> { last, until }.
 * `mark(name, ok, detail)` is told how each fared; one left out is marked `off`, with `why`. `ask` as adsb()'s.
 */
export async function positions(names, keys, st, now, mark, ready = () => true, ask = get) {
	const asked = names.filter((n) => {
		const s = (st[n] ??= { last: 0, until: 0 })
		if (KEYS[n]?.needed && !keys[n]) {
			mark(n, false, { off: true, why: 'no key' })
			return false
		}
		return now >= (s.until ?? 0) && now - (s.last ?? 0) >= FLOOR_MS[n] && ready(n)
	})
	for (const n of asked) st[n].last = now
	const results = await Promise.allSettled(asked.map((n) => adsb(n, keys[n], ask)))
	const reports = []
	const by = new Map()
	results.forEach((r, i) => {
		const n = asked[i]
		if (r.status === 'fulfilled') {
			reports.push(...r.value)
			by.set(n, r.value)
			return mark(n, true, { n: r.value.length, ...(r.value.used !== undefined ? { usedMonth: r.value.used } : {}) })
		}
		const e = r.reason
		if (e.status === 403) {
			st[n].until = now + LEFT_OUT_MS
			console.log(JSON.stringify({ refused: n, status: 403, said: e.said }))
			return mark(n, false, { off: true, why: 'answered 403', error: e.message })
		}
		if (e.status === 429) st[n].until = Date.now() + (e.retryAfter ? e.retryAfter * 1000 : ADSB_LOL_REST_MS)
		mark(n, false, { error: e.message })
	})
	return { reports, asked, by }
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

/** The latest weather report for the field: { raw, at, wind: { dir, kt, gust }, visM, wx, cloud, temp, dew, qnh }. `ask` as in buses(). */
export async function metar(ask = get) {
	const raw = (await ask(SOURCES.metar, 'text')).trim().split('\n')[0] ?? ''
	const out = { raw, at: Date.now() }
	const wind = /\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/.exec(raw)
	if (wind) out.wind = { dir: wind[1] === 'VRB' ? undefined : +wind[1], kt: +wind[2], ...(wind[3] ? { gust: +wind[3] } : {}) }
	const vis = /KT\s+(?:\d{3}V\d{3}\s+)?(\d{4}|CAVOK)\b/.exec(raw)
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
 * Open-Meteo's estimate for the field: { at (ms, when asked), wind: { dir, kt, gust }, cover (0 to 1), rainMm (in the
 * last 15 minutes), next: [mm in each of the next four 15 minutes] }.
 */
export async function nowcast() {
	const j = await get(SOURCES.nowcast)
	const c = j?.current
	if (!c) throw new Error('api.open-meteo.com sent no current weather')
	return { at: Date.now(), wind: { dir: c.wind_direction_10m, kt: c.wind_speed_10m, gust: c.wind_gusts_10m }, cover: (c.cloud_cover ?? 0) / 100, rainMm: c.precipitation ?? 0, next: j.minutely_15?.precipitation ?? [] }
}

/**
 * BMTC's buses inside the map's box (BBOX), as reports in local metres: { buses: [{ id (the registration: for telling
 * buses apart, never sent to the page), x, y, brg (degrees), t (when it reported, ms), route (its trip's routeId, the
 * static GTFS's route_id, when it has one) }], at (the feed's own time, ms) }.
 * `ask` fetches as get() does; tests pass their own.
 */
export async function buses(ask = get) {
	const j = await ask(SOURCES.buses, 'json', 30_000)
	const out = []
	for (const e of j?.entity ?? []) {
		const v = e.vehicle
		const p = v?.position
		const id = String(v?.vehicle?.id ?? e.id ?? '')
		const t = Number(v?.timestamp) * 1000
		// (The feed is someone else's: an id is a registration's letters and digits, a time is real and not ahead of ours.)
		if (!/^[A-Za-z0-9]{1,16}$/.test(id) || !Number.isFinite(t) || t > Date.now() + 60_000) continue
		if (!Number.isFinite(p?.latitude) || !Number.isFinite(p?.longitude)) continue
		if (p.longitude < BBOX[0] || p.latitude < BBOX[1] || p.longitude > BBOX[2] || p.latitude > BBOX[3]) continue
		const [x, y] = toXY(p.latitude, p.longitude)
		const route = typeof v.trip?.routeId === 'string' && /^[\w:.-]{1,40}$/.test(v.trip.routeId) ? v.trip.routeId : undefined
		out.push({ id, x, y, brg: Number.isFinite(p.bearing) ? p.bearing : undefined, t, route })
	}
	return { buses: out, at: Number(j?.header?.timestamp) * 1000 || Date.now() }
}

/**
 * The leg of a flight number's `stops` (airports in order, each { iata, location, name, countryiso2 }) that touches
 * Bengaluru, as { from, to, via?, abroad? }; undefined when none does. A flight number may call at several airports
 * (BLR-HYD-DBR); one that does not touch BLR at all is stale or another day's, and is not this flight's.
 */
function leg(stops) {
	const place = (a) => a && { code: a.iata, city: a.location, name: a.name }
	const here = stops.findIndex((a) => a.iata === 'BLR')
	if (here < 0) return undefined
	const from = here > 0 ? stops[here - 1] : stops[here]
	const to = here > 0 ? stops[here] : stops[here + 1]
	// Calling here on the way through: which leg it is on is not known, and the route says so.
	const through = here > 0 && here < stops.length - 1
	const abroad = [from, to].some((a) => a?.countryiso2 && a.countryiso2 !== 'IN')
	return { from: place(through ? stops[here - 1] : from), to: place(through ? stops[here + 1] : to), ...(through ? { via: 'BLR' } : {}), ...(abroad ? { abroad } : {}) }
}

/**
 * Where a callsign flies: { flight, airline, from: { code, city }, to: { code, city }, src: 'vrs' | 'adsbdb' }, or
 * null when neither source knows a route that touches Bengaluru. VRS standing data is asked first, adsbdb only when
 * that gives nothing usable and `second` is on (ADSBDB, off by default; docs/ROUTES.md §3.1). `ask(url)` fetches JSON
 * (undefined for a 404); tests pass their own.
 */
export async function route(callsign, ask = get, second = ADSBDB) {
	const r = await ask(SOURCES.route(callsign))
	const first = r?._airports?.length ? leg(r._airports) : undefined
	if (first) {
		const airline = AIRLINES[r.airline_code]
		return { flight: airline ? airline.iata + r.number : r.callsign, airline: airline?.name, ...first, src: 'vrs' }
	}
	if (!second) return null
	const f = (await ask(SOURCES.route2(callsign)))?.response?.flightroute
	if (!f?.origin || !f.destination) return null
	const stop = (a) => ({ iata: a.iata_code, location: a.municipality, name: a.name, countryiso2: a.country_iso_name })
	const other = leg([f.origin, f.midpoint, f.destination].filter(Boolean).map(stop))
	// (adsbdb lists some airports with no IATA code: a route with an end that cannot be named is no route.)
	if (!other?.from?.code || !other.to?.code) return null
	return { flight: f.callsign_iata ?? f.callsign ?? callsign, airline: AIRLINES[f.airline?.icao]?.name ?? f.airline?.name, ...other, src: 'adsbdb' }
}

/** A callsign with no route is asked about again after this long (ms): the databases are corrected by their users. */
export const ROUTE_AGAIN_MS = 7 * 24 * 3600_000
/**
 * Whether a callsign should be looked up, by what is `kept` of it: never asked (undefined), kept as plain null (from
 * before unknowns carried a date), or unknown ({ none: true, at }) for longer than ROUTE_AGAIN_MS. A route found
 * stays for good.
 */
export const routeDue = (kept, now) => kept === undefined || kept === null || (kept.none === true && now - kept.at > ROUTE_AGAIN_MS)

/**
 * Every aircraft whose transponder address starts with `prefix` (three hex digits), as a Map of address to
 * { reg, type, model, operator, airline, built }, from VRS's standing data. An empty Map when there is no such file.
 */
export async function aircraftFile(prefix) {
	const out = new Map()
	const csv = await get(SOURCES.aircraft(prefix.toUpperCase()), 'text').catch((e) => {
		if (/answered 404/.test(e.message)) return ''
		throw e
	})
	const lines = (csv ?? '').replace(/^\uFEFF/, '').split('\n')
	const head = lines[0].split(',')
	const col = (name) => head.indexOf(name)
	const [icao, regn, type, model, operator, code, year] = ['ICAO', 'Registration', 'ModelICAO', 'ManufacturerAndModel', 'Operator', 'AirlineCode', 'YearBuilt'].map(col)
	for (const line of lines.slice(1)) {
		// shortcut: a plain split, as these files hold no quoted commas in the fields read here; use a CSV parser if one appears.
		const f = line.split(',')
		if (!f[icao]) continue
		out.set(f[icao].toLowerCase(), { reg: reg(f[regn]), type: f[type] || undefined, model: f[model] || undefined, operator: f[operator] || undefined, airline: f[code] || undefined, built: Number(f[year]) || undefined })
	}
	return out
}
