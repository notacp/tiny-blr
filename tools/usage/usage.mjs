// How much of the free plan's day is used, and what to do about it (docs/LAUNCH.md §6): the sums of
// tools/usage/report.mjs, kept apart from fetching them so that test/usage.mjs can try any figures, day and hour.
// Pure: no clock, no network.

const DAY_MS = 86_400_000
/** The free plan's daily allowances (checked 12 Dec 2026; docs/LAUNCH.md §6.1). Each resets at 00:00 UTC, 05:30 IST. */
export const LIMITS = { workerRequests: 100_000, objectRequests: 100_000 }
export const NAMES = { workerRequests: 'Worker requests (whole account)', objectRequests: 'Durable Object requests (whole account)' }
/** The warning steps, in per cent of a day's allowance, each with what to do. */
export const TIERS = [
	{ pct: 95, level: 'urgent', act: 'Requests will start failing before the reset. Post a note that the page is paused, or move to Workers Paid ($5 a month) now; it takes effect at once.' },
	{ pct: 85, level: 'act', act: 'Stop sharing the link for today. If this keeps happening, plan for Workers Paid.' },
	{ pct: 70, level: 'watch', act: 'Busier than usual. Look again in an hour; hold back on sharing the link further today.' },
]
/** The warning when the site's own health check fails (report.mjs --alert). */
export const SITE_DOWN = { pct: 1, level: 'site', act: 'The live site is failing its health check: run node tools/deploy/verify.mjs, and see docs/LAUNCH.md §8 (a rollback keeps the stored data).' }
/** The warning while adsb.lol refuses the Worker: nothing here to roll back. */
export const REFUSED = { pct: 1, level: 'feed', act: 'adsb.lol is refusing the Worker, so no aircraft on the ground is live. An older version would not help: read its reason in the Worker\'s log (search "refused"), or write to adsb.lol.' }
/** The warning when the figures cannot be read. */
export const UNREAD = { pct: 1, level: 'unknown', act: 'The usage figures cannot be read: check CF_ACCOUNT_ID and CF_API_TOKEN in local/usage.env (a token expired, revoked or rotated?).' }
/** A projection needs at least this much of the UTC day gone (ms) and this many requests, else it is not made. */
export const PROJECT_AFTER_MS = 2 * 3_600_000
export const PROJECT_MIN = 2000
/** Figures whose newest hour is older than this (ms) are called stale. */
export const STALE_MS = 3 * 3_600_000

/** The next reset after `now` (ms): 00:00 UTC. */
export const resetAt = (now) => now - (now % DAY_MS) + DAY_MS
/** `ms` as IST hh:mm. */
export const ist = (ms) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(11, 16)

/**
 * One metric's state. `used`: requests so far this UTC day (undefined: not known); `lastHour`: requests in the last
 * full hour of figures; `newest`: when the newest figure is from (ms); `sampled`: whether the figures are Cloudflare's
 * sampled estimates. Returns { key, used, limit, pct, remaining, tier, rate, projected, notes }.
 */
export function assess(key, { used, lastHour, newest, sampled } = {}, now) {
	const limit = LIMITS[key]
	const notes = []
	if (used === undefined || !Number.isFinite(used)) return { key, limit, unknown: true, notes: ['no figures: treat as unknown, not as zero'] }
	if (newest !== undefined && now - newest > STALE_MS) notes.push(`the newest figures are ${Math.round((now - newest) / 3_600_000)} h old: stale, a floor (the day's count only grows)`)
	if (sampled) notes.push('sampled by Cloudflare: an estimate')
	const pct = (100 * used) / limit
	const tier = TIERS.find((t) => pct >= t.pct)
	const left = resetAt(now) - now
	const gone = DAY_MS - left
	const rate = Number.isFinite(lastHour) ? lastHour : undefined
	let projected
	if (rate !== undefined && gone >= PROJECT_AFTER_MS && used >= PROJECT_MIN) projected = Math.round(used + (rate * left) / 3_600_000)
	else notes.push('too early in the day, or too few requests, to project')
	const out = { key, used, limit, pct, remaining: Math.max(0, limit - used), tier, rate, projected, resetIn: left, newest, notes }
	if (projected !== undefined && projected >= limit && rate > 0) out.exhaustIn = ((limit - used) / rate) * 3_600_000
	if (notes.some((n) => n.includes('stale'))) out.stale = true
	return out
}

