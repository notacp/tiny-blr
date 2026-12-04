"""
The baggage cart, loaded (docs/MODELS.md §3).

Type: a closed four-wheel baggage trailer. Measures: 3.84 m long with its drawbar, 1.5 m wide, 1.97 m high; the
platform 2.5 m by 1.5 m, 0.56 m above the ground (ETW International's closed airport baggage trailer,
etwinternational.com/2-2-closed-airport-baggage-cart-124173.html, read 4 Dec 2026). Drawn with its side curtains
open, so that the bags show.

Origin: on the ground under the platform's middle. Forward is +x, where the drawbar is. No beacon: it is towed.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import BLUE, BROWN, DARK, GREEN, GREY, RED, SLATE, WHITE, beam, box, finish, start, wheel  # noqa: E402

start()
parts = [
	box('platform', (-1.25, -0.75, 0.42), (1.25, 0.75, 0.56), GREY),
	box('roof', (-1.3, -0.78, 1.86), (1.3, 0.78, 1.97), SLATE, bevel=0.03),
	box('end wall', (-1.26, -0.66, 0.54), (-1.19, 0.66, 1.87), GREY),
	beam('drawbar', (1.2, 0, 0.46), (2.55, 0, 0.4), 0.1, 0.08, DARK),
	# The load: bags as lumps of a few plain colours.
	box('bag 1', (-1.15, -0.62, 0.55), (-0.35, 0.05, 1.2), BLUE),
	box('bag 2', (-1.15, 0.1, 0.55), (-0.45, 0.66, 1.05), RED),
	box('bag 3', (-0.3, -0.64, 0.55), (0.5, 0.6, 0.98), DARK),
	box('bag 4', (0.55, -0.6, 0.55), (1.15, 0.2, 1.3), GREEN),
	box('bag 5', (-0.25, -0.5, 0.97), (0.45, 0.3, 1.4), BROWN),
	box('bag 6', (0.55, 0.24, 0.55), (1.12, 0.64, 0.95), BLUE),
]
for x in (-1.21, 1.21):
	for side in (1, -1):
		parts.append(beam(f'post {x} {side}', (x, side * 0.71, 0.54), (x, side * 0.71, 1.88), 0.07, 0.07, GREY))
for x in (-0.85, 0.85):
	for side in (1, -1):
		parts.append(wheel(f'wheel {x} {side}', x, side * 0.62, 0.21, 0.16, sides=8))
finish('baggage_cart', parts, None, budget=400)
