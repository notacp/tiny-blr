"""
BMTC's AC electric airport bus (Vayu Vajra), the Switch Mobility EiV 12 low floor, as a smooth shell
(tools/models/shell.py).

Which body: BMTC's 320 leased AC electric buses (85 for the airport routes, the first on 14 Aug 2025) are described
by Deccan Herald (15 Aug 2025) and The Hindu (14 Aug 2025) as 12 m, 400 mm low floor, 283 kWh, kneeling, with a ramp:
the EiV 12 Low Floor by its figures; no article names the variant.

Measures, from Switch's own brochure (read 16 Dec 2026; its page 8 is a table, it has no dimension drawing):
  switchmobilityev.com/themes/custom/switchmobility/resources/pdf/EiV-12-Brochure.pdf
  length 12,000 mm, width 2,550, height 3,500 (over the roof's pods), wheelbase 6,320, floor 400,
  tyres 295/80 R22.5 (1.04 m across).
Not published, estimated (no photograph or drawing was measured): front overhang 2.6 m
  (so rear 3.08), the roof 3.1 m up without its pods, the pods' layout, the doors' widths and places (on the left,
  as India drives), the windscreen's rake (0.3 m). Estimated here: the window band from 1.05 to 2.62 m up, the
  corners' rounding in plan (0.28 m at the front, 0.15 m at the rear), the front's bow (0.07 m).
Not true to the bus, on purpose: the tyres' faces stand 12 mm proud of the body's side, so that the wheels show from
  above (on the bus they are set in); the dividers between the windows are drawn darker than the glass.
Colour: blue, as Vayu Vajra buses are painted (Wikipedia, Vayu Vajra); the electric ones' own colour was not found
  in any news or official source. Plates green (a commercial electric vehicle), plain. No lettering, no logo, no
  generation model.

Parts that move or light are their own objects, named for the page: `wheel …`,
`door front`, `door middle` (two leaves each), `lamp head`, `lamp tail`, `lamp indicator front`, `plate front`,
`plate rear`.

Origin: on the ground under its middle. Forward is +x, left is +y.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/bus_switch_eiv12.py
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, beam, box, finish, prism, start, wheel  # noqa: E402
from shell import band, folded, mirrored, patch, skin  # noqa: E402

DOORWAY = '#d9d4c4'
BLUE_BODY = '#2f63a8'
WHITE_ROOF = '#eef0f0'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'
PLATE = '#2e8b4a'
DIVIDER = '#262b33'
BOARD = '#1d2128'

L, W = 12.0, 2.55
ROOF, POD = 3.1, 3.5
WB, FRONT_OVERHANG = 6.32, 2.6
R_WHEEL, TYRE_W = 0.52, 0.3
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB
SIDE = W / 2
N, T = L / 2, -L / 2  # the nose and the tail (x, m)
RAKE = 0.3  # how far the front leans back between the bumper's top and the roof (m)
SILL, HEAD = 1.05, 2.62  # the window band's foot and head (m up)
BUMPER, LAMPS, PANEL, GLASS, BOARD_BAND = 0, 1, 2, 3, 4  # the bands of a section, counted from the underside

start()


def section(x, cut=0.0, lean=0.0):
	"""The body's left half at x, underside to roof: `cut` m narrower (the corners in plan), leaning back by `lean` × RAKE at the roof."""
	w = SIDE - cut
	back = lambda z: x - lean * RAKE * max(0.0, z - 0.62) / (ROOF - 0.62)
	return [(back(z), y, z) for y, z in ((w - 0.05, 0.3), (w, 0.62), (w, 0.9), (w, SILL), (w - 0.02, HEAD), (w - 0.05, 2.9), (w - 0.17, 3.05), (w - 0.42, ROOF))]


# Rear to front: the tail's corners, the first window, the straight side, the front's corners.
FRONT_BOW, REAR_BOW = 0.07, 0.03
halves = [section(T + REAR_BOW, 0.15), section(T + 0.12, 0.05), section(T + 0.4), section(-5.55), section(N - 0.9), section(N - 0.5, 0.0, 1), section(N - 0.2, 0.08, 1), section(N - FRONT_BOW, 0.28, 1)]
rings = [mirrored(h) for h in halves]
rings = [folded(rings[0], -REAR_BOW)] + rings + [folded(rings[-1], FRONT_BOW)]
FIRST_WINDOW, PILLAR, FACE = 4, len(rings) - 3, len(rings) - 2  # intervals: the glass starts, the front's corner post, the front's face


def paint(i, j):
	b = band(j, len(rings[0]))
	if b in (5, 6, -2):
		return WHITE_ROOF
	if b == BUMPER and (i <= 1 or i >= PILLAR):
		return DARK
	if b == GLASS and i >= FIRST_WINDOW and i != PILLAR:
		return DARK
	if b == BOARD_BAND and i == FACE:
		return BOARD
	return BLUE_BODY


