import { yardFrame, YARD_LANES, YARD_BLOCKS } from './shared/layout.js'

// Paint in the same metre coordinates as the apron, before the lighting pass.
// The open ends of the cross lanes meet the service road on the apron side.
export function drawYard(ctx, lot, concrete, asphalt, scale) {
	ctx.save()
	ctx.beginPath()
	for (const p of lot.poly) ctx.lineTo(...p)
	ctx.closePath()
	ctx.fillStyle = concrete
	ctx.fill()
	ctx.strokeStyle = '#8f8c81'
	ctx.lineWidth = 0.45
	ctx.stroke()
	const frame = yardFrame(lot)
	if (frame) {
		ctx.clip()
		ctx.translate(frame.x, frame.y)
		ctx.scale(frame.sx, frame.sy)
		ctx.lineCap = 'butt'
		ctx.fillStyle = asphalt
		ctx.fillRect(0, 21, 187, 7.5)
		for (const x of YARD_LANES) ctx.fillRect(x - 4, 0, 8, 50)
		if (scale > 0.4) {
			const stroke = (col, width, lines) => {
				ctx.strokeStyle = col
				ctx.lineWidth = width
				ctx.beginPath()
				for (const [x, y, u, v] of lines) {
					ctx.moveTo(x, y)
					ctx.lineTo(u, v)
				}
				ctx.stroke()
			}
			const paint = '#f3eedc'
			const gold = '#e8c061'
			const marks = [], edges = [], hatch = []
			ctx.lineJoin = 'round'
			ctx.strokeStyle = paint
			ctx.lineWidth = 0.22
			for (const [a, b] of YARD_BLOCKS) {
				for (const y of [3, 29.6]) {
					ctx.strokeRect(a, y, b - a, 17)
					for (const dy of [4.25, 8.5, 12.75]) {
						marks.push([a, y + dy, a + 2.7, y + dy], [b - 2.7, y + dy, b, y + dy])
					}
				}
				for (const y of [20.55, 29]) edges.push([a, y, b, y])
				for (let i = 0; i < 8; i++) hatch.push([a + i * 1.3, 0.3, a + i * 1.3 + 2.2, 2.5])
			}
			// Wider than a car bay, with room for the tractors to manoeuvre.
			for (const x of [64, 79, 94]) marks.push([x, 3, x, 6], [x, 17, x, 20], [x, 29.6, x, 32.6], [x, 43.6, x, 46.6])
			stroke(paint, 0.19, marks)
			stroke(gold, 0.33, edges)
			stroke('#f2d995', 0.32, hatch)
			ctx.setLineDash([2, 3])
			stroke(paint, 0.24, YARD_LANES.flatMap((x) => [[x, 1, x, 20], [x, 29, x, 48]]))
			stroke(paint, 0.24, YARD_BLOCKS.map(([a, b]) => [a, 24.75, b, 24.75]))
		}
	}
	ctx.restore()
}