/** A report in plain lines, for a person. `site`: Tiny BLR's own Worker requests today, apart from the account's. */
export function format(assessed, { now, site } = {}) {
	const lines = [`Cloudflare usage at ${ist(now)} IST (UTC day ${new Date(now).toISOString().slice(0, 10)}; resets 05:30 IST, in ${hm(resetAt(now) - now)})`]
	for (const a of assessed) {
		if (a.unknown) {
			lines.push(`- ${NAMES[a.key]}: UNKNOWN (${a.notes.join('; ')})`)
			continue
		}
		lines.push(`- ${NAMES[a.key]}: ${a.used.toLocaleString('en-GB')} of ${a.limit.toLocaleString('en-GB')} (${a.pct.toFixed(1)}%), ${a.remaining.toLocaleString('en-GB')} left${a.stale ? ' [STALE]' : ''}`)
		if (a.rate !== undefined) lines.push(`  last hour: ${a.rate.toLocaleString('en-GB')} requests (measured)`)
		if (a.projected !== undefined) lines.push(`  at that rate: about ${a.projected.toLocaleString('en-GB')} by the reset (projection)${a.exhaustIn !== undefined ? `; used up in about ${hm(a.exhaustIn)}, at ${ist(now + a.exhaustIn)} IST` : ''}`)
		if (a.tier) lines.push(`  ${a.tier.level.toUpperCase()} (over ${a.tier.pct}%): ${a.tier.act}`)
		for (const n of a.notes) lines.push(`  note: ${n}`)
	}
	if (site !== undefined) lines.push(`- Of the Worker requests, Tiny BLR's own: ${site.toLocaleString('en-GB')}`)
	lines.push('Figures: Cloudflare GraphQL Analytics (not its billing count). Static files (page, tiles, models) are free and not counted.')
	return lines.join('\n')
}

const hm = (ms) => `${Math.floor(ms / 3_600_000)} h ${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0')} min`

/**
 * Which warnings to send now. `state`: { day, sent: { key: highest pct sent } }, as last saved; `assessed`: assess()'s.
 * One warning per metric for the highest step reached and not yet sent this UTC day: a jump from 60 to 96% sends the
 * 95% one only, and the 70 and 85 are not sent after it. A new UTC day starts afresh. Stale figures warn too (a floor:
 * the day's count only grows); figures that cannot be read at all send one 'unread' warning a day, and a site failing
 * its health check (`siteFailed`, a list of what failed) one 'site' warning a day. Returns { day, due: [{ key, tier, a }], next(sentKeys) }: `next` gives the state to save once those keys were
 * delivered (a failed delivery is left out, and so tried again at the next run).
 */
export function alertsDue(state, assessed, now, siteFailed, refused) {
	const day = new Date(now).toISOString().slice(0, 10)
	const sent = state?.day === day ? { ...state.sent } : {}
	// Stale figures still warn: within a UTC day the count only grows, so an old figure is a floor, never too high (a
	// site gone quiet for three hours after reaching 95% must still say so). The warning says how old they are.
	const due = assessed.filter((a) => !a.unknown && a.tier && a.tier.pct > (sent[a.key] ?? 0)).map((a) => ({ key: a.key, tier: a.tier, a }))
	// Figures that cannot be read at all (a token expired or revoked, a wrong account): said once a day, so that a
	// broken watch is not mistaken for a quiet one.
	if (assessed.some((a) => a.unknown) && !sent.unread) due.push({ key: 'unread', tier: UNREAD })
	// The site failing its health check (`siteFailed`: what failed): once a day, like the rest.
	if (siteFailed?.length && !sent.site) due.push({ key: 'site', tier: SITE_DOWN, why: siteFailed.join('; ') })
	// adsb.lol refusing (`refused`: its answer), apart from the site: it may last for days and must not use up the
	// day's one warning of an outage.
	if (refused && !sent.adsbLol) due.push({ key: 'adsbLol', tier: REFUSED, why: refused })
	return {
		day,
		due,
		next: (delivered) => {
			const s = { day, sent: { ...sent } }
			for (const d of due) if (delivered.includes(d.key)) s.sent[d.key] = d.tier.pct
			return s
		},
	}
}
