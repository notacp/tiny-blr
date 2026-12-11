// The words of the panel and the flight card (public/shared/cards.js, docs/CARDS.md §6): for every phase and every
// kind of missing data, a card's face never says "heard", "watching", "plan", "seen)", a bare ICAO type code, a
// callsign beside the flight number, "0 kt", an empty step or a quota figure. Those belong under Details and About
// the data, and nothing there is lost. Run with `npm test`.
import assert from 'node:assert/strict'
import { flightCard, faceLines, PHASE_SENTENCES, TYPE_NAMES, welcome, liveLine, weatherLine, troubleLine, withHyphen, passengerNumber } from '../public/shared/cards.js'

const NOW = Date.UTC(2026, 11, 11, 8, 30) // 14:00 IST
const MIN = 60_000
const PHASES = Object.keys(PHASE_SENTENCES)
const FLYING = new Set(['approach', 'final', 'climb', 'overflight', 'in the air'])
const ROLE = { approach: 'arr', final: 'arr', landing: 'arr', 'taxi-in': 'arr', parked: 'arr', pushback: 'dep', 'taxi-out': 'dep', holding: 'dep', 'lined up': 'dep', 'take-off': 'dep', climb: 'dep', overflight: 'over', 'on the ground': 'dep', 'in the air': 'over' }
const BLR = { code: 'BLR', city: 'Bangalore' }

/** An aircraft as the server sends it, in `phase`, with all that can be known. */
const full = (phase) => ({
	id: 'VTIFR', hex: '800abc', callsign: 'IGO6035', reg: 'VTIFR', type: 'A20N', cat: 'A3', role: ROLE[phase],
	gs: FLYING.has(phase) ? 87.5 : ['pushback', 'parked', 'holding', 'lined up'].includes(phase) ? 0 : 8, heard: NOW - 4000, src: 'adsbLol',
	stand: '12', standGuessed: phase === 'taxi-in', rw: '09L', via: ['A', 'B2'],
	route: ROLE[phase] === 'arr' ? { flight: '6E6035', airline: 'IndiGo Airlines', from: { code: 'DEL', city: 'Delhi' }, to: BLR, src: 'vrs' } : { flight: '6E6035', airline: 'IndiGo Airlines', from: BLR, to: { code: 'IXD', city: 'Prayagraj' }, src: 'vrs' },
	aircraft: { reg: 'VTIFR', type: 'A20N', model: 'Airbus A320-251N', operator: 'IndiGo Airlines', airline: 'IGO', built: 2023 },
	seen: { first: { t: NOW - 20 * MIN, where: 'stand 12' }, aobt: NOW - 15 * MIN, atot: phase === 'climb' ? NOW - 2 * MIN : undefined, lan: ROLE[phase] === 'arr' && !['approach', 'final'].includes(phase) ? NOW - 6 * MIN : undefined, onb: phase === 'parked' ? NOW - 2 * MIN : undefined },
})
/** Ways the data can fall short, each a change to the full aircraft (or to what the page draws). */
const LACKS = {
	nothing: (ac) => ac,
	'no route': (ac) => ({ ...ac, route: undefined }),
	'no route, no identity': (ac) => ({ ...ac, route: undefined, aircraft: undefined }),
	'a callsign that is not a flight number': (ac) => ({ ...ac, callsign: 'IGO749P', route: { ...ac.route, flight: '6E749P' } }),
	'no callsign': (ac) => ({ ...ac, callsign: undefined, route: undefined }),
	'a private jet': (ac) => ({ ...ac, callsign: 'DWC053', reg: 'T7VIR', type: 'G280', cat: 'A2', route: undefined, aircraft: undefined, stand: undefined, rw: undefined }),
	'a type with no name': (ac) => ({ ...ac, type: 'ZZ99', aircraft: undefined }),
	'only a transponder': (ac) => ({ ...ac, callsign: undefined, reg: undefined, type: undefined, cat: undefined, route: undefined, aircraft: undefined, stand: undefined, rw: undefined, via: undefined, id: ac.hex }),
	'not heard for two minutes, nothing seen': (ac) => ({ ...ac, heard: NOW - 2 * MIN, gs: 0, seen: { first: { t: NOW - 3 * MIN, where: 'in the climb' } } }),
	'first heard on a taxiway': (ac) => ({ ...ac, seen: { first: { t: NOW - 4 * MIN, where: 'taxiway A' } } }),
	'no runway, no stand': (ac) => ({ ...ac, rw: undefined, stand: undefined, via: undefined }),
	'placed from the airport feed alone': (ac) => ({ ...ac, heard: undefined, src: 'airport milestones', flight: { kind: ac.role === 'arr' ? 'arr' : 'dep', flight: '6E 6035', airline: 'IndiGo', city: 'Delhi', sched: NOW - 10 * MIN, est: NOW, status: 'Departed', gate: '14', ms: { aobt: NOW - 12 * MIN, tfo: NOW - 90 * MIN, lan: undefined } } }),
}
/** Where it is drawn in `phase`: height above the field (m) and speed drawn (m/s). */
const drawn = (phase, ac, z) => ({ id: ac.id, ac, phase, z: z ?? (FLYING.has(phase) ? (phase === 'overflight' ? 11_000 : phase === 'final' ? 150 : 900) : 0), speed: ['taxi-in', 'taxi-out', 'landing', 'take-off'].includes(phase) ? 8 : 0, x: 0, y: 0 })
const context = (more) => ({ now: NOW, heardNow: NOW, year: 2026, hosted: false, km: 12, place: 2, feed: 'adsb.lol', ...more })

