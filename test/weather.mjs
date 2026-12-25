// The weather drawn over the map (public/weather.js), on a canvas that only notes what is drawn: rain covers the whole
// width whichever way the wind slants it, and a report of poor visibility makes haze. Run with `npm test`.
import assert from 'node:assert/strict'
import { drawWeather, weatherFrom } from '../public/weather.js'

const [W, H] = [1200, 800]
const view = { r: [1, 0], scale: 1, project: () => [0, 0] }
for (const dir of [90, 270]) {
	const quarters = [0, 0, 0, 0]
	const none = () => {}
	const ctx = new Proxy({}, { get: (_, k) => (k === 'moveTo' ? (x) => quarters[Math.min(3, Math.max(0, Math.floor((x / W) * 4)))]++ : k === 'createLinearGradient' ? () => ({ addColorStop: none }) : none), set: () => true })
	const w = weatherFrom({ wx: ['+RA'], cloud: [], wind: { dir, kt: 30 } })
	for (let s = 0; s < 20; s++) drawWeather(ctx, view, { ...w, cover: 0 }, s * 370, 0, W, H)
	const all = quarters.reduce((a, b) => a + b)
	for (const q of quarters) assert.ok(q > all * 0.15, `wind from ${dir}: a quarter of the screen with ${((q / all) * 100).toFixed(0)}% of the rain (${quarters})`)
}
assert.ok(weatherFrom({ visM: 1500 }).haze > 0.5)
assert.equal(weatherFrom({ visM: 10_000 }).haze, 0)
console.log('weather: ok')
