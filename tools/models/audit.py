#!/usr/bin/env python3
"""Lays the model's silhouettes (tools/models/silhouette.mjs) over the outlines of the manufacturers' three-view
drawings and measures the largest gap between the two, view by view (docs/AIRFRAMES.md).

The drawings are read from the airport-planning documents in local/planning/ (downloaded by hand from the makers'
sites; never committed, never served). Only numbers leave this tool: the gaps in metres, and pictures in out/ that show
outlines and silhouettes, not the drawings.

How a drawing's outline is found, by the kind of page:
  fill   Airbus: the aircraft is one filled vector path (pale yellow). The filled paths alone are drawn at high zoom.
  lines  Boeing (vector): the aircraft's lines are in one colour, the dimensions in another. The aircraft's paths alone
         are drawn, then the outside is flooded from the edge of the view: what the flood does not reach is the aircraft.
  image  a picture inside the PDF (Boeing 737 MAX and 787, Airbus A350): dark pixels are lines, the outside is flooded
         from the edge as above; dimension lines and text that would close a loop are cut by hand (`erase`), thin
         lines left hanging on the outline are removed by an opening of `open` pixels.

Scale and place: the plan view is stretched to the type's length (nose to tail) and span; the side view to its length,
the front view to its span (each at the same scale up and across). The plan and side views are placed by the nose, the
side and front views stand on the ground (the lowest point, a tyre), the plan and front views are centred.

The gap: for every point of each outline, the distance to the nearest point of the other; the largest of these (a
Hausdorff distance), with where it is, named from the model part nearest to it.

usage:
  python3 tools/models/audit.py masks [TYPE ...]                    drawing silhouettes into out/aircraft-audit/drawings
  python3 tools/models/audit.py measure --model DIR --out DIR [TYPE ...]   gaps (DIR/gaps.json) and overlays (DIR/*.png)
  python3 tools/models/audit.py sheet --before DIR --after DIR [TYPE ...]  out/aircraft-audit/sheet-TYPE.png
  python3 tools/models/audit.py points [--write 1] [--model DIR] [TYPE ...]  what the drawing gives of the outline, in
      metres, for airframes.js `outline` (--write: put it there, in place of the one there)
Needs numpy, Pillow, scipy and PyMuPDF (pip install numpy pillow scipy pymupdf).
"""
import json
import math
import os
import sys

import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..'))
PLANNING = os.path.join(ROOT, 'local', 'planning')
OUT = os.path.join(ROOT, 'out', 'aircraft-audit')

