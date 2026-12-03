// Reads the X-Plane Scenery Gateway's recommended layout of the airport (apt.dat 1200 text, GPL) and writes what the
// project uses of it to data/xplane-vobl.json, in local metres (x east, y north of the map's origin): stands with
// their headings, sizes and airlines; the taxi network's names; the service roads and where ground vehicles park;
// runways, pavement outlines and the tower. docs/DATA.md §3.1.
//
// usage: node tools/data/xplane.mjs [--icao VOBL] [--fresh]
// The gateway's answer is kept in data/xplane-VOBL-scenery.json and read from there next time (--fresh asks again).
// Everything derived from it stays in data/ (GPL): never copy it into authored/ or public/.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import path from 'node:path'
import { DATA, UA } from '../../src/config.mjs'
import { toXY } from '../../public/shared/geo.js'

const args = process.argv.slice(2)
const icao = args.includes('--icao') ? args[args.indexOf('--icao') + 1] : 'VOBL'
const API = 'https://gateway.x-plane.com/apiv1'
const get = async (url) => {
	const res = await fetch(url, { headers: { 'User-Agent': UA } })
	if (!res.ok) throw new Error(`${url} answered ${res.status}`)
	return res.json()
}

await mkdir(DATA, { recursive: true })
const kept = path.join(DATA, `xplane-${icao}-scenery.json`)
let scenery = args.includes('--fresh') ? undefined : await readFile(kept, 'utf8').then(JSON.parse, () => undefined)
if (!scenery) {
	const id = (await get(`${API}/airport/${icao}`)).airport.recommendedSceneryId
	scenery = (await get(`${API}/scenery/${id}`)).scenery
	await writeFile(kept, JSON.stringify(scenery))
	console.log(`fetched scenery ${id} from the gateway`)
}

/** The file `name` out of a zip held in `buf` (stored or deflated entries; read from the zip's central directory). */
function unzip(buf, name) {
	let end = buf.length - 22
	while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
	if (end < 0) throw new Error('not a zip')
	let at = buf.readUInt32LE(end + 16)
	for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
		const [method, size, nameLen, extraLen, commentLen, local] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)]
		if (buf.toString('utf8', at + 46, at + 46 + nameLen) === name) {
			const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
			const raw = buf.subarray(data, data + size)
			return method === 0 ? raw : inflateRawSync(raw)
		}
		at += 46 + nameLen + extraLen + commentLen
	}
	throw new Error(`${name} is not in the zip`)
}

const text = unzip(Buffer.from(scenery.masterZipBlob, 'base64'), `${icao}.dat`).toString('utf8')
const r1 = (v) => Math.round(v * 10) / 10
const at = (lat, lon) => toXY(+lat, +lon).map(r1)
const out = {
	source: 'X-Plane Scenery Gateway (GPL)', icao, sceneryId: scenery.sceneryId, author: scenery.userName, approved: scenery.dateApproved ?? scenery.dateAccepted, read: new Date().toISOString(),
	driveOnLeft: false, tower: undefined, runways: [], stands: [], taxi: { nodes: [], edges: [] }, roads: [], vehicleParking: [], vehicleDestinations: [], pavements: [],
}
const node = new Map()
let pavement
for (const line of text.split(/\r?\n/)) {
	const f = line.trim().split(/\s+/)
	const code = f[0]
	// A pavement outline's points follow its header until the row that closes the ring (113, or 114 for a curve).
	if (pavement && /^11[1-6]$/.test(code)) {
		pavement.poly.push(at(f[1], f[2]))
		if (code === '113' || code === '114') pavement = undefined
		continue
	}
	if (code === '110') out.pavements.push((pavement = { name: f.slice(4).join(' '), poly: [] }))
	else if (code === '100') out.runways.push({ width: +f[1], ends: [{ id: f[8], pos: at(f[9], f[10]) }, { id: f[17], pos: at(f[18], f[19]) }] })
	else if (code === '14') out.tower = { pos: at(f[1], f[2]), heightM: +f[3], name: f.slice(5).join(' ') }
	else if (code === '1302' && f[1] === 'drive_on_left') out.driveOnLeft = f[2] === '1'
	// 1300 lat lon heading kind classes name…, then 1301 size-letter operation airlines… for the stand before it.
	else if (code === '1300') out.stands.push({ ref: f.slice(6).join(' '), pos: at(f[1], f[2]), hdg: r1(((+f[3] % 360) + 360) % 360), kind: f[4], classes: f[5].split('|') })
	else if (code === '1301' && out.stands.length) Object.assign(out.stands.at(-1), { size: f[1], use: f[2], airlines: f.slice(3) })
	else if (code === '1201') node.set(f[4], at(f[1], f[2]))
	// 1202 from to direction kind name: a taxiway (taxiway_C … taxiway_F by width) or a runway.
	else if (code === '1202') out.taxi.edges.push({ a: f[1], b: f[2], kind: f[4], name: f.slice(5).join(' ') })
	else if (code === '1206') out.roads.push({ a: f[1], b: f[2], oneway: f[3] === 'oneway', name: f.slice(4).join(' ') })
	else if (code === '1400') out.vehicleParking.push({ pos: at(f[1], f[2]), hdg: r1(((+f[3] % 360) + 360) % 360), type: f[4], cars: +f[5], name: f.slice(6).join(' ') })
	else if (code === '1401') out.vehicleDestinations.push({ pos: at(f[1], f[2]), hdg: r1(((+f[3] % 360) + 360) % 360), types: f[4].split('|'), name: f.slice(5).join(' ') })
}
// Edges by their ends' places, so the file needs no table of nodes.
const ends = (e) => ({ ...e, a: node.get(e.a), b: node.get(e.b) })
out.taxi.edges = out.taxi.edges.map(ends)
out.taxi.nodes = node.size
out.roads = out.roads.map(ends)
await writeFile(path.join(DATA, `xplane-${icao.toLowerCase()}.json`), JSON.stringify(out))
const letters = {}
for (const s of out.stands) letters[s.size ?? '?'] = (letters[s.size ?? '?'] ?? 0) + 1
console.log(`scenery ${out.sceneryId} by ${out.author}, approved ${out.approved}`)
console.log(`${out.stands.length} stands (${Object.entries(letters).map(([k, v]) => `${v} ${k}`).join(', ')}), ${out.stands.filter((s) => s.airlines?.length).length} with airlines`)
console.log(`${node.size} taxi nodes, ${out.taxi.edges.length} taxi edges, ${new Set(out.taxi.edges.map((e) => e.name).filter(Boolean)).size} names; ${out.roads.length} service-road edges, ${out.vehicleParking.length} vehicle parking spots, ${out.vehicleDestinations.length} destinations`)
console.log(`${out.runways.length} runways, ${out.pavements.length} pavement outlines, tower ${out.tower ? 'at ' + out.tower.pos : 'not given'}, drive on left: ${out.driveOnLeft}`)
