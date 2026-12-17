// Tiny BLR's server: asks the upstream sources, keeps the model of the airport, and serves it with the page.
// Nothing is asked of any source while no page is open.
import http from 'node:http'
import { readFile, writeFile, mkdir, appendFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { PORT, DATA, PUBLIC, SOURCES, UA, EVERY, IDLE_MS, AIRPORT_FEED, ADSB_LOL_PER_DAY, ADSB_LOL_HOURS, ADSB_LOL_BUSY, ADSB_LOL_QUIET, ADSB_LOL_RESERVE, AIRCRAFT_FILE_MS, FEEDS, FEED_KEYS, BUSES_FLOOR_MS } from './src/config.mjs'
import { convert, MAP_VERSION } from './src/osm.mjs'
import { World, VOBL_STAND_RULES, VOBL_DOCKING, calibrateStands } from './src/world.mjs'
import * as feeds from './src/feeds.mjs'
import { slim, packed } from './src/live.mjs'
import { readXplane, applyXplane } from './src/xplane.mjs'
import { Buses } from './src/buses.mjs'
import { Pacing } from './src/pacing.mjs'

await mkdir(DATA, { recursive: true })
const file = (name) => path.join(DATA, name)
const log = (...parts) => {
	const line = `${new Date().toISOString()} ${parts.join(' ')}`
	console.log(line)
	appendFile(file('server.log'), line + '\n').catch(() => {})
}
const readJson = async (name) => {
	try {
		return JSON.parse(await readFile(file(name), 'utf8'))
	} catch {
		return undefined
	}
}

/** The airport's map, built from OpenStreetMap the first time and kept for a month. */
async function loadAirport() {
	const kept = await readJson('airport.json')
	if (kept && kept.version === MAP_VERSION && Date.now() - kept.generated < 30 * 24 * 3600_000 && !process.env.REFRESH_MAP) return kept
	try {
		log('map: asking OpenStreetMap for the airfield')
		const res = await fetch(SOURCES.osm, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) })
		if (!res.ok) throw new Error(`OpenStreetMap answered ${res.status}`)
		const airport = convert(await res.json())
		await writeFile(file('airport.json'), JSON.stringify(airport))
		log(`map: ${airport.taxiways.length} taxiways, ${airport.stands.length} stands, ${airport.buildings.length} buildings`)
		return airport
	} catch (e) {
		log('map: failed,', e.message)
		return kept
	}
}

const airport = await loadAirport()
// What the X-Plane Gateway's layout adds (stand names, nose-wheel points, sizes, service roads), where it has been
// fetched (node tools/data/xplane.mjs).
if (airport) {
	const x = applyXplane(airport, readXplane())
	if (x.moved) log(`map: X-Plane layout: ${x.named} stands named, ${x.added} added, ${x.moved} moved to the nose wheel's point, ${x.turned} turned${x.unnamed.length ? `; still unnamed: ${x.unnamed.join(', ')}` : ''}`)
}
// Stands moved to where aircraft have been seen to stop, before the model and the page see them.
const standFixes = (await readJson('stand-fixes.json')) ?? {}
if (airport) log(`map: ${calibrateStands(airport, standFixes)} stands moved to where aircraft stop`)
// Which stands have visual docking guidance (from the eAIP), for the page's marshallers.
if (airport) airport.dockingGuidance = VOBL_DOCKING
const world = airport ? new World(airport, (await readJson('learned.json')) ?? {}, VOBL_STAND_RULES, await readJson('learned-routes.json')) : undefined
if (world) world.standFixes = standFixes
world?.restore(await readJson('state.json'), Date.now())
const status = {}
const mark = (name, ok, detail) => {
	const was = status[name]?.ok
	status[name] = { ok, at: Date.now(), ...detail }
	if (was !== ok) log(`${name}: ${ok ? 'ok' : 'failing'}${detail?.error ? ' - ' + detail.error : ''}${detail?.n !== undefined ? ` (${detail.n})` : ''}`)
}

let lastAsked = Date.now()
/** When the present run of polls began: at the start, and again each time a page wakes the server from idle. */
let watching = Date.now()
const wanted = () => Date.now() - lastAsked < IDLE_MS
const busy = new Set()
/** Runs `job` unless its last run is still going or no page is open. */
const guarded = (name, job) => async () => {
	if (busy.has(name) || !world || !wanted()) return
	busy.add(name)
	try {
		await job()
	} catch (e) {
		log(`${name}: ${e.stack ?? e}`)
	} finally {
		busy.delete(name)
	}
}

