"""
BMTC's AC electric airport bus (Vayu Vajra): built to the Switch Mobility EiV 12, low floor.

Which body: BMTC's 320 leased AC electric buses (85 for the airport routes, the first on 14 Aug 2025) are described
by Deccan Herald (15 Aug 2025) and The Hindu (14 Aug 2025) as 12 m, 400 mm low floor, 283 kWh, kneeling, with a ramp:
the EiV 12 Low Floor by its figures; no article names the variant.
Measures, from Switch's own brochure (read 15 Dec 2026):
  switchmobilityev.com/themes/custom/switchmobility/resources/pdf/EiV-12-Brochure.pdf
  length 12,000 mm, width 2,550, height 3,500 (over the roof's battery and air-conditioning pods), wheelbase 6,320,
  floor 400 mm, tyres 295/80 R22.5 (1.04 m across).
Not published, estimated: front overhang 2.6 m (so rear 3.08), the roof's height without its pods (3.1 m), the pods'
layout, door widths and places (one ahead of the front axle and one between the axles, on the left as India drives,
as on the type's photographs), the windscreen's rake.
Colour: blue, as Vayu Vajra buses are painted (Wikipedia, Vayu Vajra); the electric ones' own colour was not found
in any news or official source. No lettering, no logo.

Parts that move or light are their own objects, named for the page: `wheel …`, `door front`, `door middle` (each
two leaves that slide open), `lamp head`, `lamp tail`, `lamp indicator …`, `plate front`, `plate rear` (green with
yellow letters: a commercial electric vehicle; plain colour here).

Made with no generation model: this is the scripted version, and its renders are the input pictures for the
generated ones.

Origin: on the ground under its middle. Forward is +x, left is +y.
"""
import math
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, TYRE, beam, box, finish, loft, prism, rounded, start, wheel  # noqa: E402

BLUE_BODY = '#2f63a8'
WHITE_ROOF = '#eef0f0'
LAMP = '#f6f1dc'
AMBER_LAMP = '#f0a030'
PLATE = '#2e8b4a'

L, W = 12.0, 2.55
ROOF, POD = 3.1, 3.5
WB, FRONT_OVERHANG = 6.32, 2.6
R_WHEEL, TYRE_W = 0.52, 0.3
FRONT_AXLE = L / 2 - FRONT_OVERHANG
REAR_AXLE = FRONT_AXLE - WB
SIDE = W / 2

start()
# The front leans back RAKE m from the bumper's top (0.62 m up) to the roof: where it is at height z.
RAKE = 0.3
face = lambda z: L / 2 - RAKE * (z - 0.62) / (ROOF - 0.02 - 0.62)
# The body, rear to front: (x, underside, top, width); its last sections follow the raked front.
body = [(-L / 2, 0.32, ROOF - 0.05, W - 0.1), (-L / 2 + 0.12, 0.3, ROOF, W), (L / 2 - 0.4, 0.3, ROOF, W), (L / 2 - 0.3, 0.3, ROOF - 0.02, W - 0.02),
	(L / 2 - 0.2, 0.3, 2.27, W - 0.04), (L / 2 - 0.1, 0.3, 1.43, W - 0.06), (L / 2, 0.32, 0.62, W - 0.12)]
