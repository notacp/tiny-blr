// Builds what the trial's Durable Object imports (docs/HOSTING.md §3.1), into data/ (never committed: the X-Plane
// layout is GPL and stays there): the map as the server builds it, and the recordings as one module.
// usage: node tools/trial/build.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { calibrateStands } = await import(path.join(root, 'src/world.mjs'))
const { readXplane, applyXplane } = await import(path.join(root, 'src/xplane.mjs'))
const airport = JSON.parse(readFileSync(path.join(root, 'data/airport.json'), 'utf8'))
applyXplane(airport, readXplane())
let fixes = {}
try { fixes = JSON.parse(readFileSync(path.join(root, 'data/stand-fixes.json'), 'utf8')) } catch {}
calibrateStands(airport, fixes)
writeFileSync(path.join(root, 'data/trial-airport.json'), JSON.stringify(airport))
const polls = (f) => readFileSync(path.join(root, f), 'utf8')
writeFileSync(path.join(root, 'data/trial-polls.mjs'), `export default ${JSON.stringify({ main: polls('tools/fixtures/positions.ndjson'), dec4: polls('tools/fixtures/igo384l.ndjson'), live: polls('data/positions.ndjson') })}\n`)
console.log('data/trial-airport.json, data/trial-polls.mjs')
