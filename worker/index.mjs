// Tiny BLR on Cloudflare (docs/HOSTING.md §4.1): the page and tiles as static files, the four /api/ routes from the
// one Durable Object that holds the airport (field.mjs). Nothing here writes; errors carry no paths.
import airport from './build/airport.json'
export { Field } from './field.mjs'

const publicAirport = { ...airport }
delete publicAirport.taxiHistory

const json = { 'Content-Type': 'application/json' }
/**
 * The /api/live answer is the same for every viewer until the object's next poll, at most 30 s (it says until when, in
 * the X-Until header, ms since 1970), kept in this Worker's memory: the object is asked at most once in that time,
 * however many watch (docs/POSITIONS.md §3.3). (The Cache API does nothing on a workers.dev address.) Its `now` is
 * stamped afresh at each answer, since the page sets its clock by it: a second "now" at the end, which JSON.parse
 * takes over the first.
 */
/** { until, answer: a promise of { status, body } }: the last answer, shared by every viewer who asks while it lasts. */
let live

const ask = (env, route) => env.FIELD.get(env.FIELD.idFromName('VOBL')).fetch(`https://field${route}`)

export default {
	async fetch(req, env) {
		const url = new URL(req.url)
		if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405 })
		if (url.pathname === '/api/airport') return Response.json(publicAirport, { headers: { 'Cache-Control': 'public, max-age=3600' } })
		const route = { '/api/live': '/live', '/api/board': '/board', '/api/health': '/health' }[url.pathname]
		if (route) {
			try {
				if (route !== '/live') return await ask(env, route)
				if (!live || Date.now() >= live.until) {
					const answer = ask(env, route).then(async (r) => ({ status: r.status, body: await r.text(), until: Number(r.headers.get('X-Until')) || 0 }))
					// Until the answer comes, viewers asking share this one; then until the object's word.
					live = { until: Infinity, answer }
					answer.then((a) => { if (live?.answer === answer) live.until = a.status === 200 ? a.until : 0 }, () => {})
				}
				const a = await live.answer
				const body = a.status === 200 ? a.body.slice(0, -1) + ',"now":' + Date.now() + '}' : a.body
				return new Response(body, { status: a.status, headers: { ...json, 'Cache-Control': 'no-store' } })
			} catch {
				live = undefined
				return new Response(JSON.stringify({ error: 'The model is not answering.' }), { status: 503, headers: json })
			}
		}
		if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: json })
		return env.ASSETS.fetch(req)
	},
}
