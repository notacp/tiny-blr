"""
BMTC's non-AC electric city bus, the Tata Starbus EV 4/12 m low floor, as a smooth shell (bus.py): BMTC ordered 921 and
then 148 more. Drawn for every BMTC bus in the feed that is not on a Vayu Vajra route, and for those with no route.

Measures, from Tata Motors' own sheets (read 16 Dec 2026):
  busesandvans.tatamotors.com/assets/buses/files/2024-11/616-24-Tata%20Motors-EV-Bus-Starbus-4-12.pdf, and the
  October 2025 sheet on the same site: length 12,050 mm (+50), width 2,600 (without mirrors), height 3,400 (+50),
  wheelbase 6,300, overhangs 2,399 front and 3,055 rear, floor 400 mm, tyres 295/80 R22 (1.04 m across), doors "2 or
  3 as per requirement".
Not confirmed, estimated: Tata's overhangs and wheelbase come to 11,754 mm, not 12,050; both overhangs are taken here
  scaled to the length (2.46 m front, 3.29 rear). BMTC's buses are taken to have two doors (ahead of the front axle
  and between the axles, on the left); the roof 3.05 m up and its battery pods to 3.4; the window band 1.0 to 2.6 m
  up; the windscreen's rake (0.2 m). That BMTC's buses are built to exactly this sheet was not confirmed.
Colour: light blue over dark blue, as BMTC's Tata electric buses are painted (Wikipedia, Bengaluru Metropolitan
Transport Corporation). Plates green (a commercial electric vehicle), plain. No lettering, no logo, no generation model.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/bus_tata_starbus_ev.py
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from bus import build  # noqa: E402
from common import GREY  # noqa: E402

build(
	'bus_tata_starbus_ev', L=12.05, W=2.6, ROOF=3.05, WB=6.3, FRONT_OVERHANG=2.46, R_WHEEL=0.52,
	body='#7ab8e0', lower='#1f3f7a', plate='#2e8b4a', RAKE=0.2, SILL=1.0, HEAD=2.6,
	doors=(('door front', 4.3, 5.45), ('door middle', -0.7, 0.6)),
	dividers=((-4.5, -3.3, -2.1, -1.4, 1.5, 2.6), (-4.5, -3.3, -2.1, -0.9, 0.3, 1.5, 2.7, 3.9)),
	# The battery pods on the roof, to 3.4 m.
	pods=((-5.0, -1.6, 1.9, 3.4, GREY), (-1.1, 2.3, 1.9, 3.4, GREY)),
)
