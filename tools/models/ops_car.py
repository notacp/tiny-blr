"""
The operations car, the "follow me" (docs/MODELS.md §3).

No one type: a five-door family car of 4.5 m by 1.8 m by 1.6 m, the measures docs/MODELS.md gives, with no maker's
sheet behind them. Yellow, a chequered band along each side, a light bar across the roof.

Origin: on the ground under its middle. Forward is +x.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, WHITE, YELLOW, beacon, box, finish, prism, start, wheel  # noqa: E402

start()
parts = [
	box('body', (-2.25, -0.9, 0.3), (2.25, 0.9, 1.0), YELLOW, bevel=0.08),
	# The cabin from the side: a sloping windscreen and tailgate.
	prism('cabin', [(-2.05, 0.98), (1.05, 0.98), (0.45, 1.52), (-1.65, 1.52)], -0.82, 0.82, DARK),
	box('roof', (-1.62, -0.78, 1.5), (0.42, 0.78, 1.58), YELLOW, bevel=0.03),
	box('light bar', (-0.75, -0.6, 1.57), (-0.5, 0.6, 1.7), AMBER),
]
for side in (1, -1):
	for k in range(5):
		parts.append(box(f'chequer {side} {k}', (-1.9 + k * 0.8, side * 0.885, 0.62), (-1.5 + k * 0.8, side * 0.915, 0.9), DARK if k % 2 else WHITE))
	for x in (-1.4, 1.4):
		parts.append(wheel(f'wheel {x} {side}', x, side * 0.8, 0.33, 0.22, sides=8))
finish('ops_car', parts, beacon(-0.62, 0, 1.7), budget=400)