const typeCodes = new Set([...Object.keys(TYPE_NAMES), 'ZZ99', 'G280'])
/** What the face may never say (docs/CARDS.md §6). */
function checkFace(c, ac, what) {
	const lines = faceLines(c)
	const text = lines.join('\n')
	const say = (ok, why) => assert.ok(ok, `${what}: ${why}\n${text}`)
	say(lines.length >= 2, 'a face of at least who and what')
	say(!/heard|watching|plan|seen\)/i.test(text), 'a word about our data')
	// A type's full name may hold its code (Airbus A320); the code alone may not stand.
	const bare = Object.values(TYPE_NAMES).reduce((t, n) => t.split(n).join(''), text)
	for (const code of typeCodes) say(!new RegExp(`\\b${code}\\b`).test(bare), `the bare type code ${code}`)
	if (ac.callsign && (passengerNumber(ac) || ac.reg)) say(!text.includes(ac.callsign), `the callsign ${ac.callsign}`)
	say(!/(^|[^\d,])0 (kt|km\/h|m\b)|\bkt\b|\bft\b/m.test(text), 'a zero speed or height, or knots or feet')
	say(!/undefined|null|NaN| {2}|· ·|^ ·|· $|, \.|\(\)/m.test(text) && lines.every((l) => l.trim()), 'an empty piece')
	say(!/\d+\s*\/\s*\d+|allowance|quota|today/i.test(text), 'a quota figure')
	if (c.journey) for (const step of c.journey.split(' · ')) say(/^[A-Z][a-z ]+[a-z] \d\d:\d\d$|^Left [A-Z][\w ]+ \d\d:\d\d$/.test(step), `a step without a time: "${step}"`)
	if (c.numbers) say(c.numbers.split(' · ').length <= 2, 'more than two numbers')
	// What is not on the face is under Details: nothing true is lost.
	const details = new Map(c.details)
	if (ac.callsign) say(details.get('Callsign') === ac.callsign, 'the callsign under Details')
	if (ac.type) say(details.get('Type code') === ac.type, 'the type code under Details')
	if (ac.hex) say(details.get('Transponder') === ac.hex, 'the transponder under Details')
	if (ac.stand && !c.parkedEntry) say(details.get('Stand')?.startsWith(ac.stand), 'the stand under Details')
	if (ac.standGuessed && ac.stand) say(details.get('Stand').endsWith('(our guess)'), 'a guessed stand said to be one')
	say(c.data.length > 10, 'the data sentence under Details')
}

let n = 0
for (const phase of PHASES) {
	for (const [lack, change] of Object.entries(LACKS)) {
		const ac = change(full(phase))
		for (const hosted of [false, true]) {
			const c = flightCard(drawn(phase, ac), context({ hosted, watching: lack === 'first heard on a taxiway' ? NOW - 5 * MIN : undefined }))
			checkFace(c, ac, `${phase}, ${lack}${hosted ? ', hosted' : ''}`)
			n++
		}
	}
}
// A parked aircraft no longer sent as a mover (the server's parked list), with and without what was known of it.
for (const remembered of [undefined, { route: { flight: '6E508', from: { code: 'DEL', city: 'Delhi' }, to: BLR }, aircraft: { model: 'Airbus A320-251N', built: 2019 } }]) {
	for (const assumed of [false, true]) {
		const p = { reg: 'VTIFR', hex: '800abc', callsign: 'IGO508', type: 'A20N', cat: 'A3', role: 'arr', obs: { lan: NOW - 30 * MIN, onb: NOW - 22 * MIN }, stand: '12', since: NOW - 22 * MIN, assumed, x: 0, y: 0 }
		const it = { id: 'VTIFR', parked: p, ac: { ...p, id: 'VTIFR', standGuessed: assumed, role: 'parked' }, phase: 'parked', z: 0, speed: 0 }
		const c = flightCard(it, context({ known: remembered }))
		checkFace({ ...c, parkedEntry: true }, it.ac, `parked${remembered ? ', remembered' : ''}${assumed ? ', assumed' : ''}`)
		assert.equal(c.numbers, undefined, 'a parked aircraft has no numbers')
		assert.equal(c.doing, assumed ? 'Parked at stand 12.' : 'Parked at stand 12 since 13:38.')
		if (remembered) assert.equal(c.arrived, 'Arrived from Delhi as 6E 508.')
		n++
	}
}

