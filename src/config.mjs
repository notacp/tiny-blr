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
	/** Where a callsign flies from and to, from adsbdb's open route data. */
	route: (callsign) => `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`,
	osm: `https://api.openstreetmap.org/api/0.6/map.json?bbox=${BBOX.join(',')}`,
}
export const AIRPORT_FEED = process.env.AIRPORT_FEED === '1'

/** How often each source is asked, in ms. Both ADS-B networks ask for no more than about one request a second. */
export const EVERY = { adsb: 6000, flights: 60_000, metar: 10 * 60_000 }
/** Upstream polling stops when no page has asked for this long. */
export const IDLE_MS = 45_000
