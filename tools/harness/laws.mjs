// How often the page breaks each law (docs/LAWS.md §2, public/shared/laws.js), over recordings, as `npm start` runs the
// model and as the hosted page does, with the ground reports as recorded and thinned to one every 30 s and 90 s. Steps
// the page on a clock of its own as tools/harness/overlaps.mjs does (probe.mjs), reads what it draws each step
// (window.tiny.items: every aircraft as drawn, parked ones too; the probe's frame for the vehicles), and prints the
// table: for each law, the aircraft-seconds it is broken (and by how many aircraft), in each mode, summed over the
// recordings, then each recording's. Then a picture of the worst breach of each law, outlined in red.
// usage: node tools/harness/laws.mjs [--polls file.ndjson ...] [--modes 0,3] [--step s] [--port n] [--json out.json]
//        [--shots dir] [--no-shots] [--pause s]
// --pause s: a gap between polls longer than this is the recording paused (default 20 s, as tools/replay.mjs has it;
// a hosted recording, polled every 15 to 30 s, needs about 60).
//        node tools/harness/laws.mjs --tables a.json b.json ...   (the table again from runs saved with --json, joined)
// By default every recording in tools/fixtures and all six modes; a frame every 0.5 s, each counting that long.
// Law 9 counts the breaches of laws 1 to 4 and 8 made where the aircraft was not heard: no report of its address
// within HEARD_S of the moment drawn, or drawn more than HEARD_M from that report (a parked aircraft is heard unless it
// was left on a stand by guesswork). What a report itself puts wrong is not law 9's: it is a bad position (§3).
// Needs Playwright (a devDependency; npx playwright install chromium).
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { root, stretches, serve, launch, run, frameOn, outline, thin, things, nearPairs, rowOf, VEHICLES, AFTER_MS } from './probe.mjs'
import { field, breaches, pairs, cornersOf, wheels } from '../../public/shared/laws.js'
import { footprint } from '../../public/shared/footprint.js'

const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const many = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const fixtures = path.join(root, 'tools/fixtures')
const files = (many('polls').length ? many('polls') : readdirSync(fixtures).filter((f) => f.endsWith('.ndjson')).sort().map((f) => path.join(fixtures, f))).map((f) => path.resolve(f))
const STEP_MS = Math.round(+opt('step', 0.5) * 1000)
const DT = STEP_MS / 1000
const port = opt('port', '8896')
const shotDir = path.resolve(opt('shots', path.join(root, 'out/laws')))
/**
 * Within this long (s) of a report of its address, and this near it (m), an aircraft is drawn where it was heard (law 9):
 * near the report's place carried on at the speed and track heard for the time between, as a report says where it was
 * at one moment, and a moment later it has moved on.
 */
const HEARD_S = 2
const HEARD_M = 30
/** Hosted, the page draws up to about 195 s behind (the delay, at most 150 s, and 45 s more): each stretch runs on so long. */
const HOSTED_AFTER_MS = 200_000
const PAUSE = opt('pause') ? +opt('pause') * 1000 : undefined

const MODES = [
	{ name: 'npm start', env: {} },
	{ name: 'npm start, ground every 30 s', env: { THIN_GROUND: '30' } },
	{ name: 'npm start, ground every 90 s', env: { THIN_GROUND: '90' } },
	{ name: 'hosted', env: { HOSTED: '1' } },
	{ name: 'hosted, ground every 30 s', env: { HOSTED: '1', THIN_GROUND: '30' } },
	{ name: 'hosted, ground every 90 s', env: { HOSTED: '1', THIN_GROUND: '90' } },
]
const modes = opt('modes') ? opt('modes').split(',').map((i) => MODES[+i]) : MODES
/** The rows of the table: each law's measure (docs/LAWS.md §2), as `key: label`, in order (ROW_KEYS). */
const ROWS = {
	1: 'law 1, off pavement',
	2: 'law 2, in a building',
	3: 'law 3, over the speed for its phase',
	4: 'law 4, phase and place disagreeing',
	'5 dup': 'law 5, one address drawn twice',
	'5 runway': 'law 5, pairs within 150 m on a runway at speed',
	'6 backwards': 'law 6, rolling backwards',
	'6 pivot': 'law 6, pivots on the spot',
	'6 overlap': 'law 6, aircraft overlapping',
	'7 vehicles': 'law 7, vehicle under or through an aircraft or vehicle',
	'7 building': 'law 7, vehicle in a building',
	8: 'law 8, in the air beyond an airliner',
	9: 'law 9, a breach where it was not heard',
}
const ROW_KEYS = ['1', '2', '3', '4', '5 dup', '5 runway', '6 backwards', '6 pivot', '6 overlap', '7 vehicles', '7 building', '8', '9']