// The brief's own examples.
const climbing = flightCard(drawn('climb', full('climb')), context())
assert.deepEqual(faceLines(climbing), ['IndiGo 6E 6035', 'Bengaluru → Prayagraj', 'Climbing away after take-off from 09L.', 'Airbus A320neo · VT-IFR · 3 years old', '315 km/h · 900 m up', 'Left the stand 13:45 · Took off 13:58'])
assert.equal(climbing.stripe, '#1b2a8a')
const holding = flightCard(drawn('holding', full('holding')), context())
assert.equal(holding.doing, 'Waiting to take off, second in line for 09L.')
assert.equal(flightCard(drawn('holding', full('holding')), context({ place: undefined })).doing, 'Waiting to enter 09L.')
assert.equal(flightCard(drawn('approach', full('approach')), context()).doing, 'On approach to runway 09L, about 12 km out.')
const jet = flightCard(drawn('holding', LACKS['a private jet'](full('holding'))), context({ place: undefined }))
assert.deepEqual(faceLines(jet).slice(0, 2), ['T7-VIR', 'Private jet'])
assert.equal(flightCard(drawn('taxi-out', LACKS['no route'](full('taxi-out'))), context()).route, 'Destination not known')
assert.equal(flightCard(drawn('final', LACKS['no route'](full('final'))), context()).route, 'Origin not known')
const missed = flightCard(drawn('climb', { ...LACKS['not heard for two minutes, nothing seen'](full('climb')), gs: 87.5 }), context())
assert.match(missed.data, /^Last position 2 min ago, from adsb\.lol\. .*First seen at 13:57, already in the climb, so we did not see it leave its stand or take off/)
assert.equal(missed.numbers, '315 km/h · 900 m up', 'in the air, the speed last reported, not 0')
// Just off the ground and not heard since it taxied: the speed drawn, never the taxiing speed, and never "0 m up".
const lifting = flightCard({ ...drawn('climb', { ...full('climb'), heard: NOW - 3 * MIN, gs: 8 }, 4), speed: 80 }, context())
// Not heard for a while in the air while the drawing hurries to catch up: the speed last reported, not the drawing's.
assert.equal(flightCard({ ...drawn('overflight', { ...full('overflight'), heard: NOW - 30_000, gs: 230 }), speed: 540 }, context()).numbers, '830 km/h')
assert.equal(lifting.numbers, '290 km/h · 10 m up')
assert.equal(withHyphen('VTIFR'), 'VT-IFR')
assert.equal(withHyphen('GEUUA'), 'G-EUUA')
assert.equal(withHyphen('N123AB'), 'N123AB')

// The panel's face.
assert.equal(welcome(92), 'A small live model of Bengaluru airport. The aircraft are real, shown about two minutes after they happen. Click one to follow it.')
assert.match(welcome(12), /shown a few seconds after/)
assert.match(welcome(60), /shown about a minute after/)
assert.equal(liveLine({ arr: '09L', dep: '09L', moving: 9, parked: 12 }), 'Landing and taking off on 09L · 9 aircraft moving, 12 parked.')
assert.equal(liveLine({ dir: '09', moving: 4, parked: 0 }), 'Likely landing and taking off towards the east · 4 aircraft moving.')
assert.equal(weatherLine({ raw: 'VOBL 110830Z 09006KT 9999 FEW020 27/16 Q1015', temp: 27, wind: { dir: 90, kt: 6 }, cloud: [] }), '27°, clear, light wind from the east.')
assert.equal(weatherLine({}), undefined)
assert.equal(troubleLine({ adsbLol: { ok: false, spent: true, error: 'today’s allowance is used; back at 05:30 IST' } }), 'Positions are paused until 05:30.')
assert.equal(troubleLine({ adsbLol: { ok: true, asked: 24, of: 1000 } }), undefined)
for (const line of [welcome(92), liveLine({ arr: '09L', moving: 3, parked: 2 }), troubleLine({ adsbLol: { ok: false, spent: true, error: 'back at 05:30 IST' } })]) assert.ok(!/heard|watching|plan|\d+\/\d+/.test(line), line)

console.log(`cards: ${n} faces checked ok`)
