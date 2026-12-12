// Module hooks for running the Worker's code in Node (test/api.mjs): `cloudflare:workers` is a stand-in, the map the
// Worker is built with (worker/build/airport.json, made by tools/deploy/map.mjs) is the frozen fixture, and JSON is
// imported as wrangler imports it, without `with { type: 'json' }`.
import { readFile } from 'node:fs/promises'

export async function resolve(spec, context, next) {
	if (spec === 'cloudflare:workers') return { url: new URL('./cloudflare-workers.mjs', import.meta.url).href, shortCircuit: true }
	if (spec === './build/airport.json' && context.parentURL?.includes('/worker/')) return { url: new URL('../../tools/fixtures/airport.json', import.meta.url).href, shortCircuit: true }
	return next(spec, context)
}

export async function load(url, context, next) {
	if (url.startsWith('file:') && url.endsWith('.json') && !context.importAttributes?.type) return { format: 'module', source: `export default ${await readFile(new URL(url), 'utf8')}`, shortCircuit: true }
	return next(url, context)
}
