"""
The belt loader, in its two states: belt down for driving (belt_loader.glb) and belt up to a hold's sill
(belt_loader_up.glb). docs/MODELS.md §3.

Type: TLD NBL. Measures: 8.1 m long over the boom, 2.1 m wide; the boom 7.8 m long and 0.7 m wide (0.78 with its
guide), its belt 0.6 m; the boom's front from 1.18 m (down) to 4.1 m (Aviaco GSE's listing of the NBL-D,
aviaco-gse.com/tld-nbl-d, and AERO Specialties' page for the NBL, read 3 Dec 2026). The chassis, the driver's place
and the engine cover are from memory of the type, not measured. The NBL has an open driver's seat at the front left,
beside the boom, not a cab.

Origin: on the ground under the middle of the chassis. Forward (+x) is the boom's high end, which goes to the
aircraft. Up, the belt's front is at 2.1 m: a narrowbody's hold sill (A320 family about 2.0 m).
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import AMBER, DARK, GREY, WHITE, YELLOW, beacon, beam, box, finish, start, wheel  # noqa: E402

BOOM = 7.8  # the boom's length (m)
REAR = 0.75  # the belt's height at its rear end (m)
Y = -0.3  # the boom lies to the right of the middle, the driver to its left


def build(name, front):
	"""The loader with the belt's front end `front` metres above the ground."""
	start()
	top = lambda x: REAR + (x + BOOM / 2) / BOOM * (front - REAR)  # the belt's height at x
	on = lambda x, y, dz: (x, y, top(x) + dz)
	parts = [
		box('chassis', (-2.4, -0.8, 0.22), (2.4, 0.8, 0.62), WHITE, bevel=0.06),
		box('engine', (-2.2, 0.12, 0.62), (-0.3, 0.8, 1.05), WHITE, bevel=0.05),
		box('seat', (0.5, 0.2, 0.62), (1.05, 0.75, 0.98), DARK),
		box('seat back', (0.38, 0.2, 0.62), (0.56, 0.75, 1.38), DARK),
		box('console', (1.5, 0.22, 0.62), (1.78, 0.72, 1.25), GREY),
		box('beacon lamp', (1.56, 0.4, 1.25), (1.72, 0.56, 1.4), AMBER),
		box('bumper', (2.38, -0.78, 0.26), (2.5, 0.78, 0.58), DARK),
		# The boom: a pale frame, the dark belt lying a little proud of it and round its ends.
		beam('boom', on(-BOOM / 2, Y, -0.12), on(BOOM / 2, Y, -0.12), 0.78, 0.2, GREY),
		beam('belt', on(-BOOM / 2 - 0.06, Y, -0.01), on(BOOM / 2 + 0.06, Y, -0.01), 0.6, 0.07, DARK),
		# What lifts it: an arm at each end, from the chassis up into the frame.
		beam('arm front', (1.2, Y, 0.55), on(2.3, Y, -0.14), 0.3, 0.12, DARK),
		beam('arm rear', (-1.3, Y, 0.55), on(-2.1, Y, -0.14), 0.3, 0.12, DARK),
	]
	for side in (1, -1):
		y = Y + side * 0.36
		parts.append(beam(f'rail {side}', on(-2.9, y, 0.36), on(2.9, y, 0.36), 0.08, 0.08, YELLOW))
		for x in (-2.8, 0, 2.8):
			parts.append(beam(f'post {side} {x}', on(x, y, -0.1), on(x, y, 0.37), 0.06, 0.06, YELLOW))
		for x in (-1.55, 1.55):
			parts.append(wheel(f'wheel {x} {side}', x, side * 0.9, 0.34, 0.3))
	finish(name, parts, beacon(1.64, 0.48, 1.4), budget=800)


build('belt_loader', 1.18)
build('belt_loader_up', 2.1)
