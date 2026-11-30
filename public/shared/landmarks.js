// Landmarks the map's data does not shape, authored by hand (HANDOFF §4.3). Each shape was worked out by looking at
// freely licensed photographs on Wikimedia Commons (not traced, and not used as image-model input); positions and
// heights are from OpenStreetMap.
import { toXY } from './geo.js'

/**
 * The Statue of Prosperity (Nadaprabhu Kempegowda), bronze, 33 m to the top of the raised sword with its pedestal
 * (OSM node 10162630425). Its facing is not in the data: it is turned to face the map's viewer.
 */
export const STATUE = { name: 'Statue of Prosperity', at: toXY(13.1992131, 77.6822729), h: 33, faces: 352 }

/** The air traffic control tower's name in the map (OSM way 313650893, 65 m to the top of its mast). */
export const ATC_TOWER = 'Bangalore Air Traffic Control Tower'

/** Terminal 2, "the terminal in a garden": its name in the map. */
export const T2 = 'Terminal 2'

/** Adds the landmarks that have no building in the map: the statue, as a small footprint for shadows and clearance. */
export function addLandmarks(airport) {
	if (airport.buildings.some((b) => b.kind === 'statue')) return airport
	const [x, y] = STATUE.at
	const s = 3.5
	airport.buildings.push({ kind: 'statue', name: STATUE.name, h: STATUE.h, poly: [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]] })
	return airport
}
