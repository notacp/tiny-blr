"""
The Toyota Innova Crysta, a seven-seat MUV and the usual airport taxi in Bengaluru, as a smooth shell
(tools/models/shell.py), built as car_dzire.py is.

Measures (read 16 Dec 2026):
  length 4,735 mm, width 1,830, height 1,795, wheelbase 2,750: from a copy of a Toyota brochure hosted by CarDekho
  and from reviewers' tables. NOT confirmed on a Toyota page; Toyota's own spec sheet (below) was not found to give
  them.
  tyres 215/55 R17 (0.67 m across): Toyota Kirloskar's spec sheet,
  toyotabharat.com/documents/brochures/innova-mmc/inc-specsheet.pdf
Not published in those, estimated from memory of the type's proportions (no photograph or drawing was measured):
  ground clearance 0.178 m; front overhang 0.92 m (so rear 1.065); the cowl 1.10 m up and 1.20 m ahead of the
  middle; the bonnet's front edge 0.93 m up; the long raked windscreen's head 0.14 m ahead of the middle; the roof
  1.785 m up, flat to 2.24 m behind the middle; the tailgate's glass near upright, down to the belt 2.33 m behind
  the middle; three side windows a side (front door, rear door, the third row's quarter glass); every knot of the
  curves below that is not one of the published measures.
Not true to the car, on purpose: the wheels stand 0.82 m out from the middle, so that the tyre's face is just proud
  of the body's side and shows from above (on the car it is inside the wing), as on the Dzire.

No badge, no lettering, no generation model. The body is pure white (the page multiplies each car by its own
colour). Parts that move or light are their own objects, named for the page: `wheel …`,
`lamp head`, `lamp tail`, `lamp indicator front`, `plate front`, `plate rear`.

Origin: on the ground under its middle. Forward is +x, left is +y.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/car_innova.py
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, WHITE, YELLOW, box, finish, prism, start, wheel  # noqa: E402
from shell import band, curve, folded, mirrored, patch, skin  # noqa: E402

BODY = '#ffffff'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'

L, W, H = 4.735, 1.83, 1.795
WB, FRONT_OVERHANG, CLEARANCE = 2.75, 0.92, 0.178
R_WHEEL, TYRE_W, TRACK_Y = 0.334, 0.215, 0.82
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB
N, T = L / 2, -L / 2  # the nose and the tail (x, m)
ROOF_TOP = 1.785  # the roof on the middle line (m); the published height is to a roof spoiler's top

# The body below the glass, as curves along x (m): half its width in plan, its underside, its shoulder and the height
# of the bonnet and the tailgate's sill on the middle line.
half_width = curve([(T, 0.70), (T + 0.05, 0.82), (T + 0.2, 0.90), (-1.8, W / 2), (1.1, W / 2), (1.7, 0.895), (2.1, 0.86), (N - 0.06, 0.79), (N, 0.64)])
underside = curve([(T, 0.46), (T + 0.15, 0.35), (-1.75, 0.24), (-1.55, CLEARANCE), (1.2, CLEARANCE), (1.75, 0.24), (N, 0.32)])
shoulder = curve([(T, 1.03), (T + 0.1, 1.07), (-1.5, 1.08), (-0.5, 1.06), (1.20, 1.05), (1.5, 1.01), (1.9, 0.96), (2.2, 0.91), (N, 0.87)])
deck = curve([(T, 1.08), (T + 0.07, 1.12), (-1.5, 1.12), (0.5, 1.11), (1.20, 1.10), (1.5, 1.06), (1.9, 1.0), (2.2, 0.95), (N, 0.91)])
# The roof on the middle line, from the tailgate's glass to the windscreen's head: long and flat.
roof = curve([(-2.24, 1.745), (-1.9, 1.775), (-0.8, ROOF_TOP), (-0.25, 1.78), (0.14, 1.71)])
ROOF_CAMBER = 0.08  # the roof falls by this times the square of the distance from the middle (m), 0.04 m at its edge


def section(x):
	"""The body's left half at x, from its underside up to the flat of the bonnet: [(x, y, z), …]."""
	w, z0, zs, zd = half_width(x), underside(x), shoulder(x), deck(x)
	return [(x, 0.80 * w, z0), (x, 0.96 * w, z0 + 0.07), (x, w, z0 + 0.42 * (zs - z0)), (x, 0.99 * w, zs - 0.11), (x, 0.955 * w, zs - 0.02), (x, 0.87 * w, (zs + zd) / 2), (x, 0.45 * w, zd)]


SILL, WAIST, LAMP_BAND = 0, 1, 3  # the bands of a section, counted from the underside: between its points k and k + 1


