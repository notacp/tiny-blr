// Tiny BLR on Cloudflare (docs/HOSTING.md §4.1): the page and tiles as static files, the four /api/ routes from the
// one Durable Object that holds the airport (field.mjs). Nothing here writes; errors carry no paths.
import airport from './build/airport.json'
export { Field } from './field.mjs'

const json = { 'Content-Type': 'application/json' }

export default {
	async fetch(req, env) {
		const url = new URL(req.url)
		if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405 })
		if (url.pathname === '/api/airport') return Response.json(airport, { headers: { 'Cache-Control': 'public, max-age=3600' } })
		const route = { '/api/live': '/live', '/api/board': '/board', '/api/health': '/health' }[url.pathname]
		if (route) {
			try {
				return await env.FIELD.get(env.FIELD.idFromName('VOBL')).fetch(`https://field${route}`)
			} catch {
				return new Response(JSON.stringify({ error: 'The model is not answering.' }), { status: 503, headers: json })
			}
		}
		if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: json })
		return env.ASSETS.fetch(req)
	},
}
