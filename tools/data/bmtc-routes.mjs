// Which of BMTC's routes are the Vayu Vajra airport service, from BMTC's static GTFS as reclaim.city's India_GTFS
// catalogue publishes it (karnataka/bengaluru/bus.zip; built from Vonter/bmtc-gtfs, ODbL, and BMTC's own route data).
// Writes data/bmtc-routes.json: { at (ms), source, airport: [route_id, …], names: { route_id: route_short_name } }:
// the routes whose route_desc names the Vayu Vajra service, and their names (KIA-8C), which name the bus station's bays
// (public/shared/bus-station.js). The live feed's routeId is the same route_id, so the server and the Worker draw a bus on
// one of them as an airport bus (src/buses.mjs). Committed (authored/bmtc-routes.json, the owner's yes, 17 Dec 2026): a list
// drawn from an ODbL database is itself one, so it says its source and licence, and the page credits Vonter/bmtc-gtfs.
//
// usage: node tools/data/bmtc-routes.mjs [--fresh]   (the zip is kept in data/gtfs/ and fetched again with --fresh)
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA, UA } from '../../src/config.mjs'

const URL_ZIP = 'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/karnataka/bengaluru/bus.zip'
const ZIP = path.join(DATA, 'gtfs/bengaluru-bus.zip')
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../authored/bmtc-routes.json')

await mkdir(path.dirname(ZIP), { recursive: true })
if (process.argv.includes('--fresh') || !(await stat(ZIP).catch(() => undefined))) {
	const res = await fetch(URL_ZIP, { headers: { 'User-Agent': UA } })
	if (!res.ok) throw new Error(`India_GTFS answered ${res.status}`)
	await writeFile(ZIP, Buffer.from(await res.arrayBuffer()))
}
const zip = await readFile(ZIP)

/** One file of the zip, by name, read through its central directory. */
function entry(name) {
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
	let at = zip.readUInt32LE(end + 16)
	for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
		const method = zip.readUInt16LE(at + 10)
		const size = zip.readUInt32LE(at + 20)
		const nameLength = zip.readUInt16LE(at + 28)
		const skip = nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
		const local = zip.readUInt32LE(at + 42)
		if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
			const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
			const data = zip.subarray(start, start + size)
			return (method === 8 ? inflateRawSync(data) : data).toString('utf8')
		}
		at += 46 + skip
	}
	throw new Error(`${name} is not in ${ZIP}`)
}

/** A CSV line's fields, quotes respected. */
const fields = (line) => [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, -1)
const [head, ...rows] = entry('routes.txt').trim().split(/\r?\n/).map(fields)
const id = head.indexOf('route_id')
const desc = head.indexOf('route_desc')
const short = head.indexOf('route_short_name')
const vayu = rows.filter((r) => /vayu vajra/i.test(r[desc] ?? ''))
const airport = vayu.map((r) => r[id])
const licence = 'Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/; from BMTC\'s GTFS by Vonter/bmtc-gtfs (https://github.com/Vonter/bmtc-gtfs)'
await writeFile(OUT, JSON.stringify({ at: Date.now(), source: URL_ZIP, licence, airport, names: Object.fromEntries(vayu.map((r) => [r[id], r[short]])) }, null, '\t') + '\n')
console.log(`${path.relative(process.cwd(), OUT)}: ${airport.length} Vayu Vajra routes of ${rows.length}`)
