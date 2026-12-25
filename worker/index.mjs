// Tiny BLR on Cloudflare (docs/HOSTING.md §4.1): the page and tiles as static files, the flight API routes from the
// one Durable Object that holds the airport (field.mjs), each asker held to a limit first (api.mjs). Anonymous visit counts use a separate object.
import { insights } from './insights.mjs'
import owner from './build/owner.json'
import airport from './build/airport.json'
import { createApi } from './api.mjs'
export { Field } from './field.mjs'

const publicAirport = { ...airport }
delete publicAirport.taxiHistory

/**
 * The /api/ routes (api.mjs). The map is made into text once per Worker instance, not at each ask: about 0.5 MB, a
 * few ms of the 10 ms of CPU a request may use on the free plan. The /api/live answer is the same for every viewer
 * until the object's next poll, at most 30 s (it says until when, in the X-Until header), kept in this Worker's
 * memory: the object is asked at most once in that time by each Worker instance, however many watch
 * (docs/POSITIONS.md §3.3). (The Cache API does nothing on a workers.dev address.)
 */
const api = createApi({ airport: JSON.stringify(publicAirport) })

export default {
	async fetch(req, env) {
		const path = new URL(req.url).pathname
		if (path === '/api/visit' || path === '/api/insights') return insights(req, env, owner.verifier)
		if (path.startsWith('/api/')) return api.fetch(req, env)
		// (Only a path with no static file comes here: wrangler.toml run_worker_first is /api/* alone.)
		if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405 })
		const res = await env.ASSETS.fetch(req)
		// public/_headers would have a browser keep a missing tile's 404 for 30 days too.
		return res.status === 404 ? new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }) : res
	},
}
