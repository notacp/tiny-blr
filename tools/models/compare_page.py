"""
Lays out tools/models/compare_shells.py's pictures (out/models/compare/) as one page: for each vehicle, the scripted
model and each generated shell that has been made side by side, each from behind and from ahead, large and under
it at the page's true 8 and 4 px/m (each also enlarged without smoothing, so that its pixels can be counted).
Needs Pillow; run with any Python that has it:

  python3 tools/models/compare_page.py [out.png]      (default: out/models/vehicles-approach.png)
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'out/models/compare')
# (vehicle, its name, px/m of the large picture, how many times the 8 px/m picture is enlarged)
VEHICLES = (('car_dzire', 'Maruti Suzuki Dzire', 48, 3), ('bus_switch_eiv12', 'Switch EiV 12 (BMTC Vayu Vajra)', 26, 2))
ALL_MAKES = (('scripted', 'Scripted, smooth shell (assets/models)'), ('hunyuan', 'Hunyuan3D 2.1, cut to budget (comparison only)'), ('trellis', 'TRELLIS.2, cut to budget'))
VIEWS = ('rear', 'front')
PAD, CELL = 12, 446  # px between pictures, and the width given to one view
PAPER, TEXT = (245, 244, 240), (30, 32, 36)


def font(size):
	for path in ('/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
		if os.path.exists(path):
			return ImageFont.truetype(path, size)
	return ImageFont.load_default()


def picture(vehicle, make, view, px_m, times=1):
	img = Image.open(os.path.join(SRC, f'{vehicle}_{make}_{view}_{px_m}.png')).convert('RGB')
	return img.resize((img.width * times, img.height * times), Image.NEAREST) if times > 1 else img


blocks = []
for vehicle, title, large, times8 in VEHICLES:
	# Only the makes compare_shells.py drew, and each one's triangles as it wrote them.
	MAKES = [(m, label) for m, label in ALL_MAKES if os.path.exists(os.path.join(SRC, f'{vehicle}_{m}.txt'))]
	tris = [int(open(os.path.join(SRC, f'{vehicle}_{m}.txt')).read()) for m, _ in MAKES]
	rows = [[picture(vehicle, m, v, large)] for m, _ in MAKES for v in VIEWS]
	h_large = rows[0][0].height
	h8 = picture(vehicle, 'scripted', 'rear', 8, times8).height
	h4 = picture(vehicle, 'scripted', 'rear', 4, 3).height
	block = Image.new('RGB', (PAD + len(rows) * (CELL + PAD), 64 + h_large + h8 + h4 + 4 * PAD + 20), PAPER)
	d = ImageDraw.Draw(block)
	d.text((PAD, 4), f'{title}    large: {large} px/m;  then 8 px/m (the closest view) true and x{times8};  then 4 px/m true and x3', fill=TEXT, font=font(20))
	for k, (make, label) in enumerate(MAKES):
		d.text((PAD + 2 * k * (CELL + PAD), 34), f'{label}: {tris[k]:,} triangles', fill=TEXT, font=font(18))
		for n, view in enumerate(VIEWS):
			x, y = PAD + (2 * k + n) * (CELL + PAD), 64
			block.paste(picture(vehicle, make, view, large), (x, y))
			y += h_large + PAD
			block.paste(picture(vehicle, make, view, 8), (x, y))
			block.paste(picture(vehicle, make, view, 8, times8), (x + picture(vehicle, make, view, 8).width + PAD, y))
			y += h8 + PAD
			block.paste(picture(vehicle, make, view, 4), (x, y))
			block.paste(picture(vehicle, make, view, 4, 3), (x + picture(vehicle, make, view, 8).width + PAD, y))
	blocks.append(block)
page = Image.new('RGB', (max(b.width for b in blocks), sum(b.height for b in blocks)), PAPER)
y = 0
for b in blocks:
	page.paste(b, (0, y))
	y += b.height
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'out/models/vehicles-approach.png')
page.save(out)
print(out, page.size)