def build(name, plate):
	start()
	# The ends' faces bow out 0.03 m to the middle line (the folds), which is where the published length is reached.
	BOW = 0.03
	stations = [T + BOW, T + 0.08, T + 0.22, -1.75, REAR_AXLE, -0.3, 1.20, 1.5, 1.85, 2.1, N - 0.08, N - BOW]
	halves = [section(x) for x in stations]
	rings = [mirrored(h) for h in halves]
	rings = [folded(rings[0], -BOW)] + rings + [folded(rings[-1], BOW)]
	last = len(rings) - 2  # the interval that is the nose's face (0 is the tail's)

	def body_paint(i, j):
		b = band(j, len(rings[0]))
		if i in (0, last) and b == SILL:
			return DARK  # the bumpers' lower lips
		if i == last and b == LAMP_BAND:
			return DARK  # the strip between the head lamps
		return BODY

	parts = [skin('body', rings, body_paint, sharp=28.0)]

	# The glass and roof: rings round the car in plan, from the belt up. Each column is where one edge of a pane
	# meets the belt (x, y) and the roof's edge (x, y); the height follows the body and the roof. Three panes a side
	# (front door, rear door, the third row's quarter glass); the tailgate's glass is near upright.
	columns = [((1.20, 0.0), (0.14, 0.0)), ((1.16, 0.44), (0.11, 0.34)), ((1.03, 0.80), (0.02, 0.58)), ((0.92, 0.885), (-0.08, 0.70)), ((-0.24, 0.89), (-0.24, 0.71)), ((-0.34, 0.89), (-0.34, 0.71)),
		((-1.24, 0.89), (-1.24, 0.71)), ((-1.36, 0.89), (-1.36, 0.71)), ((-2.16, 0.86), (-2.08, 0.69)), ((-2.28, 0.77), (-2.19, 0.61)), ((-2.32, 0.43), (-2.23, 0.34)), ((-2.33, 0.0), (-2.24, 0.0))]
	PILLARS = (2, 4, 6, 8)  # the spaces between columns that are the A, B, C and D pillars; the rest are glass
	on_roof = lambda x, y: (x, y, roof(x) - ROOF_CAMBER * y * y)
	# The belt: on the middle line at the deck's height, at the sides just over the shoulder.
	belt = [(x, y, deck(x) + (shoulder(x) + 0.02 - deck(x)) * min(1, y / 0.7)) for (x, y), _ in columns]
	edge = [on_roof(x, y) for _, (x, y) in columns]
	# The roof is flat, so it closes from its edge straight to the middle line (no inner ring, as the Dzire has).
	cabin = [mirrored([(x, y * 0.97, z - 0.12) for x, y, z in belt]), mirrored(belt), mirrored(edge)]
	cabin.append(folded(cabin[-1]))

	def cabin_paint(i, j):
		if i != 1 or j is None:
			return BODY  # the skirt inside the body, and the roof
		space = min(j, len(cabin[0]) - 1 - j)
		return BODY if space in PILLARS else DARK

	parts.append(skin('cabin', cabin, cabin_paint, sharp=30.0))

	# Lamps: pieces of the body's own corners, in the band under the shoulder. Indicators behind the head lamps.
	middle = (0.0, 0.0, 0.7)
	corner = lambda i0, i1, side: [[(x, side * y, z) for x, y, z in halves[i][LAMP_BAND:LAMP_BAND + 2]] for i in range(i0, i1 + 1)]
	for side in (1, -1):
		parts.append(patch(f'lamp head {side}', corner(len(halves) - 2, len(halves) - 1, side), LAMP, middle))
		parts.append(patch(f'lamp indicator front {side}', corner(len(halves) - 3, len(halves) - 2, side), AMBER_LAMP, middle, lift=0.008))
		parts.append(patch(f'lamp tail {side}', corner(0, 2, side), RED, middle))
		lo, hi = sorted((side * 0.86, side * 1.0))
		parts.append(box(f'mirror {side}', (0.78, lo, 1.08), (0.90, hi, 1.18), BODY))
		# Dark arches behind the wheels, a little proud of the body's side.
		for axle in (FRONT_AXLE, REAR_AXLE):
			arc = [(axle + 0.40 * math.cos(a), R_WHEEL + 0.40 * math.sin(a)) for a in [math.pi * k / 5 for k in range(6)]]
			y0, y1 = sorted((side * 0.6, side * (W / 2 + 0.004)))
			parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.40, 0.22), (axle + 0.40, 0.22)], y0, y1, TYRE))
	parts += [
		box('grille', (N - 0.04, -0.48, 0.52), (N + 0.006, 0.48, 0.82), DARK),
		box('plate front', (N - 0.02, -0.26, 0.38), (N + 0.012, 0.26, 0.49), plate),
		box('plate rear', (T - 0.012, -0.26, 0.74), (T + 0.02, 0.26, 0.85), plate),
	]
	# Wheels: the tyre and a pale wheel face on its outer side, each wheel one object so that it can turn.
	for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
		for side in (1, -1):
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"}', x, side * TRACK_Y, R_WHEEL, TYRE_W, sides=10))
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"} face', x, side * (TRACK_Y + TYRE_W / 2), 0.22, 0.012, sides=6, z=R_WHEEL, colour=GREY))
	finish(name, parts, None, budget=1000)


# A private car's plates are white; a cab's yellow (plain colours, no lettering).
build('car_innova', WHITE)
build('car_innova_cab', YELLOW)
