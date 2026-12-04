"""
The baggage tractor (docs/MODELS.md §3).

Type: TLD JET-16, an electric tow tractor. Measures: 2.91 m long, 1.36 m wide, 1.86 m high (a dealer's listing of a
2015 JET-16, truck1.eu/municipal-special-vehicles/baggage-tractors/tld-tractor-jet16-a4509882.html, read 4 Dec 2026).
The open cab at the front under a roof on four posts, the flat deck behind and the hitch are from memory of the type.

Origin: on the ground under its middle. Forward is +x; the hitch is at the rear.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, ORANGE, WHITE, YELLOW, beacon, beam, box, finish, start, wheel  # noqa: E402

start()
parts = [
	box('body', (-1.45, -0.68, 0.24), (1.45, 0.68, 0.86), ORANGE, bevel=0.05),
	box('deck', (-1.4, -0.6, 0.84), (-0.3, 0.6, 0.98), GREY),
	box('seat', (-0.28, -0.52, 0.84), (0.22, 0.52, 1.2), DARK),
	box('dash', (0.95, -0.6, 0.84), (1.3, 0.6, 1.22), DARK),
	box('roof', (-0.4, -0.68, 1.76), (1.4, 0.68, 1.86), WHITE, bevel=0.03),
	box('beacon lamp', (0.4, -0.08, 1.85), (0.56, 0.08, 1.98), AMBER),
	box('hitch', (-1.63, -0.09, 0.32), (-1.43, 0.09, 0.46), DARK),
]
for x in (-0.3, 1.3):
	for side in (1, -1):
		parts.append(beam(f'post {x} {side}', (x, side * 0.62, 0.84), (x, side * 0.62, 1.78), 0.07, 0.07, YELLOW))
for x in (-0.85, 0.85):
	for side in (1, -1):
		parts.append(wheel(f'wheel {x} {side}', x, side * 0.6, 0.3, 0.22, sides=8))
finish('baggage_tractor', parts, beacon(0.48, 0, 1.98), budget=400)
