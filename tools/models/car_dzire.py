"""
A compact saloon, the usual airport cab in Bengaluru: built to the Maruti Suzuki Dzire (2024).

Measures, from Maruti Suzuki's own brochures (read 15 Dec 2026):
  marutisuzuki.com/content/dam/msil/arena/in/en/assets/cars/dzire/documents/Arena-Dzire-Brochure.pdf
  and .../dzire/brochures/Dzire_brochure_Vertical.pdf
  length 3,995 mm, width 1,735, height 1,525, wheelbase 2,450, tyres 185/65 R15 (0.62 m across; 165/80 R14 on the
  steel-wheeled trims).
Not published, estimated from the type's proportions: front overhang 0.82 m (so rear 0.725), ground clearance
0.17 m, the line of the bonnet, glass and boot, the track (wheels 0.735 m out from the middle).

No badge, no lettering. The body is pure white: the page multiplies each car by its own colour, so the glass, tyres
and trim stay dark. Parts that move or light are their own objects, named for the page: `wheel …` (each turns about
its own axle; the front pair steers), `lamp head`, `lamp tail`, `lamp indicator …`, `plate front`, `plate rear`.

Made with no generation model: this is the scripted version, and its renders are the input pictures for the
generated ones (docs/MODELS.md, Claude outputs/generation-services.md).

Origin: on the ground under its middle. Forward is +x, left is +y.
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, WHITE, YELLOW, beam, box, finish, loft, prism, rounded, start, wheel  # noqa: E402

BODY = '#ffffff'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'

L, W, H = 3.995, 1.735, 1.525
WB, FRONT_OVERHANG = 2.45, 0.82
R_WHEEL, TYRE_W, TRACK_Y = 0.311, 0.185, 0.735
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB


def build(name, plate):
	start()
	# The body below the glass, rear to front: (x, underside, top, width).
	body = [(-L / 2, 0.33, 0.95, 1.56), (-1.94, 0.25, 0.99, 1.66), (-1.75, 0.18, 1.01, 1.71), (-1.45, 0.17, 1.0, W), (-0.9, 0.17, 0.97, W), (0.0, 0.17, 0.96, W),
		(0.85, 0.17, 0.94, W), (1.3, 0.17, 0.86, 1.73), (1.65, 0.2, 0.79, 1.70), (1.88, 0.25, 0.73, 1.63), (L / 2, 0.32, 0.65, 1.50)]
	parts = [loft('body', [(x, rounded(w, z0, z1, 0.12, 0.05)) for x, z0, z1, w in body], BODY)]
	# The glass, from the foot of the rear glass to the foot of the windscreen: (x, foot, top), narrowing upwards.
	glass = [(-1.45, 0.985, 1.0), (-1.2, 0.975, 1.25), (-0.9, 0.965, 1.47), (-0.6, 0.96, 1.51), (0.0, 0.955, H), (0.25, 0.95, 1.47), (0.55, 0.945, 1.25), (0.85, 0.935, 0.95)]
	parts.append(loft('glass', [(x, rounded(1.62, z0, z1, 0.15, 0.0, 0.17)) for x, z0, z1 in glass], DARK))
	# The roof's skin over the glass, and the pillars that frame it.
	roof = [(-0.78, 1.47, 1.49), (-0.6, 1.495, 1.517), (0.0, 1.508, 1.53), (0.18, 1.475, 1.50)]
	parts.append(loft('roof', [(x, rounded(1.3, z0, z1, 0.05, 0.0)) for x, z0, z1 in roof], BODY))
	for side in (1, -1):
		parts.append(beam(f'a pillar {side}', (0.86, side * 0.79, 0.94), (0.16, side * 0.62, 1.49), 0.07, 0.06, BODY))
		parts.append(beam(f'b pillar {side}', (-0.35, side * 0.795, 0.965), (-0.35, side * 0.635, 1.51), 0.08, 0.05, BODY))
		parts.append(beam(f'c pillar {side}', (-1.42, side * 0.78, 0.99), (-0.8, side * 0.625, 1.49), 0.22, 0.05, BODY))
		parts.append(box(f'mirror {side}', (0.55, side * 0.86 - 0.055, 0.98), (0.68, side * 0.86 + 0.055, 1.07), BODY))
		# Dark arches behind the wheels, a little proud of the body's side.
		for axle in (FRONT_AXLE, REAR_AXLE):
			arc = [(axle + 0.37 * math.cos(a), 0.31 + 0.37 * math.sin(a)) for a in [math.pi * k / 6 for k in range(7)]]
			y0, y1 = side * 0.862, side * 0.872
			parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.37, 0.2), (axle + 0.37, 0.2)], min(y0, y1), max(y0, y1), TYRE))
	# Lamps, grille, bumpers' lower lips and plates: plain colours, no lettering.
	for side in (1, -1):
		lo, hi = sorted((side * 0.5, side * 0.79))
		parts.append(box(f'lamp head {side}', (1.84, lo, 0.6), (1.985, hi, 0.71), LAMP))
		parts.append(box(f'lamp tail {side}', (-1.995, lo, 0.82), (-1.9, hi, 0.94), RED))
		lo, hi = sorted((side * 0.79, side * 0.84))
		parts.append(box(f'lamp indicator front {side}', (1.78, lo, 0.6), (1.9, hi, 0.68), AMBER_LAMP))
	parts += [
		box('grille', (1.97, -0.42, 0.42), (2.005, 0.42, 0.6), DARK),
		box('front lip', (1.9, -0.68, 0.26), (2.0, 0.68, 0.33), DARK),
		box('rear lip', (-2.0, -0.7, 0.3), (-1.92, 0.7, 0.38), DARK),
		box('plate front', (1.998, -0.26, 0.335), (2.012, 0.26, 0.445), plate),
		box('plate rear', (-2.012, -0.26, 0.56), (-1.995, 0.26, 0.68), plate),
	]
	# Wheels: the tyre and a pale wheel face on its outer side, each wheel one object so that it can turn.
	for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
		for side in (1, -1):
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"}', x, side * TRACK_Y, R_WHEEL, TYRE_W, sides=10))
			parts.append(wheel(f'wheel {end} {"left" if side > 0 else "right"} face', x, side * (TRACK_Y + TYRE_W / 2), 0.19, 0.01, sides=8, z=R_WHEEL, colour=GREY))
	finish(name, parts, None, budget=1000)


build('car_dzire', WHITE)
build('car_dzire_cab', YELLOW)
