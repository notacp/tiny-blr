// The position sources (src/feeds.mjs, docs/POSITIONS.md §3.1), with no network: FlyItalyADSB's answer as recorded on
// 11 Dec 2026 (tools/fixtures/flyitaly.json) read as the others are, its key in X-Api-Key and its month's count kept;
// a source with no key, or answering 403, left out and said so; none asked sooner than its floor. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { adsb, metar, positions } from '../src/feeds.mjs'
import { SOURCES, FLOOR_MS } from '../src/config.mjs'

const fixture = JSON.parse(readFileSync(new URL('../tools/fixtures/flyitaly.json', import.meta.url), 'utf8'))
const calls = []
/** Answers as get() does: FlyItalyADSB from the fixture, adsb.fi with 403, adsb.lol with an empty list. */
const ask = async (url, as, ms, extra, seen) => {
	calls.push({ url, extra })
	if (url === SOURCES.adsbFi) throw Object.assign(new Error('opendata.adsb.fi answered 403'), { status: 403 })
	if (url === SOURCES.flyItaly) {
		seen?.(new Headers(fixture.headers))
		return structuredClone(fixture.body)
	}
	seen?.(new Headers())
	return { now: Date.now() / 1000, ac: [] }
}

// The weather report's visibility (m): after the wind, whose KT runs on from its figures, and its swing if it has one.
for (const [raw, visM] of [
	['VOBL 250130Z 09008KT 1500 BR FEW010 17/16 Q1016 NOSIG', 1500],
	['VOBL 250000Z 00000KT 0400 R09L/0600 FG VV001 15/15 Q1017', 400],
	['VOBL 250630Z 09010G20KT 060V120 6000 SCT020 25/15 Q1015', 6000],
	['VOBL 250700Z VRB02KT CAVOK 27/12 Q1014', 10_000],
	['VOBL 250700Z 09006KT', undefined],
]) assert.equal((await metar(async () => raw)).visM, visM, raw)

// Its answer, read as adsb.lol's is: in kilometres (74 for 40 nm), the key in X-Api-Key.
assert.match(SOURCES.flyItaly, /^https:\/\/api\.flyitalyadsb\.com\/v2\/lat\/[\d.]+\/lon\/[\d.]+\/dist\/74$/)
const got = await adsb('flyItaly', 'k', ask)
assert.deepEqual(calls[0].extra, { 'X-Api-Key': 'k' }, 'the key header')
assert.equal(got.length, fixture.body.ac.filter((a) => typeof a.lat === 'number').length, 'every aircraft with a position')
assert.ok(got.length > 0 && got.every((r) => r.src === 'flyItaly' && Number.isFinite(r.x) && Number.isFinite(r.y) && r.hex), 'reports')
assert.equal(got.used, Number(fixture.headers['x-fia-used-month']), 'X-FIA-Used-Month')

// Which are asked: no key, left out; 403, left out; each no sooner than its floor.
const status = {}
const mark = (n, ok, d) => (status[n] = { ok, ...d })
const st = {}
const t0 = Date.UTC(2026, 11, 11, 12)
calls.length = 0
let r = await positions(['adsbLol', 'adsbFi', 'flyItaly'], { adsbLol: 'l' }, st, t0, mark, undefined, ask)
assert.deepEqual(r.asked, ['adsbLol', 'adsbFi'], 'FlyItalyADSB has no key')
assert.deepEqual([status.flyItaly.off, status.flyItaly.why], [true, 'no key'])
assert.deepEqual([status.adsbFi.off, status.adsbFi.why], [true, 'answered 403'])
assert.deepEqual(calls[0].extra, { 'x-api-key': 'l' }, 'adsb.lol with its key')
r = await positions(['adsbLol', 'adsbFi', 'flyItaly'], { adsbLol: 'l', flyItaly: 'f' }, st, t0 + 6000, mark, undefined, ask)
assert.deepEqual(r.asked, ['adsbLol', 'flyItaly'], 'adsb.fi left out after its 403')
assert.equal(status.flyItaly.usedMonth, Number(fixture.headers['x-fia-used-month']), 'its count on the panel')
assert.ok(r.reports.length > 0, 'its aircraft')
r = await positions(['adsbLol', 'flyItaly'], { adsbLol: 'l', flyItaly: 'f' }, st, t0 + 6000 + FLOOR_MS.flyItaly - 1, mark, undefined, ask)
assert.deepEqual(r.asked, ['adsbLol'], 'FlyItalyADSB not before its 10 s')
r = await positions(['adsbLol', 'flyItaly'], { adsbLol: 'l', flyItaly: 'f' }, st, t0 + 6000 + FLOOR_MS.flyItaly, mark, (n) => n !== 'adsbLol', ask)
assert.deepEqual(r.asked, ['flyItaly'], 'adsb.lol held by its pace; FlyItalyADSB at 10 s')
// What a 403 says goes to the host's log (its markup dropped, the key never repeated), not into the status, which
// /api/health shows to anyone.
const [real, log] = [globalThis.fetch, console.log]
const logged = []
globalThis.fetch = async () => new Response('<h1>Access denied</h1>\n<p>192.0.2.7, key sekret</p>', { status: 403 })
console.log = (line) => logged.push(line)
const refused = {}
await positions(['adsbLol'], { adsbLol: 'sekret' }, {}, t0, (n, ok, d) => (refused[n] = d))
// A broken page of 400 KB of `<` costs nothing (its markup taken out whole took 47 s).
globalThis.fetch = async () => new Response('<'.repeat(400_000), { status: 403 })
const began = performance.now()
await positions(['adsbLol'], {}, {}, t0, () => {})
const took = performance.now() - began
globalThis.fetch = real
console.log = log
assert.ok(took < 1000, `a broken 403 page took ${took.toFixed(0)} ms`)
assert.deepEqual(refused.adsbLol, { off: true, why: 'answered 403', error: 'api.adsb.lol answered 403' })
assert.deepEqual(logged.slice(0, 1).map((l) => JSON.parse(l)), [{ refused: 'adsbLol', status: 403, said: 'Access denied 192.0.2.7, key [key]' }])
console.log('ok')
