// The page as the hosted Worker serves it, offline: the static files of a checkout, and /api/ answered as worker/index.mjs
// and worker/field.mjs answer, from recorded traffic (tools/fixtures/positions.ndjson) instead of the live feeds. For
// measuring the first minute (tools/launch/startup.mjs): no feed is asked, nothing is written.
// usage: node tools/launch/hosted.mjs [port, default 8930]
// ROOT=dir: the checkout whose page and model are served (default this one), to compare one revision with another.
// MODE=warm (default): the model has followed the airport for 10 minutes before the first visitor, as when others watch.
//      cold: the model is woken by the first /api/live, as after a rest: nothing heard before that moment.
//      quiet: woken, and the feeds answer with no aircraft.
//      down: woken, and every position source fails (the panel's "not coming in").
//      return: the real object (worker/field.mjs, tools/launch/lifecycle.mjs) watched by one page for 2 minutes, left
//      IDLE s (default 300), then asked by the visitor at AT; put away after EVICT s idle (default 140); IDLE_GRACE_MS
//      as wrangler.toml's (default 0: off). POLLS=file: the recording (default the fixture); AT then an ISO time.
// FAIL=n: the first n /api/live answers are 503, as when the object is not answering. LIMIT=n: the first n are 429
// (Retry-After 5). LATENCY=ms: every /api/ answer is held this long first.
// AT=s: where in the recording the first visitor arrives (default 3700).
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = path.resolve(process.env.ROOT ?? here)
const port = +(process.argv[2] ?? 8930)
const mode = process.env.MODE ?? 'warm'
const latency = +(process.env.LATENCY ?? 0)
let fail = +(process.env.FAIL ?? 0)
let limit = +(process.env.LIMIT ?? 0)
const { World, VOBL_STAND_RULES, VOBL_DOCKING } = await import(path.join(root, 'src/world.mjs'))
const { slim } = await import(path.join(root, 'src/live.mjs'))
/** MODE=return: the object itself, already through its first viewer and rest, answering /api/live, /api/board, /api/health. */
const object = mode === 'return' ? await (async () => {
	const { lifecycle, readPolls } = await import(path.join(here, 'tools/launch/lifecycle.mjs'))
	const recording = readPolls(process.env.POLLS ?? path.join(here, 'tools/fixtures/positions.ndjson'))
	const back = /^\d+$/.test(process.env.AT ?? '') ? recording[0].now + +process.env.AT * 1000 : Date.parse(process.env.AT ?? '2026-11-30T03:43:10Z')
	const away = +(process.env.IDLE ?? 300) * 1000
	const first = { at: back - away - 120_000, for: 120_000 }
	return lifecycle({ polls: recording, visits: [first], start: first.at, end: back, evictMs: +(process.env.EVICT ?? 140) * 1000, env: { IDLE_GRACE_MS: process.env.IDLE_GRACE_MS ?? '0' }, handoff: true })
})() : undefined
const fixtures = path.join(here, 'tools/fixtures')
const airport = JSON.parse(readFileSync(path.join(fixtures, 'airport.json'), 'utf8'))
airport.dockingGuidance = VOBL_DOCKING
const polls = readFileSync(path.join(fixtures, 'positions.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const routes = JSON.parse(readFileSync(path.join(fixtures, 'routes.json'), 'utf8'))
const world = new World(structuredClone(airport), {}, VOBL_STAND_RULES)
for (const [k, v] of Object.entries(routes)) world.routes.set(k, v)
// As worker/field.mjs: drawn further behind, only between heard places; reports expected every 30 s; lines kept 45 s.
world.hosted = true
world.expectedGapMs = 30_000
world.lateMs = 45_000
const at = polls[0].now + +(process.env.AT ?? 3700) * 1000
/** The recording's clock: `at` when the first visitor came (or the server started, warm), then running on. */
let started = Date.now()
let woken = mode === 'warm'
let next = 0
// Warm: the 10 minutes before `at` already taken in.
if (woken) for (; next < polls.length && polls[next].now <= at; next++) if (polls[next].now > at - 600_000) world.ingest(polls[next].reports, polls[next].now)
if (!woken) next = polls.findIndex((p) => p.now > at)
const clock = () => at + (Date.now() - started)
const feeds = () => (mode === 'down' ? { adsbLol: { ok: false, at: clock(), error: 'HTTP 503' } } : { adsbLol: { ok: true, at: clock() } })
const counts = { live: 0, board: 0, airport: 0, health: 0, failed: 0, limited: 0 }

http
	.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x')
		const send = (code, body, headers = {}) => {
			res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
			res.end(typeof body === 'string' ? body : JSON.stringify(body))
		}
		if (url.pathname.startsWith('/api/') && latency) await new Promise((r) => setTimeout(r, latency))
		if (url.pathname === '/api/airport') return counts.airport++, send(200, airport, { 'Cache-Control': 'public, max-age=3600' })
		if (object && url.pathname.startsWith('/api/')) {
			counts[url.pathname.slice(5)] = (counts[url.pathname.slice(5)] ?? 0) + 1
			const r = await object.serve(new Request(`https://tiny-blr.test${url.pathname}`, { headers: { 'cf-connecting-ip': '198.51.100.1' } }))
			return send(r.status, await r.text())
		}
		if (url.pathname === '/api/live') {
			counts.live++
			if (limit-- > 0) return counts.limited++, send(429, { error: 'Too many requests.' }, { 'Retry-After': '5' })
			if (fail-- > 0) return counts.failed++, send(503, { error: 'The model is not answering.' }, { 'Retry-After': '5' })
			if (!woken) {
				woken = true
				started = Date.now()
			}
			const now = clock()
			for (; next < polls.length && polls[next].now <= now; next++) world.ingest(mode === 'warm' || mode === 'cold' ? polls[next].reports : [], polls[next].now)
			const body = JSON.stringify({ feeds: feeds(), watching: at, hosted: true, kept: 30_000, ...slim(world.snapshot(now)) })
			return send(200, body.slice(0, -1) + ',"now":' + now + '}')
		}
		if (url.pathname === '/api/board') return counts.board++, send(200, world.board(clock()))
		if (url.pathname === '/api/health') return counts.health++, send(200, { count: counts, tracks: world.tracks.size })
		if (url.pathname.startsWith('/api/')) return send(404, { error: 'Not found.' })
		const file = path.join(root, 'public', url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
		if (!file.startsWith(path.join(root, 'public'))) return send(404, 'no')
		const type = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream'
		try {
			const data = await readFile(file)
			res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
			res.end(data)
		} catch {
			send(404, 'no')
		}
	})
	.listen(port, () => console.error(`hosted page (${mode}) of ${root} at http://localhost:${port}`))
