"""
The Maruti Suzuki Dzire (2024), the usual airport cab in Bengaluru, as a smooth shell (tools/models/shell.py).

Measures, from Maruti Suzuki's own brochure (read 16 Dec 2026; its page 5 is a table, it has no dimension drawing):
  marutisuzuki.com/content/dam/msil/arena/in/en/assets/cars/dzire/brochures/Dzire_brochure_Vertical.pdf
  length 3,995 mm, width 1,735, height 1,525, wheelbase 2,450, ground clearance 163 (unladen),
  tyres 185/65 R15 (0.62 m across).
Not published, estimated from memory of the type's proportions (no photograph or drawing was measured):
  front overhang 0.82 m (so rear 0.725); the cowl 1.0 m up and 1.0 m ahead of the middle; the bonnet's front edge
  0.78 m up; the windscreen's head 0.36 m ahead of the middle and the rear glass's 1.07 m behind it; the boot's deck
  1.06 m up and 0.45 m long; the roof 1.17 m wide against the body's 1.735; every knot of the curves below that is
  not one of the published measures.
Not true to the car, on purpose: the wheels stand 0.787 m out from the middle, so that the tyre's face is just proud
  of the body's side and shows from above (on the car it is some 20 mm inside the wing).

No badge, no lettering, no generation model. The body is pure white (the page multiplies each car by its own
colour). Parts that move or light are their own objects, named for the page: `wheel …`,
`lamp head`, `lamp tail`, `lamp indicator front`, `plate front`, `plate rear`.

Origin: on the ground under its middle. Forward is +x, left is +y.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/car_dzire.py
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

L, W, H = 3.995, 1.735, 1.525
WB, FRONT_OVERHANG, CLEARANCE = 2.45, 0.82, 0.163
R_WHEEL, TYRE_W, TRACK_Y = 0.311, 0.185, 0.787
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB
N, T = L / 2, -L / 2  # the nose and the tail (x, m)

# The body below the glass, as curves along x (m): half its width in plan, its underside, its shoulder (where the
# side turns into the bonnet and the boot's deck) and the height of the bonnet and deck on the middle line.
half_width = curve([(T, 0.60), (T + 0.05, 0.73), (T + 0.2, 0.825), (-1.5, W / 2), (0.9, W / 2), (1.45, 0.855), (1.78, 0.815), (N - 0.06, 0.73), (N, 0.58)])
underside = curve([(T, 0.36), (T + 0.1, 0.30), (-1.7, 0.2), (-1.5, CLEARANCE), (1.5, CLEARANCE), (1.8, 0.2), (N, 0.27)])
shoulder = curve([(T, 0.93), (T + 0.1, 0.99), (-1.5, 1.01), (-0.5, 0.97), (0.99, 0.94), (1.3, 0.905), (1.65, 0.85), (1.88, 0.79), (N, 0.74)])
deck = curve([(T, 0.99), (T + 0.07, 1.055), (-1.5, 1.065), (-1.0, 1.02), (0.5, 1.0), (0.99, 1.0), (1.3, 0.96), (1.65, 0.895), (1.88, 0.83), (N, 0.78)])
# The roof on the middle line, from the windscreen's head to the rear glass's.
roof = curve([(-1.07, 1.43), (-0.75, 1.495), (-0.35, H), (0.0, 1.505), (0.36, 1.455)])
ROOF_CAMBER = 0.15  # the roof falls by this times the square of the distance from the middle (m), 0.06 m at its edge


def section(x):
	"""The body's left half at x, from its underside up to the flat of the bonnet: [(x, y, z), …]."""
	w, z0, zs, zd = half_width(x), underside(x), shoulder(x), deck(x)
	return [(x, 0.80 * w, z0), (x, 0.96 * w, z0 + 0.07), (x, w, z0 + 0.42 * (zs - z0)), (x, 0.985 * w, zs - 0.11), (x, 0.945 * w, zs - 0.02), (x, 0.86 * w, (zs + zd) / 2), (x, 0.45 * w, zd)]


SILL, WAIST, LAMP_BAND = 0, 1, 3  # the bands of a section, counted from the underside: between its points k and k + 1


