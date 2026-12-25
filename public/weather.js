// The weather over the model, from Bengaluru's live METAR: haze, mist and fog (BLR's winter mornings), rain with a
// wet sheen on the ground (the monsoon), lightning in a thunderstorm, and the shadows of drifting clouds. Drawn on the
// page's top canvas, over the ground and the aircraft and under the labels. `?wx=` stands in for the METAR's weather
// to look at it: e.g. ?wx=FG, ?wx=BR, ?wx=+RA, ?wx=TSRA, ?wx=BKN.

/** Visibility (m) from which the air is clear, and the haze at the worst of fog. */
const CLEAR_M = 8000
const FOG_ALPHA = 0.78
/** Rain streaks on screen at the heaviest rain, how long one is (CSS px, at 1 px/m and more) and how fast it falls. */
const RAIN_DROPS = 900
const RAIN_LEN_PX = 22
const RAIN_SPEED = 1.6
/** Rain in 15 minutes (mm) from which Open-Meteo's estimate counts as light, steady and heavy rain. */
const RAIN_MM = [0.1, 1, 4]
/** How dark the ground looks wet (0 to 1). */
const WET = 0.16
/** Cloud shadows: how many lie on the ground at full cover, how big (m), how dark, and how fast they drift (m/s per kt). */
const SHADOWS = 34
const SHADOW_M = [380, 900]
const SHADOW_ALPHA = 0.2
const DRIFT_PER_KT = 0.5
/** The ground the cloud shadows wrap round (m from the field's middle). */
const WRAP_M = 2800

/**
 * What the weather is, as numbers the drawing uses: { haze 0..1, fog: bool, rain 0..1, storm: bool, cover 0..1, wind:
 * { dir (degrees the wind blows from), kt } }. `force` (the ?wx= text) replaces the METAR's weather and cloud.
 * `est` is Open-Meteo's estimate ({ at, wind, cover, rainMm }, the server's `nowcast`): a model's guess, used only
 * while it is newer than the METAR `m` (than when that report first came), and only for rain starting or stopping, the cloud and the wind that are
 * drawn. A fresh METAR takes over at once.
 */
export function weatherFrom(m, force, est) {
	if (!force && est && m && est.at > (m.since ?? m.at)) {
		const w = weatherFrom(m)
		// Rain by how much fell in the last quarter of an hour: none, light, steady, heavy.
		const rain = est.rainMm < RAIN_MM[0] ? 0 : est.rainMm < RAIN_MM[1] ? 0.35 : est.rainMm < RAIN_MM[2] ? 0.65 : 1
		return { ...w, rain, cover: Math.max(est.cover ?? w.cover, rain ? 0.8 : 0), wind: { dir: est.wind?.dir ?? w.wind.dir, kt: est.wind?.kt ?? w.wind.kt } }
	}
	const codes = force ? force.toUpperCase().split(/[\s,]+/) : (m?.wx ?? [])
	const clouds = force ? codes.filter((c) => /^(FEW|SCT|BKN|OVC)/.test(c)) : (m?.cloud ?? [])
	const has = (re) => codes.some((c) => re.test(c))
	const fog = has(/FG/)
	// Visibility from the report, or what the forced weather implies.
	const vis = force ? (fog ? 400 : has(/BR/) ? 3000 : has(/HZ|FU|DU/) ? 4000 : has(/RA|DZ|TS/) ? 5000 : 10_000) : (m?.visM ?? 10_000)
	const haze = Math.max(0, Math.min(1, (CLEAR_M - vis) / (CLEAR_M - 300)))
	const rainCode = codes.find((c) => /RA|DZ|TS/.test(c))
	const rain = !rainCode ? 0 : rainCode.startsWith('+') ? 1 : rainCode.startsWith('-') || /DZ/.test(rainCode) ? 0.35 : 0.65
	const cover = Math.max(0, ...clouds.map((c) => ({ FEW: 0.2, SCT: 0.45, BKN: 0.75, OVC: 1 })[c.slice(0, 3)] ?? 0), rain ? 0.8 : 0)
	return { haze, fog, rain, storm: has(/TS/), cover, wind: { dir: m?.wind?.dir ?? 270, kt: m?.wind?.kt ?? (rain ? 12 : 6) } }
}

function seeded(seed) {
	let a = seed >>> 0 || 1
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}
const rnd = seeded(5)
const drops = Array.from({ length: RAIN_DROPS }, () => ({ x: rnd(), y: rnd(), k: 0.6 + rnd() * 0.8 }))
const clouds = Array.from({ length: SHADOWS }, () => ({ x: (rnd() - 0.5) * 2 * WRAP_M, y: (rnd() - 0.5) * 2 * WRAP_M, r: SHADOW_M[0] + rnd() * (SHADOW_M[1] - SHADOW_M[0]), e: 0.55 + rnd() * 0.4, k: rnd() }))

/** Whether anything in `w` moves, so that the page should keep drawing it. */
export const weatherMoves = (w) => w.rain > 0 || w.cover > 0.05 || w.storm

