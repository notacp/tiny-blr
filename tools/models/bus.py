"""
BMTC's 12 m city buses as smooth shells (shell.py), one builder for every type: bus_switch_eiv12.py,
bus_volvo_8400.py and bus_tata_starbus_ev.py give it each type's measures, colours, doors and roof. The way was the
Switch's first (16 Dec 2026): a body of rings along x, its front raked and its corners rounded in plan, glass, lamps
and plates as parts of it or laid on it, wheels and door leaves each their own object for the page to move.

Frame and units as common.py: x forward, y left, z up, metres. No generation model is used.
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, beam, box, finish, prism, start, wheel  # noqa: E402
from shell import band, folded, mirrored, patch, skin  # noqa: E402

DOORWAY = '#d9d4c4'
WHITE_ROOF = '#eef0f0'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'
DIVIDER = '#262b33'
BOARD = '#1d2128'
BUMPER, LAMPS, PANEL, GLASS, BOARD_BAND = 0, 1, 2, 3, 4  # the bands of a section, counted from the underside


def build(name, L, W, ROOF, WB, FRONT_OVERHANG, R_WHEEL, body, plate, doors, dividers, pods, lower=None, RAKE=0.3, SILL=1.05, HEAD=2.62, TYRE_W=0.3, budget=1600):
	"""
	One 12 m class city bus as a smooth shell (shell.py), its measures in metres: length L, width W, the roof's height
	ROOF without its pods, wheelbase WB, the front overhang, the wheels' radius; `body` its paint above the window's
	foot and `lower` below it (the same if None); `plate` its plates' colour; `doors` [(name, x from, x to)] on the left;
	`dividers` (left side's x, right side's x) between the windows; `pods` [(x from, x to, width, top, colour)] on the
	roof; RAKE how far the front leans back (m); SILL and HEAD the window band (m up). Parts are named for the page
	(tools/models/pack.mjs partOf).
	"""
	lower = lower or body
	FRONT_AXLE = L / 2 - FRONT_OVERHANG
	REAR_AXLE = FRONT_AXLE - WB
	SIDE = W / 2
	N, T = L / 2, -L / 2  # the nose and the tail (x, m)
	start()

	def section(x, cut=0.0, lean=0.0):
		"""The body's left half at x, underside to roof: `cut` m narrower (the corners in plan), leaning back by `lean` × RAKE at the roof."""
		w = SIDE - cut
		back = lambda z: x - lean * RAKE * max(0.0, z - 0.62) / (ROOF - 0.62)
		return [(back(z), y, z) for y, z in ((w - 0.05, 0.3), (w, 0.62), (w, 0.9), (w, SILL), (w - 0.02, HEAD), (w - 0.05, ROOF - 0.2), (w - 0.17, ROOF - 0.05), (w - 0.42, ROOF))]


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
		return lower if b < GLASS else body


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
		for x in dividers[0] if side > 0 else dividers[1]:
			parts.append(box(f'divider {x} {side}', (x - 0.04, y0, SILL), (x + 0.04, y1, HEAD), DIVIDER))
		# Wheel arches: dark, a little proud of the side.
		for axle in (FRONT_AXLE, REAR_AXLE):
			arc = [(axle + 0.64 * math.cos(a), R_WHEEL + 0.64 * math.sin(a)) for a in [math.pi * k / 8 for k in range(9)]]
			parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.64, 0.27), (axle + 0.64, 0.27)], y0, y1, TYRE))
		# Mirrors hung forward of the windscreen on arms.
		parts.append(beam(f'mirror arm {side}', (N - RAKE - 0.2, side * (SIDE - 0.12), 2.75), (N + 0.2, side * (SIDE + 0.12), 2.4), 0.05, 0.05, DARK))
		parts.append(box(f'mirror {side}', (N + 0.13, side * (SIDE + 0.12) - 0.1, 1.9), (N + 0.25, side * (SIDE + 0.12) + 0.1, 2.45), DARK))
	# Doors on the left: two leaves each, dark glass; low to the 400 mm floor.
	for door, a, b in doors:
		mid = (a + b) / 2
		for k, (u, v) in enumerate(((a, mid), (mid, b))):
			parts.append(box(f'{door} leaf {k}', (u + 0.02, SIDE - 0.3, 0.42), (v - 0.02, SIDE + 0.02, HEAD), DIVIDER, bevel=0.015))
		# The doorway behind the leaves, pale as the lit inside and its step: it shows only when the page slides them apart.
		parts.append(box(f'{door} way', (a + 0.04, SIDE - 0.28, 0.44), (b - 0.04, SIDE + 0.004, HEAD - 0.02), DOORWAY))
	# The roof's pods: batteries and the air-conditioning unit, to POD high.
	for x0, x1, w, top, colour in pods:
		parts.append(box(f'roof pod {x0}', (x0, -w / 2, ROOF - 0.05), (x1, w / 2, top), colour, bevel=0.1))
	parts += [
		box('rear window', (T - 0.012, -(SIDE - 0.35), 1.9), (T + 0.1, SIDE - 0.35, 2.6), DARK),
		box('plate front', (N - 0.05, -0.26, 0.4), (N + 0.012, 0.26, 0.53), plate),
		box('plate rear', (T - 0.012, -0.26, 0.7), (T + 0.05, 0.26, 0.83), plate),
	]
	# Wheels: the tyre and a pale hub, each wheel one object so that it can turn. Single tyres at the rear, as on the type.
	for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
		for side in (1, -1):
			part = f'wheel {end} {"left" if side > 0 else "right"}'
			parts.append(wheel(part, x, side * (SIDE + 0.012 - TYRE_W / 2), R_WHEEL, TYRE_W, sides=14))
			parts.append(wheel(part + ' face', x, side * (SIDE + 0.012), 0.3, 0.014, sides=10, z=R_WHEEL, colour=GREY))
	finish(name, parts, None, budget=budget)