/**
 * What each source gave in the hour so far (UTC): answers, and the aircraft and those on the ground in them. One line
 * goes to the log when the hour turns, so that who hears Bengaluru's ground is known over days (docs/DATA.md §3.6).
 */
const heard = { hour: '', by: {} }
function tally(name, reports, now) {
	const hour = new Date(now).toISOString().slice(0, 13)
	if (heard.hour && heard.hour !== hour) {
		log(`heard in ${heard.hour}Z: ${Object.entries(heard.by).map(([n, c]) => `${n} ${c.answers} answers, ${(c.all / c.answers).toFixed(1)} aircraft and ${(c.ground / c.answers).toFixed(1)} on the ground on average (at most ${c.most} and ${c.mostGround})`).join('; ')}`)
		heard.by = {}
	}
	heard.hour = hour
	const c = (heard.by[name] ??= { answers: 0, all: 0, ground: 0, most: 0, mostGround: 0 })
	const ground = reports.filter((r) => r.ground).length
	Object.assign(c, { answers: c.answers + 1, all: c.all + reports.length, ground: c.ground + ground, most: Math.max(c.most, reports.length), mostGround: Math.max(c.mostGround, ground) })
}

let recorded = 0
/**
 * adsb.lol's use today (the UTC day its quota counts), kept across restarts: requests made, when it was last asked,
 * and until when it is resting after a 429.
 */
const lol = (await readJson('adsb-lol.json')) ?? { day: '', n: 0, last: 0, until: 0 }
/** Each position source's last ask and rest (feeds.positions); adsb.lol's is `lol`, kept. */
const asked = { adsbLol: lol }
const positions = guarded('positions', async () => {
	const now0 = Date.now()
	const day = new Date(now0).toISOString().slice(0, 10)
	if (lol.day !== day) Object.assign(lol, { day, n: 0, until: 0 })
	// Its quota spread over a day's viewing, asked more often while the field is busy and less while it is still.
	const left = ADSB_LOL_PER_DAY - lol.n
	const even = (ADSB_LOL_HOURS * 3600_000) / ADSB_LOL_PER_DAY
	const pace = left < ADSB_LOL_PER_DAY * ADSB_LOL_RESERVE || !world.busy(now0) ? ADSB_LOL_QUIET : ADSB_LOL_BUSY
	const gap = Math.max(EVERY.adsb - 500, even * pace)
	// The sources the FEEDS setting names, each as often as its terms and (adsb.lol) its count allow.
	const got = await feeds.positions(FEEDS, FEED_KEYS, asked, now0, mark, (n) => n !== 'adsbLol' || (left > 0 && now0 - lol.last >= gap))
	if (got.asked.includes('adsbLol')) {
		lol.n++
		writeFile(file('adsb-lol.json'), JSON.stringify(lol)).catch(() => {})
	}
	// Its count and pace, for the panel's feed line; spent, the panel says so.
	if (FEEDS.includes('adsbLol')) status.adsbLol = { ...status.adsbLol, ...(left > 0 ? { asked: lol.n, of: ADSB_LOL_PER_DAY, gap } : { ok: false, spent: true, error: 'today’s allowance is used; back at 05:30 IST' }) }
	for (const [n, reports] of got.by) tally(n, reports, now0)
	const reports = got.reports
	const now = Date.now()
	world.ingest(reports, now)
	// A rolling record of what was heard, to replay when working on the model (about the last hour).
	if (recorded < 9_000_000) {
		const line = JSON.stringify({ now, reports }) + '\n'
		recorded += line.length
		appendFile(file('positions.ndjson'), line).catch(() => {})
	}
	if (world.learnedDirty) {
		world.learnedDirty = false
		writeFile(file('learned.json'), JSON.stringify(world.learned)).catch(() => {})
	}
	if (world.standFixesDirty) {
		world.standFixesDirty = false
		writeFile(file('stand-fixes.json'), JSON.stringify(world.standFixes)).catch(() => {})
	}
})

/**
 * Looks up where each newly heard callsign flies, one at a time (routes3.json: VRS's data, and adsbdb's where VRS has
 * nothing; docs/ROUTES.md §3.1). A route found is kept for good. A callsign with none is kept as { none, at } and
 * asked about again after a week; so is one whose route ran the wrong way for what the aircraft did. The plain
 * nulls kept before unknowns carried a date are worked through too, when no aircraft in view is waiting.
 */
