// Serves the page with recorded traffic instead of the live feeds, for screenshots and looking at changes offline.
// usage: node tools/harness/serve.mjs [seconds into the recording, default 3700] [port, default 8899]
// /api/live is the model's picture at that moment of tools/fixtures/positions.ndjson; its clock runs on from there,
// so aircraft carry on along their planned paths for a few minutes. RECORDING=, ROUTES= and AIRPORT= replace the
// fixture files, e.g. RECORDING=data/positions.ndjson AIRPORT=data/airport.json for the server's own recording.
// The X-Plane layout in data/xplane-vobl.json is laid over the map when it is there (XPLANE=0: not); so are the
// aircraft's identities in data/aircraft.json (IDENTITY=0: not).
// A page run on a clock of its own (tools/harness/overlaps.mjs) says in each ask what time it is (header x-now, Unix
// ms): the recording is then taken in up to that moment, and the picture is of that moment, so the page can be
// stepped through the whole recording.
// HOSTED=1: the model as the Worker runs it (World.hosted: drawn further behind, only between heard places), each
// answer marked as the Worker marks it (hosted, kept 30 s) so that the page draws it as the hosted page does.
// THIN_GROUND=s, THIN_AIR=s: an aircraft's report kept only s seconds or more after the last kept (probe.mjs thin).
// BUSES=data/buses.ndjson: BMTC's buses as tools/trial/buses.mjs recorded them, from BUS_AT seconds into that
// recording (default 1200), moved onto the harness's clock, in each answer as server.mjs sends them (src/buses.mjs).
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const fixtures = path.join(root, 'tools/fixtures')
const at = +(process.argv[2] ?? 3700)
const port = +(process.argv[3] ?? 8899)
const { World, VOBL_STAND_RULES, VOBL_DOCKING } = await import(path.join(root, 'src/world.mjs'))
const { slim, packed } = await import(path.join(root, 'src/live.mjs'))
const airport = JSON.parse(readFileSync(process.env.AIRPORT ?? path.join(fixtures, 'airport.json'), 'utf8'))
airport.dockingGuidance = VOBL_DOCKING
// As server.mjs: the X-Plane layout over the map, where it has been fetched (XPLANE=0 leaves it out).
if (process.env.XPLANE !== '0') {
	const { readXplane, applyXplane } = await import(path.join(root, 'src/xplane.mjs'))
	applyXplane(airport, readXplane())
}
const { thin } = await import(path.join(root, 'tools/harness/probe.mjs'))
const THIN = { ground: +(process.env.THIN_GROUND ?? 0) * 1000, air: +(process.env.THIN_AIR ?? 0) * 1000 }
const polls = thin(readFileSync(process.env.RECORDING ?? path.join(fixtures, 'positions.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), THIN)
const routes = process.env.ROUTES === '' ? {} : JSON.parse(readFileSync(process.env.ROUTES ?? path.join(fixtures, 'routes.json'), 'utf8'))
const world = new World(airport, {}, VOBL_STAND_RULES)
for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
/** As worker/field.mjs: what the Worker adds to each answer (KEPT_MS), which public/app.js draws further behind by. */
const HOSTED = process.env.HOSTED === '1' ? { hosted: true, kept: 30_000 } : {}
if (HOSTED.hosted) {
	world.hosted = true
	// The gap to expect between ground reports: the thinning asked for, else adsb.lol's pace while busy (field.mjs).
	world.expectedGapMs = THIN.ground || 30_000
	world.lateMs = 30_000 + 15_000
}
// Who each aircraft is (model, year built), from the server's own VRS lookups in data/aircraft.json when they are
// there (IDENTITY= another file, IDENTITY=0 none), as server.mjs does: the cards then name the aircraft.
const idFile = process.env.IDENTITY ?? path.join(root, 'data/aircraft.json')
if (process.env.IDENTITY !== '0') try {
	for (const [k, v] of Object.entries(JSON.parse(readFileSync(idFile, 'utf8')))) if (v) world.identity.set(k, v)
} catch {}
const T0 = polls[0].now
let last = T0
/** The next poll not yet taken in. */
let next = 0
for (; next < polls.length && polls[next].now - T0 <= at * 1000; next++) {
	world.ingest(polls[next].reports, polls[next].now)
	last = polls[next].now
}
const started = Date.now()
/** The buses at harness time `now` (ms), or undefined without BUSES; their speeds for the traffic's pace. */
let busesAt = () => undefined
let busSpeeds = []
const { Pacing } = await import(path.join(root, 'src/pacing.mjs'))
const pacing = new Pacing()
/** The traffic's share and clock at harness time `now` (ms), as server.mjs sends them (src/pacing.mjs). */
const trafficAt = (now) => pacing.update(now, { events: world.events, speeds: busSpeeds, watching: T0 })
if (process.env.BUSES) {
	const { Buses } = await import(path.join(root, 'src/buses.mjs'))
	const { toXY } = await import(path.join(root, 'public/shared/geo.js'))
	const { BBOX } = await import(path.join(root, 'src/config.mjs'))
	const pulls = readFileSync(process.env.BUSES, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
	let routes = {}
	try {
		routes = JSON.parse(readFileSync(path.join(root, 'authored/bmtc-routes.json'), 'utf8'))
	} catch {}
	const tracker = new Buses(airport.roads, { airport: routes.airport, names: routes.names })
	// The recording's moment that the harness's `last` stands for.
	const B0 = pulls[0].t + +(process.env.BUS_AT ?? 1200) * 1000
	let k = 0
	busesAt = (now) => {
		const busNow = B0 + (now - last)
		for (; k < pulls.length && pulls[k].t <= busNow; k++) {
			const reports = pulls[k].buses.filter((b) => b.lon >= BBOX[0] && b.lon <= BBOX[2] && b.lat >= BBOX[1] && b.lat <= BBOX[3] && b.ts).map((b) => ({ id: b.id, ...Object.fromEntries(['x', 'y'].map((c, i) => [c, toXY(b.lat, b.lon)[i]])), brg: b.brg, t: b.ts, route: b.route }))
			tracker.take(reports, pulls[k].t, pulls[k].feed)
		}
		const snap = tracker.snapshot(busNow)
		// (Its speeds on the harness's clock.)
		busSpeeds = tracker.speeds.map((s) => ({ t: s.t + (now - busNow), v: s.v }))
		const shift = (now - busNow) / 1000
		return { delay: snap.delay, list: snap.list.map((b) => ({ ...b, line: b.line.map(([t, x, y]) => [t + shift, x, y]), until: b.until + shift })) }
	}
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary' }
http
	.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x')
		const send = (code, body, type = 'application/json') => {
			// As server.mjs: JSON goes compressed.
			const out = typeof body === 'string' || Buffer.isBuffer(body) ? { body, headers: {} } : packed(req, JSON.stringify(body))
			res.writeHead(code, { 'content-type': type, ...out.headers })
			res.end(out.body)
		}
		if (url.pathname === '/api/airport') return send(200, airport)
		const told = +(req.headers['x-now'] ?? 0)
		if (url.pathname === '/api/live' && told) {
			for (; next < polls.length && polls[next].now <= told; next++) world.ingest(polls[next].reports, polls[next].now)
			return send(200, { feeds: {}, ...HOSTED, ...slim(world.snapshot(told), url.searchParams.get('have') ?? ''), now: told, buses: busesAt(told), traffic: trafficAt(told) })
		}
		if (url.pathname === '/api/live') return send(200, { feeds: {}, ...HOSTED, watching: +(process.env.WATCHING ?? 0) || undefined, ...slim(world.snapshot(last), url.searchParams.get('have') ?? ''), now: last + (Date.now() - started), buses: busesAt(last + (Date.now() - started)), traffic: trafficAt(last + (Date.now() - started)) })
		if (url.pathname === '/api/board') return send(200, { arrivals: [], departures: [] })
		const file = path.join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname)
		if (!file.startsWith(path.join(root, 'public'))) return send(404, 'no')
		try {
			// As server.mjs: what is asked for with a version (the tiles) is kept by the browser.
			const body = await readFile(file)
			res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache' })
			res.end(body)
		} catch {
			send(404, 'no')
		}
	})
	.listen(port, () => console.log(`harness at http://localhost:${port}: ${world.snapshot(last).aircraft.length} aircraft followed, ${world.parked.size} parked`))
