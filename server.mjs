// Tiny BLR's server: asks the upstream sources, keeps the model of the airport, and serves it with the page.
// Nothing is asked of any source while no page is open.
import http from 'node:http'
import { readFile, writeFile, mkdir, appendFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { PORT, DATA, PUBLIC, SOURCES, UA, EVERY, IDLE_MS, AIRPORT_FEED, ADSB_LOL_REST_MS, ADSB_LOL_PER_DAY, ADSB_LOL_HOURS, ADSB_LOL_BUSY, ADSB_LOL_QUIET, ADSB_LOL_RESERVE, AIRCRAFT_FILE_MS } from './src/config.mjs'
import { convert, MAP_VERSION } from './src/osm.mjs'
import { World, VOBL_STAND_RULES, VOBL_DOCKING, calibrateStands } from './src/world.mjs'
import * as feeds from './src/feeds.mjs'
import { slim, packed } from './src/live.mjs'
import { readXplane, applyXplane } from './src/xplane.mjs'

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
const world = airport ? new World(airport, (await readJson('learned.json')) ?? {}, VOBL_STAND_RULES) : undefined
if (world) world.standFixes = standFixes
world?.restore(await readJson('state.json'), Date.now())
const status = {}
const mark = (name, ok, detail) => {
	const was = status[name]?.ok
	status[name] = { ok, at: Date.now(), ...detail }
	if (was !== ok) log(`${name}: ${ok ? 'ok' : 'failing'}${detail?.error ? ' - ' + detail.error : ''}${detail?.n !== undefined ? ` (${detail.n})` : ''}`)
}

let lastAsked = Date.now()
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
const lol = (await readJson('adsb-lol.json')) ?? { day: '', n: 0, last: 0, restUntil: 0 }
const positions = guarded('positions', async () => {
	const now0 = Date.now()
	const day = new Date(now0).toISOString().slice(0, 10)
	if (lol.day !== day) Object.assign(lol, { day, n: 0, restUntil: 0 })
	// Its quota spread over a day's viewing, asked more often while the field is busy and less while it is still.
	const left = ADSB_LOL_PER_DAY - lol.n
	const even = (ADSB_LOL_HOURS * 3600_000) / ADSB_LOL_PER_DAY
	const pace = left < ADSB_LOL_PER_DAY * ADSB_LOL_RESERVE || !world.busy(now0) ? ADSB_LOL_QUIET : ADSB_LOL_BUSY
	const gap = Math.max(EVERY.adsb - 500, even * pace)
	const ask = left > 0 && now0 >= lol.restUntil && now0 - lol.last >= gap
	const names = ask ? ['adsbLol', 'adsbFi'] : ['adsbFi']
	if (ask) {
		Object.assign(lol, { n: lol.n + 1, last: now0 })
		writeFile(file('adsb-lol.json'), JSON.stringify(lol)).catch(() => {})
	}
	const results = await Promise.allSettled(names.map((n) => feeds.adsb(n)))
	results.forEach((r, i) => r.status === 'fulfilled' && tally(names[i], r.value, now0))
	const reports = []
	results.forEach((r, i) => {
		if (r.status === 'fulfilled') {
			reports.push(...r.value)
			mark(names[i], true, { n: r.value.length })
		} else {
			mark(names[i], false, { error: r.reason.message })
			if (names[i] === 'adsbLol' && /answered 429/.test(r.reason.message)) lol.restUntil = Date.now() + (r.reason.retryAfter ? r.reason.retryAfter * 1000 : ADSB_LOL_REST_MS)
		}
	})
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

/** Looks up where each newly heard callsign flies, one at a time and never twice. (routes3: VRS's data, not adsbdb's.) */
const routes = (await readJson('routes3.json')) ?? {}
if (world) for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
const lookups = guarded('routes', async () => {
	const next = [...world.tracks.values()].map((t) => t.callsign).find((c) => c && /^[A-Z]{2,3}\d/.test(c) && !(c in routes))
	if (!next) return
	try {
		routes[next] = await feeds.route(next)
		world.routes.set(next, routes[next])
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
	setInterval(lookups, 1500)
	setInterval(identify, 1500)
	setInterval(schedule, EVERY.flights)
	setInterval(weather, EVERY.metar)
	nowcast()
	setInterval(nowcast, 60_000)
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
				lastAsked = Date.now()
				if (idle) for (const job of [positions, schedule, weather, nowcast]) job()
				return send(res, world ? 200 : 503, world ? { feeds: status, ...slim(world.snapshot(Date.now()), url.searchParams.get('have') ?? '') } : { error: 'The airport map could not be loaded. See data/server.log.' })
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
