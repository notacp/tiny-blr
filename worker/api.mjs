// The /api/ routes of the Worker (worker/index.mjs), apart from the Durable Object so that test/api.mjs can run them in
// Node with stand-in bindings. Before any work, each asker's address is held to a limit (docs/LAUNCH.md §2); then the
// answers that every viewer shares are kept in this Worker's memory for a short while, so that however many ask, the
// object is asked at most once in that time from each Worker instance.

/** How long the object may take to answer before the asker is told it is not answering, in ms. */
export const ANSWER_MS = 8000
/** The longest the Worker hands out one /api/live answer, in ms (as field.mjs KEPT_MS; docs/POSITIONS.md §3.3). */
export const LIVE_MAX_MS = 30_000
/** The flights board and the health counts, kept this long, in ms: the page asks for the board every 20 s. */
export const BOARD_MS = 10_000
export const HEALTH_MS = 10_000
/**
 * Retry-After on a 429, in s: the limit counts per 60 s (wrangler.toml), so a minute is when it has surely passed; the
 * page adds a little at random so that many pages turned away together do not come back together.
 */
export const LIMITED_S = 60
/** After the object fails or is slow, in s: soon, but not at once. */
export const UNAVAILABLE_S = 5

/**
 * The address as counted: IPv4 whole, IPv6 by its first 64 bits (one household or phone is given a whole /64, so it
 * could otherwise step through addresses to get round the limit).
 */
export function addressKey(ip) {
	// (Whole when it has a dot: IPv4, or IPv4 written as IPv6, ::ffff:a.b.c.d.)
	if (!ip || !ip.includes(':') || ip.includes('.')) return ip || undefined
	const [head, tail = ''] = ip.toLowerCase().split('::')
	const a = head ? head.split(':') : []
	const b = ip.includes('::') && tail ? tail.split(':') : []
	const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a
	return full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

const ROUTES = { '/api/live': 'live', '/api/board': 'board', '/api/health': 'health', '/api/airport': 'airport' }
const JSON_TYPE = 'application/json'
const fail = (status, error, extra = {}) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store', ...extra } })

/**
 * The /api/ handler. `airport`: the public map, as a string (it is the same for every asker, so it is made once).
 * `now`: the clock (ms), and `answerMs` (ANSWER_MS), for tests. Returns { fetch(req, env), counts }: counts are this
 * instance's only, and say how the limit is working without anything about who asked.
 */
export function createApi({ airport, now = Date.now, answerMs = ANSWER_MS } = {}) {
	/** route -> { until, answer }: the answer every asker shares until `until` (ms). */
	const kept = new Map()
	const counts = { limited: 0, unlimited: 0, limiterErrors: 0, askedObject: 0, timeouts: 0 }
	let warned = false

	/** Asks the object, giving up after ANSWER_MS: the ask itself is cancelled then, so that it does not run on. */
	const ask = async (env, route) => {
		counts.askedObject++
		const abort = new AbortController()
		let timer
		const late = new Promise((_, reject) => (timer = setTimeout(() => (counts.timeouts++, abort.abort(), reject(new Error('timeout'))), answerMs)))
		try {
			const r = await Promise.race([env.FIELD.get(env.FIELD.idFromName('VOBL')).fetch(`https://field/${route}`, { signal: abort.signal }), late])
			return { status: r.status, body: await Promise.race([r.text(), late]), until: Number(r.headers.get('X-Until')) || 0 }
		} finally {
			clearTimeout(timer)
		}
	}

	/**
	 * The shared answer for `route`: the kept one while it lasts, else one asked afresh, shared with everyone who asks
	 * while it comes. Kept only if it is a 200: a failure is never handed to the next asker.
	 */
	const shared = (env, route, keepMs) => {
		const k = kept.get(route)
		if (k && now() < k.until) return k.answer
		const answer = ask(env, route)
		// Shared while it comes, but never longer than the ask may take: if the request that started it is cancelled
		// (its visitor gone), its I/O may never settle, and later askers must not wait on it.
		const entry = { until: now() + answerMs + 1000, answer }
		kept.set(route, entry)
		answer.then(
			(a) => {
				if (kept.get(route) !== entry) return
				const t = now()
				// /api/live: until the object's word (X-Until), never more than LIVE_MAX_MS; the others for keepMs.
				entry.until = a.status !== 200 ? 0 : route === 'live' ? Math.min(a.until || t, t + LIVE_MAX_MS) : t + keepMs
			},
			() => kept.get(route) === entry && kept.delete(route),
		)
		return answer
	}

	/**
	 * Whether this asker is within the limit. The address is the one Cloudflare itself puts on the request
	 * (CF-Connecting-IP), never one the asker can choose. With no address (only off Cloudflare) or no limiter (only in a
	 * setup without the binding), or if the limiter fails, the request goes on: a visitor is never turned away for the
	 * Worker's own fault. Each such case is counted (and the missing binding said once in the log) so that a
	 * misconfigured deployment shows in /api/health.
	 */
	const allowed = async (req, env, name) => {
		const who = addressKey(req.headers.get('cf-connecting-ip'))
		if (!env.PER_ADDRESS || !who) {
			counts.unlimited++
			if (!warned && !env.PER_ADDRESS) {
				console.log(JSON.stringify({ limiter: 'missing' }))
				warned = true
			}
			return true
		}
		try {
			// One count per route and address: a page's board does not use up its live answers (docs/LAUNCH.md §2).
			if ((await env.PER_ADDRESS.limit({ key: `${name}:${who}` })).success) return true
			counts.limited++
			return false
		} catch {
			counts.limiterErrors++
			return true
		}
	}

	async function fetch(req, env) {
		if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } })
		const name = ROUTES[new URL(req.url).pathname]
		if (!name) return fail(404, 'Not found.')
		if (!(await allowed(req, env, name))) return fail(429, 'Too many requests from this address; try again in a minute.', { 'Retry-After': String(LIMITED_S) })
		if (name === 'airport') return new Response(airport, { headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'public, max-age=3600' } })
		try {
			// Each asker waits at most a little longer than the ask may take, whoever started it.
			let timer
			const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), answerMs + 1000)))
			const a = await Promise.race([shared(env, name, name === 'board' ? BOARD_MS : HEALTH_MS), late]).finally(() => clearTimeout(timer))
			if (a.status !== 200) return fail(503, 'The model is not answering.', { 'Retry-After': String(UNAVAILABLE_S) })
			let body = a.body
			// Each viewer's copy of the live answer has `now` stamped afresh, since the page sets its clock by it: a second
			// "now" at the end, which JSON.parse takes over the first.
			if (name === 'live') body = body.slice(0, -1) + ',"now":' + now() + '}'
			// The health counts carry this instance's limit counts too (counts only).
			if (name === 'health') body = body.slice(0, -1) + ',"worker":' + JSON.stringify({ limiter: env.PER_ADDRESS ? 'on' : 'missing', ...counts }) + '}'
			return new Response(body, { headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' } })
		} catch {
			return fail(503, 'The model is not answering.', { 'Retry-After': String(UNAVAILABLE_S) })
		}
	}

	return { fetch, counts }
}
