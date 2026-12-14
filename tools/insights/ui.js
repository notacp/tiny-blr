// Data periods follow the Cloudflare UTC day. Labels use airport time.
const $ = (id) => document.getElementById(id)
const H = 3600000,
	D = 24 * H
const num = (n) => (Number.isFinite(n) ? n.toLocaleString('en-IN') : '—')
const fmt = (t, opt) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', ...opt })
const clock = (t) => fmt(t, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const date = (t) => fmt(t, { day: 'numeric', month: 'short' })
const percent = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—')
const avg = (a, b) => (b ? (a / b).toFixed(1) + ' s' : '—')
const card = (name, n, desc) => '<article><span>' + name + '</span><b>' + n + '</b><small>' + desc + '</small></article>'
const pair = (name, n) => '<div class="pair"><span>' + name + '</span><b>' + n + '</b></div>'
const pill = (s, ok) => '<span class="pill ' + (ok ? '' : 'warn') + '">' + s + '</span>'
let data = saved,
	range = 'today',
	tab = 'overview',
	metric = 'workers'
function period() {
	const hour = data.now - (data.now % H)
	const start = range === 'today' ? data.now - (data.now % D) : hour - (range === 'week' ? 167 : 23) * H
	return { start, hour }
}
function totals(hours) {
	const { start, hour } = period()
	const out = {}
	for (let t = start; t <= hour; t += H) for (const [k, v] of Object.entries(hours[t] ?? {})) out[k] = (out[k] ?? 0) + v
	return new Proxy(out, { get: (o, k) => o[k] ?? 0 })
}
function chart(hours, field, title, unit) {
	const { start, hour } = period()
	const step = range === 'week' ? D : H
	const rows = []
	for (let t = start; t <= hour; t += step) {
		let n = 0
		for (let h = t; h < t + step; h += H) n += hours?.[h]?.[field] ?? 0
		rows.push([t, n])
	}
	const max = Math.max(1, ...rows.map((r) => r[1]))
	const base = 10 ** Math.max(0, Math.floor(Math.log10(max / 4)))
	const top = Math.ceil(max / (4 * base)) * 4 * base
	const axes = Array.from(
		{ length: 5 },
		(_, i) => '<div class="axis" style="bottom:' + i * 25 + '%"><small>' + num((top * i) / 4) + '</small></div>',
	).join('')
	const bars = rows
		.map(([t, n], i) => {
			const label = step === D ? date(t) : clock(t)
			const tip = date(t) + ' · ' + clock(t) + ' – ' + clock(Math.min(data.now, t + step)) + ' · ' + num(n) + ' ' + unit
			return (
				'<button class="bar" aria-label="' +
				tip +
				'"><i style="height:' +
				(100 * n) / top +
				'%"></i>' +
				(i % Math.ceil(rows.length / 5) === 0 ? '<small>' + label + '</small>' : '') +
				'</button>'
			)
		})
		.join('')
	return (
		'<article><div class="row"><h2>' +
		title +
		'</h2>' +
		(field === 'views'
			? '<span class="meta">Page opens</span>'
			: '<button id="metric" class="metric" title="Switch between Worker and object requests">' +
				(field === 'workers' ? 'Worker' : 'Durable Object') +
				' ⇄</button>') +
		'</div><p>' +
		(step === D ? '24-hour periods by start date' : 'Hourly totals') +
		' · IST · Last bar in progress</p>' +
		(hours
			? '<div class="plot">' +
				axes +
				'<div class="bars">' +
				bars +
				'</div></div><div class="details" id="detail">Select a bar for details. Empty periods may have no reports.</div>'
			: '<p>Analytics unavailable</p>') +
		'</article>'
	)
}
function quota() {
	const { cf, site, now } = data
	const rows = cf?.quota?.slice() ?? [['workers'], ['objects'], ['duration']]
	rows.push(['adsb', site?.day === new Date(now).toISOString().slice(0, 10) ? site.asked : null, site?.limit])
	return (
		'<article><h2>Daily allowances</h2><p>Cloudflare account and flight feed</p>' +
		rows
			.map(([key, n, limit]) => {
				const pct = Number.isFinite(n) && limit ? (n / limit) * 100 : null
				return (
					'<div class="item"><div class="row">' +
					{ workers: 'Worker requests', objects: 'Object requests', duration: 'Est. duration (GB-s)', adsb: 'adsb.lol requests' }[key] +
					'<b>' +
					(pct === null ? '—' : pct.toFixed(2) + '%') +
					'</b></div><div class="track"><div class="fill" style="width:' +
					Math.min(100, pct ?? 0) +
					'%;' +
					(pct >= 70 ? 'background:#d6652d;' : '') +
					'"></div></div><small>' +
					num(n) +
					' / ' +
					num(limit) +
					(pct !== null ? ' · ' + num(limit - n) + ' left' : '') +
					'</small></div>'
				)
			})
			.join('') +
		'</article>'
	)
}
function overview() {
	const { cf, site, now } = data
	const a = cf ? totals(cf.hours) : null
	const feeds = (site?.feeds ?? [])
		.map(([k, ok, t]) => {
			const fresh = t && now - t < 180000
			const old = !fresh && ['adsbLol', 'flyItaly'].includes(k)
			const status = ok === false ? 'Failed' : !t ? 'No report' : old ? 'Idle or stale' : 'OK'
			return pair(
				{ adsbLol: 'adsb.lol', flyItaly: 'FlyItalyADSB', weather: 'Weather', routes: 'Flight routes' }[k],
				pill(status, status === 'OK') + (t ? '<small>' + clock(t) + '</small>' : ''),
			)
		})
		.join('')
	return (
		'<div class="cards">' +
		card('Worker requests', num(a?.workers), 'Tiny BLR · selected period') +
		card('Object requests', num(a?.objects), 'Includes background work') +
		card('Execution errors', num(a?.errors), 'Excludes disconnects') +
		card('Tracked aircraft', num(site?.tracks), 'Latest server count') +
		'</div><div class="grid">' +
		chart(cf?.hours, metric, 'Request activity', 'requests') +
		quota() +
		'</div><div class="grid half"><article><h2>Latest service checks</h2>' +
		pair('Request limiter', site ? pill(site.limiter ? 'On' : 'Check', site.limiter) : '—') +
		feeds +
		'</article><article><h2>Traffic details</h2>' +
		pair('Active tabs · past minute', num(data.views.watching)) +
		pair('Client disconnects', num(a?.disconnects)) +
		pair('Grace period feed requests today', num(site?.grace)) +
		pair(
			'Visitor reporting',
			data.views.status === 'active' ? 'Enabled' : data.views.status === 'pending' ? 'Awaiting release' : 'Unavailable',
		) +
		'<p class="details">Cloudflare estimates include monitoring, polling and retries. Each open map can make repeated requests. The dashboard checks health without waking aircraft feeds.</p></article></div>'
	)
}
function visitors() {
	const active = data.views.status === 'active',
		hours = active ? data.views.hours : null
	const a = active ? totals(hours) : null
	const regions = new Intl.DisplayNames(['en'], { type: 'region' })
	const countries = Object.entries(a ?? {})
		.filter(([k, n]) => /^country_[A-Z]{2}$/.test(k) && n >= 5)
		.sort((a, b) => b[1] - a[1])
		.slice(0, 8)
	const n = (k) => num(a?.[k])
	const empty = active
		? ''
		: '<article class="empty"><h2>' +
			(data.views.status === 'pending' ? 'Visitor reporting awaits release' : 'Visitor reports unavailable') +
			'</h2><p>' +
			(data.views.status === 'pending'
				? 'The current site has no visitor counters. Anonymous data will start after the new release. Earlier visits cannot be reconstructed.'
				: 'Check the local signing key and deployed verifier. Missing counts are shown as dashes.') +
			'</p></article>'
	return (
		empty +
		'<div class="cards">' +
		card('Page views', n('views'), 'Visible page opens') +
		card(range === 'today' ? 'Daily browsers' : 'Browser-days', n('first'), 'Estimated · date marker') +
		card('Time on map', a ? avg(a.seconds, a.ends) : '—', 'Mean time until first hide') +
		card('Saw a flight', a ? percent(a.flights, a.ends) : '—', 'Of completed reports') +
		'</div><div class="grid">' +
		chart(hours, 'views', 'Visitor activity', 'page views') +
		'<article><h2>Visitor experience</h2>' +
		pair('Watching now · estimate', num(data.views.watching)) +
		pair('Map ready', a ? avg(a.mapTime, a.maps) : '—') +
		pair('First flight visible', a ? avg(a.flightTime, a.flights) : '—') +
		pair('First moving aircraft', a ? avg(a.moveTime, a.moving) : '—') +
		pair('Left before first flight', a ? num(a.ends - a.flights) : '—') +
		pair('Aircraft selected', n('actions')) +
		pair('Follow actions', n('follows')) +
		pair('Views with errors', n('failed')) +
		'</article></div><div class="grid half"><article><h2>Audience</h2>' +
		pair('Narrow / wide screens', n('phone') + ' / ' + n('desktop')) +
		pair('Direct or unknown', n('direct')) +
		pair('Social', n('social')) +
		pair('Search', n('search')) +
		pair('Other referrals', n('other')) +
		'</article><article><h2>Countries</h2><p>At least five views per country in this period.</p>' +
		countries.map(([k, v]) => pair(regions.of(k.slice(8)), num(v))).join('') +
		(!countries.length ? '<p class="details">No reportable countries yet.</p>' : '') +
		'</article></div><article><h2>How counting works</h2><p>' +
		n('ends') +
		' summaries received · ' +
		n('unknown') +
		' views without browser estimates. Timing averages use completed milestones. Each summary covers a page until it first becomes hidden or reaches 30 minutes. Reports can be lost on close. Counts use the hour received. Browser-days count the first page open per UTC date on a browser with storage available. They do not identify people.</p><p>No visitor IDs, cookies, flight numbers, raw referrer addresses or error messages are collected by this tool. The page respects Do Not Track, Global Privacy Control and the choice in About the data.</p></article>'
	)
}
function render() {
	if (!data) return
	const { now, site, cf } = data
	const alerts = []
	if (!cf) alerts.push('Cloudflare analytics unavailable.')
	else if (cf.stale) alerts.push('Cloudflare data is stale or traffic is quiet.')
	if (!site) alerts.push('Health check unavailable.')
	else {
		if (!site.limiter) alerts.push('Check the rate limiter.')
		if (site.feeds.some(([, ok]) => ok === false)) alerts.push('A feed reported a failure.')
		if (site.feeds.slice(0, 2).some(([, ok, t]) => !t || now - t > 180000))
			alerts.push('Flight feeds may be idle. No fresh response in three minutes.')
		if (site.limit !== 1000) alerts.push('Check the flight feed allowance.')
	}
	if (cf?.quota.some(([, n, l]) => n >= 0.7 * l) || site?.asked >= 0.7 * site?.limit) alerts.push('Daily usage reached 70% or more.')

	if (data.views.status === 'unavailable') alerts.push('Visitor counts could not be read.')
	$('status').innerHTML = pill(alerts.length ? 'Check reports' : 'Service checks passed', !alerts.length)
	$('alert').textContent = alerts.join(' ')
	$('timestamp').textContent = (saved ? 'Snapshot · ' : 'Updated · ') + date(now) + ' at ' + clock(now) + ' IST'
	$('heading').textContent = tab === 'overview' ? 'Airport overview' : 'Visitor insights'
	$('mode').textContent = saved ? 'Offline snapshot' : 'Local only · Refreshes every 5 minutes'
	for (const b of document.querySelectorAll('[data-range],[data-tab]'))
		b.setAttribute('aria-pressed', String(b.dataset.range === range || b.dataset.tab === tab))
	$('content').innerHTML = tab === 'overview' ? overview() : visitors()
	if ($('metric'))
		$('metric').onclick = () => {
			metric = metric === 'workers' ? 'objects' : 'workers'
			render()
		}
	for (const b of document.querySelectorAll('.bar'))
		b.onfocus =
			b.onmouseenter =
			b.onclick =
				() => {
					$('detail').textContent = b.getAttribute('aria-label')
				}
}
async function refresh() {
	$('refresh').disabled = true
	try {
		const res = await fetch('/data', { cache: 'no-store', signal: AbortSignal.timeout(17000) })
		if (!res.ok) throw Error()
		data = await res.json()
		render()
	} catch {
		$('status').textContent = 'Refresh failed'
		$('alert').textContent = 'Local dashboard unavailable. Run npm run insights and reopen the page.'
	} finally {
		$('refresh').disabled = false
	}
}
for (const b of document.querySelectorAll('[data-range]'))
	b.onclick = () => {
		range = b.dataset.range
		render()
	}
for (const b of document.querySelectorAll('[data-tab]'))
	b.onclick = () => {
		tab = b.dataset.tab
		render()
	}
if (saved) render()
else {
	$('refresh').hidden = false
	$('refresh').onclick = refresh
	refresh()
	setInterval(() => {
		if (!document.hidden) refresh()
	}, 300000)
}
