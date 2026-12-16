"""
The Hyundai Creta (2024), a small SUV, as a smooth shell (tools/models/shell.py), built as car_dzire.py is.

Measures, from Hyundai India's own brochure (read 16 Dec 2026; a table, no dimension drawing):
  hyundai.com/content/dam/hyundai/in/en/data/brochure/creta.pdf
  length 4,330 mm, width 1,790, height 1,635 (to the roof rails' top), wheelbase 2,610, tyres 215/60 R17 (0.69 m
  across).
Not published there, estimated from memory of the type's proportions (no photograph or drawing was measured):
  ground clearance 0.19 m; front overhang 0.88 m (so rear 0.84); the cowl 1.09 m up and 0.95 m ahead of the middle;
  the bonnet's front edge 0.92 m up; the windscreen's head 0.30 m ahead of the middle; the roof 1.585 m up and the
  rails 0.05 m over it; the tailgate's glass from the roof's end 1.86 m behind the middle down to the belt 2.06 m
  behind it, upright; the small quarter glass behind the rear door; the spoiler over the tailgate's glass; the black
  cladding round the arches and along the sills, 0.20 m tall; every knot of the curves below that is not one of the
  published measures.
Not true to the car, on purpose: the wheels stand 0.80 m out from the middle, so that the tyre's face is just proud
  of the body's side and shows from above (on the car it is inside the wing), as on the Dzire.

No badge, no lettering, no generation model. The body is pure white (the page multiplies each car by its own
colour); the cladding, rails and arches are painted dark. Parts that move or light are their own objects, named for
the page: `wheel …`, `lamp head`, `lamp tail`, `lamp indicator front`, `plate front`, `plate rear`.

Origin: on the ground under its middle. Forward is +x, left is +y.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/car_creta.py
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, WHITE, box, finish, prism, start, wheel  # noqa: E402
from shell import band, curve, folded, mirrored, patch, skin  # noqa: E402

BODY = '#ffffff'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'
CLADDING = TYRE

L, W, H = 4.33, 1.79, 1.635
WB, FRONT_OVERHANG, CLEARANCE = 2.61, 0.88, 0.19
R_WHEEL, TYRE_W, TRACK_Y = 0.345, 0.215, 0.80
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB
N, T = L / 2, -L / 2  # the nose and the tail (x, m)
ROOF_TOP, RAIL = 1.585, H  # the roof on the middle line, and the rails' top (m)

# The body below the glass, as curves along x (m): half its width in plan, its underside, its shoulder and the height
# of the bonnet and the tailgate's sill on the middle line. Squarer in plan and higher than a car's.
half_width = curve([(T, 0.68), (T + 0.05, 0.80), (T + 0.2, 0.88), (-1.6, W / 2), (1.0, W / 2), (1.55, 0.885), (1.9, 0.86), (N - 0.06, 0.80), (N, 0.68)])
underside = curve([(T, 0.44), (T + 0.12, 0.34), (-1.8, 0.24), (-1.6, CLEARANCE), (1.55, CLEARANCE), (1.8, 0.24), (N, 0.34)])
shoulder = curve([(T, 1.03), (T + 0.1, 1.08), (-1.5, 1.09), (-0.5, 1.06), (0.95, 1.04), (1.35, 1.01), (1.75, 0.97), (2.0, 0.93), (N, 0.89)])
deck = curve([(T, 1.07), (T + 0.07, 1.12), (-1.5, 1.13), (-1.0, 1.11), (0.5, 1.10), (0.95, 1.095), (1.35, 1.06), (1.75, 1.01), (2.0, 0.97), (N, 0.93)])
# The roof on the middle line, from the tailgate's glass to the windscreen's head: long and nearly flat.
roof = curve([(-1.86, 1.555), (-1.5, 1.58), (-0.6, ROOF_TOP), (0.0, 1.58), (0.30, 1.535)])
ROOF_CAMBER = 0.10  # the roof falls by this times the square of the distance from the middle (m), 0.045 m at its edge


def section(x):
	"""The body's left half at x, from its underside up to the flat of the bonnet: [(x, y, z), …]."""
	w, z0, zs, zd = half_width(x), underside(x), shoulder(x), deck(x)
	return [(x, 0.80 * w, z0), (x, 0.96 * w, z0 + 0.07), (x, w, z0 + 0.20), (x, 0.99 * w, zs - 0.11), (x, 0.955 * w, zs - 0.02), (x, 0.87 * w, (zs + zd) / 2), (x, 0.45 * w, zd)]


SILL, WAIST, LAMP_BAND = 0, 1, 3  # the bands of a section, counted from the underside: between its points k and k + 1