/** What is read of the page each step: every aircraft as drawn, and the probe's frame (for the vehicles). */
function grab() {
	const items = (window.tiny.faded ?? []).map((it) => ({ id: it.id, hex: it.ac?.hex, fade: 0 }))
	items.push(...window.tiny.items.map((it) => ({ id: it.id, hex: it.ac?.hex ?? it.parked?.hex, x: it.x, y: it.y, z: it.z, hdg: it.hdg, phase: it.phase, type: it.ac?.type, cat: it.ac?.cat, tau: it.tau, parked: !!it.parked, assumed: !!it.parked?.assumed, fade: it.fade ?? 1, shown: it.shown ?? 1 })))
	return { items, frame: (window.tiny.models.probe.frame || []).filter((q) => q.cls !== 'aircraft') }
}

if (args.includes('--tables')) {
	const saved = args.slice(args.indexOf('--tables') + 1).map((j) => JSON.parse(readFileSync(j, 'utf8')))
	// (A recording run in the same mode in two files counts once: the later.)
	const list = [...new Map(saved.flatMap((j) => j.runs).map((t) => [`${t.file}|${t.mode}`, t])).values()]
	const names = [...new Set(list.map((t) => t.mode))]
	printTables(list, MODES.filter((m) => names.includes(m.name)), [...new Set(list.map((t) => t.file))], saved[0].step)
	// The worst of each row over every saved run: the longest.
	const joined = {}
	for (const j of saved) for (const [key, w] of Object.entries(j.worst)) if (!joined[key] || w.s > joined[key].s) joined[key] = w
	console.log('\nWorst of each law (the aircraft or pair breaking it longest, at its middle moment):')
	for (const key of ROW_KEYS) if (joined[key]) console.log(`${ROWS[key]}: ${joined[key].who}, ${joined[key].s.toFixed(1)} s in ${joined[key].file} (${joined[key].mode}); ${joined[key].moment.why}`)
	process.exit(0)
}
let f // field() of the airport the harness serves (with the X-Plane layout when there), once it is up
const browser = await launch()
/** Every run's tally: { file, mode, seconds drawn, rows: key -> { s, who: Set } }. */
const runs = []
/** The worst of each row over all runs: the aircraft (or pair) breaking it longest; its middle moment. */
const worst = {}
const t0 = Date.now()
let server
process.on('exit', () => server?.kill())