def build(name, plate):
	start()
	# The ends' faces bow out 0.03 m to the middle line (the folds), which is where the published length is reached.
	BOW = 0.03
	stations = [T + BOW, T + 0.08, T + 0.22, -1.6, REAR_AXLE, -0.3, 0.99, 1.3, 1.6, 1.8, N - 0.08, N - BOW]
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
	# meets the belt (x, y) and the roof's edge (x, y); the height follows the body and the roof.
	columns = [((0.99, 0.0), (0.36, 0.0)), ((0.96, 0.40), (0.34, 0.30)), ((0.84, 0.72), (0.26, 0.50)), ((0.74, 0.81), (0.17, 0.62)), ((-0.24, 0.825), (-0.24, 0.64)), ((-0.34, 0.825), (-0.34, 0.64)),
		((-1.12, 0.81), (-0.86, 0.625)), ((-1.44, 0.70), (-1.00, 0.52)), ((-1.53, 0.38), (-1.06, 0.29)), ((-1.55, 0.0), (-1.07, 0.0))]
	PILLARS = (2, 4, 6)  # the spaces between columns that are the A, B and C pillars; the rest are glass
	on_roof = lambda x, y: (x, y, roof(x) - ROOF_CAMBER * y * y)
	# The belt: on the middle line at the deck's height, at the sides just over the shoulder.
	belt = [(x, y, deck(x) + (shoulder(x) + 0.02 - deck(x)) * min(1, y / 0.7)) for (x, y), _ in columns]
	edge = [on_roof(x, y) for _, (x, y) in columns]
	inner = [on_roof(x, y * 0.55) for _, (x, y) in columns]
	cabin = [mirrored([(x, y * 0.97, z - 0.12) for x, y, z in belt]), mirrored(belt), mirrored(edge), mirrored(inner)]
	cabin.append(folded(cabin[-1]))

	def cabin_paint(i, j):
		if i != 1 or j is None:
			return BODY  # the skirt inside the body, and the roof
		space = min(j, len(cabin[0]) - 1 - j)
		return BODY if space in PILLARS else DARK

	parts.append(skin('cabin', cabin, cabin_paint, sharp=30.0))

	# Lamps: pieces of the body's own corners, in the band under the shoulder. Indicators behind the head lamps.
	middle = (0.0, 0.0, 0.6)
	corner = lambda i0, i1, side: [[(x, side * y, z) for x, y, z in halves[i][LAMP_BAND:LAMP_BAND + 2]] for i in range(i0, i1 + 1)]
	for side in (1, -1):
		parts.append(patch(f'lamp head {side}', corner(len(halves) - 2, len(halves) - 1, side), LAMP, middle))
		parts.append(patch(f'lamp indicator front {side}', corner(len(halves) - 3, len(halves) - 2, side), AMBER_LAMP, middle, lift=0.008))
		parts.append(patch(f'lamp tail {side}', corner(0, 2, side), RED, middle))
		lo, hi = sorted((side * 0.79, side * 0.93))
		parts.append(box(f'mirror {side}', (0.62, lo, 0.99), (0.74, hi, 1.08), BODY))
		# Dark arches behind the wheels, a little proud of the body's side.
		for axle in (FRONT_AXLE, REAR_AXLE):
			arc = [(axle + 0.37 * math.cos(a), R_WHEEL + 0.37 * math.sin(a)) for a in [math.pi * k / 5 for k in range(6)]]
			y0, y1 = sorted((side * 0.6, side * (W / 2 + 0.004)))
			parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.37, 0.2), (axle + 0.37, 0.2)], y0, y1, TYRE))
	parts += [
		box('grille', (N - 0.04, -0.4, 0.44), (N + 0.006, 0.4, 0.6), DARK),
		box('plate front', (N - 0.02, -0.26, 0.36), (N + 0.012, 0.26, 0.47), plate),
		box('plate rear', (T - 0.012, -0.26, 0.58), (T + 0.02, 0.26, 0.69), plate),
	]
	# Wheels: the tyre and a pale wheel face on its outer side, each wheel one object so that it can turn.
	for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
		for side in (1, -1):
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"}', x, side * TRACK_Y, R_WHEEL, TYRE_W, sides=10))
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"} face', x, side * (TRACK_Y + TYRE_W / 2), 0.2, 0.012, sides=6, z=R_WHEEL, colour=GREY))
	finish(name, parts, None, budget=1000)


# A private car's plates are white; a cab's, a commercial vehicle's, yellow (plain colours, no lettering).
build('car_dzire', WHITE)
build('car_dzire_cab', YELLOW)
