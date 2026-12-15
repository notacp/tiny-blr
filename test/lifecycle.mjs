// The hosted object through rests (docs/LAUNCH.md §10): the real worker/field.mjs and World, put away and started
// afresh from storage, woken by alarms and pages, on the recorded fixture at its own times (tools/launch/lifecycle.mjs).
// Nothing seen before a rest is drawn after it; a return after a long rest is drawn as far behind as a first start; the
// grace after the last page keeps the aircraft for a viewer back within it, stops on its own, is off at 0, keeps to its
// count, and does not grow with viewers. Run with `npm test`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lifecycle, readPolls, storage } from '../tools/launch/lifecycle.mjs'
import { at } from '../public/shared/line.js'
import { fadeAt } from '../public/shared/skips.js'

const polls = readPolls(new URL('../tools/fixtures/positions.ndjson', import.meta.url).pathname)
const T = (hms) => Date.parse(`2026-11-30T${hms}Z`)
const MIN = 60_000
// A viewer from 03:36:10 for 2 minutes; the object rests about a minute after; back at 03:41:10 (3 minutes away).
const first = { at: T('03:36:10'), for: 2 * MIN }
const back = T('03:41:10')
const off = { IDLE_GRACE_MS: '0' }
const on = { IDLE_GRACE_MS: String(5 * MIN) }
/** Every answer a visit was given: [clock, answer]. */
const answers = (v) => Object.assign(v, { seen: [], onAnswer: (d, c) => v.seen.push([c, d]) })

// Put away during a rest longer than the page could still be drawing (about 4 minutes; a ground line is kept only
// within the delay and its 45 s, as in memory), no grace: nothing from before the rest is drawn after it, only lines
// begun at reports heard since (each at most 60 s old when it comes). Before, a remembered aircraft's old line was
// restored and joined across the rest to where it was next heard. And it is drawn as far behind as a first start:
// before, the delay was carried over and jumped at once to what a few old gaps said.
{
	const short = { at: T('03:36:10'), for: MIN }
	const again = T('03:42:10')
	const v = answers({ at: again, for: 110_000 })
	const r = await lifecycle({ polls, visits: [short, v], start: short.at, end: v.at + v.for, evictMs: 70_000, env: off })
	assert.equal(r.counts.evictions, 1, 'put away during the rest')
	const wake = v.seen[0][1]
	assert.equal(wake.watching, short.at, 'short break preserves the history panel')
	assert.equal(wake.gatheringSince, again, 'new display window starts at wake')
	assert.deepEqual(r.visits[1].said[0], [0, 'gathering'], 'waiting for positions is not a quiet airport')
	for (const [c, d] of v.seen) for (const ac of d.aircraft) assert.ok(!ac.path || ac.path[0][0] * 1000 >= again - 70_000, `${ac.id} drawn from ${Math.round((again - ac.path[0][0] * 1000) / 1000)} s before the return, at ${new Date(c).toISOString()}`)
	const fresh = await lifecycle({ polls, visits: [{ at: again, for: 110_000 }], start: again, end: again + 110_000, env: off })
	assert.ok(r.visits[1].delayEnd <= fresh.visits[0].delayEnd + 5, `delay after the rest ${r.visits[1].delayEnd} s, first start ${fresh.visits[0].delayEnd} s`)
	// Never below the hosted least (45 s): stepped up from 12 s, it was 20 to 30 s after such a rest.
	for (const [c, d] of v.seen) assert.ok(d.delay >= 45, `delay ${d.delay} s at ${new Date(c).toISOString()}`)
	assert.equal(r.visits[1].staleHeld, 0, 'no aircraft held from before the rest')
	// One not heard in the first poll after the rest, only in a later one (a ground dropout, adsb.lol not yet due): its
	// remembered line is not carried across either (VTIRO, before: held 26.8 km out, 250 s old, then 22 km in 27 s).
	const late = polls.map((p) => (p.now >= again - 60_000 && p.now < again + 20_000 ? { ...p, reports: p.reports.filter((x) => x.hex !== '801753') } : p))
	const w = answers({ at: again, for: 110_000 })
	await lifecycle({ polls: late, visits: [short, w], start: short.at, end: w.at + w.for, evictMs: 70_000, env: off })
	assert.ok(w.seen.some(([, d]) => d.aircraft.some((ac) => ac.hex === '801753')), 'VTIRO heard again later')
	for (const [c, d] of w.seen) for (const ac of d.aircraft) assert.ok(!ac.path || ac.path[0][0] * 1000 >= again - 70_000, `heard later: ${ac.id} drawn from ${Math.round((again - ac.path[0][0] * 1000) / 1000)} s before the return, at ${new Date(c).toISOString()}`)
	// Kept in memory through the same rest (never put away): the answer made as it wakes, before its poll, holds no line
	// from before the rest (before, all ten were in it, ended 4 to 6 minutes before). Those not heard again stand where
	// they were last heard until the model lets them go (World.prune, not changed here): within a minute.
	const m = answers({ at: again, for: 110_000 })
	const rm = await lifecycle({ polls, visits: [short, m], start: short.at, end: m.at + m.for, evictMs: Infinity, env: off })
	assert.equal(rm.counts.evictions, 0)
	const old = (d) => d.aircraft.filter((ac) => ac.path && ac.path[0][0] * 1000 < again - 70_000).map((ac) => ac.id)
	assert.deepEqual(old(m.seen[0][1]), [], 'in memory, the answer as it wakes')
	for (const [c, d] of m.seen) if (c > again + MIN) assert.deepEqual(old(d), [], `in memory, a minute on`)
}