for (const file of files) {
	const polls = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
	for (const mode of modes) {
		// Where each address was heard, as the model is given it (thinned alike), for law 9: hex -> [[t s, x, y]].
		const heard = new Map()
		for (const p of thin(structuredClone(polls), { ground: +(mode.env.THIN_GROUND ?? 0) * 1000 }))
			for (const r of p.reports) (heard.get(r.hex) ?? heard.set(r.hex, []).get(r.hex)).push([r.t / 1000, r.x, r.y, r.gs ?? 0, r.trk])
		for (const list of heard.values()) list.sort((a, b) => a[0] - b[0])
		const wasHeard = (it) => {
			if (it.parked) return !it.assumed
			const list = heard.get(it.hex)
			if (!list || it.tau === undefined) return false
			return list.some(([t, x, y, gs, trk]) => {
				const dt = it.tau - t
				if (Math.abs(dt) > HEARD_S) return false
				const u = trk === undefined ? [0, 0] : [Math.sin((trk * Math.PI) / 180), Math.cos((trk * Math.PI) / 180)]
				return Math.hypot(x + u[0] * gs * dt - it.x, y + u[1] * gs * dt - it.y) <= HEARD_M
			})
		}
		server = await serve(file, port, mode.env)
		if (!f) f = field(await (await fetch(`http://localhost:${port}/api/airport`)).json())
		const tally = { file: path.basename(file, '.ndjson'), mode: mode.name, seconds: 0, aircraftSeconds: 0, fadedSeconds: 0, hiddenSeconds: 0, distinct: new Set(), rows: Object.fromEntries(Object.keys(ROWS).map((k) => [k, { s: 0, who: new Set() }])) }
		const longest = new Map() // row|who -> { s, moments: [{ seg, k, why, at }] }
		const count = (row, who, seg, k, why, at) => {
			tally.rows[row].s += DT
			tally.rows[row].who.add(who)
			const key = `${row}|${who}`
			const l = longest.get(key) ?? longest.set(key, { row, who, s: 0, moments: [] }).get(key)
			l.s += DT
			l.moments.push({ seg, k, why, at })
		}
		const segs = stretches(polls, mode.env.HOSTED ? HOSTED_AFTER_MS : AFTER_MS, PAUSE)
		for (const [si, seg] of segs.entries()) {
			let was = new Map()
			let k = 0
			await run(browser, port, seg, STEP_MS, ({ items, frame }, t) => {
				k++
				tally.seconds += DT
				tally.aircraftSeconds += DT * items.length
				// Visibility: every aircraft drawn, and the seconds an aircraft is faded out (§3's skip). A faded-out one is
				// not drawn, so it breaks no law; that it is not drawn is counted here, so no law improves by hiding one.
				for (const it of items) {
					tally.distinct.add(it.id)
					if (it.fade < 1) tally.fadedSeconds += DT * (1 - it.fade)
					// (Hidden by the page's own checks, §4.3, while it breaks law 1 or 2: still checked here, as if shown.)
					if (it.fade > 0 && it.shown < 1) tally.hiddenSeconds += DT * (1 - it.shown)
				}
				items = items.filter((it) => it.fade > 0)
				const now = new Map(items.map((it) => [it.id, it]))
				const speed = (id) => {
					const a = now.get(id)
					const b = was.get(id)
					return a && b ? Math.hypot(a.x - b.x, a.y - b.y) / DT : 0
				}
				for (const it of items) {
					const at = [it.x, it.y]
					const found = breaches(it, was.get(it.id), DT, f)
					const rows = new Set()
					for (const b of found) {
						const row = b.law === 6 ? `6 ${b.kind}` : String(b.law)
						if (rows.has(row)) continue
						rows.add(row)
						count(row, it.id, si, k, b.why, at)
					}
					const unheard = found.find((b) => [1, 2, 3, 4, 8].includes(b.law))
					if (unheard && !wasHeard(it)) count('9', it.id, si, k, `${unheard.why}, not heard there`, at)
				}
				const pr = pairs(items, f, speed)
				for (const h of pr.duplicates) count('5 dup', h, si, k, `address ${h} drawn ${items.filter((it) => it.hex === h).map((it) => it.id).join(' and ')}`, ((q) => [q.x, q.y])(items.find((it) => it.hex === h)))
				for (const [a, b] of pr.runway) count('5 runway', `${a} + ${b}`, si, k, `${a} and ${b} within 150 m on a runway, at ${Math.round(speed(a) * 3.6)} and ${Math.round(speed(b) * 3.6)} km/h`, [now.get(a).x, now.get(a).y])
				for (const [a, b] of pr.overlapping) count('6 overlap', `${a} + ${b}`, si, k, `${a} and ${b} overlapping`, [now.get(a).x, now.get(a).y])
				// Law 7: the vehicles, as overlaps.mjs counts them (rows a to e, aircraft from the items), and in buildings.
				const list = things([...frame, ...items.map((it) => ({ cls: 'aircraft', ...it }))])
				const seen = new Set()
				for (const [i, j] of nearPairs(list)) {
					const r = rowOf(list[i], list[j])
					if (!r) continue
					const [p, q] = [list[i], list[j]]
					if (!p.rects.some((a) => q.rects.some((b) => overlapDepth(a, b) > 0))) continue
					const who = [p.id, q.id].sort().join(' + ')
					if (seen.has(who)) continue
					seen.add(who)
					count('7 vehicles', who, si, k, `${r.row}: ${r.sub}`, p.cls === 'aircraft' ? [p.x, p.y] : p.o)
				}
				for (const v of list) {
					if (!VEHICLES.has(v.cls)) continue
					const hit = f.building(v.rects.map(cornersOf), v.z1)
					if (hit) count('7 building', v.id, si, k, `${v.cls} ${v.kind} in ${hit.name ?? 'a building'}`, v.o)
				}
				was = now
			}, { grab })
			console.error(`${tally.file}, ${mode.name}: stretch ${si + 1}/${segs.length} done, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
		}
		server.kill()
		server = undefined
		runs.push(tally)
		for (const l of longest.values()) if (!worst[l.row] || l.s > worst[l.row].s) worst[l.row] = { ...l, file, mode, moment: l.moments[l.moments.length >> 1] }
	}
}
await browser.close()

/** How deep two rectangles overlap (m; 0 or less when apart). */
function overlapDepth(a, b) {
	const dot = (u, v) => u[0] * v[0] + u[1] * v[1]
	const reach = (q, ax) => Math.abs(q.a * dot(q.f, ax)) + Math.abs(q.b * dot(q.r, ax))
	return Math.min(...[a.f, a.r, b.f, b.r].map((ax) => reach(a, ax) + reach(b, ax) - Math.abs(dot([b.o[0] - a.o[0], b.o[1] - a.o[1]], ax))))
}

// The table: rows the laws, columns the modes, summed over the recordings; then each recording's. Each run's row is
// { s, who: Set } here, { s, n } when read back from --json: counted aircraft are summed over recordings.
function printTables(list, cols, names, step) {
	const sum = (sub, mode, key) => {
		let s = 0
		let n = 0
		for (const t of sub.filter((t) => t.mode === mode)) {
			s += t.rows[key].s
			n += t.rows[key].n ?? t.rows[key].who.size
		}
		return s ? `${s.toFixed(1)} s (${n})` : '0'
	}
	const table = (sub, title) => {
		console.log(`\n${title}\n`)
		console.log(`| law | ${cols.map((m) => m.name).join(' | ')} |`)
		console.log(`|---|${cols.map(() => '---').join('|')}|`)
		const drawn = (mode) => sub.filter((t) => t.mode === mode).reduce((a, t) => a + t.aircraftSeconds, 0)
		console.log(`| aircraft-seconds drawn | ${cols.map((m) => drawn(m.name).toFixed(0)).join(' | ')} |`)
		const total = (mode, k) => sub.filter((t) => t.mode === mode).reduce((a, t) => a + (t[k]?.size ?? t[k] ?? 0), 0)
		console.log(`| aircraft drawn (distinct, summed over recordings) | ${cols.map((m) => total(m.name, 'distinct')).join(' | ')} |`)
		console.log(`| aircraft-seconds faded out (§3's skip) | ${cols.map((m) => total(m.name, 'fadedSeconds').toFixed(1)).join(' | ')} |`)
		console.log(`| aircraft-seconds hidden by the page's checks (§4.3) | ${cols.map((m) => total(m.name, 'hiddenSeconds').toFixed(1)).join(' | ')} |`)
		for (const key of ROW_KEYS) console.log(`| ${ROWS[key]} | ${cols.map((m) => sum(sub, m.name, key)).join(' | ')} |`)
	}
	console.log(`\nSeconds each law is broken, summed over the aircraft (and how many aircraft or pairs), a frame every ${step} ms.`)
	table(list, `All recordings (${names.join(', ')})`)
	for (const name of names) table(list.filter((t) => t.file === name), name)
}
printTables(runs, modes, files.map((f) => path.basename(f, '.ndjson')), STEP_MS)
console.log('\nWorst of each law (the aircraft or pair breaking it longest, at its middle moment):')
for (const key of ROW_KEYS) {
	const w = worst[key]
	if (!w) continue
	console.log(`${ROWS[key]}: ${w.who}, ${w.s.toFixed(1)} s in ${path.basename(w.file, '.ndjson')} (${w.mode.name}); ${w.moment.why}, stretch ${w.moment.seg + 1} step ${w.moment.k}, at ${w.moment.at.map(Math.round).join(',')}`)
}
if (opt('json')) writeFileSync(opt('json'), JSON.stringify({ step: STEP_MS, rows: ROWS, runs: runs.map((t) => ({ ...t, distinct: t.distinct.size, rows: Object.fromEntries(Object.entries(t.rows).map(([k, r]) => [k, { s: r.s, n: r.who.size }])) })), worst: Object.fromEntries(Object.entries(worst).map(([k, w]) => [k, { who: w.who, s: w.s, file: path.basename(w.file), mode: w.mode.name, moment: w.moment }])) }, null, 1))

// A picture of each worst breach: its stretch run again from the start on a fresh server in its mode (all is stepped
// alike, so it comes out the same), the view close up on it, the aircraft outlined in red (footprint and wheels).
if (!args.includes('--no-shots')) {
	mkdirSync(shotDir, { recursive: true })
	const again = await launch()
	for (const key of ROW_KEYS) {
		const w = worst[key]
		if (!w) continue
		server = await serve(w.file, port, w.mode.env)
		const polls = readFileSync(w.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
		const seg = stretches(polls, w.mode.env.HOSTED ? HOSTED_AFTER_MS : AFTER_MS, PAUSE)[w.moment.seg]
		const page = await run(again, port, seg, STEP_MS, () => {}, { steps: w.moment.k })
		const items = await page.evaluate(`(${grab})()`)
		await frameOn(page, w.moment.at, key.startsWith('7') ? 8 : 4)
		const ids = w.who.split(' + ')
		// The aircraft named (by id, or by address for law 5's duplicates) and the vehicles named, outlined.
		const polys = things(items.frame).filter((v) => ids.includes(v.id)).flatMap((v) => v.rects.map(cornersOf))
		polys.push(...items.items.filter((it) => ids.includes(it.id) || ids.includes(it.hex)).flatMap((it) => [...footprint([it.x, it.y], it.hdg, it.type, it.cat).map(cornersOf), ...wheels(it).map(([x, y]) => [[x - 1, y - 1], [x + 1, y - 1], [x + 1, y + 1], [x - 1, y + 1]])]))
		if (!polys.length) polys.push([[w.moment.at[0] - 5, w.moment.at[1] - 5], [w.moment.at[0] + 5, w.moment.at[1] - 5], [w.moment.at[0] + 5, w.moment.at[1] + 5], [w.moment.at[0] - 5, w.moment.at[1] + 5]])
		await outline(page, polys, ['#e5212b'])
		await page.waitForTimeout(300)
		const shot = path.join(shotDir, `law-${key.replace(' ', '-')}.png`)
		await page.screenshot({ path: shot })
		console.log(`${ROWS[key]}: ${shot}`)
		await page.close()
		server.kill()
		server = undefined
	}
	await again.close()
}
