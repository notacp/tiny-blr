// The owner's usage warnings (tools/usage/, docs/LAUNCH.md §6) on made-up figures: just below, at and above 70, 85
// and 95%; no figures, stale figures; no projection from a handful early in the day; one warning per step and UTC
// day, a skipped step not sent after a higher one, a failed delivery tried again, a new day afresh. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assess, alertsDue, format, LIMITS, resetAt, ist } from '../tools/usage/usage.mjs'
import { summarise, siteFaults, refusal } from '../tools/usage/report.mjs'

const at = (h, m = 0, d = 12) => Date.UTC(2026, 11, d, h, m)
const L = LIMITS.workerRequests
const w = (pct, now = at(12), extra = {}) => assess('workerRequests', { used: Math.round((L * pct) / 100), lastHour: 3000, newest: now - 3_600_000, ...extra }, now)

// The reset: 00:00 UTC, 05:30 IST.
assert.equal(resetAt(at(12)), at(24))
assert.equal(ist(at(24)), '05:30')

// The steps, just below, at and above each.
for (const [pct, level] of [[69.9, undefined], [70, 'watch'], [70.1, 'watch'], [84.9, 'watch'], [85, 'act'], [94.9, 'act'], [95, 'urgent'], [120, 'urgent']]) assert.equal(w(pct).tier?.level, level, `${pct}%`)

// No figures: unknown, never 0 and never a warning. Stale: said, and no warning.
const none = assess('workerRequests', {}, at(12))
assert.equal(none.unknown, true)
assert.match(format([none], { now: at(12) }), /UNKNOWN/)
const stale = w(90, at(12), { newest: at(7) })
assert.equal(stale.stale, true)
assert.deepEqual(alertsDue(undefined, [stale], at(12)).due.map((d) => d.tier.pct), [85], 'stale but high still warns: the count only grows')
assert.deepEqual(alertsDue(undefined, [w(40, at(12), { newest: at(7) })], at(12)).due, [], 'stale and low: nothing')
const unread = alertsDue(undefined, [none], at(12))
assert.deepEqual(unread.due.map((d) => d.key), ['unread'], 'unreadable figures: one warning that they cannot be read')
assert.deepEqual(alertsDue(unread.next(['unread']), [none], at(15)).due, [], 'and only once a day')
assert.deepEqual(alertsDue(unread.next(['unread']), [none], at(1, 0, 13)).due.map((d) => d.key), ['unread'], 'again the next day')

// Projections: not from a handful early in the day; when made, the time it runs out.
assert.equal(assess('workerRequests', { used: 900, lastHour: 900, newest: at(0, 50) }, at(1)).projected, undefined, 'too early')
assert.equal(assess('workerRequests', { used: 1500, lastHour: 100, newest: at(9) }, at(10)).projected, undefined, 'too few')
const busy = assess('workerRequests', { used: 60_000, lastHour: 5000, newest: at(14) }, at(15))
assert.equal(busy.projected, 60_000 + 5000 * 9)
assert.equal(Math.round(busy.exhaustIn / 3_600_000), 8, 'used up in 8 h at 5,000 an hour')
assert.match(format([busy], { now: at(15), site: 41_000 }), /projection.*used up in about 8 h 00 min, at 04:30 IST/)

// Warnings: once per step and day; a jump from below 70 to 96% sends the 95% one only, and not the lower ones after.
let state
let r = alertsDue(state, [w(72)], at(10))
assert.deepEqual(r.due.map((d) => d.tier.pct), [70])
state = r.next(['workerRequests'])
assert.equal(alertsDue(state, [w(74)], at(11)).due.length, 0, 'not again the same day')
r = alertsDue(state, [w(96)], at(12))
assert.deepEqual(r.due.map((d) => d.tier.pct), [95], 'skipped 85: only the highest')
state = r.next(['workerRequests'])
assert.equal(alertsDue(state, [w(86)], at(13)).due.length, 0, 'a lower step after a higher one: nothing')
// A failed delivery is not marked sent: tried again next run.
r = alertsDue(undefined, [w(88)], at(14))
const failedState = r.next([])
assert.deepEqual(alertsDue(failedState, [w(88)], at(14, 5)).due.map((d) => d.tier.pct), [85], 'tried again')
// A new UTC day (05:30 IST) starts afresh; the day before's state is not carried.
assert.deepEqual(alertsDue(state, [w(71, at(1, 0, 13))], at(1, 0, 13)).due.map((d) => d.tier.pct), [70], 'new day')
// The site failing its health check: one warning a day, saying what failed; none when it passes.
const down = alertsDue(undefined, [w(10)], at(12), ['request limit on (not reported)'])
assert.deepEqual(down.due.map((d) => `${d.key}:${d.why}`), ['site:request limit on (not reported)'])
assert.deepEqual(alertsDue(down.next(['site']), [w(10)], at(13), ['request limit on (not reported)']).due, [], 'once a day')
assert.deepEqual(alertsDue(undefined, [w(10)], at(12), []).due, [], 'a healthy site: nothing')

// adsb.lol refusing (a 403, or a 429's rest) is told apart from the site failing; a feed only not asked yet is neither.
const health = { worker: { limiter: 'on', limiterErrors: 0 }, adsbLol: { key: true, of: 480 }, feeds: {} }
const refusing = { ...health, adsbLol: { ...health.adsbLol, restUntil: at(13) }, feeds: { adsbLol: { ok: false, error: 'api.adsb.lol answered 403; resting until 18:30 IST' } } }
assert.deepEqual([siteFaults(health), refusal(health)], [[], undefined], 'not asked since it woke: nothing')
assert.deepEqual([siteFaults(refusing), refusal(refusing)], [[], 'api.adsb.lol answered 403; resting until 18:30 IST'])
assert.deepEqual([siteFaults(undefined), refusal(undefined)], [['/api/health answers JSON'], undefined])
// Its own warning, once a day, with no talk of a rollback; the site failing later that day is still said.
const shut = alertsDue(undefined, [w(10)], at(12), [], refusal(refusing))
assert.deepEqual(shut.due.map((d) => d.key), ['adsbLol'])
assert.doesNotMatch(shut.due[0].tier.act, /failing|§8/)
const told = shut.next(['adsbLol'])
assert.deepEqual(alertsDue(told, [w(10)], at(13), [], refusal(refusing)).due, [], 'once a day')
assert.deepEqual(alertsDue(told, [w(10)], at(13), ['/api/health answers JSON'], refusal(refusing)).due.map((d) => d.key), ['site'])

// Each metric on its own.
const both = alertsDue(undefined, [w(71), assess('objectRequests', { used: 90_000, lastHour: 10, newest: at(11) }, at(12))], at(12))
assert.deepEqual(both.due.map((d) => `${d.key}:${d.tier.pct}`), ['workerRequests:70', 'objectRequests:85'])

// The answer as Cloudflare gives it (tools/usage/fixture.json): sums by hour, the site's own part, today only.
const answer = JSON.parse(readFileSync(new URL('../tools/usage/fixture.json', import.meta.url), 'utf8'))
const s = summarise(answer, at(12, 20), 'tiny-blr')
assert.equal(s.workerRequests.used, 3100 + 900 + 2400 + 700)
assert.equal(s.site, 3100 + 2400)
assert.equal(s.workerRequests.lastHour, 2400 + 700, 'the last full hour: 11 UTC')
assert.equal(s.objectRequests.used, 4200 + 4300)
assert.equal(summarise({ errors: [{ message: 'not authorised' }] }, at(12)).workerRequests.used, undefined, 'an error answer is unknown, not 0')

console.log('usage: ok')
