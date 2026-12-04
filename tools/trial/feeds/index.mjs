// The Cloudflare trial, part 3 (docs/HOSTING.md §3.3): from a Cloudflare address, does each source answer? Asks each
// once, as the server does (src/config.mjs's addresses and User-Agent), and reports status, a count and the time.
// Deploying it needs the owner's account and his yes. adsb.lol's key is a Worker secret: wrangler secret put ADSB_LOL_KEY
import { SOURCES, UA } from '../../../src/config.mjs'

const ask = async (name, url, as, headers = {}) => {
	const t0 = Date.now()
	try {
		const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : 'text/plain', ...headers }, signal: AbortSignal.timeout(15_000) })
		const body = await res.text()
		let count = body.length + ' bytes'
		if (as === 'json' && res.ok) {
			const j = JSON.parse(body)
			count = Array.isArray(j.ac) ? `${j.ac.length} aircraft` : Array.isArray(j.aircraft) ? `${j.aircraft.length} aircraft` : `${Object.keys(j).length} keys`
		}
		// A refusal says why at the top of its page.
		const why = res.ok ? undefined : body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
		return { name, status: res.status, count, ms: Date.now() - t0, server: res.headers.get('server') ?? undefined, why }
	} catch (e) {
		return { name, error: e.message, ms: Date.now() - t0 }
	}
}

export default {
	async fetch(req, env) {
		if (new URL(req.url).pathname !== '/') return new Response('', { status: 404 })
		const key = env.ADSB_LOL_KEY ? { 'x-api-key': env.ADSB_LOL_KEY } : {}
		const out = await Promise.all([
			ask('adsb.lol', SOURCES.adsbLol, 'json', key),
			ask('adsb.fi', SOURCES.adsbFi, 'json'),
			ask('VRS routes', SOURCES.route('AIC804'), 'json'),
			ask('VRS aircraft', SOURCES.aircraft('800'), 'text'),
			ask('adsbdb', SOURCES.route2('AIC804'), 'json'),
			ask('aviationweather', SOURCES.metar, 'text'),
			ask('Open-Meteo', SOURCES.nowcast, 'json'),
		])
		return Response.json({ from: req.cf?.colo ?? 'local', adsbLolKey: !!env.ADSB_LOL_KEY, out }, { headers: { 'Cache-Control': 'no-store' } })
	},
}
