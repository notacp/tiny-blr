"""
The container dolly with a container on it (docs/MODELS.md §3).

The container is an LD3 (IATA AKE): base 1.534 m by 1.562 m, 2.007 m wide at the top where it overhangs on one
side, 1.626 m high (hansatic.com/en/guides/ake-ld3-uld-dimensions, read 4 Dec 2026). The overhang's cut corner is
what names it. The dolly's own measures (deck 2.3 m by 1.7 m, 0.5 m high, drawbar 1 m) are from memory of the kind,
not measured.

Origin: on the ground under the deck's middle. Forward is +x, where the drawbar is; the container overhangs
forward. No beacon: it is towed.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import BLUE, DARK, GREY, WHITE, beam, box, finish, prism, start, wheel  # noqa: E402

start()
DECK = 0.5  # the deck's height (m)
parts = [
	box('deck', (-1.15, -0.85, 0.36), (1.15, 0.85, DECK), BLUE),
	beam('drawbar', (1.1, 0, 0.42), (2.1, 0, 0.38), 0.1, 0.08, DARK),
	# The container seen from the side: square at the back, the cut corner under its overhang at the front.
	prism('container', [(-0.9, DECK), (0.66, DECK), (1.107, DECK + 0.5), (1.107, DECK + 1.626), (-0.9, DECK + 1.626)], -0.767, 0.767, GREY),
	box('lid', (-0.92, -0.78, DECK + 1.6), (1.127, 0.78, DECK + 1.66), WHITE),
	box('door', (-0.5, -0.785, DECK + 0.1), (0.5, -0.76, DECK + 1.5), WHITE),
]
for x in (-0.8, 0.8):
	for side in (1, -1):
		parts.append(wheel(f'wheel {x} {side}', x, side * 0.7, 0.18, 0.16, sides=8))
finish('container_dolly', parts, None, budget=400)