// The grace: back within it, the aircraft are there at once, live, none held from before; without it they come a delay
// later. The grace polls stop on their own after 5 minutes, put away or not; at 0 nothing is asked once the page stops.
{
	// (Back 5 minutes after the page stopped: the rest without the grace is longer than the page could still be drawing.)
	const late = T('03:43:10')
	const run = (env, end, evictMs = 140_000) => lifecycle({ polls, visits: [first, { at: late, for: 54_000 }], start: first.at, end, evictMs, env })
	const without = await run(off, late + 54_000)
	const within = await run(on, late + 54_000)
	const [w, wo] = [within.visits[1], without.visits[1]]
	assert.ok(w.firstLive === 0 && w.firstMoving === 0, `with the grace, live at ${w.firstLive} s, moving at ${w.firstMoving} s`)
	assert.ok(w.at[15].moving >= 3 && wo.at[15].moving === 0 && !(wo.firstMoving <= 30), `moving at 15 s: ${w.at[15].moving} with the grace, ${wo.at[15].moving} without (first at ${wo.firstMoving} s)`)
	assert.equal(within.visits[1].falseLive, 0)
	assert.equal(within.counts.starts, 1, 'never put away while the grace polls')
	const away = (env, end) => lifecycle({ polls, visits: [first], start: first.at, end, env })
	const graceEnd = first.at + first.for + 5 * MIN
	const [a, b] = [await away(on, graceEnd + 2 * MIN), await away(on, graceEnd + 20 * MIN)]
	assert.equal(b.counts.feedAsks, a.counts.feedAsks, 'nothing asked after the grace')
	assert.equal(b.store.alarm, null, 'resting: no alarm left')
	assert.ok(a.counts.lolAsked > (await away(off, graceEnd + 2 * MIN)).counts.lolAsked, 'the grace asked')
	const [c, d] = [await away(off, first.at + first.for + 2 * MIN), await away(off, graceEnd + 20 * MIN)]
	assert.equal(d.counts.feedAsks, c.counts.feedAsks, 'IDLE_GRACE_MS 0: nothing asked once the page stops')
	assert.equal(d.store.kept.get('lol').grace ?? 0, 0)
}

// Its count: none once 100 grace asks are used today, none from adsb.lol's reserve; a count from yesterday is today's 0.
// An older stored count, without `grace`, is taken as it is.
{
	const withLol = (lol) => {
		const s = storage()
		s.kept.set('lol', lol)
		return s
	}
	/** adsb.lol asks from `lol` on, through a 2-minute visit and 6 minutes after, with the grace on and off. */
	const asks = async (lol) => {
		const n = async (env) => (await lifecycle({ polls, visits: [first], start: first.at, end: first.at + first.for + 6 * MIN, env, store: withLol({ ...lol }) })).counts.lolAsked - lol.n
		return { on: await n(on), off: await n(off) }
	}
	const old = await asks({ day: '2026-11-30', n: 0, last: 0, until: 0 })
	const spent = await asks({ day: '2026-11-30', n: 0, last: 0, until: 0, grace: 100 })
	const reserve = await asks({ day: '2026-11-30', n: 800, last: 0, until: 0 })
	const yesterday = await asks({ day: '2026-11-29', n: 990, last: 0, until: 0, grace: 100 })
	assert.ok(old.on > old.off, `an old count without grace: ${old.on} asks with the grace, ${old.off} without`)
	assert.equal(spent.on, spent.off, 'none once 100 grace asks are used today')
	assert.equal(reserve.on, reserve.off, 'none from the reserve')
	assert.ok(yesterday.on > yesterday.off, "yesterday's count is today's 0")
}

