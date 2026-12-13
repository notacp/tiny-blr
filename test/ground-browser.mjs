// Run with node test/ground-browser.mjs. Intercept every request, using only local files.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../public/', import.meta.url))
const count = (file, field) => JSON.parse(readFileSync(root + 'ground/' + file + '.json'))[field].length
const browser = await chromium.launch()
try {
	for (const missing of [[], ['webp'], ['webp', 'png'], ['json']]) {
		const page = await browser.newPage()
		const errors = []
		page.on('pageerror', (e) => errors.push(e.message))
		const sent = []
		await page.route('**/*', (route) => {
			const url = new URL(route.request().url())
			const p = url.pathname
			if (p === '/api/airport') return route.fulfill({ path: path.join(root, '../tools/fixtures/airport.json') })
			if (p === '/api/live') return route.fulfill({ json: { now: Date.now(), aircraft: [], feeds: {}, delay: 120 } })
			if (p.startsWith('/ground/sentinel.')) {
				sent.push(p)
				if (missing.includes(p.split('.').pop())) return route.fulfill({ status: 404 })
			}
			const file = path.join(root, p === '/' ? 'index.html' : p)
			return file.startsWith(root) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
		})
		await page.goto('http://localhost/?flat=1')
		await page.waitForFunction(() => window.tiny?.airport?.ground, null, { timeout: 15000 }).catch((e) => { throw Error(errors.join(', ') || e.message) })
		const result = await page.evaluate(() => {
			const { img, plots, trees } = window.tiny.airport.ground
			return [img?.src.split('.').pop(), plots?.houses.length, trees?.length]
		})
		assert.deepEqual(result, [missing.includes('png') ? undefined : missing.includes('webp') ? 'png' : 'webp', count('plots', 'houses'), count('trees', 'trees')])
		assert.equal(sent.includes('/ground/sentinel.png'), missing.includes('webp'))
		assert.deepEqual(errors, [])
		console.log('Missing', missing, result)
		await page.close()
	}
} finally {
	await browser.close()
}
