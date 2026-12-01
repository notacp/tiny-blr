// Serves the page with recorded traffic instead of the live feeds, for screenshots and looking at changes offline.
// usage: node tools/harness/serve.mjs [seconds into the recording, default 3700] [port, default 8899]
// /api/live is the model's picture at that moment of tools/fixtures/positions.ndjson; its clock runs on from there,
// so aircraft carry on along their planned paths for a few minutes.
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
const airport = JSON.parse(readFileSync(process.env.AIRPORT ?? path.join(fixtures, 'airport.json'), 'utf8'))
airport.dockingGuidance = VOBL_DOCKING
const polls = readFileSync(path.join(fixtures, 'positions.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const routes = JSON.parse(readFileSync(path.join(fixtures, 'routes.json'), 'utf8'))
const world = new World(airport, {}, VOBL_STAND_RULES)
for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
const T0 = polls[0].now
let last = T0
for (const p of polls) {
	if (p.now - T0 > at * 1000) break
	world.ingest(p.reports, p.now)
	last = p.now
}
const started = Date.now()
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary' }
http
	.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x')
		const send = (code, body, type = 'application/json') => {
			res.writeHead(code, { 'content-type': type })
			res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
		}
		if (url.pathname === '/api/airport') return send(200, airport)
		if (url.pathname === '/api/live') return send(200, { feeds: {}, ...world.snapshot(last), now: last + (Date.now() - started) })
		if (url.pathname === '/api/board') return send(200, { arrivals: [], departures: [] })
		const file = path.join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname)
		if (!file.startsWith(path.join(root, 'public'))) return send(404, 'no')
		try {
			send(200, await readFile(file), TYPES[path.extname(file)] ?? 'application/octet-stream')
		} catch {
			send(404, 'no')
		}
	})
	.listen(port, () => console.log(`harness at http://localhost:${port}: ${world.snapshot(last).aircraft.length} aircraft followed, ${world.parked.size} parked`))
