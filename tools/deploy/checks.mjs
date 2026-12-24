// What a deployed Tiny BLR must have, as checks on what Cloudflare and the site say (docs/LAUNCH.md §8): the version's
// bindings by name and type (never a secret's value), /api/health, and /api/live. Pure, so that test/deploy.mjs can try
// them on made-up answers. Each check is { ok, what }.

/** The feed keys the Worker needs (src/config.mjs KEYS). Without ADSB_LOL_KEY adsb.lol allows 500 asks a day, not 1,000. */
export const REQUIRED_SECRETS = ['ADSB_LOL_KEY', 'FLYITALYADSB_KEY']
/** The other bindings by name and type: the airport's Durable Object, the request limit and the static files. */
export const REQUIRED_BINDINGS = { FIELD: 'durable_object_namespace', PER_ADDRESS: 'ratelimit', ASSETS: 'assets' }
/** The newest report of any aircraft must be at most this old (s) once the model has had time to ask. */
export const FRESH_S = 180

const check = (ok, what) => ({ ok: !!ok, what })

/** The deployed version's bindings (`wrangler versions view --json`, resources.bindings): names and types only. */
export function checkBindings(bindings = []) {
	const has = new Map(bindings.map((b) => [b.name, b.type]))
	return [
		...REQUIRED_SECRETS.map((n) => check(has.get(n) === 'secret_text', `secret ${n} is set`)),
		...Object.entries(REQUIRED_BINDINGS).map(([n, type]) => check(has.get(n) === type, `binding ${n} (${type})`)),
	]
}

/** /api/health: the limit on and working, adsb.lol's key in use, every position source answering. */
export function checkHealth(h) {
	if (!h || typeof h !== 'object') return [check(false, '/api/health answers JSON')]
	const feeds = h.feeds ?? {}
	return [
		check(true, '/api/health answers JSON'),
		check(h.worker?.limiter === 'on', `request limit on (${h.worker?.limiter ?? 'not reported'})`),
		check(!h.worker?.limiterErrors, `request limit not failing (${h.worker?.limiterErrors ?? 0} errors)`),
		// (`key`: said by the Worker since 15 Dec 2026; before that, 1,000 asks a day was the only sign of a key.)
		check(h.adsbLol?.key ?? h.adsbLol?.of === 1000, `adsb.lol key in use (${h.adsbLol?.of ?? '?'} asks a day)`),
		// (Set only while it rests after a 403 or a 429: then no aircraft on the ground is heard.)
		check(!h.adsbLol?.restUntil, `adsb.lol not refusing (${feeds.adsbLol?.error ?? 'resting'})`),
		check(feeds.adsbLol?.ok === true, 'adsb.lol answering'),
		check(feeds.flyItaly?.ok === true && !feeds.flyItaly?.off, `FlyItalyADSB answering${feeds.flyItaly?.why ? ` (${feeds.flyItaly.why})` : ''}`),
	]
}

/** /api/live: an answer as the page expects it, with aircraft, the newest heard at most FRESH_S ago. */
export function checkLive(d, now = Date.now()) {
	if (!d || !Array.isArray(d.aircraft) || !Number.isFinite(d.now)) return [check(false, '/api/live answers as the page expects')]
	const heard = d.aircraft.map((a) => a.heard).filter(Number.isFinite)
	const age = heard.length ? Math.ceil((now - Math.max(...heard)) / 1000) : undefined
	return [
		check(true, '/api/live answers as the page expects'),
		check(d.hosted === true && d.kept === 30_000, 'hosted mode (drawn behind, kept 30 s)'),
		check(d.aircraft.length > 0, `aircraft followed (${d.aircraft.length})`),
		check(d.now <= now + 30_000 && now - d.now <= FRESH_S * 1000, 'server timestamp is current'),
		check(age !== undefined && age >= -30 && age <= FRESH_S, `newest report ${age === undefined ? 'none' : `${age} s old`} (at most ${FRESH_S})`),
	]
}
