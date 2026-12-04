"""
The fuel hydrant dispenser (docs/MODELS.md §3): it pumps from the hydrant in the apron, and carries no tank.

Type: Rohr AHD. Measures: about 7.5 m long, 3.0 m wide, 2.55 m high (Rohr's page for the AHD,
rohr-spezialfahrzeuge.com/en/aircraft-refuelling-vehicles/hydrant-dispenser-ahd, read 4 Dec 2026). The lay-out on
the deck (filter vessel, hose reel, the lifting platform stowed at the rear) is from memory of the kind.

Origin: on the ground under its middle. Forward is +x, the cab.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, RED, RUST, WHITE, YELLOW, beacon, beam, box, finish, start, wheel  # noqa: E402

start()
parts = [
	box('chassis', (-3.7, -1.4, 0.45), (3.75, 1.4, 1.05), RUST, bevel=0.06),
	box('cab', (1.9, -1.45, 1.03), (3.75, 1.45, 2.45), RUST, bevel=0.08),
	box('windscreen', (3.7, -1.25, 1.55), (3.78, 1.25, 2.25), DARK),
	box('beacon lamp', (2.7, -0.08, 2.44), (2.86, 0.08, 2.57), AMBER),
	# On the deck: the filter vessel, the hose reel, and the lifting platform with its rails, stowed.
	box('vessel', (0.2, -1.1, 1.03), (1.7, -0.1, 2.1), GREY, bevel=0.12),
	wheel('reel', 0.95, 0.75, 0.55, 0.6, z=1.6, colour=RED),
	box('reel stand', (0.6, 0.4, 1.03), (1.3, 1.1, 1.25), DARK),
	box('platform', (-3.5, -1.3, 1.03), (-0.4, 1.3, 1.3), GREY),
	box('coupling', (-0.3, -1.3, 1.03), (0.1, -0.7, 1.5), RED),
]
for side in (1, -1):
	parts.append(beam(f'rail {side}', (-3.45, side * 1.26, 2.3), (-0.45, side * 1.26, 2.3), 0.07, 0.07, YELLOW))
	for x in (-3.4, -1.95, -0.5):
		parts.append(beam(f'post {side} {x}', (x, side * 1.26, 1.28), (x, side * 1.26, 2.32), 0.06, 0.06, YELLOW))
	for x in (-2.4, 2.6):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.2, 0.5, 0.34))
finish('fuel_dispenser', parts, beacon(2.78, 0, 2.57), budget=800)
