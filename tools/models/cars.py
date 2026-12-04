"""
The landside cars: a hatchback, a saloon, an SUV, and the saloon as a cab (docs/MODELS.md §5).

No one maker's type. The sizes are §5's (hatchback 3.9 m, saloon 4.5 m, SUV 4.7 m long) with the widths and heights
usual for each kind. Kenney's Car Kit was tried first and dropped: at a real length its cars are 2.6 m wide and
2.3 m tall (docs/reference/models-kit-trial.jpg).

The body is pure white: the page multiplies each car by its own colour, so white comes out as that colour and the
glass, tyres and bumpers stay dark. No beacon.

Origin: on the ground under its middle. Forward is +x.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, RED, YELLOW, box, finish, prism, start, wheel  # noqa: E402

BODY = '#ffffff'
LAMP = '#f6f1dc'


def car(name, length, width, height, sill, belt, glass, wheels, sign=False, rails=False):
	"""
	One car. `sill` and `belt`: the body's underside and the foot of its glass above the ground (m). `glass`: where
	the glass begins and ends along x, as (rear foot, rear top, front top, front foot). `wheels`: (radius, how far each
	axle is from the middle).
	"""
	start()
	h, w = length / 2, width / 2
	top = height - 0.08
	parts = [
		box('body', (-h, -w, sill), (h, w, belt), BODY, bevel=0.08),
		prism('glass', [(glass[0], belt - 0.02), (glass[3], belt - 0.02), (glass[2], top), (glass[1], top)], -(w - 0.08), w - 0.08, DARK),
		box('roof', (glass[1] - 0.03, -(w - 0.12), top - 0.01), (glass[2] + 0.03, w - 0.12, height), BODY, bevel=0.03),
		box('front bumper', (h - 0.12, -(w - 0.1), sill), (h + 0.04, w - 0.1, sill + 0.2), DARK),
		box('rear bumper', (-h - 0.04, -(w - 0.1), sill), (-h + 0.12, w - 0.1, sill + 0.2), DARK),
		box('headlamps', (h - 0.1, -(w - 0.14), belt - 0.3), (h + 0.02, w - 0.14, belt - 0.16), LAMP),
		box('tail lamps', (-h - 0.02, -(w - 0.14), belt - 0.3), (-h + 0.1, w - 0.14, belt - 0.16), RED),
	]
	if sign:
		parts.append(box('roof sign', (-0.35, -0.3, height - 0.01), (-0.1, 0.3, height + 0.14), YELLOW))
	if rails:
		for side in (1, -1):
			parts.append(box(f'rail {side}', (glass[1] + 0.2, side * (w - 0.3) - 0.03, height - 0.01), (glass[2] - 0.2, side * (w - 0.3) + 0.03, height + 0.06), DARK))
	r, axle = wheels
	for side in (1, -1):
		for x in (-axle, axle):
			parts.append(wheel(f'wheel {x} {side}', x, side * (w - 0.1), r, 0.22, sides=8))
	finish(name, parts, None, budget=300)


car('car_hatch', 3.9, 1.7, 1.5, 0.26, 0.9, (-1.92, -1.7, 0.25, 0.9), (0.3, 1.25))
car('car_saloon', 4.5, 1.8, 1.45, 0.26, 0.9, (-1.5, -0.95, 0.4, 1.05), (0.32, 1.38))
car('car_suv', 4.7, 1.9, 1.75, 0.34, 1.1, (-2.3, -2.12, 0.6, 1.2), (0.37, 1.42), rails=True)
car('car_cab', 4.5, 1.8, 1.45, 0.26, 0.9, (-1.5, -0.95, 0.4, 1.05), (0.32, 1.38), sign=True)
