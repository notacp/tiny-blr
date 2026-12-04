"""
The ground power unit (docs/MODELS.md §3).

Type: ITW GSE 4400, a towed diesel unit. Measures: 2.944 m long, 1.682 m wide, 1.64 m high (Aviaco GSE's listing,
aviaco-gse.com/itw-itw-4400, read 4 Dec 2026). The cable tray along its side, the drawbar and the wheels' size are
from memory of the type. The cable lies on the ground to its left for 2.6 m: it stands on an aircraft's right, so
the cable runs to the aircraft.

Origin: on the ground under its middle. Forward is +x, the drawbar.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, BLUE, DARK, GREY, beacon, beam, box, finish, start, wheel  # noqa: E402

start()
parts = [
	box('body', (-1.25, -0.84, 0.4), (1.25, 0.84, 1.5), BLUE, bevel=0.08),
	box('hood', (-1.0, -0.6, 1.48), (0.6, 0.6, 1.64), GREY, bevel=0.04),
	box('panel', (0.9, -0.5, 0.7), (1.27, 0.5, 1.3), DARK),
	box('cable tray', (-1.1, 0.82, 0.55), (1.1, 1.0, 0.8), DARK),
	beam('cable', (0.3, 0.9, 0.05), (0.3, 3.5, 0.05), 0.12, 0.08, DARK),
	box('cable drop', (0.24, 0.84, 0.02), (0.36, 0.96, 0.6), DARK),
	beam('drawbar', (1.2, 0, 0.45), (1.9, 0, 0.4), 0.1, 0.08, DARK),
	box('beacon lamp', (-0.3, -0.08, 1.63), (-0.14, 0.08, 1.76), AMBER),
]
for x in (-0.8, 0.8):
	for side in (1, -1):
		parts.append(wheel(f'wheel {x} {side}', x, side * 0.74, 0.26, 0.2, sides=8))
finish('gpu', parts, beacon(-0.22, 0, 1.76), budget=400)