def build(name, plate):
	start()
	# The ends' faces bow out 0.03 m to the middle line (the folds), which is where the published length is reached.
	BOW = 0.03
	stations = [T + BOW, T + 0.08, T + 0.22, REAR_AXLE, -0.3, 0.95, 1.3, 1.6, 1.9, N - 0.08, N - BOW]
	halves = [section(x) for x in stations]
	rings = [mirrored(h) for h in halves]
	rings = [folded(rings[0], -BOW)] + rings + [folded(rings[-1], BOW)]
	last = len(rings) - 2  # the interval that is the nose's face (0 is the tail's)

	def body_paint(i, j):
		b = band(j, len(rings[0]))
		if b in (SILL, WAIST):
			return CLADDING  # the black plastic along the sills and across both bumpers' lower halves
		if i == last and b == LAMP_BAND:
			return DARK  # the strip between the head lamps
		return BODY

	parts = [skin('body', rings, body_paint, sharp=28.0)]

	# The glass and roof: rings round the car in plan, from the belt up. Each column is where one edge of a pane
	# meets the belt (x, y) and the roof's edge (x, y); the height follows the body and the roof. Three panes a side:
	# the doors' and a small quarter glass; the tailgate's glass is nearly upright.
	columns = [((0.95, 0.0), (0.30, 0.0)), ((0.92, 0.42), (0.28, 0.32)), ((0.80, 0.76), (0.20, 0.55)), ((0.70, 0.85), (0.11, 0.67)), ((-0.32, 0.865), (-0.32, 0.68)), ((-0.42, 0.865), (-0.42, 0.68)),
		((-1.22, 0.86), (-1.22, 0.68)), ((-1.32, 0.86), (-1.32, 0.68)), ((-1.82, 0.84), (-1.66, 0.66)), ((-2.0, 0.76), (-1.80, 0.58)), ((-2.05, 0.42), (-1.85, 0.32)), ((-2.06, 0.0), (-1.86, 0.0))]
	PILLARS = (2, 4, 6, 8)  # the spaces between columns that are the A, B, C and D pillars; the rest are glass
	on_roof = lambda x, y: (x, y, roof(x) - ROOF_CAMBER * y * y)
	# The belt: on the middle line at the deck's height, at the sides just over the shoulder.
	belt = [(x, y, deck(x) + (shoulder(x) + 0.02 - deck(x)) * min(1, y / 0.7)) for (x, y), _ in columns]
	edge = [on_roof(x, y) for _, (x, y) in columns]
	# The roof is near flat, so it closes from its edge straight to the middle line (no inner ring, as the Dzire has).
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
		lo, hi = sorted((side * 0.84, side * 0.98))
		parts.append(box(f'mirror {side}', (0.58, lo, 1.07), (0.70, hi, 1.17), BODY))
		# The roof rails: dark bars along the roof's edges, sunk into it so that they stand 0.05 m over its middle.
		lo, hi = sorted((side * 0.56, side * 0.61))
		parts.append(box(f'rail {side}', (-1.70, lo, ROOF_TOP - 0.07), (0.0, hi, RAIL), CLADDING))
		# Black cladding round the arches, proud of the body's side and of the wheel.
		for axle in (FRONT_AXLE, REAR_AXLE):
			arc = [(axle + 0.44 * math.cos(a), R_WHEEL + 0.44 * math.sin(a)) for a in [math.pi * k / 5 for k in range(6)]]
			y0, y1 = sorted((side * 0.6, side * (W / 2 + 0.006)))
			parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.44, 0.22), (axle + 0.44, 0.22)], y0, y1, CLADDING))
	parts += [
		# A small spoiler over the tailgate's glass, carrying on the roof's line.
		box('spoiler', (-1.94, -0.54, 1.525), (-1.82, 0.54, 1.56), BODY),
		box('grille', (N - 0.04, -0.52, 0.50), (N + 0.006, 0.52, 0.80), DARK),
		box('plate front', (N - 0.02, -0.26, 0.36), (N + 0.012, 0.26, 0.47), plate),
		box('plate rear', (T - 0.012, -0.26, 0.56), (T + 0.02, 0.26, 0.67), plate),
	]
	# Wheels: the tyre and a pale wheel face on its outer side, each wheel one object so that it can turn.
	for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
		for side in (1, -1):
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"}', x, side * TRACK_Y, R_WHEEL, TYRE_W, sides=10))
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"} face', x, side * (TRACK_Y + TYRE_W / 2), 0.23, 0.012, sides=6, z=R_WHEEL, colour=GREY))
	finish(name, parts, None, budget=1000)


build('car_creta', WHITE)
