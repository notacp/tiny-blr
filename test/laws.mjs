// The laws (docs/LAWS.md §2, public/shared/laws.js) pinned at 0: on every recording in tools/fixtures, as `npm start`
// runs the model and as the hosted page does, with the ground reports as recorded and thinned to 30 s and 90 s, no
// law is broken for a single frame (tools/harness/laws.mjs). No fix is done until this passes; no later change may be
// committed while it fails (docs/LAWS.md §4.2). Needs Playwright (npx playwright install chromium). Slow: it steps
// the page over every recording six times.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(new URL('../tools/harness/laws.mjs', import.meta.url))
const json = path.join(mkdtempSync(path.join(tmpdir(), 'laws-')), 'laws.json')
execFileSync(process.execPath, [harness, '--no-shots', '--json', json], { stdio: ['ignore', 'inherit', 'inherit'] })
const { runs, rows } = JSON.parse(readFileSync(json, 'utf8'))
const broken = runs.flatMap((t) => Object.entries(t.rows).filter(([, r]) => r.s > 0).map(([k, r]) => `${t.file}, ${t.mode}: ${rows[k]}, ${r.s.toFixed(1)} s (${r.n})`))
assert.deepEqual(broken, [], `laws broken:\n${broken.join('\n')}`)
console.log('laws: ok')
