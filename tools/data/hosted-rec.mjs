// The polls the hosted mode received under wrangler dev with RECORD set (worker/field.mjs record()), written out as
// ndjson for tools/replay.mjs --polls (add --hosted to replay them as the Worker draws). Read from the Durable Object's
// own SQLite in wrangler's local state; works while wrangler dev runs.
// usage: node tools/data/hosted-rec.mjs [out.ndjson]   (default data/positions-hosted.ndjson)
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '../..')
const dir = path.join(root, 'worker/.wrangler/state/v3/do/tiny-blr-Field')
const out = process.argv[2] ?? path.join(root, 'data/positions-hosted.ndjson')

let lines = []
for (const f of readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))) {
	const db = new DatabaseSync(path.join(dir, f), { readOnly: true })
	const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rec'").get()
	if (has) lines = lines.concat(db.prepare('SELECT line FROM rec ORDER BY id').all().map((r) => r.line))
	db.close()
}
if (!lines.length) {
	console.error(`No polls recorded in ${dir}: was wrangler dev started with RECORD=1 (worker/.dev.vars)?`)
	process.exit(1)
}
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, lines.join('\n') + '\n')
const first = JSON.parse(lines[0]).now
const last = JSON.parse(lines.at(-1)).now
console.log(`${lines.length} polls, ${new Date(first).toISOString()} to ${new Date(last).toISOString()}, written to ${out}`)
