"""
BMTC's AC electric airport bus (Vayu Vajra), the Switch Mobility EiV 12 low floor, as a smooth shell
(tools/models/shell.py).

Which body: BMTC's 320 leased AC electric buses (85 for the airport routes, the first on 14 Aug 2025) are described
by Deccan Herald (15 Aug 2025) and The Hindu (14 Aug 2025) as 12 m, 400 mm low floor, 283 kWh, kneeling, with a ramp:
the EiV 12 Low Floor by its figures; no article names the variant.

Measures, from Switch's own brochure (read 16 Dec 2026; its page 8 is a table, it has no dimension drawing):
  switchmobilityev.com/themes/custom/switchmobility/resources/pdf/EiV-12-Brochure.pdf
  length 12,000 mm, width 2,550, height 3,500 (over the roof's pods), wheelbase 6,320, floor 400,
  tyres 295/80 R22.5 (1.04 m across).
Not published, estimated (no photograph or drawing was measured): front overhang 2.6 m
  (so rear 3.08), the roof 3.1 m up without its pods, the pods' layout, the doors' widths and places (on the left,
  as India drives), the windscreen's rake (0.3 m). Estimated here: the window band from 1.05 to 2.62 m up, the
  corners' rounding in plan (0.28 m at the front, 0.15 m at the rear), the front's bow (0.07 m).
Not true to the bus, on purpose: the tyres' faces stand 12 mm proud of the body's side, so that the wheels show from
  above (on the bus they are set in); the dividers between the windows are drawn darker than the glass.
Colour: blue, as Vayu Vajra buses are painted (Wikipedia, Vayu Vajra); the electric ones' own colour was not found
  in any news or official source. Plates green (a commercial electric vehicle), plain. No lettering, no logo, no
  generation model.

Parts that move or light are their own objects, named for the page: `wheel …`,
`door front`, `door middle` (two leaves each), `lamp head`, `lamp tail`, `lamp indicator front`, `plate front`,
`plate rear`.

Origin: on the ground under its middle. Forward is +x, left is +y.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/bus_switch_eiv12.py
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from bus import WHITE_ROOF, build  # noqa: E402
from common import GREY  # noqa: E402

build(
	'bus_switch_eiv12', L=12.0, W=2.55, ROOF=3.1, WB=6.32, FRONT_OVERHANG=2.6, R_WHEEL=0.52,
	body='#2f63a8', plate='#2e8b4a',
	doors=(('door front', 4.15, 5.45), ('door middle', -0.85, 0.55)),
	dividers=((-4.3, -3.05, -1.8, 1.7, 2.85), (-4.3, -3.05, -1.8, -0.55, 0.7, 1.95, 3.2, 4.45)),
	# The roof's pods to 3.5 m: batteries, and the air-conditioning unit forward.
	pods=((-5.3, -2.2, 1.9, 3.5, GREY), (-1.6, 0.8, 1.9, 3.5, GREY), (1.4, 3.6, 1.6, 3.5, WHITE_ROOF)),
)
