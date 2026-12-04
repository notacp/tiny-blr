// The Cloudflare trial's Durable Object (docs/HOSTING.md §3.1-2), run locally with `wrangler dev`: it holds a World
// and takes in one recorded poll per alarm, as the port would take in one live poll per alarm.
// usage: node tools/trial/build.mjs, then from tools/trial/worker: npx wrangler dev, then
//   curl 'localhost:8787/start?file=main' (main, dec4 or live), wait, curl localhost:8787/result; or, in one request,
//   curl 'localhost:8787/run?file=live'; the port's schedule, a take-in then one aircraft per alarm:
//   curl 'localhost:8787/alarms?file=live'
// Deployed, workerd's clock stands still while code runs and moves on at I/O, so each alarm's step is timed between two
// storage reads (a local read, well under a millisecond). Under wrangler dev it moves during work too (/start checks).
import { DurableObject } from 'cloudflare:workers'
import { World } from '../../../src/world.mjs'
import airport from '../../../data/trial-airport.json'
import polls from '../../../data/trial-polls.mjs'
import authored from '../../../authored/vobl-stands.json'

const rules = new Map(Object.entries(authored.stands).filter(([, r]) => Array.isArray(r?.blocks)))
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))]
const stats = (a) => (a.length ? { n: a.length, median: pct(a, 0.5), p99: pct(a, 0.99), worst: Math.max(...a) } : null)

export class Trial extends DurableObject {
	async fetch(req) {
		const url = new URL(req.url)
		if (url.pathname === '/start') {
			const file = url.searchParams.get('file') ?? 'main'
			this.lines = polls[file].split('\n').filter(Boolean)
			this.i = 0
			this.step = []
			this.snap = []
			this.world = new World(structuredClone(airport), {}, rules)
			// Does the clock move during work here? 50 ms of arithmetic, timed both ways.
			const t0 = Date.now()
			let x = 0
			for (let k = 0; Date.now() - t0 < 50 && k < 5e8; k++) x += Math.sqrt(k)
			const frozen = Date.now() - t0
			await this.ctx.storage.setAlarm(Date.now())
			return Response.json({ file, polls: this.lines.length, clock_during_work_ms: frozen, x: x > 0 })
		}
		// Every poll of a recording in one go, each step timed the same way: the alarms between them take about a second
		// each locally, and a long recording outlasts the object's stay in memory.
		if (url.pathname === '/run') {
			const lines = polls[url.searchParams.get('file') ?? 'main'].split('\n').filter(Boolean)
			const map = structuredClone(airport)
			const w0 = Date.now()
			const world = new World(map, {}, rules)
			const wake = Date.now() - w0
			const step = []
			let most = 0
			for (const line of lines) {
				const p = JSON.parse(line)
				const t0 = Date.now()
				world.ingest(p.reports, p.now)
				step.push(Date.now() - t0)
				most = Math.max(most, world.tracks.size)
			}
			return Response.json({ polls: lines.length, most_tracks: most, make_world_ms: wake, step_ms: stats(step), over_10ms: step.filter((x) => x > 10).length })
		}
		// The port's schedule (tools/trial/alarms.mjs): a take-in per poll, then one aircraft at a time, each timed.
		if (url.pathname === '/alarms') {
			const lines = polls[url.searchParams.get('file') ?? 'main'].split('\n').filter(Boolean)
			const world = new World(structuredClone(airport), {}, rules)
			world.deferred = new Set()
			const take = []
			const one = []
			for (const line of lines) {
				const p = JSON.parse(line)
				let t0 = Date.now()
				world.ingest(p.reports, p.now)
				take.push(Date.now() - t0)
				for (let k = 1; world.deferred.size + world.replanDue.size; k++) {
					t0 = Date.now()
					world.updateNext(p.now + k * 100)
					one.push(Date.now() - t0)
				}
			}
			return Response.json({ polls: lines.length, take_in_alarm_ms: stats(take), one_aircraft_alarm_ms: stats(one), over_10ms: take.concat(one).filter((x) => x > 10).length })
		}
		if (url.pathname === '/result') return Response.json({ done: this.i, of: this.lines?.length, tracks: this.world?.tracks.size, step_ms: stats(this.step ?? []), snapshot_ms: stats(this.snap ?? []) })
		return new Response('start or result', { status: 404 })
	}

	async alarm() {
		if (!this.lines || this.i >= this.lines.length) return
		const p = JSON.parse(this.lines[this.i++])
		await this.ctx.storage.get('tick')
		const t0 = Date.now()
		this.world.ingest(p.reports, p.now)
		await this.ctx.storage.get('tick')
		const t1 = Date.now()
		JSON.stringify(this.world.snapshot(p.now))
		await this.ctx.storage.get('tick')
		this.step.push(t1 - t0)
		this.snap.push(Date.now() - t1)
		if (this.i < this.lines.length) await this.ctx.storage.setAlarm(Date.now())
	}
}

export default {
	async fetch(req, env) {
		return env.TRIAL.get(env.TRIAL.idFromName('trial')).fetch(req)
	},
}