/**
 * A value that changes when weather `w` drawn over view `v` at page time `ts` (ms) would look different: every time
 * for rain and lightning, each half pixel the cloud shadows drift, never for haze alone.
 */
export const weatherStep = (w, v, ts) => (w.rain > 0 || w.storm ? ts : w.cover > 0.05 ? Math.round(w.wind.kt * DRIFT_PER_KT * (ts / 1000) * v.scale * 2) : 0)

/**
 * Draws weather `w` over the view `v` on `ctx` (CSS pixels, W × H), at page time `ts` (ms), `night` 0 by day to 1.
 */
export function drawWeather(ctx, v, w, ts, night, W, H) {
	const t = ts / 1000
	const wind = (((w.wind.dir + 180) % 360) * Math.PI) / 180 // the way the wind blows to
	const to = [Math.sin(wind), Math.cos(wind)]
	// Cloud shadows on the ground, drifting downwind (by day: at night there is no sun to cast them).
	if (w.cover > 0.05 && night < 0.6) {
		const drift = w.wind.kt * DRIFT_PER_KT * t
		const n = Math.round(SHADOWS * w.cover)
		for (const c of clouds.slice(0, n)) {
			// Wrapped round the field, so that the sky never runs out of clouds.
			const wrap = (a) => ((((a + WRAP_M) % (2 * WRAP_M)) + 2 * WRAP_M) % (2 * WRAP_M)) - WRAP_M
			const x = wrap(c.x + to[0] * drift)
			const y = wrap(c.y + to[1] * drift)
			const [sx, sy] = v.project(x, y, 0)
			const rx = c.r * v.scale
			if (sx < -rx || sx > W + rx || sy < -rx || sy > H + rx) continue
			const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, rx)
			const a = SHADOW_ALPHA * (0.6 + 0.4 * c.k) * (1 - night) * Math.min(1, 0.5 + w.cover)
			g.addColorStop(0, `rgb(20 28 40 / ${a})`)
			g.addColorStop(0.6, `rgb(20 28 40 / ${a * 0.7})`)
			g.addColorStop(1, 'rgb(20 28 40 / 0)')
			ctx.save()
			ctx.translate(sx, sy)
			ctx.scale(1, c.e * Math.SQRT1_2)
			ctx.translate(-sx, -sy)
			ctx.fillStyle = g
			ctx.beginPath()
			ctx.arc(sx, sy, rx, 0, Math.PI * 2)
			ctx.fill()
			ctx.restore()
		}
	}
	// Wet ground: darker and a little blue.
	if (w.rain > 0) {
		ctx.fillStyle = `rgb(40 55 80 / ${WET * (0.5 + 0.5 * w.rain)})`
		ctx.fillRect(0, 0, W, H)
	}
	// Haze, mist and fog: the air whitening (a grey-blue by night), thicker towards the top of the view, which is
	// further away.
	if (w.haze > 0.01) {
		const a = FOG_ALPHA * w.haze ** 1.3
		const day = [226, 228, 230]
		const dark = [52, 60, 82]
		const c = day.map((d, i) => Math.round(d * (1 - night) + dark[i] * night)).join(' ')
		const g = ctx.createLinearGradient(0, 0, 0, H)
		g.addColorStop(0, `rgb(${c} / ${Math.min(0.95, a * 1.25)})`)
		g.addColorStop(1, `rgb(${c} / ${a * 0.8})`)
		ctx.fillStyle = g
		ctx.fillRect(0, 0, W, H)
	}
	// Rain: streaks slanting with the wind, falling down the screen.
	if (w.rain > 0) {
		const n = Math.round(RAIN_DROPS * w.rain)
		const len = RAIN_LEN_PX * Math.min(1.4, Math.max(0.6, v.scale))
		// Screen slant: the wind's across-screen part pushes the streaks sideways.
		const across = to[0] * v.r[0] + to[1] * v.r[1]
		const slant = across * Math.min(0.6, w.wind.kt / 30)
		ctx.strokeStyle = night > 0.5 ? 'rgb(180 195 220 / 0.35)' : 'rgb(235 240 248 / 0.45)'
		ctx.lineWidth = 1
		ctx.beginPath()
		for (const d of drops.slice(0, n)) {
			const fall = (d.y + (t * RAIN_SPEED * d.k)) % 1
			// (% 1 of a negative number is negative: rain slanting left has to come back on the right.)
			const x = ((((d.x + slant * fall) % 1) + 1) % 1) * (W + 60) - 30
			const y = fall * (H + len) - len
			ctx.moveTo(x, y)
			ctx.lineTo(x + slant * len, y + len * d.k)
		}
		ctx.stroke()
	}
	// Lightning: now and then, a quick double flash over everything.
	if (w.storm) {
		const cycle = t % 9.3
		const flash = cycle < 0.08 ? 0.45 : cycle > 0.16 && cycle < 0.22 ? 0.3 : 0
		if (flash) {
			ctx.fillStyle = `rgb(235 240 255 / ${flash})`
			ctx.fillRect(0, 0, W, H)
		}
	}
}
