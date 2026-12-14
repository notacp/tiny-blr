// Playwright runs in a fresh context with all requests intercepted. No reports leave this test.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { page as dashboard } from '../tools/insights/server.mjs'

const b = await chromium.launch()
try {
	const page = await b.newPage({ viewport: { width: 375, height: 810 } })
	const reports = [],
		errors = []
	page.on('pageerror', (e) => errors.push(e.message))
	const origin = 'https://tiny-blr.notacp.workers.dev'
	const js = readFileSync(new URL('../public/shared/measure.js', import.meta.url), 'utf8')
	await page.route('**/*', (route) => {
		const r = route.request()
		if (r.url() === origin + '/api/visit') {
			assert.equal(r.headers().referer, undefined)
			reports.push(r.postDataJSON())
			if (r.postDataJSON()[0] === 'open') return route.fulfill({ json: { watching: 7 } })
			return route.fulfill({ status: 204 })
		}
		if (r.url() === origin + '/measure.js') return route.fulfill({ contentType: 'text/javascript', body: js })
		if (r.url() === origin + '/')
			return route.fulfill({
				contentType: 'text/html',
				body: '<span id="watchers" hidden><span id="watcher-count"></span></span><div id="privacy" hidden><input id="count-visits" type="checkbox"></div><script type="module">import {measure} from "/measure.js";window.note=measure()</script>',
			})
		return route.abort()
	})
	const end = async () => {
		await page.evaluate(() => {
			dispatchEvent(new Event('pagehide'))
			dispatchEvent(new Event('pagehide'))
		})
		await page.waitForTimeout(100)
	}
	await page.goto(origin)
	await page.waitForSelector('#watchers')
	assert.equal(await page.innerText('#watchers'), '7 watching')
	await page.evaluate(() => ['ready', 'flight', 'moving', 'action', 'follow'].forEach(note))
	await end()
	assert.deepEqual(reports[0], ['open', 'phone', 'direct', 1])
	assert.deepEqual(reports[1].slice(-3), [1, 1, 0])
	assert.equal(reports.length, 2)
	await page.reload()
	await page.uncheck('#count-visits')
	assert.equal(await page.isVisible('#watchers'), false)
	await end()
	assert.deepEqual(reports[2], ['open', 'phone', 'direct', 0])
	await page.reload()
	await end()
	assert.equal(reports.length, 3)
	await page.evaluate(() => localStorage.clear())
	await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }))
	await page.reload()
	await end()
	assert.equal(reports.length, 3)
	assert.equal(await page.isDisabled('#count-visits'), true)
	const now = Date.UTC(2026, 11, 14, 1)
	const html = dashboard({
		now,
		site: null,
		cf: null,
		views: { status: 'active', hours: { [now]: { views: 8, ends: 5, flights: 3, country_US: 3, country_IN: 5, first: 6 } } },
	})
	const ui = await b.newPage({ viewport: { width: 375, height: 810 } })
	ui.on('pageerror', (e) => errors.push(e.message))
	await ui.setContent(html)
	assert.match(await ui.innerText('#alert'), /unavailable/)
	await ui.click('[data-tab=visitors]')
	assert.match(await ui.innerText('body'), /India/)
	assert.doesNotMatch(await ui.innerText('body'), /United States/)
	assert.match(await ui.innerText('body'), /60.0%/)
	for (const [range, n] of [
		['week', 7],
		['day', 24],
		['today', 2],
	]) {
		await ui.click('[data-range=' + range + ']')
		assert.equal(await ui.locator('.bar').count(), n)
		assert.equal(await ui.evaluate(() => document.body.scrollWidth), 375)
	}
	assert.deepEqual(errors, [])
	console.log('insights browser: ok')
} finally {
	await b.close()
}
