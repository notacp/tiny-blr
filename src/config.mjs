import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DATA = path.join(ROOT, 'data')
export const PUBLIC = path.join(ROOT, 'public')

export const PORT = Number(process.env.PORT) || 8787
/** Sent with every upstream request, so each source can see who is asking. */
export const UA = 'tiny-blr/0.1 (personal prototype; local use)'

/** OpenStreetMap box around Kempegowda International: west, south, east, north. */
export const BBOX = [77.675, 13.18, 77.74, 13.218]
export const CENTER = { lat: 13.1986, lon: 77.7066 }
/** Aircraft are asked for within this many nautical miles of the field. */
export const ADSB_RADIUS_NM = 15

export const SOURCES = {
	adsbLol: `https://api.adsb.lol/v2/lat/${CENTER.lat}/lon/${CENTER.lon}/dist/${ADSB_RADIUS_NM}`,
	adsbFi: `https://opendata.adsb.fi/api/v2/lat/${CENTER.lat}/lon/${CENTER.lon}/dist/${ADSB_RADIUS_NM}`,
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
	/** The aircraft whose transponder addresses start with a three-digit prefix: VRS standing data (CC0) on GitHub. */
	aircraft: (prefix) => `https://raw.githubusercontent.com/vradarserver/standing-data/main/aircraft/schema-01/${prefix[0]}/${prefix.slice(0, 2)}/${prefix}.csv`,
	osm: `https://api.openstreetmap.org/api/0.6/map.json?bbox=${BBOX.join(',')}`,
}
export const AIRPORT_FEED = process.env.AIRPORT_FEED === '1'

/**
 * How often each source is asked, in ms. adsb.fi asks for no more than one request a second. adsb.lol allows only
 * about 500 requests a day without a key (it answers 429 beyond), so it is asked every `adsbLol` ms as a second
 * opinion, and every turn only while adsb.fi is failing, within ADSB_LOL_PER_DAY.
 */
export const EVERY = { adsb: 6000, adsbLol: 180_000, flights: 60_000, metar: 10 * 60_000 }
export const ADSB_LOL_PER_DAY = 450
/** A file of aircraft (one transponder prefix) is fetched again after this long, in ms. */
export const AIRCRAFT_FILE_MS = 7 * 24 * 3600_000
/** Upstream polling stops when no page has asked for this long. */
export const IDLE_MS = 45_000
