// Owner-only local dashboard. No static directory serving, browser credentials or third-party scripts.
import http from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setup } from './key.mjs'
import { snapshot } from './data.mjs'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
export function page(data) {
	const json = JSON.stringify(data ?? null).replaceAll('<', '\\u003c')
	return read('index.html')
		.replace('/*STYLE*/', () => read('style.css'))
		.replace('/*DATA*/', () => json)
		.replace('/*APP*/', () => read('ui.js'))
}
export function server(port, load = snapshot) {
	let cached,
		until = 0
	return http.createServer(async (req, res) => {
		res.setHeader('Cache-Control', 'no-store')
		res.setHeader('X-Content-Type-Options', 'nosniff')
		res.setHeader('Referrer-Policy', 'no-referrer')
		res.setHeader(
			'Content-Security-Policy',
			"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
		)
		if (
			req.headers.host !== '127.0.0.1:' + port ||
			!['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site']) ||
			req.method !== 'GET' ||
			(req.headers.origin && req.headers.origin !== 'http://127.0.0.1:' + port)
		)
			return res.writeHead(403).end()
		if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page())
		if (req.url !== '/data') return res.writeHead(404).end()
		try {
			if (Date.now() >= until) {
				until = Date.now() + 60000
				cached = load()
			}
			res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(await cached))
		} catch {
			res.writeHead(503).end()
		}
	})
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
	setup()
	if (process.argv.includes('--snapshot')) {
		const data = await snapshot()
		writeFileSync(new URL('../../local/insights/Tiny-BLR.html', import.meta.url), page(data), { mode: 0o600 })
		console.log('Saved local/insights/Tiny-BLR.html', data.cf?.quota ?? 'Cloudflare unavailable', data.views.status)
	} else {
		const port = 19842
		server(port).listen(port, '127.0.0.1', () => console.log('Tiny BLR dashboard http://127.0.0.1:' + port))
	}
}
