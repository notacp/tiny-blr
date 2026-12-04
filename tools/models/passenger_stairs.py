"""
The passenger stairs, set to a narrowbody's door (docs/MODELS.md §3).

Type: TLD ABS-580, self-propelled. Measures: 7.85 m long, 2.49 m wide, 3.65 m high; the platform from 2.2 m to
5.8 m (Aviaco GSE's listing, aviaco-gse.com/ground-support-equipment/aircraft-passenger-stairs/tld-abs-580, read
4 Dec 2026). Drawn with the platform at 3.4 m, an A320's door sill. No canopy. The cab's place under the platform
and the stair's width (1.5 m, TLD's figure) are as the type has them; the step count is cut to eight so that
steps read at 8 px/m.

Origin: on the ground under the chassis's middle. Forward is +x: the platform's edge, which goes to the door.
One state only, at the door: the page has nowhere yet that it travels.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, SLATE, WHITE, YELLOW, beacon, beam, box, finish, prism, start, wheel  # noqa: E402

start()
TOP = 3.4  # the platform's height (m)
FOOT = (-3.9, 0.55)  # where the stair starts (x, height)
HEAD = 2.3  # the x at which it reaches the platform
STEPS = 8
run, rise = (HEAD - FOOT[0]) / STEPS, (TOP - FOOT[1]) / STEPS
# The stair from the side: treads going up, then back down along its underside.
flight = [(FOOT[0], FOOT[1] - 0.25)]
for k in range(STEPS):
	flight += [(FOOT[0] + k * run, FOOT[1] + (k + 1) * rise), (FOOT[0] + (k + 1) * run, FOOT[1] + (k + 1) * rise)]
flight += [(HEAD, TOP - 0.5)]
parts = [
	box('chassis', (-3.6, -1.2, 0.3), (3.6, 1.2, 0.85), SLATE, bevel=0.05),
	box('cab', (2.3, -1.15, 0.83), (3.55, 0.0, 2.05), SLATE, bevel=0.05),
	box('cab glass', (2.5, -1.17, 1.3), (3.57, -0.1, 1.9), DARK),
	box('beacon lamp', (2.8, -0.65, 2.04), (2.96, -0.49, 2.17), AMBER),
	prism('flight', flight, -0.75, 0.75, GREY),
	box('platform', (HEAD - 0.05, -1.24, TOP - 0.14), (3.95, 1.24, TOP), GREY),
	box('mast', (1.2, -0.5, 0.83), (1.9, 0.5, TOP - 0.45), DARK),
	beam('strut', (-1.6, 0, 0.83), (-0.4, 0, 1.75), 0.9, 0.12, DARK),
]
for side in (1, -1):
	parts.append(beam(f'rail {side}', (FOOT[0], side * 0.8, FOOT[1] + 1.0), (HEAD, side * 0.8, TOP + 1.0), 0.07, 0.07, YELLOW))
	parts.append(beam(f'panel {side}', (FOOT[0], side * 0.78, FOOT[1] + 0.45), (HEAD, side * 0.78, TOP + 0.45), 0.05, 1.0, WHITE))
	parts.append(beam(f'platform rail {side}', (HEAD, side * 1.2, TOP + 1.0), (3.9, side * 1.2, TOP + 1.0), 0.07, 0.07, YELLOW))
	for x in (HEAD + 0.05, 3.85):
		parts.append(beam(f'platform post {side} {x}', (x, side * 1.2, TOP - 0.02), (x, side * 1.2, TOP + 1.02), 0.06, 0.06, YELLOW))
	for x in (-2.5, 2.4):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.1, 0.42, 0.3))
finish('passenger_stairs', parts, beacon(2.88, -0.57, 2.17), budget=800)
