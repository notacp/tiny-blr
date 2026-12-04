"""
The apron bus (docs/MODELS.md §3).

Type: Cobus 3000. Measures: 13.92 m long, 3.0 m wide, 3.35 m high with its roof units, 3.1 m to the roof, wheelbase
7.1 m; three wide doors a side (polot.net/en/airport-equipment-platform-buses-2018-3878 for the measures, Aviaco
GSE's listing aviaco-gse.com/contrac-cobus-3000-av13427 for the doors and the 3.1 m; read 4 Dec 2026). Where the
doors and windows fall along the side is from memory of the type.

Origin: on the ground under its middle. Forward is +x.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, SKY, WHITE, beacon, box, finish, start, wheel  # noqa: E402

start()
parts = [
	box('body', (-6.96, -1.5, 0.3), (6.96, 1.5, 3.1), SKY, bevel=0.12),
	box('windscreen', (6.9, -1.3, 1.2), (6.99, 1.3, 2.75), DARK),
	box('rear glass', (-6.99, -1.2, 1.7), (-6.9, 1.2, 2.7), DARK),
	box('roof unit 1', (-4.5, -0.9, 3.08), (-2.0, 0.9, 3.35), GREY, bevel=0.05),
	box('roof unit 2', (1.5, -0.9, 3.08), (4.0, 0.9, 3.35), GREY, bevel=0.05),
	box('beacon lamp', (6.2, -0.08, 3.09), (6.36, 0.08, 3.22), AMBER),
]
for side in (1, -1):
	# One long band of glass, and three doors that reach nearly to the ground.
	parts.append(box(f'windows {side}', (-6.6, side * 1.47, 1.45), (6.3, side * 1.53, 2.75), DARK))
	for k, x in enumerate((-4.6, -0.2, 4.2)):
		parts.append(box(f'door {side} {k}', (x - 0.75, side * 1.46, 0.45), (x + 0.75, side * 1.545, 2.8), GREY))
	for x in (-3.55, 3.55):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.28, 0.5, 0.36))
finish('apron_bus', parts, beacon(6.28, 0, 3.22), budget=800)
