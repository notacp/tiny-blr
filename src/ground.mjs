// Validate the curve that will be sent, after smoothing and adding the end velocities.
// The front wheel follows the curve. The two rear wheels trail it as in public/motion.js.
import { field, wheels, cornersOf } from '../public/shared/laws.js'
import { footprint } from '../public/shared/footprint.js'
import { size } from '../public/shared/types.js'
import { angDiff, bearing, dist, unit } from '../public/shared/geo.js'
import { at } from '../public/shared/line.js'

/** ms of a line's past followed to find which way the body faces (bodyAt): long enough to come out of any turn. */
const BODY_MS = 30_000

export function groundChecks(airport, graph) {
	// The map draws a paved pad along each stand lead-in. A 24 m strip
	// follows the centre of that pad on maps without apron polygons.
	const leads = airport.aprons?.length ? [] : airport.graph.edges.filter((e) => e[2] === 2).map(([a, b]) => ({ line: [graph.nodes[a], graph.nodes[b]], width: 24 }))
	const surface = field({ ...airport, taxiways: [...(airport.taxiways ?? []), ...leads] })
	const stats = { holds: 0, snapped: 0, ignored: 0, late: 0, maxLagMs: 0 }
	// Most samples are far from any building. Index the cells within 100 m
	// of each building once and skip footprint construction outside them.
	// Larger aircraft still get the exact check regardless of location.
	const buildingCells = new Set()
	const cell = (x) => Math.floor(x / 50)
	const key = (x, y) => x * 100000 + y
	for (const { poly } of airport.buildings ?? []) {
		const xs = poly.map((p) => cell(p[0]))
		const ys = poly.map((p) => cell(p[1]))
		const right = Math.max(...xs) + 2
		const top = Math.max(...ys) + 2
		for (let x = Math.min(...xs) - 2; x <= right; x++) {
			for (let y = Math.min(...ys) - 2; y <= top; y++) buildingCells.add(key(x, y))
		}
	}
	function insideBuilding(p, hdg, tr) {
		if (!buildingCells.has(key(cell(p[0]), cell(p[1])))) {
			const { length, span } = size(tr.type, tr.cat)
			if (length < 90 && span < 100) return false
		}
		return surface.building(footprint(p, hdg, tr.type, tr.cat).map(cornersOf))
	}
	const clear = (p, hdg, tr) => wheels({ x: p[0], y: p[1], hdg, type: tr.type, cat: tr.cat }).every(surface.onPavement) && !insideBuilding(p, hdg, tr)

	// Look for a nearby centreline when a ground report itself is unusable. Never
	// train on the correction or send a plane across a building to reach it.
	function position(f, tr) {
		const p = [f.x, f.y]
		if (surface.onPavement(p) && !insideBuilding(p, f.trk ?? 0, tr)) {
			if (f.trk === undefined || clear(p, f.trk, tr)) return true
			// A turn can put the nose on a new course while the rear wheels
			// still follow the previous one. The curve check handles that case.
			if (tr.line?.length) return true
		}
		const i = graph.nearest(p, 60, (k) => {
			const q = graph.nodes[k]
			return dist(p, q) <= 60 && clear(q, f.trk ?? 0, tr)
		})
		if (i < 0) {
			stats.ignored++
			return false
		}
		;[f.x, f.y] = graph.nodes[i]
		f.snapped = true
		stats.snapped++
		return true
	}

	// Return the first unsafe sample, including its starting segment. Sampling uses
	// the velocities as well as the chord, so even a loop with coincident ends is checked.
	function inspect(tr, line, from) {
		let rear, hdg, lastDir, lastTime, sampled, across
		const base = size(tr.type, tr.cat).wheelbase
		// Inside a skip (docs/LAWS.md §3) nothing is drawn: the line there only joins where it faded out to where it fades
		// in, and is not a way it goes. It comes back facing the way it then goes, with no wheels trailing from before.
		const hidden = (t) => (tr.skips ?? []).some(([a, b]) => t > a && (b === null || t < b))
		for (let i = 1; i < line.length; i++) {
			const a = line[i - 1], b = line[i]
			if (b[0] <= from || Math.min(a[3], b[3]) > 1) continue
			const dt = (b[0] - a[0]) / 1000
			const speed = Math.max(Math.hypot(a[4], a[5]), Math.hypot(b[4], b[5]))
			const len = Math.hypot(b[1] - a[1], b[2] - a[2])
			const swing = a[7] !== undefined && b[7] !== undefined ? Math.abs(angDiff(b[7], a[7])) : 0
			const count = Math.max(1, Math.ceil(Math.max(len, dt * speed) / 4), Math.ceil(swing / 8))
			for (let k = 0; k <= count; k++) {
				const t = a[0] + (b[0] - a[0]) * k / count
				if (t < from || t === sampled) continue
				sampled = t
				if (hidden(t)) {
					rear = lastDir = undefined
					across = true
					continue
				}
				const q = at(line, t)
				if (q.p[2] >= 1) continue
				const p = q.p
				if (q.dir && q.v > 1 && !surface.onRunway(p) && q.h === undefined) {
					const angle = bearing([0, 0], q.dir)
					if (lastDir !== undefined && t - lastTime < 3000 && Math.abs(angDiff(angle, lastDir)) >= 90) return { i, t }
					lastDir = angle
					lastTime = t
				}
				if (q.h !== undefined) hdg = q.h
				else if (rear) hdg = bearing(rear, p)
				// (Never the chord across a skip: that is not a way it went.)
				else hdg = q.dir ? bearing([0, 0], q.dir) : len > 0.1 && !across ? bearing(a.slice(1, 3), b.slice(1, 3)) : a[7]
				across = false
				if (hdg === undefined) {
					if (!surface.onPavement(p)) return { i, t }
					continue
				}
				const dir = unit(hdg)
				rear = [p[0] - base * dir[0], p[1] - base * dir[1]]
				if (!clear(p, hdg, tr)) return { i, t }
			}
		}
	}

	/**
	 * Which way the body of `tr` faces at `t` (degrees) as drawn along `line`: the nose wheel follows the line and the main
	 * wheels trail it (public/motion.js), so in a turn the body lags the way the line goes. From BODY_MS before `t`, or the
	 * line's start; a heading the line states wins. Undefined where nothing says.
	 */
	function bodyAt(tr, line, t) {
		const base = size(tr.type, tr.cat).wheelbase
		const q = at(line, t)
		if (q.h !== undefined) return q.h
		let rear
		let hdg
		for (let s = Math.max(line[0][0], t - BODY_MS); s <= t; s += 250) {
			const p = at(line, s)
			if (p.h !== undefined) {
				hdg = p.h
				rear = undefined
				continue
			}
			if (!rear) {
				if (hdg === undefined && !p.dir) continue
				const h = unit(hdg ?? bearing([0, 0], p.dir))
				rear = [p.p[0] - h[0] * base, p.p[1] - h[1] * base]
			}
			const d = [p.p[0] - rear[0], p.p[1] - rear[1]]
			const l = Math.hypot(d[0], d[1])
			if (l < 0.01) continue
			rear = [p.p[0] - (d[0] / l) * base, p.p[1] - (d[1] / l) * base]
			hdg = bearing(rear, p.p)
		}
		return hdg ?? (q.dir ? bearing([0, 0], q.dir) : undefined)
	}

	// Stop on the valid part of the path. Work back from the bad segment until the
	// cubic with a resting endpoint is also safe. No point before the cut is rewritten.
	function protect(tr, from) {
		const line = tr.line
		if (!line?.length) return
		const bad = inspect(tr, line, from)
		if (!bad) return
		const cut = Math.max(from, line[0][0])
		const q = at(line, cut)
		const kept = line.filter((p) => p[0] < cut)
		const pin = [cut, ...q.p, ...q.vel]
		// (Held, it says which way its body faces: a page opened while it stands has nothing else to go by.)
		const facing = bodyAt(tr, line, cut)
		if (facing !== undefined) pin.push(facing)
		kept.push(pin)
		// Preserve the velocity at the cut, then hold the same point at rest.
		// Otherwise a later update would interpolate a loop over the waiting interval.
		if (q.p[2] < 1 && q.v > 0) {
			const avail = Math.max(0.02, (bad.t - cut) / 1000)
			let duration = Math.min(avail, q.v / 1.2)
			while (duration >= 0.02) {
				const stop = [cut + duration * 1000, q.p[0] + q.vel[0] * duration / 2, q.p[1] + q.vel[1] * duration / 2, 0, 0, 0, 0, ...pin.slice(7)]
				if (!inspect(tr, [pin, stop], cut)) {
					kept.push(stop)
					break
				}
				duration *= 0.5
			}
			if (kept.at(-1) === pin) kept.push([cut + 20, ...q.p, 0, 0, 0, ...pin.slice(7)])
		}
		let stop = bad.i - 1
		while (stop > 0 && line[stop][0] > cut && line[stop][3] < 1) {
			const end = line[stop]
			const way = end[7] ?? bodyAt(tr, line, end[0])
			const rest = [...end.slice(0, 4), 0, 0, 0, ...(way !== undefined ? [way] : [])]
			if (line[stop - 1][0] >= cut && !inspect(tr, [line[stop - 1], rest], cut)) {
				kept.splice(0, kept.length, ...line.slice(0, stop), rest)
				break
			}
			stop--
		}
		if (kept.at(-1)[3] >= 1) return
		tr.line = kept
		// A skip that was to begin beyond where the line now ends no longer has a line to join.
		if (tr.skips) tr.skips = tr.skips.filter(([a]) => a < kept.at(-1)[0])
		const t = kept.at(-1)[0]
		tr.phases = tr.phases.filter(([time]) => time < t)
		tr.phases.push([t, 'on the ground'])
		tr.held = true
		stats.holds++
	}
	return { surface, position, protect, stats, clear, inspect, bodyAt }
}