const routes = (await readJson('routes3.json')) ?? {}
const known = (v) => (v && !v.none ? v : null)
if (world) for (const [k, v] of Object.entries(routes)) world.routes.set(k, known(v))
const lookups = guarded('routes', async () => {
	const now = Date.now()
	// A route shown the wrong way round is unknown from now, and says which source gave it.
	for (const [c, src] of world.wrongWay ?? []) {
		if (known(routes[c])) log(`routes: ${c} turned away (${src}: ${routes[c].from?.code}-${routes[c].to?.code} runs the wrong way)`)
		routes[c] = { none: true, at: now, turned: src }
		world.routes.set(c, null)
	}
	world.wrongWay?.clear()
	const next = [...world.tracks.values()].map((t) => t.callsign).find((c) => c && /^[A-Z]{2,3}\d/.test(c) && feeds.routeDue(routes[c], now)) ?? Object.keys(routes).find((c) => routes[c] === null)
	if (!next) return
	try {
		routes[next] = (await feeds.route(next)) ?? { none: true, at: now }
		world.routes.set(next, known(routes[next]))
		mark('routes', true, { n: Object.keys(routes).length })
		writeFile(file('routes3.json'), JSON.stringify(routes)).catch(() => {})
	} catch (e) {
		mark('routes', false, { error: e.message })
	}
})

/**
 * Who each newly heard aircraft is (registration, type, model, operator, year built), from VRS's standing data: one
 * file per three-digit transponder prefix, fetched once a week at most and kept.
 */
const identities = (await readJson('aircraft.json')) ?? {}
const aircraftFiles = new Map()
if (world) for (const [k, v] of Object.entries(identities)) if (v) world.identity.set(k, v)
const identify = guarded('aircraft', async () => {
	const hex = [...world.tracks.values()].map((t) => t.hex).find((h) => h && /^[0-9a-f]{6}$/.test(h) && !(h in identities))
	if (!hex) return
	const prefix = hex.slice(0, 3)
	try {
		let f = aircraftFiles.get(prefix)
		if (!f || Date.now() - f.at > AIRCRAFT_FILE_MS) aircraftFiles.set(prefix, (f = { at: Date.now(), rows: await feeds.aircraftFile(prefix) }))
		identities[hex] = f.rows.get(hex) ?? null
		if (identities[hex]) world.identity.set(hex, identities[hex])
		mark('aircraft', true, { n: Object.values(identities).filter(Boolean).length })
		writeFile(file('aircraft.json'), JSON.stringify(identities)).catch(() => {})
	} catch (e) {
		mark('aircraft', false, { error: e.message })
	}
})

const schedule = guarded('flights', async () => {
	if (!AIRPORT_FEED) return (status.flights = { ok: false, off: true, at: Date.now(), error: 'Off: the airport serves this feed only to its own website. See the README.' })
	const now = Date.now()
	const hourIST = new Date(now + 5.5 * 3600_000).getUTCHours()
	const days = [feeds.feedDay(now)]
	if (hourIST < 4) days.push(feeds.feedDay(now - 24 * 3600_000))
	if (hourIST >= 21) days.push(feeds.feedDay(now + 24 * 3600_000))
	try {
		const lists = await Promise.all(days.flatMap((d) => [feeds.flights(d, 'arr'), feeds.flights(d, 'dep')]))
		const all = lists.flat()
		world.setFlights(all)
		mark('flights', true, { n: all.length })
		writeFile(file('flights.json'), JSON.stringify(all)).catch(() => {})
	} catch (e) {
		mark('flights', false, { error: e.message })
	}
})

/** Open-Meteo's estimate, kept on disk and asked for again only when the kept one is older than EVERY.nowcast. */
const nowcast = guarded('nowcast', async () => {
	const kept = world.nowcast ?? (await readJson('nowcast.json'))
	if (kept && Date.now() - kept.at < EVERY.nowcast - 5000) return world.setNowcast(kept)
	try {
		world.setNowcast(await feeds.nowcast())
		writeFile(file('nowcast.json'), JSON.stringify(world.nowcast)).catch(() => {})
		mark('nowcast', true, {})
	} catch (e) {
		mark('nowcast', false, { error: e.message })
	}
})