// Eight minutes away exceeds the grace but keeps the history panel. A restart during the wait
// must neither forget the wake nor prolong it. A genuinely quiet airport eventually says so.
{
	const at = first.at + first.for + 8 * MIN
	const v = answers({ at, for: 4 * MIN })
	const r = await lifecycle({ polls, visits: [first, v], start: first.at, end: at + v.for, env: on, empty: true, restarts: [at + 10_000] })
	assert.equal(r.counts.restarts, 1)
	assert.ok(v.seen.length > 2)
	for (const [, d] of v.seen) {
		assert.equal(d.watching, first.at)
		assert.equal(d.gatheringSince, at)
	}
	assert.deepEqual(r.visits[1].said.map(([, state]) => state), ['gathering', 'none'])
}

// A hidden tab back within the grace: drawn at once when shown again. Two pages waking it at the same moment start
// one chain of alarms: the feeds are asked as for one. Fifty viewers leaving together: the grace asks as for one.
{
	const v = answers({ at: first.at, for: 8 * MIN, hidden: [[first.at + 2 * MIN, back]] })
	await lifecycle({ polls, visits: [v], start: first.at, end: back + MIN, env: on })
	const [, d] = v.seen.find(([c]) => c >= back)
	const t = d.now / 1000 - (d.delay + 45)
	assert.ok(d.aircraft.some((ac) => ac.path && ac.path[0][0] <= t && ac.heard >= t * 1000 - 150_000), 'drawn at once after the hidden minutes')
	const one = await lifecycle({ polls, visits: [first], start: first.at, end: back, env: on })
	const two = await lifecycle({ polls, visits: [first, { ...first }], start: first.at, end: back, env: on })
	assert.equal(two.counts.feedAsks, one.counts.feedAsks, 'two pages at once: one chain')
	const many = await lifecycle({ polls, visits: Array.from({ length: 50 }, () => ({ ...first })), start: first.at, end: back, env: on })
	assert.equal(many.counts.feedAsks, one.counts.feedAsks, 'fifty viewers: the same asks')
}

// Stopped partway (a write that does not happen, then the object stopped whatever it was doing): one chain goes on, no
// more asks than an alarm retried, and the aircraft come back. Stored state that is broken or a day old: a first start.
{
	const store = storage()
	const clean = await lifecycle({ polls, visits: [{ at: first.at, for: 5 * MIN }], start: first.at, end: first.at + 5 * MIN, env: on })
	let failed = false
	const put = store.api.put
	store.api.put = async (k, v) => {
		if (!failed && Date.now() > first.at + 2 * MIN && typeof k === 'object') {
			failed = true
			throw new Error('stopped partway')
		}
		return put(k, v)
	}
	const r = await lifecycle({ polls, visits: [{ at: first.at, for: 5 * MIN }], start: first.at, end: first.at + 5 * MIN, restarts: [first.at + 2 * MIN + 500], env: on, store })
	assert.ok(failed && r.counts.restarts === 1)
	assert.ok(r.counts.feedAsks <= clean.counts.feedAsks + 1, `asks ${r.counts.feedAsks}, ${clean.counts.feedAsks} when nothing failed`)
	assert.ok(r.visits[0].at[180]?.live > 0, 'aircraft after the restart')
	// (801753, VTIRO, is in the fixture: its broken line is met when it is heard.)
	for (const state of [{ at: back - 20_000, tracks: [['801753', { at: back - 20_000, keep: { line: 'no', skips: 3 } }]], delay: { ms: 'x', gaps: [null, 'y'] } }, { at: back - 90_000, tracks: [['801753', null], ['80177e', { at: back - 90_000, keep: 'x' }]], delay: { ms: 50_000, gaps: [] } }, { at: back - 24 * 3600_000, parked: [], tracks: [], delay: { ms: 90_000, gaps: [] } }]) {
		const s = storage()
		s.kept.set('state', state)
		const v = answers({ at: back, for: 2 * MIN })
		const b = await lifecycle({ polls, visits: [v], start: back, end: back + 2 * MIN, env: on, store: s })
		const label = `from ${JSON.stringify(state).slice(0, 60)}…`
		assert.ok(b.visits[0].firstLive !== undefined && b.visits[0].staleHeld === 0, `${label}: live aircraft, none old`)
		assert.ok(v.seen.some(([, d]) => d.aircraft.some((ac) => ac.hex === '801753')), `${label}: VTIRO drawn`)
		for (const [, d] of v.seen.slice(1)) assert.ok(d.delay >= 45, `${label}: delay ${d.delay} s`)
	}
}


