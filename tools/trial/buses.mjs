// Records BMTC's live bus positions round the airport, for building and replaying the real buses against.
//
// Every 60 s it pulls the GTFS-Realtime feed as JSON (about 2 MB, city-wide), keeps only buses in the airport
// corridor and appends one line per pull to data/buses.ndjson (data/ is never committed; nor is anything this
// writes: the feed states no licence). Each line: { t (when the pull was made, ms), feed (the feed's own timestamp,
// ms), buses: [{ id, lat, lon, brg (degrees), ts (when the bus reported, ms), route, status }] }.
//
//   node tools/trial/buses.mjs            runs until stopped
//   node tools/trial/buses.mjs --once     one pull, then exits
import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { DATA, UA } from '../../src/config.mjs'

const URL_JSON = 'https://maps.reclaim.city/bengaluru/rt/vehicle_positions.json'
/** Lat 13.10 to 13.24, lon 77.58 to 77.76: the access road, the trunk road south to Hebbal and the map's box. */
const CORRIDOR = { s: 13.1, n: 13.24, w: 77.58, e: 77.76 }
/** Between pulls, in ms. The feed's README asks for 15 to 30 s at the least; its batches come about 3 min apart. */
const EVERY_MS = 60_000
const OUT = path.join(DATA, 'buses.ndjson')

const ms = (s) => (s === undefined ? undefined : Number(s) * 1000)

async function pull() {
	const res = await fetch(URL_JSON, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) })
	if (!res.ok) throw new Error(`answered ${res.status}`)
	const j = await res.json()
	const buses = []
	for (const e of j.entity ?? []) {
		const v = e.vehicle
		const p = v?.position
		if (typeof p?.latitude !== 'number' || typeof p?.longitude !== 'number') continue
		if (p.latitude < CORRIDOR.s || p.latitude > CORRIDOR.n || p.longitude < CORRIDOR.w || p.longitude > CORRIDOR.e) continue
		buses.push({ id: v.vehicle?.id ?? e.id, lat: p.latitude, lon: p.longitude, brg: p.bearing, ts: ms(v.timestamp), route: v.trip?.routeId, status: v.currentStatus })
	}
	return { t: Date.now(), feed: ms(j.header?.timestamp), all: j.entity?.length ?? 0, buses }
}

async function once() {
	try {
		const line = await pull()
		appendFileSync(OUT, JSON.stringify(line) + '\n')
		console.log(`${new Date(line.t).toISOString()} ${line.buses.length} in the corridor of ${line.all}`)
	} catch (e) {
		// A failed pull is noted and skipped: the next one comes on time.
		console.error(`${new Date().toISOString()} pull failed: ${e.message}`)
	}
}

mkdirSync(DATA, { recursive: true })
await once()
if (!process.argv.includes('--once')) setInterval(once, EVERY_MS)
