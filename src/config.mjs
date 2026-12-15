import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { readFileSync } from 'node:fs'

// (In a Cloudflare Worker, worker/, a module has no file: no ROOT, no .env; its settings come from its bindings.)
const here = typeof import.meta.url === 'string' && import.meta.url.startsWith('file:') ? fileURLToPath(import.meta.url) : undefined
export const ROOT = here ? path.resolve(path.dirname(here), '..') : '/'
export const DATA = path.join(ROOT, 'data')
export const PUBLIC = path.join(ROOT, 'public')

/** Local secrets (.env, never committed): NAME=value lines, under anything already in the environment. */
const local = (() => {
	try {
		return Object.fromEntries(readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n').filter((l) => /^\s*[A-Z_]+\s*=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
	} catch {
		return {}
	}
})()
const env = (name) => process.env[name] ?? local[name]

export const PORT = Number(process.env.PORT) || 8787
/**
 * Sent with every upstream request, so each source can see who is asking, and whom to write to: the owner's contact
 * is UA_CONTACT in .env (or the environment), kept out of the code.
 */
const UA_CONTACT = env('UA_CONTACT')
export const UA = `tiny-blr/0.2 (Tiny BLR, a free live model of Bengaluru airport${UA_CONTACT ? `; contact ${UA_CONTACT}` : ''})`

/** OpenStreetMap box around Kempegowda International: west, south, east, north. */
export const BBOX = [77.675, 13.18, 77.74, 13.218]
export const CENTER = { lat: 13.1986, lon: 77.7066 }
/**
 * Aircraft are asked for within this many nautical miles of the field: wide enough that arrivals are heard 10 to 15
 * minutes out, at no extra cost per request (adsb.lol heard 19 aircraft within 40 nm, 13 within 15, on 30 Nov 2026).
 */
export const ADSB_RADIUS_NM = 40
/** The same in kilometres, for a source asked in km (FlyItalyADSB). */
export const ADSB_RADIUS_KM = 74

export const SOURCES = {
	adsbLol: `https://api.adsb.lol/v2/lat/${CENTER.lat}/lon/${CENTER.lon}/dist/${ADSB_RADIUS_NM}`,
	adsbFi: `https://opendata.adsb.fi/api/v2/lat/${CENTER.lat}/lon/${CENTER.lon}/dist/${ADSB_RADIUS_NM}`,
	/** FlyItalyADSB (key in X-Api-Key; radius in km): the same answer as adsb.lol's, aircraft in the air only at BLR. */
	flyItaly: `https://api.flyitalyadsb.com/v2/lat/${CENTER.lat}/lon/${CENTER.lon}/dist/${ADSB_RADIUS_KM}`,
	/**
	 * The airport website's own flight feed, with gates and the airport's milestones. The gateway answers only its own
	 * website ("Unknown Origin" to anyone else), so this is off unless the airport has agreed to let you use it.
	 */
	flights: (yyyymmdd, kind) => `https://gateway.bengaluruairport.com/fis/v2/api/aodb/flight-infos/${yyyymmdd}/${kind}`,
	metar: 'https://aviationweather.gov/api/data/metar?ids=VOBL&format=raw',
	/**
	 * Where a callsign flies from and to: Virtual Radar Server's standing data (CC0), as adsb.lol publishes it. (adsbdb's
	 * routes, used before, may not be republished without their compiler's leave.)
	 */
	route: (callsign) => `https://vrs-standing-data.adsb.lol/routes/${callsign.slice(0, 2)}/${callsign}.json`,
	/**
	 * A second word on where a callsign flies, asked only when VRS has nothing usable and ADSBDB is on: adsbdb (no
	 * key; it blocks a caller for 60 s after 512 requests in a minute). Its route data may not be republished without
	 * its owner's permission, so it is off by default, never on the Worker, and none of it is kept in this repository
	 * (NOTICE; docs/ROUTES.md §6). What comes from it is marked `src: 'adsbdb'`.
	 */
	route2: (callsign) => `https://api.adsbdb.com/v0/callsign/${callsign}`,
	/** The aircraft whose transponder addresses start with a three-digit prefix: VRS standing data (CC0) on GitHub. */
	aircraft: (prefix) => `https://raw.githubusercontent.com/vradarserver/standing-data/main/aircraft/schema-01/${prefix[0]}/${prefix.slice(0, 2)}/${prefix}.csv`,
	/**
	 * Open-Meteo's estimate of the weather at the field now, and rain in 15-minute steps for the next hour (CC BY 4.0,
	 * no key; a model's estimate, not a reading: the METAR stays the word on everything the panel prints).
	 */
	nowcast: `https://api.open-meteo.com/v1/forecast?latitude=${CENTER.lat}&longitude=${CENTER.lon}&current=temperature_2m,precipitation,rain,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m&minutely_15=precipitation&forecast_minutely_15=4&wind_speed_unit=kn&timezone=UTC`,
	/**
	 * BMTC's buses where they last reported, city-wide (GTFS-Realtime as JSON, about 2 MB), as reclaim.city republishes
	 * them: no key; its README asks for 15 to 30 s between asks at the closest. Cut to BBOX here (feeds.buses).
	 */
	buses: 'https://maps.reclaim.city/bengaluru/rt/vehicle_positions.json',
	osm: `https://api.openstreetmap.org/api/0.6/map.json?bbox=${BBOX.join(',')}`,
}
export const AIRPORT_FEED = env('AIRPORT_FEED') === '1'
/**
 * The least time between two asks of each position source, in ms, whatever the settings say, as their terms allow:
 * adsb.lol by its daily count (ADSB_LOL_* below on the Mac, src/pace.mjs on the Worker), FlyItalyADSB 10 s (30 a
 * minute on its free key, 300,000 a month), adsb.fi 1 s.
 */
export const FLOOR_MS = { adsbLol: 0, adsbFi: 1000, flyItaly: 10_000 }
/** Each source's key: the setting it is read from, the header it goes in, and whether the source answers without one. */
export const KEYS = { adsbLol: { name: 'ADSB_LOL_KEY', header: 'x-api-key' }, flyItaly: { name: 'FLYITALYADSB_KEY', header: 'X-Api-Key', needed: true } }
/** A source that answers 403 is left out for this long, in ms. */
export const LEFT_OUT_MS = 3600_000
/**
 * Which position sources are asked: a setting (FEEDS, names comma-separated), adsb.lol and adsb.fi on the Mac. The
 * Worker has its own (worker/wrangler.toml: adsb.lol and FlyItalyADSB, as adsb.fi does not answer Cloudflare).
 */
/** adsbdb as a second source of routes (SOURCES.route2): `ADSBDB=on` in .env for this machine only; off by default. */
export const ADSBDB = env('ADSBDB') === 'on'
export const FEEDS = (env('FEEDS') ?? 'adsbLol,adsbFi').split(',').map((n) => n.trim()).filter((n) => n in FLOOR_MS)
/** The keys, by source, as the Mac has them (.env or the environment). */
export const FEED_KEYS = Object.fromEntries(Object.entries(KEYS).map(([n, k]) => [n, env(k.name)]))

/**
 * How often each source is asked, in ms. adsb.fi is asked every turn. At BLR adsb.lol hears far more (13 aircraft, 7
 * on the ground, against adsb.fi's 5 and none, on 30 Nov 2026), but allows 500 requests a day per IP without a key
 * and 1,000 with a free key (adsb.lol/mmb), the day ending at 00:00 UTC. Its share is spread over ADSB_LOL_HOURS of
 * viewing a day: about every 29 s with a key, 58 s without, never more often than every turn. Over quota it answers
 * 429 with Retry-After, which is obeyed. The buses' feed comes in batches about 3 minutes apart and is drawn minutes
 * behind (src/buses.mjs), so once a minute is enough; never closer than 30 s, as its README asks.
 */
export const EVERY = { adsb: 6000, flights: 60_000, metar: 10 * 60_000, nowcast: 15 * 60_000, buses: 60_000 }
/** The least time between two asks of the buses' feed, in ms, however a page wakes the server. */
export const BUSES_FLOOR_MS = 30_000
export const ADSB_LOL_KEY = env('ADSB_LOL_KEY')
export const ADSB_LOL_PER_DAY = ADSB_LOL_KEY ? 1000 : 500
export const ADSB_LOL_HOURS = 8
/**
 * Its pace changes with the field: a third of the even gap while anything taxis, lands or takes off (World.busy),
 * three times it while all is still, and three times it always once a fifth of the day's quota is left.
 */
export const ADSB_LOL_BUSY = 1 / 3
export const ADSB_LOL_QUIET = 3
export const ADSB_LOL_RESERVE = 0.2
/** Rest after a 429 that gives no Retry-After, in ms. */
export const ADSB_LOL_REST_MS = 5 * 60_000
/** A file of aircraft (one transponder prefix) is fetched again after this long, in ms. */
export const AIRCRAFT_FILE_MS = 7 * 24 * 3600_000
/** Upstream polling stops when no page has asked for this long. */
export const IDLE_MS = 45_000
