"""
BMTC's diesel airport bus (Vayu Vajra), the Volvo 8400 on the B7RLE chassis, as a smooth shell (bus.py). Some 132 to 140
of these ran the airport routes; the AC electric Switch EiV 12 (bus_switch_eiv12.py) is replacing them.

Measures (read 16 Dec 2026):
  wheelbase 5,940 mm: Volvo's 8400 sales brochure, Volvo's own text in a third-party copy (scribd.com/document/280835667);
  tyres 295/80 R22.5 (1.04 m across): the dealer's table (buses.cardekho.com/buses/volvo/8400-city-bus/specifications).
Not confirmed, estimated: Volvo India has no specification page for the 8400 now, and the dealer's length (12,290),
  wheelbase (6,080) and overhangs (2,500 and 3,200) do not add up. Taken here: length 12.0 m (the type's class), width
  2.55, the roof 3.05 m up and its air-conditioning unit to 3.3, the front overhang 2.55 (so the rear, over the engine,
  3.51), the doors ahead of the front axle and between the axles on the left, the window band 1.15 to 2.6 m up, the
  windscreen's rake (0.45 m).
Colour: blue, as Vayu Vajra buses are painted (Wikipedia, Vayu Vajra). Plates yellow (a commercial diesel vehicle),
plain. No lettering, no logo, no generation model.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/bus_volvo_8400.py
"""
import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from bus import WHITE_ROOF, build  # noqa: E402

build(
	'bus_volvo_8400', L=12.0, W=2.55, ROOF=3.05, WB=5.94, FRONT_OVERHANG=2.55, R_WHEEL=0.52,
	body='#2f63a8', plate='#f0c020', RAKE=0.45, SILL=1.15, HEAD=2.6,
	doors=(('door front', 4.2, 5.4), ('door middle', -0.6, 0.6)),
	dividers=((-4.6, -3.5, -2.4, -1.4, 1.6, 2.7), (-4.6, -3.5, -2.4, -1.3, -0.2, 0.9, 2.0, 3.1, 4.2)),
	# The air-conditioning unit, long and low over the middle of the roof.
	pods=((-2.5, 1.5, 1.9, 3.3, WHITE_ROOF),),
)
