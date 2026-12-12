// Run from the checkout with node tools/learn/routes.mjs [recording.ndjson ...].
// Build a local seed using measured short taxi stretches. No identities go into the output.
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { makeGraph } from '../../src/graph.mjs'
import { taxiHistory } from '../../src/taxi-history.mjs'

const root = new URL('../../', import.meta.url)
const airport = JSON.parse(readFileSync(new URL('data/airport.json', root)))
const history = taxiHistory(makeGraph(airport.graph))
const files = process.argv.slice(2)
const seen = new Set()
for (const file of files.length ? files : [new URL('data/positions.ndjson', root)]) {
	const last = new Map()
	const rows = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
	for await (const line of rows) {
		if (!line.trim()) continue
		for (const r of JSON.parse(line).reports) {
			if (!r.hex || r.cat?.startsWith('C') || r.acc < 9) continue
			const prev = last.get(r.hex)
			if (prev && prev.t >= r.t) continue
			if (prev?.ground && r.ground) {
				if (Math.hypot(r.x - prev.x, r.y - prev.y) < 2) continue
				const key = [r.hex, prev.t, r.t].join('/')
				if (!seen.has(key)) history.observe(prev, r)
				seen.add(key)
			}
			last.set(r.hex, r)
		}
	}
}
const seed = history.dump()
writeFileSync(new URL('data/learned-routes.json', root), JSON.stringify(seed))
console.log('Directional taxi links observed', seed.length, 'with three or more observations', seed.filter((row) => row[4] >= 3).length)
