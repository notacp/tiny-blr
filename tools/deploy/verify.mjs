// After a deploy (or any time): is the live site whole? The deployed version's bindings (the feed keys by name, never
// their values), /api/health, /api/live with fresh aircraft, the page and the map. Exits 1 if anything fails. Asking
// /api/live wakes the model if it rests, as a visitor would: it waits up to --wait s for aircraft to come in.
// usage: node tools/deploy/verify.mjs [--url https://tiny-blr.notacp.workers.dev] [--wait 180] [--no-wrangler]
// --no-wrangler: skip the bindings (needs Wrangler logged in to this account; read only).
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkBindings, checkHealth, checkLive } from './checks.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const SITE = 'https://tiny-blr.notacp.workers.dev'

/** Runs Wrangler (read-only commands only) in worker/ and returns its JSON. */
const wrangler = (...args) => JSON.parse(execFileSync('npx', ['--yes', 'wrangler@4', ...args, '--json'], { cwd: path.join(root, 'worker'), env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString())

const get = async (url) => {
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'tiny-blr-verify' } })
		return { status: r.status, headers: r.headers, body: await r.text() }
	} catch (e) {
		return { status: 0, body: '', error: e?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }
	}
}
const json = (s) => {
	try {
		return JSON.parse(s)
	} catch {
		return undefined
	}
}

export async function verify({ url = SITE, waitS = 180, useWrangler = true, log = console.log } = {}) {
	const results = []
	const add = (list) => {
		for (const c of list) log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.what}`)
		results.push(...list)
	}
	if (useWrangler) {
		try {
			const status = wrangler('deployments', 'status')
			const ids = status.versions.map((v) => v.version_id)
			log(`deployed: ${status.versions.map((v) => `${v.version_id.slice(0, 8)} ${v.percentage}%`).join(', ')}`)
			for (const id of ids) add(checkBindings(wrangler('versions', 'view', id).resources?.bindings))
			// The latest version, if it is not the one deployed: a plain `wrangler deploy` takes its secrets from it, so one
			// without the keys (as Workers Builds made on 12 and 13 Dec, docs/LAUNCH.md §8.2) is a trap, if not a fault.
			const latest = wrangler('versions', 'list').at(-1)
			if (latest && !ids.includes(latest.id)) {
				const lacking = checkBindings(wrangler('versions', 'view', latest.id).resources?.bindings).filter((c) => !c.ok && /^secret/.test(c.what))
				if (lacking.length) log(`warn latest version ${latest.id.slice(0, 8)} (not deployed) lacks the keys: deploy only through tools/deploy/deploy.mjs, which uploads them`)
			}
		} catch {
			add([{ ok: false, what: 'Wrangler could read the deployment (logged in to this account?)' }])
		}
	}
	const page = await get(`${url}/`)
	add([{ ok: page.status === 200 && /<title>Tiny BLR<\/title>/.test(page.body), what: `the page (${page.status || page.error})` }])
	const map = await get(`${url}/api/airport?v=3`)
	add([{ ok: map.status === 200 && map.headers?.get('cache-control')?.includes('max-age=3600') && Array.isArray(json(map.body)?.runways), what: `the map (${map.status || map.error})` }])
	// Live: asked until aircraft come in, or waitS has passed (a model just woken has heard nothing yet).
	const until = Date.now() + waitS * 1000
	let live
	for (;;) {
		live = await get(`${url}/api/live`)
		const d = json(live.body)
		if ((d?.aircraft?.length && checkLive(d).every((c) => c.ok)) || Date.now() > until) break
		await new Promise((r) => setTimeout(r, 15_000))
	}
	if (live.status !== 200) add([{ ok: false, what: `/api/live answers 200 (${live.status || live.error})` }])
	else add(checkLive(json(live.body)))
	const health = await get(`${url}/api/health`)
	add(health.status === 200 ? checkHealth(json(health.body)) : [{ ok: false, what: `/api/health answers 200 (${health.status || health.error})` }])
	const failed = results.filter((c) => !c.ok)
	log(failed.length ? `\n${failed.length} check(s) FAILED. If this follows a deploy: docs/LAUNCH.md §8, "If the check fails".` : '\nAll checks passed.')
	return failed.length === 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const args = process.argv.slice(2)
	const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d)
	const ok = await verify({ url: opt('url', SITE), waitS: +opt('wait', 180), useWrangler: !args.includes('--no-wrangler') })
	process.exitCode = ok ? 0 : 1
}
