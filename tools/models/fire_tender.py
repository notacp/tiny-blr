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
from common import AMBER, DARK, GREY, RED, WHITE, YELLOW, beacon, beam, box, finish, prism, start, wheel  # noqa: E402

# Second round (the owner, 4 Dec 2026): the cab's glass, the wheels and the roof monitor must read at 8 px/m. So the
# glass is dark between the red roof and a white band, the wheels stand clear of a narrow chassis under a raised
# body with pale hubs, and the monitor is white on the red roof, over the cab, its barrel 3 m long.
start()
parts = [
	# The chassis is narrow, so that the whole of each wheel shows from the side.
	box('chassis', (-5.8, -0.95, 0.55), (5.6, 0.95, 1.5), DARK),
	box('body', (-6.0, -1.5, 1.45), (2.4, 1.5, 3.45), RED, bevel=0.1),
	# The cab from the side: glass raked well forward, down to a low nose.
	prism('cab', [(2.3, 1.45), (6.0, 1.45), (6.0, 1.9), (5.1, 3.4), (2.3, 3.4)], -1.5, 1.5, RED),
	# The windscreen wraps round the cab's corners, 3 cm proud of it.
	prism('glass', [(3.7, 2.05), (6.04, 2.05), (5.24, 3.25), (3.7, 3.25)], -1.53, 1.53, DARK),
	box('cab band', (3.6, -1.54, 1.7), (6.06, 1.54, 2.05), WHITE),
	box('bumper', (5.5, -1.45, 0.75), (6.1, 1.45, 1.5), DARK),
	box('stripe l', (-5.9, 1.48, 1.7), (3.6, 1.53, 2.05), YELLOW),
	box('stripe r', (-5.9, -1.53, 1.7), (3.6, -1.48, 2.05), YELLOW),
	# The roof monitor: a turret over the back of the cab, its barrel forward and a little up, a dark nozzle.
	box('turret', (2.6, -0.5, 3.38), (3.6, 0.5, 4.0), WHITE, bevel=0.06),
	beam('barrel', (3.4, 0, 3.85), (6.0, 0, 4.25), 0.34, 0.34, WHITE),
	beam('nozzle', (5.9, 0, 4.235), (6.5, 0, 4.327), 0.42, 0.42, DARK),
	box('beacon bar', (4.3, -1.0, 3.38), (4.6, 1.0, 3.55), AMBER),
	# On the body's roof: the tank's two hatches; at the back, the engine's grille.
	box('hatch front', (-0.6, -0.7, 3.4), (1.0, 0.7, 3.52), GREY),
	box('hatch rear', (-4.4, -0.7, 3.4), (-2.2, 0.7, 3.52), GREY),
	box('grille', (-6.04, -1.1, 1.7), (-5.9, 1.1, 3.0), DARK),
]
# Roller-shutter lockers along each side, which break up the red.
for side in (1, -1):
	for k, (x0, x1) in enumerate(((-5.4, -3.3), (-3.0, -0.9), (-0.6, 1.9))):
		parts.append(box(f'locker {side} {k}', (x0, side * 1.47 - 0.04, 2.2), (x1, side * 1.47 + 0.04, 3.15), GREY))
	for x in (-4.5, -2.8, 3.7):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.22, 0.72, 0.6))
		parts.append(wheel(f'hub {x} {side}', x, side * 1.5, 0.34, 0.1, sides=8, z=0.72, colour=GREY))
finish('fire_tender', parts, beacon(4.45, 0, 3.55), budget=800)
