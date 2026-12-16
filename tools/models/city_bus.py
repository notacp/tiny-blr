"""
The city bus as it is drawn from far off (docs/MODELS.md §5): close up a bus is BMTC's Switch EiV 12
(bus_switch_eiv12.py); this cheaper one keeps the opening view within its triangles (docs/SMOOTHNESS.md §6).

A 12 m low-floor city bus, 12.0 m by 2.55 m by 3.1 m (3.3 with its roof unit), the common measures of the type; no
one maker's sheet. Its doors are on the left, as India drives. In the close bus's own colours (bus_switch_eiv12.py:
Vayu Vajra blue, a white roof), so that nothing changes but the detail where the page swaps one for the other. No
beacon.

Origin: on the ground under its middle. Forward is +x.
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import DARK, GREY, RED, box, finish, start, wheel  # noqa: E402

BODY = '#2f63a8'
ROOF = '#eef0f0'
LAMP = '#f6f1dc'

start()
parts = [
	box('body', (-6.0, -1.275, 0.35), (6.0, 1.275, 3.1), BODY, bevel=0.1),
	# The glass stands 2 cm proud of the body, so that it is its own face and not the body's.
	box('windows left', (-5.6, 1.2, 1.5), (3.9, 1.295, 2.5), DARK),
	box('windows right', (-5.6, -1.295, 1.5), (5.3, -1.2, 2.5), DARK),
	box('windscreen', (5.9, -1.1, 1.25), (6.02, 1.1, 2.6), DARK),
	box('rear window', (-6.02, -1.0, 1.7), (-5.9, 1.0, 2.5), DARK),
	box('front door', (4.2, 1.2, 0.5), (5.4, 1.305, 2.5), DARK),
	box('middle door', (-0.7, 1.19, 0.5), (0.7, 1.305, 2.55), DARK),
	box('roof', (-5.9, -1.2, 3.09), (5.9, 1.2, 3.13), ROOF),
	box('roof unit', (-2.5, -0.8, 3.08), (0.5, 0.8, 3.3), GREY, bevel=0.05),
	box('front bumper', (5.85, -1.2, 0.35), (6.05, 1.2, 0.6), DARK),
	box('rear bumper', (-6.05, -1.2, 0.35), (-5.85, 1.2, 0.6), DARK),
	box('headlamps', (5.9, -1.1, 0.75), (6.03, 1.1, 0.95), LAMP),
	box('tail lamps', (-6.03, -1.1, 0.75), (-5.9, 1.1, 0.95), RED),
]
for side in (1, -1):
	for x in (3.4, -3.1):
		parts.append(wheel(f'wheel {x} {side}', x, side * 1.14, 0.5, 0.3, sides=10))
finish('city_bus', parts, None, budget=400)
