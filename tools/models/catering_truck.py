"""
The catering truck, in two pieces: the truck (catering_truck.glb) and its van body, down for driving
(catering_truck_box.glb). The page lifts the body to the door sill and runs it forward over the cab once the truck
has stopped (docs/BLEND.md §3.5), so the two share one origin, and FORWARD below is also in public/aircraft3d.js.
docs/MODELS.md §3.

Type: Mallaghan CT6000. Measures: 8.735 m long, 2.5 m wide, 3.8 m high with the body down (Aviaco GSE's listing,
aviaco-gse.com/catalogue/mallaghan-ct6000, read 4 Dec 2026). The split of that length between cab and body, and
the scissor's shape, are from memory of the type. On the real truck only the front platform runs out over the cab;
here the whole body does, as one piece: a stand-in that reads the same from above.

Origin: on the ground under the truck's middle. Forward (+x) is the cab, which noses up to the aircraft.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, CREAM, DARK, GREEN, GREY, WHITE, YELLOW, beacon, beam, box, finish, start, wheel  # noqa: E402

FLOOR = 1.22  # the body's floor with the body down (m)
FORWARD = 2.4  # how far the body runs forward once it is up (m)

start()
parts = [
	box('chassis', (-4.3, -1.1, 0.5), (2.3, 1.1, FLOOR - 0.02), DARK),
	box('cab', (2.2, -1.2, 0.45), (4.37, 1.2, 2.45), GREEN, bevel=0.08),
	box('windscreen', (4.3, -1.05, 1.45), (4.39, 1.05, 2.25), DARK),
	box('beacon lamp', (3.2, -0.08, 2.44), (3.36, 0.08, 2.57), AMBER),
	# The scissor that lifts the body: it stands inside the body until the body goes up.
	beam('scissor a', (-2.6, 0, FLOOR - 0.1), (0.6, 0, FLOOR + 2.1), 1.6, 0.14, GREY),
	beam('scissor b', (0.6, 0, FLOOR - 0.1), (-2.6, 0, FLOOR + 2.1), 1.5, 0.14, GREY),
]
for side in (1, -1):
	for x in (-3.0, 3.3):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.0, 0.5, 0.34))
finish('catering_truck', parts, beacon(3.28, 0, 2.57), budget=800)

start()
parts = [
	box('body', (-4.3, -1.25, FLOOR), (2.0, 1.25, 3.8), CREAM, bevel=0.06),
	box('stripe', (-4.2, -1.27, 2.2), (1.9, 1.27, 2.5), GREEN),
	box('door', (1.95, -0.6, FLOOR + 0.1), (2.02, 0.6, 3.3), DARK),
	box('platform', (1.95, -1.25, FLOOR), (2.18, 1.25, FLOOR + 0.1), GREY),
]
for side in (1, -1):
	parts.append(beam(f'platform rail {side}', (2.12, side * 1.2, FLOOR + 0.08), (2.12, side * 1.2, FLOOR + 1.1), 0.07, 0.07, YELLOW))
finish('catering_truck_box', parts, None, budget=400)