parts = [skin('body', rings, paint, sharp=50.0)]
middle = (0.0, 0.0, 1.5)
# Lamps: pieces of the body's own corners. A point of the face, `share` of the way from its edge to the middle line.
on_face = lambda ring, fold, k, share: tuple(a + (b - a) * share for a, b in zip(ring[k], fold[k]))
front_fold, rear_fold = folded(halves[-1], FRONT_BOW), folded(halves[0], -REAR_BOW)
for side in (1, -1):
	flip = lambda pts: [(x, side * y, z) for x, y, z in pts]
	parts.append(patch(f'lamp head {side}', [flip(halves[-1][1:3]), flip([on_face(halves[-1], front_fold, k, 0.45) for k in (1, 2)])], LAMP, middle, lift=0.015))
	parts.append(patch(f'lamp indicator front {side}', [flip(halves[-2][1:3]), flip(halves[-1][1:3])], AMBER_LAMP, middle, lift=0.012))
	parts.append(patch(f'lamp tail {side}', [flip(halves[1][1:4]), flip(halves[0][1:4]), flip([on_face(halves[0], rear_fold, k, 0.2) for k in (1, 2, 3)])], RED, middle, lift=0.015))
	y0, y1 = sorted((side * (SIDE - 0.3), side * (SIDE + 0.006)))
	# Dividers between the windows, a little proud of the glass and darker than it.
	for x in (-4.3, -3.05, -1.8, 1.7, 2.85) if side > 0 else (-4.3, -3.05, -1.8, -0.55, 0.7, 1.95, 3.2, 4.45):
		parts.append(box(f'divider {x} {side}', (x - 0.04, y0, SILL), (x + 0.04, y1, HEAD), DIVIDER))
	# Wheel arches: dark, a little proud of the side.
	for axle in (FRONT_AXLE, REAR_AXLE):
		arc = [(axle + 0.64 * math.cos(a), R_WHEEL + 0.64 * math.sin(a)) for a in [math.pi * k / 8 for k in range(9)]]
		parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.64, 0.27), (axle + 0.64, 0.27)], y0, y1, TYRE))
	# Mirrors hung forward of the windscreen on arms.
	parts.append(beam(f'mirror arm {side}', (N - RAKE - 0.2, side * (SIDE - 0.12), 2.75), (N + 0.2, side * (SIDE + 0.12), 2.4), 0.05, 0.05, DARK))
	parts.append(box(f'mirror {side}', (N + 0.13, side * (SIDE + 0.12) - 0.1, 1.9), (N + 0.25, side * (SIDE + 0.12) + 0.1, 2.45), DARK))
# Doors on the left: two leaves each, dark glass; low to the 400 mm floor.
for name, a, b in (('door front', 4.15, 5.45), ('door middle', -0.85, 0.55)):
	mid = (a + b) / 2
	for k, (u, v) in enumerate(((a, mid), (mid, b))):
		parts.append(box(f'{name} leaf {k}', (u + 0.02, SIDE - 0.3, 0.42), (v - 0.02, SIDE + 0.02, HEAD), DIVIDER, bevel=0.015))
	# The doorway behind the leaves, pale as the lit inside and its step: it shows only when the page slides them apart.
	parts.append(box(f'{name} way', (a + 0.04, SIDE - 0.28, 0.44), (b - 0.04, SIDE + 0.004, HEAD - 0.02), DOORWAY))
# The roof's pods: batteries and the air-conditioning unit, to POD high.
for x0, x1, w in ((-5.3, -2.2, 1.9), (-1.6, 0.8, 1.9), (1.4, 3.6, 1.6)):
	parts.append(box(f'roof pod {x0}', (x0, -w / 2, ROOF - 0.05), (x1, w / 2, POD), WHITE_ROOF if x0 > 1 else GREY, bevel=0.1))
parts += [
	box('rear window', (T - 0.012, -(SIDE - 0.35), 1.9), (T + 0.1, SIDE - 0.35, 2.6), DARK),
	box('plate front', (N - 0.05, -0.26, 0.4), (N + 0.012, 0.26, 0.53), PLATE),
	box('plate rear', (T - 0.012, -0.26, 0.7), (T + 0.05, 0.26, 0.83), PLATE),
]
# Wheels: the tyre and a pale hub, each wheel one object so that it can turn. Single tyres at the rear, as on the type.
for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
	for side in (1, -1):
		name = f'wheel {end} {"left" if side > 0 else "right"}'
		parts.append(wheel(name, x, side * (SIDE + 0.012 - TYRE_W / 2), R_WHEEL, TYRE_W, sides=14))
		parts.append(wheel(name + ' face', x, side * (SIDE + 0.012), 0.3, 0.014, sides=10, z=R_WHEEL, colour=GREY))
finish('bus_switch_eiv12', parts, None, budget=1600)
