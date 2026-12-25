// How long drawn things overlap on the ground (tools/harness/overlaps.mjs), on the standard recording
// (tools/fixtures/positions.ndjson) and the 4 Dec stretch (tools/fixtures/igo384l.ndjson), row by row. Before
// 10 Dec 2026 a car drove 959 s of 959 through another (traffic.js kept no spacing in a lane), the baggage train
// stood under its own aircraft's wing for 470 s, an ATR on final was drawn over the highway at ground level, an apron
// bus drove into a holding 737, and VT-IIW, still taxiing to a stand with a bridge, was sent stairs and a bus that
// drove through the bridge. Runs the page in headless Chrome (Playwright's): about 7 minutes; skipped, saying so,
// where Playwright's browser is not installed. The X-Plane layout (data/xplane-vobl.json, docs/DATA.md) is laid over
// the map as the harness has it when it is there. Run with `npm run test:slow`.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let browser
try {
	browser = (await import('playwright')).chromium.executablePath()
} catch {}
if (!browser || !existsSync(browser)) {
	console.log('ok (skipped: no Playwright browser; npm i -D playwright && npx playwright install chromium)')
	process.exit(0)
}

/**
 * The most each row may come to (seconds with any overlap, measured on 11 Dec 2026), and which parts of it may be
 * above 0 (every other part must be 0); a little room over what was measured, as turnaround vehicles that wait carry
 * state from frame to frame. Every row was to be brought to 0; what is left, all on the standard recording:
 * - c (12.75 s measured on 11 Dec; 10.25 s on 14 Dec, 4.0 s once a turnaround vehicle waits behind a later one of its
 *   own going its way, and only one sets out from a waiting place in a frame): VT-IFZ's belt loader, fuel dispenser and
 *   catering truck meet as they leave together ahead of its pushback (3.25 s), and airside tractor 936 meets VT-IZD's
 *   baggage train (0.75 s). Before: VT-YBM's ground power unit and bus came round its nose into its baggage train, which
 *   stood in the lane to let them by (6 s). Sending all of one turnaround by one road ended an earlier case but left
 *   vehicles of two neighbouring turnarounds waiting on each other for minutes.
 * - d (1.75 s): VT-IIW, drawn parked on stand 14 and then pushed back within a minute, leaves its ground power unit
 *   to back out through the wheels of bridge 24, which had meanwhile swung across stand 14 for its own aircraft.
 * - e (1.5 s): in the same hurry VT-IIW's wing comes back over its catering truck as the truck turns out.
 */
const LIMITS = {
	positions: { 'a road': [0], 'a airside': [0], b: [0], c: [6, 'crew × crew, same aircraft', 'airside × crew'], d: [2.5, 'crew × bridge on the ground (post, wheels, walkway leg)'], e: [2.5, 'catering driving, aircraft taxi-in'] },
	igo384l: { 'a road': [0], 'a airside': [0], b: [0], c: [0], d: [0], e: [0] },
}

const dir = mkdtempSync(path.join(tmpdir(), 'overlaps-'))
const run = (name, port) =>
	new Promise((resolve, reject) => {
		const json = path.join(dir, `${name}.json`)
		execFile(process.execPath, [path.join(root, 'tools/harness/overlaps.mjs'), '--polls', path.join(root, `tools/fixtures/${name}.ndjson`), '--no-shots', '--port', port, '--json', json], { maxBuffer: 1 << 26 }, (err, stdout, stderr) => (err ? reject(new Error(`${name}: ${err.message}\n${stderr}`)) : resolve({ name, out: JSON.parse(readFileSync(json, 'utf8')), stdout })))
	})
for (const { name, out, stdout } of await Promise.all([run('positions', '8893'), run('igo384l', '8894')])) {
	const seconds = (key) => out.rows[key]?.s ?? 0
	for (const [row, [most, ...parts]] of Object.entries(LIMITS[name])) {
		assert.ok(seconds(row) <= most, `${name}, row ${row}: ${seconds(row)} s of overlap (at most ${most})\n${stdout}`)
		for (const key of Object.keys(out.rows).filter((key) => key.startsWith(`${row}|`) && !parts.includes(key.slice(row.length + 1)))) assert.equal(seconds(key), 0, `${name}, ${key}: ${seconds(key)} s of overlap\n${stdout}`)
	}
}
console.log('ok')