# The documents: file in local/planning, title, revision and where it was downloaded.
DOCS = {
	'a320': ('airbus-a320.pdf', 'Airbus A320 Aircraft Characteristics - Airport and Maintenance Planning, rev 46, Jul 01/26', 'https://mediaassets.airbus.com/pm_38_916_916266-iujedqawwy.pdf?fileName=aca32001-jul-2026-2.pdf'),
	'a321': ('airbus-a321.pdf', 'Airbus A321 Aircraft Characteristics - Airport and Maintenance Planning, rev 35, Jul 01/26', 'https://mediaassets.airbus.com/pm_38_916_916230-7u6neg4lfg.pdf?fileName=aca32101-jul-2026.pdf'),
	'a330': ('airbus-a330.pdf', 'Airbus A330 Aircraft Characteristics - Airport and Maintenance Planning, rev 35, Dec 01/26', 'https://mediaassets.airbus.com/pm_38_947_947445-4pkcw1ooov.pdf?fileName=ac-a330-dec-2026.pdf'),
	'a350': ('airbus-a350.pdf', 'Airbus A350 Aircraft Characteristics - Airport and Maintenance Planning, rev 17, Jul 01/26', 'https://mediaassets.airbus.com/pm_38_916_916746-gxtwm2qvq4.pdf?fileName=a350-aircraft-characteristics-airport-and-maintenance-planning.pdf'),
	'737max': ('boeing-737max.pdf', 'Boeing D6-38A004, 737 MAX Airplane Characteristics for Airport Planning, rev K, Jul 2025', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf'),
	'737ng': ('boeing-737ng.pdf', 'Boeing D6-58325-7, 737 Airplane Characteristics for Airport Planning (737-600/700/800/900), rev C, Oct 2025', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737NG_REV_C.pdf'),
	'787': ('boeing-787.pdf', 'Boeing D6-58333, 787 Airplane Characteristics for Airport Planning, rev Q, Oct 2025', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_ACAP_Rev_Q.pdf'),
	'777': ('boeing-777lr.pdf', 'Boeing D6-58329-2, 777-200LR/-300ER/-Freighter Airplane Characteristics for Airport Planning, rev G, Dec 2024', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/777-200LR-300ER-F_Rev_G.pdf'),
	'747-8': ('boeing-747-8_Rev_E.pdf', 'Boeing D6-58326-3, 747-8 Airplane Characteristics for Airport Planning, rev E, Jan 2026', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/747-8_Rev_E.pdf'),
	'757': ('boeing-757_Rev_H.pdf', 'Boeing D6-58327, 757-200/-300 Airplane Characteristics for Airport Planning, rev H, Dec 2024', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/757_Rev_H.pdf'),
	'767': ('boeing-767_REV_K.pdf', 'Boeing D6-58328, 767 Airplane Characteristics for Airport Planning, rev K, Dec 2024', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/767_REV_K.pdf'),
	'777-200': ('boeing-777-200-200ER-300_Rev_E.pdf', 'Boeing D6-58329, 777-200/-200ER/-300 Airplane Characteristics for Airport Planning, rev E, Dec 2024', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/777-200-200ER-300_Rev_E.pdf'),
	'747': ('boeing-747-400.pdf', 'Boeing D6-58326-1, 747-400 Airplane Characteristics for Airport Planning, rev F, Dec 2024', 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/747-400_Rev_F.pdf'),
}

YELLOW = (1.0, 1.0, 0.8)
BLUE = (0.0, 0.0, 1.0)

# Each type's views: the PDF page (counted from 1), the area of the page holding the view (points, or pixels of the
# picture for `image`), and how to find the outline. `erase`: boxes (same units) cleared before the flood.
TYPES = {
	'A20N': {'doc': 'a320', 'figure': '2-2-0 figure 2-2-0-991-009-A01 (A320neo), pages 6-7 of 2-2-0', 'views': {
		'side': {'page': 48, 'clip': (140, 171, 452, 276), 'how': 'fill'},
		'front': {'page': 48, 'clip': (138, 416, 434, 522), 'how': 'fill'},
		'plan': {'page': 49, 'clip': (152, 220, 465, 516), 'how': 'fill'}}},
	'A320': {'doc': 'a320', 'figure': '2-2-0 figure 2-2-0-991-001-A01 sheets 3-4 (A320-200 with sharklets), pages 4-5 of 2-2-0', 'views': {
		'side': {'page': 46, 'clip': (140, 169, 452, 274), 'how': 'fill'},
		'front': {'page': 46, 'clip': (130, 415, 426, 521), 'how': 'fill'},
		'plan': {'page': 47, 'clip': (150, 220, 462, 516), 'how': 'fill'}}},
	'A21N': {'doc': 'a321', 'figure': '2-2-0 (A321neo), pages 6-7 of 2-2-0', 'views': {
		'side': {'page': 71, 'clip': (119, 166, 483, 271), 'how': 'fill'},
		'front': {'page': 71, 'clip': (137, 417, 435, 524), 'how': 'fill'},
		'plan': {'page': 72, 'clip': (131, 220, 495, 517), 'how': 'fill'}}},
	'A333': {'doc': 'a330', 'figure': '2-2-0 (A330-300), pages 2-3 of 2-2-0', 'views': {
		'side': {'page': 61, 'clip': (139, 207, 473, 303), 'how': 'fill'},
		'front': {'page': 61, 'clip': (147, 410, 465, 509), 'how': 'fill'},
		'plan': {'page': 62, 'clip': (126, 254, 479, 590), 'how': 'fill'}}},
	'A359': {'doc': 'a350', 'figure': '2-2-0 figure 2-2-0-991-001-A01 (A350-900), pages 2-3 of 2-2-0', 'views': {
		'side': {'page': 50, 'image': 1, 'clip': (150, 200, 1820, 680), 'how': 'image', 'ink': 245, 'open': 3, 'ground': True},
		'front': {'page': 50, 'image': 1, 'clip': (200, 1300, 1840, 1790), 'how': 'image', 'ink': 245, 'open': 3, 'ground': 0.2},
		'plan': {'page': 51, 'image': 1, 'clip': (150, 150, 1930, 1950), 'how': 'image', 'ink': 245, 'open': 1}}},
	'B38M': {'doc': '737max', 'figure': '2.2.2 General Dimensions: Model 737-8 / -8-200 / BBJ MAX 8, page 2-10', 'views': {
		'plan': {'page': 26, 'image': 0, 'clip': (200, 95, 1200, 1002), 'how': 'image', 'open': 2,
			'erase': [(224, 95, 232, 538), (1180, 160, 1193, 374), (455, 434, 536, 450), (1000, 900, 1200, 1002), (796, 95, 815, 117), (836, 95, 848, 118), (785, 118, 829, 125)]},
		'side': {'page': 26, 'image': 0, 'clip': (210, 880, 1200, 1240), 'how': 'image', 'open': 2, 'ground': True, 'keep': 0.0008,
			'erase': [(730, 880, 850, 1005), (460, 990, 485, 1094), (480, 985, 610, 1060)]},
		'front': {'page': 26, 'image': 0, 'clip': (215, 1400, 1120, 1790), 'how': 'image', 'open': 2, 'ground': True,
			'erase': [(480, 1420, 860, 1445), (1105, 1730, 1120, 1790)]}}},
	'B738': {'doc': '737ng', 'figure': '2.2.6 General Dimensions: Model 737-800W, BBJ2, -800BCF, page 2-14', 'views': {
		'plan': {'page': 35, 'clip': (130, 112, 500, 447), 'how': 'lines', 'erase': [(450, 395, 500, 447)]},
		'side': {'page': 35, 'clip': (130, 398, 500, 520), 'how': 'lines', 'erase': [(280, 395, 395, 447)], 'open': 2},
		'front': {'page': 35, 'clip': (140, 536, 478, 660), 'how': 'lines', 'open': 2}}},
	'B789': {'doc': '787', 'figure': '2.2.2 General Dimensions: Model 787-9, page 2-6', 'views': {
		'plan': {'page': 22, 'image': 0, 'clip': (20, 0, 1100, 1003), 'how': 'image', 'open': 2,
			'erase': [(28, 0, 40, 468), (1062, 120, 1072, 335), (310, 332, 368, 344), (40, 10, 670, 22), (40, 52, 640, 64), (741, 30, 750, 70), (940, 900, 1100, 1005)]},
		'side': {'page': 22, 'image': 0, 'clip': (20, 915, 1100, 1205), 'how': 'image', 'open': 2, 'ground': True,
			'erase': [(650, 915, 760, 1003), (250, 1005, 262, 1063), (132, 1190, 510, 1206), (32, 1190, 105, 1206), (20, 1150, 32, 1206)]},
		'front': {'page': 22, 'image': 0, 'clip': (60, 1325, 1110, 1612), 'how': 'image', 'open': 2, 'ground': 0.2,
			'erase': [(440, 1376, 590, 1390), (617, 1376, 995, 1390), (995, 1365, 1110, 1400)]}}},
	# The 747-8's page is a 974 × 1281 scan (0.1 m a pixel) under a grid as black as the drawing: not traced.
	'B748': {'doc': '747-8', 'figure': '2.2.1 General Dimensions: Model 747-8F, page 2-4', 'views': {}},
	'B77L': {'doc': '777', 'figure': '2.2.3 General Dimensions: Model 777F, page 2-5', 'views': {
		'plan': {'page': 19, 'clip': (180, 122, 452, 397), 'how': 'lines', 'open': 2},
		'side': {'page': 19, 'clip': (180, 398, 452, 482), 'how': 'lines', 'open': 2, 'keep': 0.0008},
		'front': {'page': 19, 'clip': (200, 515, 480, 605), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'B752': {'doc': '757', 'figure': '2.2.1 General Dimensions: Model 757-200, -200PF, page 2-10', 'views': {
		'plan': {'page': 20, 'clip': (160, 154, 428, 370), 'how': 'lines', 'open': 2},
		'side': {'page': 20, 'clip': (160, 380, 428, 462), 'how': 'lines', 'open': 2, 'keep': 0.0008},
		'front': {'page': 20, 'clip': (222, 545, 440, 625), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'B772': {'doc': '777-200', 'figure': '2.2.1 General Dimensions: Model 777-200, page 2-8', 'views': {
		'plan': {'page': 20, 'clip': (172, 162, 460, 432), 'how': 'lines', 'open': 2},
		'side': {'page': 20, 'clip': (172, 440, 460, 532), 'how': 'lines', 'open': 2, 'keep': 0.0008},
		'front': {'page': 20, 'clip': (205, 572, 480, 660), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'B763': {'doc': '767', 'figure': '2.2.3 General Dimensions: Model 767-300 Freighter, page 2-10', 'views': {
		'plan': {'page': 30, 'clip': (128, 135, 452, 413), 'how': 'lines', 'open': 2, 'erase': [(380, 390, 452, 413)]},
		'side': {'page': 30, 'clip': (128, 390, 452, 490), 'how': 'lines', 'open': 2, 'keep': 0.0008, 'erase': [(300, 385, 345, 415)]},
		'front': {'page': 30, 'clip': (165, 560, 448, 662), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'B739': {'doc': '737ng', 'figure': '2.2.8 General Dimensions: Model 737-900W, -900ERW, page 2-16', 'views': {
		'plan': {'page': 37, 'clip': (118, 112, 505, 447), 'how': 'lines', 'open': 2, 'erase': [(440, 400, 505, 447)]},
		'side': {'page': 37, 'clip': (118, 400, 505, 526), 'how': 'lines', 'open': 2, 'keep': 0.0008, 'erase': [(330, 395, 380, 447)], 'ground': True},
		'front': {'page': 37, 'clip': (127, 540, 462, 663), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'B737': {'doc': '737ng', 'figure': '2.2.4 General Dimensions: Model 737-700W, BBJ1, page 2-12', 'views': {
		'plan': {'page': 33, 'clip': (135, 112, 450, 445), 'how': 'lines', 'open': 2, 'erase': [(395, 400, 450, 445)]},
		'side': {'page': 33, 'clip': (135, 400, 450, 524), 'how': 'lines', 'open': 2, 'keep': 0.0008, 'erase': [(300, 395, 360, 450)], 'ground': True},
		'front': {'page': 33, 'clip': (145, 540, 478, 660), 'how': 'lines', 'open': 2, 'keep': 0.0008}}},
	'A332': {'doc': 'a330', 'figure': '2-2-0 figure 2-2-0-991-002-A01 (A330-200, post mod 48979), pages 5-6 of 2-2-0', 'views': {
		'side': {'page': 64, 'clip': (153, 204, 459, 302), 'how': 'fill'},
		'front': {'page': 64, 'clip': (148, 411, 464, 508), 'how': 'fill'},
		'plan': {'page': 65, 'clip': (141, 255, 471, 589), 'how': 'fill'}}},
	'A321': {'doc': 'a321', 'figure': '2-2-0 (A321-200 with sharklets), sheets 3-4, pages 4-5 of 2-2-0', 'views': {
		'side': {'page': 69, 'clip': (128, 171, 492, 274), 'how': 'fill'},
		'front': {'page': 69, 'clip': (159, 415, 454, 521), 'how': 'fill'},
		'plan': {'page': 70, 'clip': (123, 220, 486, 517), 'how': 'fill'}}},
	'A35K': {'doc': 'a350', 'figure': '2-2-0 (A350-1000), pages 4-5 of 2-2-0', 'views': {
		'side': {'page': 52, 'image': 1, 'clip': (100, 150, 1900, 700), 'how': 'image', 'ink': 245, 'open': 3, 'ground': True},
		'front': {'page': 52, 'image': 1, 'clip': (150, 1250, 1900, 1800), 'how': 'image', 'ink': 245, 'open': 3, 'ground': 0.2},
		'plan': {'page': 53, 'image': 1, 'clip': (100, 100, 1960, 2000), 'how': 'image', 'ink': 245, 'open': 1}}},
	'B788': {'doc': '787', 'figure': '2.2.1 General Dimensions: Model 787-8, page 2-5', 'views': {
		'plan': {'page': 21, 'image': 0, 'clip': (110, 28, 1150, 1050), 'how': 'image', 'open': 2,
			'erase': [(121, 15, 133, 522), (1074, 150, 1087, 360), (362, 360, 418, 373), (940, 930, 1150, 1050), (135, 35, 690, 46), (135, 74, 690, 86),
				(700, 40, 752, 50), (772, 76, 808, 86), (801, 52, 808, 86)]},
		'side': {'page': 21, 'image': 0, 'clip': (110, 960, 1135, 1256), 'how': 'image', 'open': 2, 'ground': True,
			'erase': [(690, 950, 815, 1040), (362, 1075, 377, 1114)]},
		'front': {'page': 21, 'image': 0, 'clip': (110, 1365, 1160, 1665), 'how': 'image', 'open': 2, 'ground': True,
			'erase': [(100, 1368, 1165, 1381), (470, 1428, 625, 1446), (652, 1428, 808, 1446), (808, 1415, 1165, 1455)]}}},
	'B77W': {'doc': '777', 'figure': '2.2.2 General Dimensions: Model 777-300ER, page 2-4', 'views': {
		'plan': {'page': 18, 'clip': (142, 128, 468, 412), 'how': 'lines', 'open': 2},
		'side': {'page': 18, 'clip': (142, 413, 468, 500), 'how': 'lines', 'keep': 0.0008, 'open': 2},
		'front': {'page': 18, 'clip': (198, 540, 486, 628), 'how': 'lines', 'keep': 0.0008, 'open': 2}}},
	'B744': {'doc': '747', 'figure': '2.2.1 General Dimensions: Model 747-400, -400 Combi, -400ER, page 2-14', 'views': {
		'plan': {'page': 31, 'clip': (170, 155, 455, 414), 'how': 'lines', 'open': 2},
		'side': {'page': 31, 'clip': (170, 414, 455, 502), 'how': 'lines', 'keep': 0.0008, 'open': 1, 'ground': True},
		'front': {'page': 31, 'clip': (190, 515, 455, 590), 'how': 'lines', 'keep': 0.0008, 'open': 1, 'seal': 3}}},
}

VIEWS = ('plan', 'side', 'front')
PART = {1: 'fuselage', 2: 'fin', 3: 'wing', 4: 'tailplane', 5: 'nacelle', 6: 'wingtip device', 7: 'landing gear', 8: 'wing-to-body fairing'}


def disk(r):
	y, x = np.ogrid[-r:r + 1, -r:r + 1]
	return x * x + y * y <= r * r


def draw_paths(page, clip, zoom, pick):
	"""The page's paths that `pick` keeps, drawn black on white inside `clip` (points): a boolean image, True = ink."""
	doc = pymupdf.open()
	out = doc.new_page(width=page.rect.width, height=page.rect.height)
	shape = out.new_shape()
	box = pymupdf.Rect(clip)
	for d in page.get_drawings():
		if not pick(d) or not d['rect'].intersects(box):
			continue
		for it in d['items']:
			if it[0] == 'l':
				shape.draw_line(it[1], it[2])
			elif it[0] == 'c':
				shape.draw_bezier(it[1], it[2], it[3], it[4])
			elif it[0] == 're':
				shape.draw_rect(it[1])
			elif it[0] == 'qu':
				shape.draw_quad(it[1])
		if 'f' in d['type']:
			shape.finish(fill=(0, 0, 0), color=None, even_odd=d.get('even_odd', True), closePath=True)
		else:
			shape.finish(color=(0, 0, 0), width=max(d.get('width') or 0.3, 0.3), closePath=d.get('closePath', False))
	shape.commit()
	pix = out.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=box, colorspace=pymupdf.csGRAY)
	return np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.w) < 128


def near(c, rgb):
	return c is not None and all(abs(a - b) < 0.02 for a, b in zip(c, rgb))


def flood(ink, seal=0):
	"""What a flood from the edge of the picture through the blank pixels does not reach: the drawn shape, filled.
	`seal`: lines thickened by this many pixels first, closing small breaks in an outline, and the result thinned back."""
	if seal:
		ink = ndimage.binary_dilation(ink, disk(seal))
	lab, _ = ndimage.label(~ink)
	edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
	inside = ~np.isin(lab, edge[edge > 0])
	return ndimage.binary_erosion(inside, disk(seal)) if seal else inside


def keep_large(mask, share=0.004):
	"""The mask without the specks: parts smaller than `share` of the largest are dropped."""
	lab, n = ndimage.label(mask)
	if n == 0:
		return mask
	sizes = ndimage.sum(mask, lab, range(1, n + 1))
	keep = np.zeros(n + 1, bool)
	keep[1:] = sizes >= share * sizes.max()
	return keep[lab]


def cut_ground(ink, v):
	"""The view above its ground line, where the view has one (`ground`): the line under the tyres is the lowest row
	that is ink for a long stretch (`ground`: a share of the view's width, or True for 0.3). Left in, it closes a loop with the gear and the belly."""
	if not v.get('ground'):
		return ink
	share = 0.3 if v['ground'] is True else v['ground']
	# (Only in the view's lowest sixth: higher up, a long straight belly is not the ground.)
	long = [r for r in range(round(ink.shape[0] * 5 / 6), ink.shape[0]) if max((b - a for a, b in runs(ink[r])), default=0) > share * ink.shape[1]]
	if not long:
		return ink
	# The line may be several pixels thick: cut at the top of the lowest band of such rows.
	r = long[-1]
	while r - 1 in long:
		r -= 1
	return ink[:r]


def drawing(type_, view):
	"""The drawing's silhouette for one view: (boolean image, metres per pixel unknown yet, how found, pixel size)."""
	t = TYPES[type_]
	v = t['views'][view]
	doc = pymupdf.open(os.path.join(PLANNING, DOCS[t['doc']][0]))
	page = doc[v['page'] - 1]
	x0, y0, x1, y1 = v['clip']
	if v['how'] == 'image':
		xref = page.get_images(full=True)[v['image']][0]
		pix = pymupdf.Pixmap(doc, xref)
		if pix.n - pix.alpha != 1:
			pix = pymupdf.Pixmap(pymupdf.csGRAY, pix)
		grey = np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.w, pix.n)[:, :, 0]
		full = grey < v.get('ink', 160)
		if v.get('grid'):
			# A grid as dark as the drawing (the 747-8's page): whole rows and columns of ink, taken out. Where the
			# aircraft's lines crossed them they are left with one-pixel breaks, closed again by `seal`.
			full[full.mean(1) > 0.8] = False
			full[:, full.mean(0) > 0.8] = False
		ink = full[y0:y1, x0:x1]
		scale = 1.0
		for e in v.get('erase', []):
			ink[max(e[1] - y0, 0):max(e[3] - y0, 0), max(e[0] - x0, 0):max(e[2] - x0, 0)] = False
		mask = flood(cut_ground(ink, v), v.get('seal', 0))
	else:
		zoom = v.get('zoom', 10)
		scale = zoom
		if v['how'] == 'fill':
			ink = draw_paths(page, v['clip'], zoom, lambda d: 'f' in d['type'] and near(d.get('fill'), YELLOW))
			mask = ndimage.binary_fill_holes(ink)
		else:
			ink = draw_paths(page, v['clip'], zoom, lambda d: near(d.get('fill') if d['type'] == 'f' else d.get('color'), BLUE))
			for e in v.get('erase', []):
				ink[max(round((e[1] - y0) * zoom), 0):max(round((e[3] - y0) * zoom), 0), max(round((e[0] - x0) * zoom), 0):max(round((e[2] - x0) * zoom), 0)] = False
			mask = flood(cut_ground(ink, v), v.get('seal', 0))
	if v.get('open'):
		mask = ndimage.binary_opening(mask, disk(v['open']))
	mask = keep_large(mask, v.get('keep', 0.004))
	rows = np.flatnonzero(mask.any(1))
	cols = np.flatnonzero(mask.any(0))
	return mask[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1], scale


def masks(types):
	os.makedirs(os.path.join(OUT, 'drawings'), exist_ok=True)
	for t in types:
		for view in TYPES[t]['views']:
			m, _ = drawing(t, view)
			Image.fromarray((m * 255).astype(np.uint8)).save(os.path.join(OUT, 'drawings', f'{t}-{view}.png'))
			print(t, view, m.shape)


def region(view, part, u, v, nu, nv, s):
	"""A name for where a point of the outline is: the part, and which edge of it."""
	L, S = s['L'], s['S']
	along = (u + L / 2) / L  # 0 at the nose, 1 at the tail
	name = PART.get(part, 'outline')
	# Below the belly, near a leg: the landing gear, whichever part is nearest.
	# (From ahead, a main leg and its brace and doors reach up to the wing: anything below the fuselage's middle
	# within 0.9 m of a leg.)
	if view == 'front' and v < s['zc'] and any(abs(abs(u) - g) < 0.9 for g in [s.get('track', 0)] + ([s['bodyGear']['track'] / 2] if s.get('bodyGear') else [])):
		return 'landing gear'
	if view != 'plan' and v < s.get('belly', 0) + 0.3:
		nose = -L / 2 + (s.get('noseGear') or 0.12 * L)
		main = nose + (s.get('base') or 0.34 * L)
		legs = [nose, main] if view == 'side' else [0, s.get('track', 0), -s.get('track', 0)]
		if s.get('bodyGear'):
			legs += [-s['bodyGear']['track'] / 2, s['bodyGear']['track'] / 2] if view == 'front' else [main - s['bodyGear']['back'] / 2, main + s['bodyGear']['back'] / 2]
		reach = 1.3 if (s.get('wheels') or 2) <= 2 else 2.2  # a bogie's wheels run a metre either side of its leg
		if any(abs(u - g) < reach for g in legs):
			return 'landing gear'
	if part == 1:
		if view == 'front':
			return 'fuselage'
		if along < 0.12:
			return 'nose'
		if along > 0.8:
			return 'tail cone'
		return 'fuselage side' if view == 'plan' else ('fuselage crown' if nv > 0 else 'fuselage belly')
	if part in (3, 4):
		if view == 'plan':
			if abs(v) > (0.96 * S / 2 if part == 3 else 0.9 * (s.get('tail') or S * 0.35) / 2) or abs(nv) > 0.9:
				return name + 'tip' if part == 3 else name + ' tip'
			return name + (' leading edge' if nu < 0 else ' trailing edge')
		if view == 'front' and part == 3 and abs(u) > 0.92 * S / 2:
			return 'wingtip'
		return name
	if part == 2 and view == 'side':
		if nv > 0.8:
			return 'fin tip'
		return 'fin leading edge' if nu < 0 else 'fin trailing edge'
	return name


def scaled(t, view, s, mpp):
	"""The drawing's silhouette for one view at `mpp` metres a pixel, cropped to the aircraft: the plan view stretched
	to the length and span, the side view to the length, the front view to the span."""
	d, _ = drawing(t, view)
	h, w = d.shape
	L, S = s['L'], s['S']
	if view == 'plan':
		# Centred on the fuselage, not the drawing's extent (a line left hanging off one wingtip would shift it), and
		# stretched so that the nearer wingtip is half the span out.
		col = d[:, round(0.25 * w)]
		run = [q for q in runs(col) if q[0] <= h / 2 <= q[1] + 1] or [max(runs(col), key=lambda q: q[1] - q[0])]
		c = (run[0][0] + run[0][1] + 1) / 2
		half = min(c, h - c)
		reach = max(c, h - c)
		pad = np.zeros((round(2 * reach), w), bool)
		top = round(reach - c)
		pad[top:top + h] = d
		d, h = pad, pad.shape[0]
		sx, sy = L / w, S / (2 * half)
	elif view == 'side':
		sx = sy = L / w
	else:
		sx = sy = S / w
	W, H = max(1, round(w * sx / mpp)), max(1, round(h * sy / mpp))
	return np.array(Image.fromarray((d * 255).astype(np.uint8)).resize((W, H), Image.BOX)) > 127, sx, sy


def measure_view(t, view, model_dir, meta, out_dir):
	mpp = meta['mpp']
	s = meta['shape']
	vm = meta['views'][view]
	lab = np.array(Image.open(os.path.join(model_dir, f'{t}-{view}.png')))
	M = lab > 0
	D0, sx, sy = scaled(t, view, s, mpp)
	H, W = D0.shape
	rows = np.flatnonzero(M.any(1))
	cols = np.flatnonzero(M.any(0))
	pad = 200
	if view == 'plan':
		r_mid = round(vm['v0'] / mpp)  # the centre line's row
		top, left = r_mid - H // 2, cols[0]
	elif view == 'side':
		top, left = rows[-1] - H + 1, cols[0]
	else:
		c_mid = round(-vm['u0'] / mpp)
		top, left = rows[-1] - H + 1, c_mid - W // 2
	CH = max(M.shape[0], top + H) - min(0, top) + 2 * pad
	CW = max(M.shape[1], left + W) - min(0, left) + 2 * pad
	oy, ox = pad - min(0, top), pad - min(0, left)
	Mc = np.zeros((CH, CW), bool)
	Lc = np.zeros((CH, CW), np.uint8)
	Mc[oy:oy + M.shape[0], ox:ox + M.shape[1]] = M
	Lc[oy:oy + M.shape[0], ox:ox + M.shape[1]] = lab
	Dc = np.zeros((CH, CW), bool)
	Dc[oy + top:oy + top + H, ox + left:ox + left + W] = D0
	# Outlines are outer edges: a pinhole between two parts of the model (or of the drawing) is not one.
	Mc, Dc = ndimage.binary_fill_holes(Mc), ndimage.binary_fill_holes(Dc)
	bM = Mc & ~ndimage.binary_erosion(Mc)
	bD = Dc & ~ndimage.binary_erosion(Dc)
	toD = ndimage.distance_transform_edt(~bD) * mpp
	toM = ndimage.distance_transform_edt(~bM) * mpp
	_, (ir, ic) = ndimage.distance_transform_edt(Lc == 0, return_indices=True)
	# Outward normals of each outline, from its smoothed mask.
	normals = {}
	for key, mask in (('model', Mc), ('drawing', Dc)):
		g = ndimage.gaussian_filter(mask.astype(float), 3)
		gy, gx = np.gradient(g)
		normals[key] = (-gx, gy)  # across to the right, up
	u_of = lambda c: vm['u0'] + (c - ox) * mpp
	v_of = lambda r: vm['v0'] - (r - oy) * mpp
	pts = []
	for key, b, dist in (('model', bM, toD), ('drawing', bD, toM)):
		rr, cc = np.nonzero(b)
		pts.append((key, rr, cc, dist[rr, cc]))
	regions = {}
	best = None
	for key, rr, cc, gap in pts:
		nx, ny = normals[key]
		order = np.argsort(-gap)
		for k in order[:4000]:
			r, c = rr[k], cc[k]
			n = math.hypot(nx[r, c], ny[r, c]) or 1
			name = region(view, int(Lc[ir[r, c], ic[r, c]]), u_of(c), v_of(r), nx[r, c] / n, ny[r, c] / n, s)
			g = float(gap[k])
			if name not in regions or g > regions[name]['gap']:
				regions[name] = {'gap': round(g, 3), 'u': round(u_of(c), 2), 'v': round(v_of(r), 2), 'on': key}
			if best is None or g > best[0]:
				best = (g, r, c, name, key)
	g, r, c, name, key = best
	# The overlay: the model's silhouette in grey, its outline darker, the drawing's outline in red, the largest gap ringed.
	ys, xs = np.nonzero(Mc | Dc)
	y0, y1, x0, x1 = max(ys.min() - 60, 0), ys.max() + 60, max(xs.min() - 60, 0), xs.max() + 60
	img = np.full((CH, CW, 3), 255, np.uint8)
	img[Mc] = (214, 219, 226)
	img[ndimage.binary_dilation(bM)] = (70, 78, 90)
	img[ndimage.binary_dilation(bD, iterations=2)] = (215, 35, 35)
	im = Image.fromarray(img[y0:y1, x0:x1])
	dr = ImageDraw.Draw(im)
	rad = 30
	dr.ellipse((c - x0 - rad, r - y0 - rad, c - x0 + rad, r - y0 + rad), outline=(20, 90, 220), width=5)
	im.save(os.path.join(out_dir, f'{t}-{view}.png'))
	top_regions = dict(sorted(regions.items(), key=lambda kv: -kv[1]['gap']))
	frame = [r for k, r in regions.items() if k != 'landing gear']
	return {
		'airframe': max(frame, key=lambda r: r['gap']) | {'region': max((k for k in regions if k != 'landing gear'), key=lambda k: regions[k]['gap'])} if frame else None,
		'gap': round(g, 3), 'region': name, 'on': key, 'u': round(u_of(c), 2), 'v': round(v_of(r), 2),
		'scale': {'x': sx, 'y': sy, 'aspect': round(sx / sy, 4) if view == 'plan' else 1},
		'drawing_px_m': round(min(sx, sy), 4), 'regions': top_regions,
	}


def measure(model_dir, out_dir, types):
	os.makedirs(out_dir, exist_ok=True)
	path = os.path.join(out_dir, 'gaps.json')
	allg = json.load(open(path)) if os.path.exists(path) else {}
	for t in types:
		meta = json.load(open(os.path.join(model_dir, f'{t}.json')))
		res = {}
		for view in VIEWS:
			if view in TYPES.get(t, {}).get('views', {}):
				res[view] = measure_view(t, view, model_dir, meta, out_dir)
				r = res[view]
				print(f"{t} {view}: {r['gap']:.2f} m at {r['region']} (airframe {r['airframe']['gap']:.2f} {r['airframe']['region']}; {r['on']} outline, u {r['u']} v {r['v']}); "
					+ ', '.join(f"{k} {x['gap']:.2f}" for k, x in list(r['regions'].items())[:6]))
		allg[t] = res
	json.dump(allg, open(path, 'w'), indent='\t')


def runs(a):
	"""The runs of True in a 1-D array, as (first, last) index pairs."""
	e = np.flatnonzero(np.diff(np.r_[0, a.astype(np.int8), 0]))
	return list(zip(e[::2], e[1::2] - 1))


def simplify(pts, tol):
	"""Douglas-Peucker on a list of rows [x, a, b, ...]: keeps the fewest rows whose straight lines stay within `tol`
	of every value."""
	pts = [p for p in pts]
	if len(pts) < 3:
		return pts
	x0, x1 = pts[0][0], pts[-1][0]
	worst, at = 0, 0
	for i in range(1, len(pts) - 1):
		k = (pts[i][0] - x0) / (x1 - x0) if x1 != x0 else 0
		d = max(abs(pts[i][j] - (pts[0][j] + (pts[-1][j] - pts[0][j]) * k)) for j in range(1, len(pts[i])))
		if d > worst:
			worst, at = d, i
	if worst <= tol:
		return [pts[0], pts[-1]]
	return simplify(pts[:at + 1], tol)[:-1] + simplify(pts[at:], tol)


def fill_gaps(xs, vals):
	"""`vals` with its Nones filled in straight lines from the known values either side."""
	known = [(x, v) for x, v in zip(xs, vals) if v is not None]
	if not known:
		return vals
	kx, kv = zip(*known)
	return list(np.interp(xs, kx, kv))


def points(t, model_dir, mpp=0.02):
	"""What the drawing gives of the outline, in metres, for airframes.js `outline`: back from the nose (x), out from
	the centre line (y), up from the ground (z)."""
	meta = json.load(open(os.path.join(model_dir, f'{t}.json')))
	s = meta['shape']
	L, S = s['L'], s['S']
	P, _, _ = scaled(t, 'plan', s, mpp)
	# The drawing's own pixel, in metres: outlines are kept to within 1.5 of them, or 5 cm (a picture's staircase is
	# not an outline's shape).
	native = L / drawing(t, 'plan')[0].shape[1]
	tol = max(0.05, 1.5 * native)
	D, _, _ = scaled(t, 'side', s, mpp)
	F, _, _ = scaled(t, 'front', s, mpp)
	thin = disk(round(0.2 / mpp))
	Po, Do = ndimage.binary_opening(P, thin), ndimage.binary_opening(D, thin)
	rc = P.shape[0] / 2  # the centre line, between rows
	zrow = lambda z, img: round(img.shape[0] - 0.5 - z / mpp)
	z_of = lambda r, img: (img.shape[0] - 0.5 - r) * mpp
	col = lambda x: min(max(round(x / mpp), 0), P.shape[1] - 1)
	engines = [(e['y'], (e.get('d') or 0.06 * L) / 2) for e in s['engines']]
	near_engine = lambda y: any(abs(y - ey) < r + 0.6 for ey, r in engines)
	# The fuselage: the cabin's section a quarter of the way back, then its top, belly and half width near each end.
	c = col(0.25 * L)
	top0, bot0 = max(runs(Do[:, c]), key=lambda r: r[1] - r[0])
	ctop, cbot = z_of(top0, D) + mpp / 2, z_of(bot0, D) - mpp / 2
	zc = (ctop + cbot) / 2
	centre = [r for r in runs(Po[:, c]) if r[0] <= rc <= r[1] + 1][0]
	chalf = (centre[1] - centre[0] + 1) * mpp / 2
	Lf = (np.flatnonzero(P[int(rc) - 1:int(rc) + 1].any(0))[-1] + 1) * mpp
	# A blunt tail cone ends where its width in plan drops at once (a fin seen from above may run on past it, thin).
	prev = None
	for k in range(col(0.85 * L), col(Lf)):
		q = [q for q in runs(P[:, k]) if q[0] <= rc <= q[1] + 1]
		hw = (q[0][1] + 1 - q[0][0]) * mpp / 2 if q else 0
		if prev is not None and prev < 0.8 and hw < 0.2 and hw < prev - 0.1:
			Lf = k * mpp
			break
		prev = hw
	# Walk from the cabin out to each end, following the fuselage's run in each column: its top may only fall and its
	# belly only rise going outwards (where they would not, the fin, a fairing or the gear is in the way, and the value
	# is filled in from either side); the same for its half width in plan (the wing, the tailplane).
	nose = [round(x, 2) for x in np.arange(0.25 * L, 0.1, -0.2)][1:] + [0.0]
	aft = [round(x, 2) for x in np.r_[np.arange(0.25 * L + 0.25, Lf - 0.01, 0.25), Lf - 0.01]]
	xs, tops, bots, halves = [], [], [], []
	for walk in (nose, aft):
		pt, pb, ph = ctop, cbot, chalf
		for x in walk:
			k = col(x)
			rs = runs(Do[:, k]) or runs(D[:, k])
			rs = [r for r in rs if z_of(r[1], D) < pt and z_of(r[0], D) > pb]
			tp = bt = None
			if rs:
				r = max(rs, key=lambda r: min(z_of(r[0], D), pt) - max(z_of(r[1], D), pb))
				tp, bt = z_of(r[0], D) + mpp / 2, z_of(r[1], D) - mpp / 2
				tp = tp if tp <= pt + 0.02 else None
				bt = bt if bt >= pb - 0.02 else None
			rs = [r for r in runs(P[:, k]) if r[0] <= rc <= r[1] + 1]
			h = (rs[0][1] - rs[0][0] + 1) * mpp / 2 if rs else None
			h = h if h is not None and h <= ph + 0.02 else None
			pt, pb, ph = tp if tp is not None else pt, bt if bt is not None else pb, h if h is not None else ph
			xs.append(x)
			tops.append(tp)
			bots.append(bt)
			halves.append(h)
	# Where the side view stops seeing the cone well before the plan's end (the views of a 747 differ), the cone ends there.
	seen = [i for i, (tp, bt) in enumerate(zip(tops, bots)) if tp is not None or bt is not None]
	if seen and Lf - xs[seen[-1]] > 0.3:
		cut = seen[-1] + 1
		xs, tops, bots, halves = xs[:cut + 1], tops[:cut + 1], bots[:cut + 1], halves[:cut + 1]
		halves[-1], tops[-1], bots[-1] = 0.05, None, None
		Lf = xs[-1]
	# The tail's tip: unseen top or width are the belly plus a round section.
	if halves[-1] is None:
		halves[-1] = 0.05
	if tops[-1] is None and bots[-1] is None:
		k = max(i for i in range(len(tops)) if tops[i] is not None and bots[i] is not None)
		mid = (tops[k] + bots[k]) / 2
		tops[-1], bots[-1] = mid + halves[-1], mid - halves[-1]
	if tops[-1] is None and bots[-1] is not None:
		tops[-1] = bots[-1] + 2 * halves[-1]
	# The cabin's own section, where the walks start.
	rows = sorted(zip(xs + [0.25 * L], tops + [ctop], bots + [cbot], halves + [chalf]))
	xs, tops, bots, halves = (list(v) for v in zip(*rows))
	tops, bots, halves = fill_gaps(xs, tops), fill_gaps(xs, bots), fill_gaps(xs, halves)
	body = simplify([[x, a, b, h] for x, a, b, h in zip(xs, tops, bots, halves)], max(0.025, native))
	# The wing in plan, both halves averaged: leading and trailing edges row by row, the flap-track fairings and
	# engines left out (a running median, and the engines' rows skipped).
	ys = np.arange(chalf + 0.4, S / 2, mpp * 2)
	le, te = [], []
	for y in ys:
		got = []
		for r in (round(rc - 0.5 - y / mpp), round(rc - 0.5 + y / mpp)):
			if not (0 <= r < P.shape[0]):
				continue
			rs = [q for q in runs(P[r]) if q[0] * mpp < 0.72 * L]
			if rs:
				q = max(rs, key=lambda q: q[1] - q[0])
				got.append((q[0] * mpp, (q[1] + 1) * mpp))
		# An engine hides the leading edge in plan, not the trailing edge.
		le.append(np.mean([g[0] for g in got]) if got and not near_engine(y) else None)
		te.append(np.mean([g[1] for g in got]) if got else None)
	last = max(i for i, v in enumerate(te) if v is not None)
	ys, le, te = ys[:last + 1], le[:last + 1], te[:last + 1]
	le, te = fill_gaps(ys, le), fill_gaps(ys, te)
	med = lambda a, n: [float(np.median(a[max(0, i - n):i + n + 1])) for i in range(len(a))]
	raw_te = te
	# Smoothed, but not over the last metre and a half, where a raked or curved tip turns quickly.
	keep_end = round(1.5 / (mpp * 2))
	le = med(le, 8)[:-keep_end] + list(le[-keep_end:])
	te = med(te, 18)[:-keep_end] + list(te[-keep_end:])
	# The flap-track fairings: where the trailing edge juts out behind its running median, how far.
	pods = []
	jut = np.array(raw_te) - np.array(te)
	for a, b in runs(jut > 0.1):
		k = a + int(np.argmax(jut[a:b + 1]))
		if ys[k] > chalf + 0.5:
			pods.append([float(ys[k]), float(jut[k])])
	# Heights from the front view: the top and bottom of the wing and tailplane at each station.
	fc = F.shape[1] / 2

	# The tailplane's half span, from the plan: rows beside the tail with a short run of their own.
	tail_half = max([y for y in np.arange(0.3, S / 2, mpp * 2) for r in (round(rc - 0.5 - y / mpp),) if 0 <= r < P.shape[0]
		and any(q[0] * mpp > 0.72 * L and (q[1] - q[0]) * mpp < 0.25 * L for q in runs(P[r]))], default=0)

	def section_z(y, part, prev=None):
		"""The top and bottom of the wing (part 3) or tailplane (4) at `y` out, both sides averaged, in the front view:
		the tailplane is the highest run there; the wing the highest below it."""
		got = []
		for sgn in (-1, 1):
			k = round(fc - 0.5 + sgn * y / mpp)
			if not (0 <= k < F.shape[1]):
				continue
			rs = runs(F[:, k])
			if part == 3 and y < tail_half + 0.3 and len(rs) > 1:
				rs = rs[1:]
			if rs:
				q = rs[0]
				got.append((z_of(q[0], F) + mpp / 2, z_of(q[1], F) - mpp / 2))
		if not got:
			return None, None
		return float(np.mean([g[0] for g in got])), float(np.mean([g[1] for g in got]))

	wing = []
	prev = None
	for y, a, b in zip(ys, le, te):
		zt, zb = section_z(y, 3, prev)
		prev = zt
		if zt is not None and (near_engine(y) or zt - zb > 0.16 * (b - a)):
			zb = None
		wing.append([float(y), a, b, zt, zb])
	thick = [w for w in wing if w[4] is not None]
	zt_known = fill_gaps([w[0] for w in wing], [w[3] for w in wing])
	ratio = fill_gaps([w[0] for w in wing], [(w[3] - w[4]) / (w[2] - w[1]) if w[4] is not None else None for w in wing])
	ratio = med(ratio, 10)
	zt_known = med(zt_known, 6)[:-keep_end] + list(zt_known[-keep_end:])
	for w, z, k in zip(wing, zt_known, ratio):
		w[3] = z
		w[4] = z - k * (w[2] - w[1])
	wing_out = wing
	# The tailplane in plan and front.
	tail = []
	prev = None
	for y in np.arange(0.3, S / 2, mpp * 2):
		got = []
		for r in (round(rc - 0.5 - y / mpp), round(rc - 0.5 + y / mpp)):
			if 0 <= r < P.shape[0]:
				rs = [q for q in runs(P[r]) if q[0] * mpp > 0.72 * L and (q[1] - q[0]) * mpp < 0.25 * L]
				if rs:
					q = max(rs, key=lambda q: q[1])
					got.append((q[0] * mpp, (q[1] + 1) * mpp))
		if got:
			zt, zb = section_z(y, 4, prev)
			prev = zt
			tail.append([float(y), float(np.mean([g[0] for g in got])), float(np.mean([g[1] for g in got])), zt, zb])
	# A tailplane is straight from ahead: its top a straight line, fitted to its middle stretch (the fuselage hides its
	# root and something else may be seen past its tip), outliers left out.
	ty = np.array([a[0] for a in tail])
	tz = np.array(fill_gaps(list(ty), [a[3] for a in tail]), float)
	use = (ty > ty.min() + 0.2 * (ty.max() - ty.min())) & (ty < ty.min() + 0.9 * (ty.max() - ty.min()))
	for _ in range(3):
		fit = np.polyfit(ty[use], tz[use], 1)
		use &= np.abs(tz - np.polyval(fit, ty)) < 0.2
	tz = list(np.polyval(fit, ty))
	tail_out = simplify([[a[0], a[1], a[2], z] for a, z in zip(tail, tz)], tol)
	# The fin, row by row above the fuselage's top behind the wing (lower than the cabin's on a 747) in the side view.
	# Where a row still cuts the fuselage, the fin starts where the fuselage's top falls below that row.
	bx, btop = [b[0] for b in body], [b[1] for b in body]
	aft_top = min(t_ for x_, t_ in zip(bx, btop) if x_ > 0.6 * L)
	fin = []
	for r in range(0, zrow(aft_top + 0.05, D)):
		z = z_of(r, D)
		rs = [q for q in runs(D[r]) if (q[1] + 1) * mpp > 0.75 * L]
		if rs:
			q = max(rs, key=lambda q: q[1])
			start = q[0] * mpp
			if start < 0.65 * L:
				cross = next((x_ for x_, t_ in zip(bx, btop) if x_ > 0.5 * L and t_ < z), None)
				if cross is None:
					continue
				start = max(start, cross)
			fin.append([z, start, (q[1] + 1) * mpp])
	# Down from the tip, the fin's leading edge only moves forward: where it jumps back, what is below is something
	# else seen behind it (a tailplane at the fin's foot).
	fin = sorted(fin, reverse=True)
	for i in range(1, len(fin)):
		if fin[i][1] > fin[i - 1][1] + 0.3:
			fin = fin[:i]
			break
	fin = sorted(fin)
	if len(fin) > 4:
		fz = [f[0] for f in fin]
		fin = [[z, a, b] for z, a, b in zip(fz, med([f[1] for f in fin], 3), med([f[2] for f in fin], 3))]
	fin_out = simplify(fin, tol)
	# The wingtip device, from the front view: where it leaves the wing (where the top of the outer wing rises above
	# the straight line of the wing inboard of it by 0.15 m), how high and how far out its top is.
	tip = None
	if s['tip']['kind'] in ('sharklet', 'split', 'blended', 'canted'):
		k0 = round(fc + 0.75 * S / 2 / mpp)
		prof = []
		for k in range(k0, F.shape[1]):
			rr = np.flatnonzero(F[:, k])
			if len(rr):
				prof.append(((k + 0.5 - fc) * mpp, z_of(rr.min(), F), z_of(rr.max(), F)))
		ys_, zt_, zb_ = (np.array(v) for v in zip(*prof))
		inner = ys_ < 0.88 * S / 2
		fit = np.polyfit(ys_[inner], zt_[inner], 1)
		above = np.flatnonzero((zt_ - np.polyval(fit, ys_) > 0.15) & ~inner)
		if len(above):
			i = above[0]
			yw, zw = float(ys_[i]), float(np.polyval(fit, ys_[i]))
			zmax = float(zt_.max())
			ytop = float(ys_[zt_ > zmax - 0.1].max())
			tip = {'y': round(yw, 2), 'z': round(zw, 2), 'h': round(zmax - zw, 2), 'out': round(ytop - yw, 2),
				'below': round(zw - float(zb_[ys_ >= yw].min()), 2)}
	if tip:
		wing_out = [w for w in wing_out if w[0] <= tip['y']]
		pods = [p for p in pods if p[0] < tip['y'] - 0.3]
		# The blade's top in the side view, where it shows above the fuselage: its leading edge and chord.
		top = None
		for r in range(0, zrow(ctop + 0.1, D)):
			rs = [q for q in runs(D[r]) if 0.35 * L < q[0] * mpp and (q[1] + 1) * mpp < 0.7 * L]
			if rs:
				top = r
				break
		if top is not None:
			r = min(top + round(0.1 / mpp), D.shape[0] - 1)
			q = [q for q in runs(D[r]) if 0.35 * L < q[0] * mpp and (q[1] + 1) * mpp < 0.7 * L][0]
			tip['x'] = round(q[0] * mpp, 2)
			tip['c'] = round((q[1] + 1 - q[0]) * mpp, 2)
		# The blade, level by level from where it leaves the wing to its top: how far out it is (the middle of its run in
		# the front view), and its leading and trailing edges, from the side view where it shows above the fuselage, else
		# from the plan row that far out (the blade leans out, so each row out is one level up).
		levels = []
		for z in np.linspace(tip['z'] + 0.1 * tip['h'], tip['z'] + tip['h'] - 0.05, 8):
			r = zrow(z, F)
			ys_at = []
			for sgn in (-1, 1):
				q = [q for q in runs(F[r]) if sgn * ((q[0] + q[1] + 1) / 2 - fc) * mpp > 0.8 * S / 2]
				if q:
					ys_at.append(abs((q[0][0] + q[0][1] + 1) / 2 - fc) * mpp if sgn > 0 else abs((q[-1][0] + q[-1][1] + 1) / 2 - fc) * mpp)
			if not ys_at:
				continue
			y = float(np.mean(ys_at))
			edge = None
			if z > ctop + 0.15:
				q = [q for q in runs(D[zrow(z, D)]) if 0.35 * L < q[0] * mpp and (q[1] + 1) * mpp < 0.72 * L]
				if q:
					edge = (q[0][0] * mpp, (q[0][1] + 1) * mpp)
			if edge is None and y > tip['y'] + 0.08:
				got = []
				for rr in (round(rc - 0.5 - y / mpp), round(rc - 0.5 + y / mpp)):
					if 0 <= rr < P.shape[0]:
						q = [q for q in runs(P[rr]) if q[0] * mpp < 0.75 * L]
						if q:
							got.append((q[0][0] * mpp, (q[0][1] + 1) * mpp))
				if got:
					edge = tuple(float(np.mean(v)) for v in zip(*got))
			levels.append([float(z), y, edge[0] if edge else None, edge[1] if edge else None])
		if levels:
			zs = [l[0] for l in levels]
			le_ = fill_gaps(zs, [l[2] for l in levels])
			te_ = fill_gaps(zs, [l[3] for l in levels])
			if all(v is not None for v in le_ + te_):
				le_, te_ = med(le_, 1), med(te_, 1)
				tip['sections'] = [[round(v, 2) for v in row] for row in simplify([[z, y, a, b] for (z, y, _, _), a, b in zip(levels, le_, te_)], tol)]
	# The wing-to-body fairing in the side view: the belly's lowest line between the nose and the tail, where no
	# engine or wheel is in front of it.
	belly = []
	main = (s.get('noseGear') or 0.12 * L) + (s.get('base') or 0.34 * L)
	for x in np.arange(0.25 * L, 0.75 * L, 0.25):
		if any(e.get('lip', -99) - 0.5 < x < e.get('lip', -99) + 2.2 * (e.get('len') or 1.5 * (e.get('d') or 0.06 * L)) for e in s['engines']):
			continue
		if abs(x - main) < 1.2:
			continue
		rs = [q for q in runs(Do[:, col(x)]) if z_of(q[0], D) > cbot]
		if rs:
			b = z_of(rs[0][1], D) - mpp / 2
			belly.append([float(x), b if b < cbot - 0.04 else None])
	if belly:
		known = [i for i, b in enumerate(belly) if b[1] is not None]
		belly = belly[max(known[0] - 1, 0):known[-1] + 2] if known else []
		bz = fill_gaps([b[0] for b in belly], [b[1] if b[1] is not None else cbot for b in belly])
		belly = simplify([[b[0], z] for b, z in zip(belly, bz)], 0.03)
	wing_out = simplify([w[:5] for w in wing_out], tol)
	# The engines: each intake's lip in plan (the most forward point on the engine's own row), the nacelle's width in
	# plan just behind it (its diameter), its lowest point in the side view there (its height off the ground), and,
	# along a line just above that lowest point, where the fan cowl ends (its length).
	nacelles = []
	for e in s['engines']:
		got = []
		for sgn in (-1, 1):
			r = round(rc - 0.5 + sgn * e['y'] / mpp)
			if not (0 <= r < P.shape[0]):
				continue
			rs = runs(P[r])
			if not rs:
				continue
			lip = rs[0][0] * mpp
			# The widest the nacelle is in the first 1.5 m behind its lip, where nothing else joins it.
			best = None
			for x in np.arange(lip + 0.1, lip + 1.5, 0.1):
				q = [q for q in runs(P[:, col(x)]) if q[0] <= r <= q[1]]
				if q and (q[0][1] + 1 - q[0][0]) * mpp < 5 and (best is None or q[0][1] - q[0][0] > best[1] - best[0]):
					best = q[0]
			if best:
				got.append((lip, (best[1] + 1 - best[0]) * mpp, abs((best[0] + best[1] + 1) / 2 - rc) * mpp))
		if not got:
			continue
		lip, d, yc = (float(np.mean(v)) for v in zip(*got))
		# In the side view, the nacelle is what hangs below the belly within a few metres behind the lip (the side and
		# plan sheets may place the lip a little apart): its lowest point (the documents' clearance), and its fan cowl as
		# long as a line just above that point runs.
		bottoms = []
		for x in np.arange(lip - 1.0, lip + 4.0, 0.1):
			rs = runs(Do[:, col(x)])
			if rs:
				b = z_of(rs[-1][1], D) - mpp / 2
				if 0.25 < b < cbot - 0.2:
					bottoms.append((x, b))
		clear = length = None
		if bottoms:
			x_lip, b_lip = bottoms[0]
			low = min(b for _, b in bottoms)
			row = zrow(low + 0.12 * d, D)
			q = [q for q in runs(D[row]) if abs(q[0] * mpp - x_lip) < 0.6]
			if q:
				length = (q[0][1] + 1) * mpp - q[0][0] * mpp
			clear = low
		clear = clear if clear is not None and clear > 0.25 else None  # lower is a wheel or the ground line, not a nacelle
		nacelles.append([round(yc, 2), round(lip, 2), round(d, 2), round(length, 2) if length else None, round(clear, 2) if clear is not None else None])
	# The tyres in the side view: at the ground the nose and main wheels' runs; each run's widest point within its
	# first metre and a half up is the tyre's diameter.
	tyres = []
	for want in ((s.get('noseGear') or 0.12 * L), main):
		best = None
		for r in range(D.shape[0] - 1, zrow(1.6, D), -1):
			q = [q for q in runs(D[r]) if q[0] * mpp - 0.8 < want < (q[1] + 1) * mpp + 0.8]
			if q and (q[0][1] - q[0][0]) * mpp < 2.0:
				w = (q[0][1] + 1 - q[0][0]) * mpp
				if best is None or w > best:
					best = w
		tyres.append(round(best / 2, 2) if best else None)
	r2 = lambda rows: [[round(v, 2) if v is not None else None for v in row] for row in rows]
	return {
		'cabin': {'top': round(ctop, 2), 'bottom': round(cbot, 2), 'half': round(chalf, 2), 'length': round(Lf, 2)},
		'body': r2(body), 'wing': r2(wing_out), 'thick': round(float(np.median([(w[3] - w[4]) / (w[2] - w[1]) for w in thick])) / 1.12, 3) if thick else None,
		'tail': r2(tail_out), 'fin': r2(fin_out), 'tip': tip, 'pods': r2(pods), 'belly': r2(belly), 'tyres': tyres, 'engines': nacelles,
	}


def write_outline(t, block):
	"""Puts a type's traced outline into public/shared/airframes.js, in place of the one there."""
	path = os.path.join(ROOT, 'public', 'shared', 'airframes.js')
	lines = open(path).read().split('\n')
	start = lines.index(f'\t{t}: {{')
	end = next(i for i in range(start, len(lines)) if lines[i] == '\t},')
	body = lines[start + 1:end]
	keep, skip = [], False
	for ln in body:
		if ln.startswith('\t\t// Traced from the drawing'):
			continue
		if ln == '\t\toutline: {':
			skip = True
			continue
		if skip:
			skip = ln != '\t\t},'
			continue
		keep.append(ln)
	lines[start + 1:end] = keep + block
	open(path, 'w').write('\n'.join(lines))


def font(size):
	try:
		return ImageFont.load_default(size=size)
	except TypeError:
		return ImageFont.load_default()


def sheet(before, after, types):
	gb = json.load(open(os.path.join(before, 'gaps.json')))
	ga = json.load(open(os.path.join(after, 'gaps.json')))
	PW, PH = 1000, 560
	for t in types:
		canvas = Image.new('RGB', (2 * PW + 60, 3 * (PH + 50) + 110), 'white')
		dr = ImageDraw.Draw(canvas)
		doc = DOCS[TYPES[t]['doc']][1] if TYPES.get(t, {}).get('views') else 'no public manufacturer drawing'
		dr.text((20, 15), f'{t}: model silhouette (grey) and the planning drawing\'s outline (red), before and after', fill='black', font=font(28))
		dr.text((20, 52), f'Outline from {doc}; largest gap ringed in blue. Outlines only: the drawing itself is not reproduced.', fill=(60, 60, 60), font=font(18))
		for i, view in enumerate(VIEWS):
			for j, (d, g, label) in enumerate(((before, gb, 'before'), (after, ga, 'after'))):
				x, y = 20 + j * (PW + 20), 100 + i * (PH + 50)
				p = os.path.join(d, f'{t}-{view}.png')
				if not os.path.exists(p):
					# No drawing to lay over: the model's silhouette alone, as the overlays draw it.
					p = os.path.join(d, 'model', f'{t}-{view}.png')
					if os.path.exists(p):
						M = np.array(Image.open(p)) > 0
						img = np.full(M.shape + (3,), 255, np.uint8)
						img[M] = (214, 219, 226)
						img[M & ~ndimage.binary_erosion(M, iterations=2)] = (70, 78, 90)
						Image.fromarray(img).save(os.path.join(d, f'{t}-{view}-model.png'))
						p = os.path.join(d, f'{t}-{view}-model.png')
				if os.path.exists(p):
					im = Image.open(p)
					im.thumbnail((PW, PH))
					canvas.paste(im, (x, y + 40))
				r = g.get(t, {}).get(view)
				text = (f'{view}, {label}: largest gap {r["gap"]:.2f} m, {r["region"]}' + (f'; without the gear {r["airframe"]["gap"]:.2f} m, {r["airframe"]["region"]}' if r.get('airframe') and r['airframe']['gap'] < r['gap'] else '')) if r else f'{view}, {label}: no public drawing to lay over'
				dr.text((x, y + 8), text, fill='black', font=font(22))
		canvas.save(os.path.join(OUT, f'sheet-{t}.png'))
		print(os.path.join(OUT, f'sheet-{t}.png'))


if __name__ == '__main__':
	args = sys.argv[1:]
	cmd = args.pop(0)
	opts = {}
	while args and args[0].startswith('--'):
		opts[args[0][2:]] = args[1]
		args = args[2:]
	types = args or list(TYPES)
	if cmd == 'masks':
		masks(types)
	elif cmd == 'measure':
		measure(opts['model'], opts['out'], types)
	elif cmd == 'points':
		for t in types:
			o = points(t, opts.get('model', os.path.join(OUT, 'before', 'model')))
			js = lambda v: json.dumps(v, separators=(', ', ': ')).replace('"', '').replace('[[', '[\n\t\t\t[').replace('], [', '],\n\t\t\t[')
			block = ['\t\t// Traced from the drawing (tools/models/audit.py points): ' + DOCS[TYPES[t]['doc']][1].split(',')[0] + ', ' + TYPES[t]['figure'] + '.',
				'\t\toutline: {']
			for k in ('body', 'wing', 'thick', 'tail', 'fin', 'tip', 'pods', 'belly', 'tyres', 'engines'):
				if o[k] is not None:
					block.append(f'\t\t\t{k}: ' + json.dumps(o[k], separators=(', ', ': ')).replace('"', '') + ',')
			block.append('\t\t},')
			print(t, 'cabin', {k: float(v) for k, v in o['cabin'].items()})
			print('\n'.join(block))
			if 'write' in opts:
				write_outline(t, block)
	elif cmd == 'sheet':
		sheet(opts['before'], opts['after'], types)