parts = [loft('body', [(x, rounded(w, z0, z1, 0.18, 0.06)) for x, z0, z1, w in body], BLUE_BODY)]
parts.append(loft('roof', [(x, rounded(W - 0.08, ROOF - 0.06, ROOF + 0.02, 0.06, 0.0)) for x in (-L / 2 + 0.15, L / 2 - 0.45)], WHITE_ROOF))
# The raked windscreen and the destination board over it, then the rear window.
on_face = lambda z0, z1: [(face(z0) + 0.015, z0), (face(z1) + 0.015, z1), (face(z1) - 0.02, z1), (face(z0) - 0.02, z0)]
parts.append(prism('windscreen', on_face(0.95, 2.62), -(SIDE - 0.1), SIDE - 0.1, DARK))
parts.append(prism('destination board', on_face(2.66, 2.98), -(SIDE - 0.25), SIDE - 0.25, '#1d2128'))
parts.append(box('rear window', (-L / 2 - 0.01, -(SIDE - 0.25), 1.9), (-L / 2 + 0.05, SIDE - 0.25, 2.75), DARK))
# Side glass: one long band each side, broken by the doors on the left.
for side in (1, -1):
	y0, y1 = sorted((side * (SIDE - 0.02), side * (SIDE + 0.012)))
	spans = [(-5.6, -0.85), (0.55, 4.0)] if side > 0 else [(-5.6, 5.55)]
	for k, (a, b) in enumerate(spans):
		parts.append(box(f'windows {side} {k}', (a, y0, 1.15), (b, y1, 2.75), DARK))
	# Wheel arches: dark, a little proud of the side.
	for axle in (FRONT_AXLE, REAR_AXLE):
		arc = [(axle + 0.66 * math.cos(a), 0.5 + 0.66 * math.sin(a)) for a in [math.pi * k / 6 for k in range(7)]]
		parts.append(prism(f'arch {axle:.2f} {side}', arc + [(axle - 0.66, 0.3), (axle + 0.66, 0.3)], min(side * (SIDE - 0.01), side * (SIDE + 0.008)), max(side * (SIDE - 0.01), side * (SIDE + 0.008)), TYRE))
	# Mirrors hung forward of the windscreen on arms.
	parts.append(beam(f'mirror arm {side}', (face(2.6) - 0.05, side * (SIDE - 0.05), 2.6), (L / 2 + 0.22, side * (SIDE + 0.12), 2.35), 0.05, 0.05, DARK))
	parts.append(box(f'mirror {side}', (L / 2 + 0.15, side * (SIDE + 0.12) - 0.1, 1.85), (L / 2 + 0.27, side * (SIDE + 0.12) + 0.1, 2.4), DARK))
# Doors on the left: two leaves each, dark glass; low to the 400 mm floor.
for name, a, b in (('door front', 4.15, 5.45), ('door middle', -0.85, 0.55)):
	mid = (a + b) / 2
	for k, (u, v) in enumerate(((a, mid), (mid, b))):
		parts.append(box(f'{name} leaf {k}', (u + 0.02, SIDE - 0.01, 0.42), (v - 0.02, SIDE + 0.025, 2.75), '#262b33'))
# The roof's pods: batteries and the air-conditioning unit, to POD high.
for x0, x1, w in ((-5.3, -2.2, 1.9), (-1.6, 0.8, 1.9), (1.4, 3.6, 1.6)):
	parts.append(loft(f'roof pod {x0}', [(x, rounded(w, ROOF - 0.02, POD, 0.12, 0.0)) for x in (x0, x0 + 0.25, x1 - 0.25, x1)], WHITE_ROOF if x0 > 1 else GREY))
# Bumpers, lamps and plates.
parts += [
	box('front bumper', (L / 2 - 0.1, -(SIDE - 0.05), 0.3), (L / 2 + 0.06, SIDE - 0.05, 0.62), DARK),
	box('rear bumper', (-L / 2 - 0.06, -(SIDE - 0.05), 0.3), (-L / 2 + 0.1, SIDE - 0.05, 0.6), DARK),
	box('plate front', (L / 2 + 0.06, -0.26, 0.42), (L / 2 + 0.075, 0.26, 0.55), PLATE),
	box('plate rear', (-L / 2 - 0.015, -0.26, 0.7), (-L / 2 + 0.005, 0.26, 0.83), PLATE),
]
for side in (1, -1):
	lo, hi = sorted((side * 0.75, side * 1.15))
	parts.append(box(f'lamp head {side}', (L / 2 - 0.03, lo, 0.68), (L / 2 + 0.02, hi, 0.86), LAMP))
	lo, hi = sorted((side * 1.0, side * 1.22))
	parts.append(box(f'lamp tail {side}', (-L / 2 - 0.02, lo, 0.75), (-L / 2 + 0.03, hi, 1.6), RED))
	parts.append(box(f'lamp indicator front {side}', (L / 2 - 0.03, side * 0.6 - 0.07, 0.68), (L / 2 + 0.02, side * 0.6 + 0.07, 0.86), AMBER_LAMP))
# Wheels: the tyre and a pale hub, each wheel one object so that it can turn. Single tyres at the rear, as on the type.
for x, end in ((FRONT_AXLE, 'front'), (REAR_AXLE, 'rear')):
	for side in (1, -1):
		name = f'wheel {end} {"left" if side > 0 else "right"}'
		parts.append(wheel(name, x, side * (SIDE - 0.2), R_WHEEL, TYRE_W, sides=12))
		parts.append(wheel(name + ' face', x, side * (SIDE - 0.045), 0.3, 0.01, sides=10, z=R_WHEEL, colour=GREY))
finish('bus_switch_eiv12', parts, None, budget=1600)
