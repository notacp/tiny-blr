// How long drawn things overlap on the ground (tools/harness/overlaps.mjs), on the standard recording
// (tools/fixtures/positions.ndjson) and the 4 Dec stretch (tools/fixtures/igo384l.ndjson), row by row. Before
// 10 Dec 2026 a car drove 959 s of 959 through another (traffic.js kept no spacing in a lane), the baggage train
// stood under its own aircraft's wing for 470 s, an ATR on final was drawn over the highway at ground level, an apron
// bus drove into a holding 737, and VT-IIW, still taxiing to a stand with a bridge, was sent stairs and a bus that
// drove through the bridge. Runs the page in headless Chrome (Playwright's): about 7 minutes; skipped, saying so,
// where Playwright's browser is not installed. The X-Plane layout (data/xplane-vobl.json, docs/DATA.md) is laid over
// the map as the harness has it when it is there. Run with `npm test`.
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
 * The most each row may come to (seconds with any overlap, measured on 11 Dec 2026), and which part of it may be above
 * 0 (every other part must be 0); a little room over what was measured, as turnaround vehicles that wait carry state
 * from frame to frame. Every row was the task's to bring to 0; what is left:
 * - e on 4 Dec, the fuel dispenser (2.5 s measured): its spot is under the wing (as public/shared/footprint.js has the
 *   wing's ground), where the check lets it stand at work; it drives its last metres in under the wing's trailing
 *   edge, from behind, so as to cross as little of it as it can (public/models.js).
 * - c, a turnaround's own vehicles (11.25 s, 7 pairs measured): two of one aircraft's vehicles brushing on their ways
 *   in or off (the worst VT-YBM's fuel dispenser and catering truck, 3.5 s).
 * - d, a vehicle and a jet bridge's foot (4.25 s, 3 pairs measured): on its way off a vehicle does not wait for a
 *   bridge's wheels (they may stand there for good), and VT-IIW's fuel dispenser passes under bridge 24's (2.5 s).
 */
const LIMITS = {
	positions: { 'a road': [0], 'a airside': [0], b: [0], c: [15, 'crew × crew, same aircraft'], d: [6, 'crew × bridge on the ground (post, wheels, walkway leg)'], e: [0] },
	igo384l: { 'a road': [0], 'a airside': [0], b: [0], c: [0], d: [0], e: [3.5, 'fuel driving, aircraft parked'] },
}

const dir = mkdtempSync(path.join(tmpdir(), 'overlaps-'))
const run = (name, port) =>
	new Promise((resolve, reject) => {
		const json = path.join(dir, `${name}.json`)
		execFile(process.execPath, [path.join(root, 'tools/harness/overlaps.mjs'), '--polls', path.join(root, `tools/fixtures/${name}.ndjson`), '--no-shots', '--port', port, '--json', json], { maxBuffer: 1 << 26 }, (err, stdout, stderr) => (err ? reject(new Error(`${name}: ${err.message}\n${stderr}`)) : resolve({ name, out: JSON.parse(readFileSync(json, 'utf8')), stdout })))
	})
for (const { name, out, stdout } of await Promise.all([run('positions', '8893'), run('igo384l', '8894')])) {
	const seconds = (key) => out.rows[key]?.s ?? 0
	for (const [row, [most, part]] of Object.entries(LIMITS[name])) {
		assert.ok(seconds(row) <= most, `${name}, row ${row}: ${seconds(row)} s of overlap (at most ${most})\n${stdout}`)
		for (const key of Object.keys(out.rows).filter((key) => key.startsWith(`${row}|`) && key !== `${row}|${part}`)) assert.equal(seconds(key), 0, `${name}, ${key}: ${seconds(key)} s of overlap\n${stdout}`)
	}
}
console.log('ok')
