"""
The airport fire tender (docs/MODELS.md §3).

Type: Rosenbauer Panther 6x6. Measures: 12.0 m long, 3.0 m wide, 3.6 m high (Rosenbauer's own figures for
delivered vehicles, rosenbauer.com/en/news/deliveries/panther-6x6-sofia-international-airport~d-8887, read
4 Dec 2026). The cab's raked glass, the three axles' places and the roof monitor are from memory of the type.

Origin: on the ground under its middle. Forward is +x.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, RED, WHITE, beacon, beam, box, finish, prism, start, wheel  # noqa: E402

start()
parts = [
	box('chassis', (-5.9, -1.3, 0.6), (5.6, 1.3, 1.3), DARK),
	box('body', (-6.0, -1.5, 1.25), (2.4, 1.5, 3.45), RED, bevel=0.1),
	# The cab from the side: glass raked well forward, down to a low nose.
	prism('cab', [(2.3, 1.0), (6.0, 1.0), (6.0, 1.9), (5.1, 3.4), (2.3, 3.4)], -1.5, 1.5, RED),
	prism('glass', [(4.2, 2.0), (6.03, 2.0), (5.2, 3.3), (4.2, 3.3)], -1.52, 1.52, DARK),
	box('bumper', (5.9, -1.45, 0.7), (6.0, 1.45, 1.05), WHITE),
	box('stripe l', (-5.9, 1.48, 1.6), (2.3, 1.53, 1.95), WHITE),
	box('stripe r', (-5.9, -1.53, 1.6), (2.3, -1.48, 1.95), WHITE),
	# The roof monitor: a turret and its barrel, pointing forward.
	box('turret', (1.0, -0.35, 3.43), (1.7, 0.35, 3.8), GREY),
	beam('barrel', (1.6, 0, 3.68), (3.4, 0, 3.78), 0.2, 0.2, GREY),
	box('beacon bar', (3.2, -0.9, 3.39), (3.5, 0.9, 3.55), AMBER),
]
for side in (1, -1):
	for x in (-4.4, -2.7, 3.6):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.2, 0.68, 0.5))
finish('fire_tender', parts, beacon(3.35, 0, 3.55), budget=800)