/** BMTC's buses round the airport (src/buses.mjs), asked once a minute while a page is open. */
// (Which routes are the airport's Vayu Vajra service: authored/bmtc-routes.json, made by tools/data/bmtc-routes.mjs; ODbL.)
const busRoutes = JSON.parse(await readFile(new URL('./authored/bmtc-routes.json', import.meta.url), 'utf8').catch(() => 'null'))
const buses = airport ? new Buses(airport.roads, { airport: busRoutes?.airport, names: busRoutes?.names }) : undefined
let busesAsked = 0
/** How many made-up cars are out, and how fast the public roads go (src/pacing.mjs). */
const pacing = new Pacing()
const busFeed = guarded('buses', async () => {
	if (Date.now() - busesAsked < BUSES_FLOOR_MS) return
	busesAsked = Date.now()
	try {
		const got = await feeds.buses()
		buses.take(got.buses, Date.now(), got.at)
		mark('buses', true, { n: got.buses.length })
	} catch (e) {
		mark('buses', false, { error: e.message })
	}
})

const weather = guarded('weather', async () => {
	try {
		world.setMetar(await feeds.metar())
		mark('weather', true, {})
	} catch (e) {
		mark('weather', false, { error: e.message })
	}
})

if (world) {
	// Keep what was recorded across restarts, up to a few megabytes.
	recorded = (await stat(file('positions.ndjson')).catch(() => ({ size: 0 }))).size
	if (recorded > 8_000_000) {
		await writeFile(file('positions.ndjson'), '').catch(() => {})
		recorded = 0
	}
	await Promise.all([schedule(), weather()])
	await positions()
	setInterval(positions, EVERY.adsb)
	// One callsign every 2 s at most.
	setInterval(lookups, 2000)
	setInterval(identify, 1500)
	setInterval(schedule, EVERY.flights)
	setInterval(weather, EVERY.metar)
	nowcast()
	setInterval(nowcast, 60_000)
	busFeed()
	setInterval(busFeed, EVERY.buses)
	setInterval(() => writeFile(file('state.json'), JSON.stringify(world.dump(Date.now()))).catch(() => {}), 15_000)
	setInterval(() => wanted() && writeFile(file('debug-live.json'), JSON.stringify({ status, ...world.snapshot(Date.now()) })).catch(() => {}), 20_000)
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary' }
const send = (res, code, body, type = 'application/json', headers = { 'Cache-Control': 'no-store' }) => {
	// What is made for each asker (JSON) is compressed on its way; files go as they are (the pictures already are).
	const json = !(typeof body === 'string' || Buffer.isBuffer(body))
	const out = json ? packed(res.req, JSON.stringify(body)) : { body, headers: {} }
	res.writeHead(code, { 'Content-Type': type, ...headers, ...out.headers })
	res.end(out.body)
}

http
	.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x')
		try {
			if (url.pathname === '/api/live') {
				const idle = !wanted()
				if (idle) watching = Date.now()
				lastAsked = Date.now()
				if (idle) for (const job of [positions, schedule, weather, nowcast, busFeed]) job()
				return send(res, world ? 200 : 503, world ? { feeds: status, watching, ...slim(world.snapshot(Date.now()), url.searchParams.get('have') ?? ''), buses: buses.snapshot(Date.now()), traffic: pacing.update(Date.now(), { events: world.events, speeds: buses.speeds, watching }) } : { error: 'The airport map could not be loaded. See data/server.log.' })
			}
			if (url.pathname === '/api/airport') return send(res, airport ? 200 : 503, airport ?? { error: 'no map' })
			if (url.pathname === '/api/board') return send(res, world ? 200 : 503, world ? world.board(Date.now()) : {})
			if (url.pathname === '/api/health') return send(res, 200, { feeds: status, tracks: world?.tracks.size, parked: world?.parked.size, flights: world?.flights.size })
			const rel = path.normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname))
			const full = path.join(PUBLIC, rel)
			const st = full.startsWith(PUBLIC) ? await stat(full).catch(() => undefined) : undefined
			if (!st?.isFile()) return send(res, 404, 'Not found', 'text/plain')
			// Files are kept by the browser: for good where the address carries a version (?v=, the tiles), else
			// until they change (asked each time, answered "not changed" by the file's size and time).
			const headers = { ETag: `"${st.size}-${Math.round(st.mtimeMs)}"`, 'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache' }
			if (req.headers['if-none-match'] === headers.ETag) return res.writeHead(304, headers).end()
			send(res, 200, await readFile(full), TYPES[path.extname(full)] ?? 'application/octet-stream', headers)
		} catch (e) {
			log('request failed:', e.stack ?? e)
			send(res, 500, { error: String(e.message ?? e) })
		}
	})
	.listen(PORT, () => log(`Tiny BLR is at http://localhost:${PORT}`))
