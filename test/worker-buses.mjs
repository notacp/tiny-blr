// The hosted object (worker/field.mjs) with BMTC's buses, stand-in storage and feeds, one viewer, for ten minutes:
// the buses' feed is asked once a minute; their work is done a part an alarm and reaches the page; the alarms it adds
// stay few (the free plan counts them, docs/LAUNCH.md §6); and the aircraft are polled as often as without buses.
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { toLatLon } from '../public/shared/geo.js'

register('./support/hooks.mjs', import.meta.url)
const { Field } = await import('../worker/field.mjs')

const realFetch = globalThis.fetch
const realNow = Date.now
/** Ten minutes of one viewer; `buses`: whether the buses' feed answers with two buses on the KIAL Entry Road. */
async function run(buses) {
	let clock = Date.UTC(2026, 11, 12, 9)
	Date.now = () => clock
	const asked = {}
	globalThis.fetch = async (url) => {
		const host = new URL(String(url?.url ?? url)).hostname
		asked[host] = (asked[host] ?? 0) + 1
		if (host === 'maps.reclaim.city') {
			// Two buses eastbound along the road at y 25, 9 m/s, each reported as of a minute and a half ago.
			const t = clock - 90_000
			const along = ((clock - Date.UTC(2026, 11, 12, 9)) / 1000) * 9
			const entity = buses
				? ['KA01F0001', 'KA01F0002'].map((id, i) => {
						const [lat, lon] = toLatLon(-1600 + along - i * 300, 25)
						return { id, vehicle: { vehicle: { id }, position: { latitude: lat, longitude: lon, bearing: 90 }, timestamp: Math.round(t / 1000), trip: { routeId: 'BMTC:test' } } }
					})
				: []
			return new Response(JSON.stringify({ header: { timestamp: Math.round(clock / 1000) }, entity }), { headers: { 'Content-Type': 'application/json' } })
		}
		return new Response(JSON.stringify({ ac: [], now: clock, total: 0 }), { headers: { 'Content-Type': 'application/json' } })
	}
	const stored = new Map()
	let alarm = null
	const ctx = {
		blockConcurrencyWhile: (fn) => fn(),
		storage: {
			get: async (k) => stored.get(k),
			put: async (k, v) => (typeof k === 'string' ? stored.set(k, structuredClone(v)) : Object.entries(k).forEach(([a, b]) => stored.set(a, structuredClone(b)))),
			getAlarm: async () => alarm,
			setAlarm: async (at) => (alarm = at),
		},
	}
	const field = new Field(ctx, { FEEDS: 'adsbLol' })
	const start = clock
	let next = start
	let alarms = 0
	let live
	const log = console.log
	console.log = () => {}
	try {
		for (; clock < start + 600_000; clock += 100) {
			if (alarm !== null && alarm <= clock) {
				alarm = null
				alarms++
				await field.alarm({ retryCount: 0 })
			}
			if (next <= clock) {
				next = clock + 15_000
				const r = await field.fetch(new Request('https://field/live'))
				assert.equal(r.status, 200)
				live = await r.json()
			}
		}
	} finally {
		console.log = log
		globalThis.fetch = realFetch
		Date.now = realNow
	}
	return { asked, alarms, live, polls: field.count.polls }
}

const without = await run(false)
const withBuses = await run(true)
const busAsks = withBuses.asked['maps.reclaim.city'] ?? 0
assert.ok(busAsks >= 8 && busAsks <= 11, `the buses' feed asked once a minute: ${busAsks} times in 10 minutes`)
assert.ok(withBuses.live.buses?.list?.length === 2, `both buses reach the page: ${JSON.stringify(withBuses.live.buses?.list?.map((b) => b.id))}`)
assert.ok(!JSON.stringify(withBuses.live).includes('KA01F'), 'no registration reaches the page')
assert.ok(withBuses.live.buses.list.every((b) => b.line.length >= 2), 'their lines go somewhere')
// The Worker knows the airport routes (authored/bmtc-routes.json), which is what puts their ODbL credit on the page.
assert.equal(withBuses.live.buses.routes, true, 'the route list is known, and credited')
// The alarms the buses add: their work a part an alarm, BUS_PIECE_MS apart, while any is left.
const added = (withBuses.alarms - without.alarms) / 10
assert.ok(added <= 15, `the buses add ${added.toFixed(1)} alarms a minute (${without.alarms} in 10 minutes without, ${withBuses.alarms} with)`)
assert.ok(withBuses.polls >= without.polls - 1, `the aircraft polled as often: ${withBuses.polls} with buses, ${without.polls} without`)
console.log(`worker buses: feed asked ${busAsks} times in 10 minutes; ${added.toFixed(1)} alarms a minute added (${without.alarms} without, ${withBuses.alarms} with); aircraft polls ${without.polls} / ${withBuses.polls}: ok`)
