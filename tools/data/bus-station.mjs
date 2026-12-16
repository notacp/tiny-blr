// The airport's bus station as OpenStreetMap maps it, for the real buses (src/buses.mjs) and the page (models.js):
// its paved area, its two canopies, its bus lanes, and its nine bays, each a shelter and the stop position on the lane
// beside it, named by the route that uses it. Writes public/shared/bus-station.js, in the map's metres.
// The map's own conversion (src/osm.mjs) carries none of this but the canopies and the lanes; until it does
// (proposed to the owner, 16 Dec 2026), this reads it on its own.
//
// usage: node tools/data/bus-station.mjs [--fresh]   (the extract is kept in data/osm-bus-station.json)
// © OpenStreetMap contributors, ODbL (as the rest of the map).
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DATA, ROOT, UA } from '../../src/config.mjs'
import { toXY, ORIGIN } from '../../public/shared/geo.js'

const KEPT = path.join(DATA, 'osm-bus-station.json')
const OUT = path.join(ROOT, 'public/shared/bus-station.js')
/** The box asked for, in the map's metres: west, south, east, north. */
const BOX = [40, 50, 300, 135]

let osm = process.argv.includes('--fresh') ? undefined : await readFile(KEPT, 'utf8').then(JSON.parse).catch(() => undefined)
if (!osm) {
	// The box in degrees, by toXY's own scale.
	const k = [toXY(ORIGIN.lat, ORIGIN.lon + 0.001)[0] / 0.001, toXY(ORIGIN.lat + 0.001, ORIGIN.lon)[1] / 0.001]
	const bbox = [ORIGIN.lon + BOX[0] / k[0], ORIGIN.lat + BOX[1] / k[1], ORIGIN.lon + BOX[2] / k[0], ORIGIN.lat + BOX[3] / k[1]].map((v) => v.toFixed(6)).join(',')
	const res = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`, { headers: { 'User-Agent': UA } })
	if (!res.ok) throw new Error(`OpenStreetMap answered ${res.status}`)
	osm = await res.json()
	await writeFile(KEPT, JSON.stringify(osm))
}

const nodes = new Map(osm.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]))
const at = (n) => toXY(n.lat, n.lon).map((v) => Math.round(v * 10) / 10)
const line = (w) => w.nodes.map((id) => at(nodes.get(id)))
const ways = osm.elements.filter((e) => e.type === 'way' && e.tags)
const station = ways.find((w) => w.tags.amenity === 'bus_station')
const paved = line(station).slice(0, -1)
const xs = paved.map((p) => p[0])
const ys = paved.map((p) => p[1])
const inside = ([x, y]) => x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys)
const mid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]
// The canopies: the roofs whose middle is on the station (not the terminal's great glass roof, whose outline crosses it).
const canopies = ways.filter((w) => w.tags.building === 'roof' && inside(mid(line(w)))).map((w) => line(w).slice(0, -1))
const lanes = ways.filter((w) => w.tags.highway === 'service' && w.tags.name === 'Bus Route').map(line)
/** A bay's route, from a stop's name: "KIA8C Chandapura", "KIA10: Mysore Road …", "Mysore Flybus". */
const codeOf = (name) => /^(KIA\w+?)(?=[\s:]|$)/.exec(name ?? '')?.[1] ?? (/^Mysore Flybus$/.test(name ?? '') ? 'Mysore Flybus' : undefined)
const named = [...nodes.values()].filter((n) => n.tags && codeOf(n.tags.name))
const bays = [...new Set(named.map((n) => codeOf(n.tags.name)))].sort().map((code) => {
	const shelter = named.find((n) => codeOf(n.tags.name) === code && n.tags.highway === 'bus_stop')
	const stop = named.find((n) => codeOf(n.tags.name) === code && n.tags.highway !== 'bus_stop')
	return { code, shelter: shelter && at(shelter), stop: stop && at(stop) }
}).filter((b) => b.shelter && b.stop)

const json = (v) => JSON.stringify(v)
await writeFile(OUT, `// The airport's bus station as OpenStreetMap maps it (© OpenStreetMap contributors, ODbL): made by
// tools/data/bus-station.mjs on ${new Date().toISOString().slice(0, 10)}, from way ${station.id} and the stops round it. In the map's metres (x east, y north).
// paved: the station's paved area. canopies: its two roofs. lanes: its bus lanes ("Bus Route", one way, eastbound).
// bays: each a shelter and the stop position on the lane beside it, by the route that uses it (as BMTC's GTFS names
// the route without its dash: KIA-8C is KIA8C).
export const BUS_STATION = {
	paved: ${json(paved)},
	canopies: ${json(canopies)},
	lanes: ${json(lanes)},
	bays: [
${bays.map((b) => `\t\t${json(b)},`).join('\n')}
	],
}
`)
console.log(`${path.relative(ROOT, OUT)}: paved ${paved.length} points, ${canopies.length} canopies, ${lanes.length} lanes, ${bays.length} bays (${bays.map((b) => b.code).join(', ')})`)
