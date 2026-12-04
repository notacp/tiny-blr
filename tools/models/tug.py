"""
The pushback tug with its towbar (docs/MODELS.md §3).

Type: TLD TMX-150, a conventional tractor for narrowbodies. Measures: 4.5 m long, 2.0 m wide, 1.99 m to the cab's
roof (Aviaco GSE's listing of the TMX-150/15, aviaco-gse.com/tld-tmx-150-15-av14584, read 3 Dec 2026). The cab's
place and width, the deck's height and the wheels' size are from memory of the type, not measured. The towbar is 4 m,
as a narrowbody's is.

Origin: on the ground under the towbar's head, where it takes the nose wheel. The bar runs forward (+x) to the tug,
whose cab is at the far end, clear of the aircraft's nose, on the right (-y), its windscreen leaning back from the
aircraft: the driver faces the aircraft being pushed.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, RED, WHITE, YELLOW, YELLOW_DEEP, beacon, beam, box, finish, prism, start, wheel  # noqa: E402

BAR = 4.0  # the towbar's length (m); the tug's body runs from here to BAR + 4.5

start()
u = lambda d: BAR + d  # a distance along the tug from its hitch, as x
parts = [
	# The low hull between the wheels, and the flat deck over it that makes the tug's outline from above.
	box('hull', (u(0.1), -0.72, 0.28), (u(4.4), 0.72, 0.95), YELLOW_DEEP),
	box('deck', (u(0), -1.0, 0.9), (u(4.5), 1.0, 1.08), YELLOW, bevel=0.06),
	box('engine', (u(0.2), -0.8, 1.08), (u(2.5), 0.8, 1.32), YELLOW_DEEP, bevel=0.06),
	# The cab: a windscreen leaning back, glass all round under a pale roof.
	prism('cab', [(u(2.85), 1.08), (u(4.25), 1.08), (u(4.25), 1.45), (u(2.85), 1.45)], -0.95, 0.2, YELLOW),
	prism('glass', [(u(2.9), 1.45), (u(4.2), 1.45), (u(4.2), 1.86), (u(3.08), 1.86)], -0.9, 0.15, DARK),
	box('roof', (u(3.0), -0.97, 1.86), (u(4.27), 0.22, 1.99), WHITE, bevel=0.04),
	box('beacon lamp', (u(3.55), -0.47, 1.99), (u(3.73), -0.29, 2.12), AMBER),
	box('bumper near', (u(-0.08), -0.9, 0.4), (u(0.14), 0.9, 0.85), DARK),
	box('bumper far', (u(4.36), -0.9, 0.4), (u(4.58), 0.9, 0.85), DARK),
	# The towbar: a red bar on its own pair of small wheels, a head at the aircraft's end.
	beam('bar', (0.15, 0, 0.42), (u(0), 0, 0.5), 0.14, 0.14, RED),
	box('bar head', (0, -0.22, 0.3), (0.3, 0.22, 0.54), GREY),
	box('bar axle', (1.9, -0.42, 0.2), (2.02, 0.42, 0.44), RED),
]
for x in (u(0.95), u(3.55)):
	for side in (1, -1):
		parts.append(wheel(f'wheel {x:.1f} {side}', x, side * 0.87, 0.5, 0.36))
for side in (1, -1):
	parts.append(wheel(f'bar wheel {side}', 1.96, side * 0.42, 0.2, 0.12, sides=8))
finish('tug', parts, beacon(u(3.64), -0.38, 2.12), budget=800)