// The Worker prunes (World.updateNext): its last piece is nearly always a replan, which returned before pruning, so an
// aircraft quiet in the air was never faded or let go. On the 04:37 stretch, watched on for 4 minutes after the
// recording ends (the feed then answers with nothing: coverage interrupted), VTCIE was drawn hanging 9.8 km up, VTNHL
// 3 km up, 4 to 7 minutes after they were last heard. Nothing is drawn in the air more than a minute after it was heard.
{
	const a = T('04:37:10')
	const v = answers({ at: a, for: 9 * MIN })
	const r = await lifecycle({ polls, visits: [v], start: a, end: a + v.for, env: off })
	const bad = []
	for (const [c, d] of v.seen) {
		const t = d.now / 1000 - (d.delay + 45)
		for (const ac of d.aircraft) {
			if (!ac.path?.length || t < ac.path[0][0] || fadeAt(ac.skips, t) === 0) continue
			if (at(ac.path, t, 1).p[2] > 1 && t * 1000 - ac.heard > MIN) bad.push(`${ac.id} ${Math.round(t - ac.heard / 1000)} s at ${new Date(c).toISOString()}`)
		}
	}
	assert.deepEqual(bad, [], 'drawn in the air long after it was last heard')
	assert.equal(r.visits[0].falseLive, 0)
}

// A rest is not a gap in the feed (World.addFix, ingest): kept in memory through 5 minutes away, the reports heard after
// it are not counted as gaps of 5 minutes (VTIBW, 80192c, VTYBG about 300 s each, and 80192c, heard only in the second
// poll after the rest, 398 s), and the delay is found afresh as on a first start, not stepped from the old gaps.
{
	const { World } = await import('../src/world.mjs')
	const airport = JSON.parse(readFileSync(new URL('../tools/fixtures/airport.json', import.meta.url), 'utf8'))
	// Polls about every 45 s, as the Worker's pace asks adsb.lol.
	const paced = []
	for (const p of polls) if (!paced.length || p.now - paced.at(-1).now >= 45_000) paced.push(p)
	const hosted = () => Object.assign(new World(structuredClone(airport)), { hosted: true, lateMs: 45_000 })
	const leave = T('03:36:50')
	for (const away of [3, 5, 7]) {
		const back = leave + away * MIN
		const until = back + 2 * MIN
		const w = hosted()
		let delayBack
		// (After the return, every poll recorded: the stretch ends at 03:44:06.)
		for (const p of polls) {
			if (p.now > leave && p.now < back) continue
			if (p.now <= leave && !paced.includes(p)) continue
			if (p.now > until) break
			w.ingest(p.reports, p.now)
			delayBack ??= p.now >= back ? w.delayMs : undefined
		}
		const fresh = hosted()
		const first = paced.find((p) => p.now >= back)
		fresh.ingest(first.reports, first.now)
		assert.ok(Math.max(...w.gaps) < away * MIN - 30_000, `${away} min away: a gap of ${Math.round(Math.max(...w.gaps) / 1000)} s counted`)
		assert.equal(delayBack, fresh.delayMs, `${away} min away: delay on return ${delayBack / 1000} s, a first start ${fresh.delayMs / 1000} s`)
	}
}

// A rest adsb.lol asked for (a 429 over its allowance, as on 15 Dec 2026, when it lasted to the end of the UTC day) is
// kept with its reason: an object started afresh during it does not ask, and says it rests and until when (IST), where
// before it said nothing and looked as if it had simply not been asked yet. And the day's allowance is the setting's
// (ADSB_LOL_PER_DAY) when there is one, the pace with it.
{
	const store = storage()
	store.kept.set('lol', { day: '2026-11-30', n: 501, last: T('03:30:00'), until: T('23:59:59'), why: 'api.adsb.lol answered 429' })
	const v = answers({ at: first.at, for: 2 * MIN })
	await lifecycle({ polls, visits: [v], start: v.at, end: v.at + v.for, store, env: off })
	const f = v.seen.at(-1)[1].feeds.adsbLol
	assert.equal(f.ok, false, 'a resting source is not ok')
	assert.equal(f.why, 'resting until 05:29 IST')
	assert.match(f.error, /answered 429; resting until 05:29 IST/)
	assert.equal(store.kept.get('lol').n, 501, 'not asked while it rests')
	const less = answers({ at: first.at, for: 4 * MIN })
	const full = answers({ at: first.at, for: 4 * MIN })
	await lifecycle({ polls, visits: [less], start: less.at, end: less.at + less.for, env: { ...off, ADSB_LOL_PER_DAY: '480' } })
	await lifecycle({ polls, visits: [full], start: full.at, end: full.at + full.for, env: off })
	const [a, b] = [less, full].map((x) => x.seen.at(-1)[1].feeds.adsbLol)
	assert.equal(a.of, 480)
	assert.equal(b.of, 1000)
	assert.ok(a.ok && a.gap > b.gap, `a smaller allowance is asked less often: every ${a.gap} ms against ${b.gap} ms`)
}

console.log('lifecycle: ok')
