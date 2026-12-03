# Trees where they stand, from Meta and WRI's global canopy height map (CC BY 4.0; about 1.2 m a pixel, single trees
# visible): each local peak of canopy height above MIN_H metres, at least APART_M from a taller one, is a tree, with
# its height and a crown radius from the canopy above half that height round it. Writes public/ground/trees.json:
#   { trees: [[x, y, height m, crown radius m], ...] }   in map metres, x east and y north, the tallest first,
# for the ground within REACH_M of the airport's box (as public/props.js places trees), thinned to KEEP by height.
# public/props.js uses it: outside the fence in place of its own scatter; inside, beside the trees it places.
# docs/DATA.md §3.4.
#
# usage: python3 tools/ground/trees.py [--fresh]   (needs rasterio, numpy, pillow)
# The canopy windows are kept in out/canopy/ and not fetched again (--fresh fetches again).
import json, math, os, sys
import numpy as np
import rasterio
from rasterio.warp import transform
from PIL import Image, ImageFilter

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
UA = 'tiny-blr/0.1 (personal prototype; local use)'  # as src/config.mjs
ORIGIN = (13.1983, 77.7065)  # as public/shared/geo.js
BASE = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float'
TILES = ['123303312', '123303310']  # the two that hold the map (found in the set's tiles.geojson)
REACH_M = 1500  # as public/props.js
MIN_H = 3
APART_M = 4
KEEP = 26000  # near the number placed before (24,411), so that the 3D layer's budget holds
CROWN_MAX_M = 9

KY = 6378137 * math.pi / 180
KX = KY * math.cos(ORIGIN[0] * math.pi / 180)
airport = json.load(open(os.path.join(ROOT, 'data/airport.json')))
pts = [p for poly in airport['airfield'] for p in poly] or [p for r in airport['runways'] for p in r['line']]
x0, y0 = min(p[0] for p in pts) - REACH_M, min(p[1] for p in pts) - REACH_M
x1, y1 = max(p[0] for p in pts) + REACH_M, max(p[1] for p in pts) + REACH_M
w, h = int(x1 - x0), int(y1 - y0)  # a metre a pixel, north up
keep = os.path.join(ROOT, 'out/canopy/window.npy')
os.makedirs(os.path.dirname(keep), exist_ok=True)
if '--fresh' in sys.argv or not os.path.exists(keep):
	X, Y = np.meshgrid(x0 + np.arange(w) + 0.5, y1 - np.arange(h) - 0.5)
	lon, lat = ORIGIN[1] + X / KX, ORIGIN[0] + Y / KY
	chm = np.zeros((h, w), np.uint8)
	when = None
	with rasterio.Env(AWS_NO_SIGN_REQUEST='YES', GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_USERAGENT=UA):
		for tile in TILES:
			with rasterio.open(f'/vsicurl/{BASE}/chm/{tile}.tif') as src:
				ux, uy = transform('EPSG:4326', src.crs, lon.ravel().tolist(), lat.ravel().tolist())
				cols, rows = ~src.transform * (np.array(ux).reshape(h, w), np.array(uy).reshape(h, w))
				ok = (rows >= 0) & (rows < src.height) & (cols >= 0) & (cols < src.width)
				if not ok.any(): continue
				r0, r1, c0, c1 = int(rows[ok].min()), int(rows[ok].max()) + 1, int(cols[ok].min()), int(cols[ok].max()) + 1
				block = src.read(1, window=((r0, r1), (c0, c1)))
				chm[ok] = block[np.clip(rows[ok].astype(int) - r0, 0, r1 - r0 - 1), np.clip(cols[ok].astype(int) - c0, 0, c1 - c0 - 1)]
		# When the picture the heights were read from was taken, at the airport's middle (YYYYMMDD in the set's date layer).
		try:
			with rasterio.open(f'/vsicurl/{BASE}/CHM_acquisition_date.tif') as src:
				ux, uy = transform('EPSG:4326', src.crs, [ORIGIN[1]], [ORIGIN[0]])
				when = [int(v[0]) for v in src.sample([(ux[0], uy[0])])]
		except Exception as e:
			when = str(e)
	np.save(keep, chm)
	json.dump({'acquired': when}, open(os.path.join(ROOT, 'out/canopy/when.json'), 'w'))
chm = np.load(keep)
when = json.load(open(os.path.join(ROOT, 'out/canopy/when.json')))['acquired']

# Peaks: a pixel as tall as anything within APART_M of it, and tall enough. A flat top gives several: one is kept to
# each APART_M square, the tallest first.
size = 2 * APART_M + 1
peak = (chm == np.asarray(Image.fromarray(chm).filter(ImageFilter.MaxFilter(size)))) & (chm >= MIN_H)
rows, cols = np.nonzero(peak)
order = np.argsort(-chm[rows, cols].astype(int), kind='stable')
taken, trees = set(), []
for r, c in zip(rows[order], cols[order]):
	cell = (r // APART_M, c // APART_M)
	if any((cell[0] + a, cell[1] + b) in taken for a in (-1, 0, 1) for b in (-1, 0, 1)): continue
	taken.add(cell)
	height = int(chm[r, c])
	# The crown: the canopy above half the tree's height within CROWN_MAX_M of it, as a disc of the same area.
	win = chm[max(r - CROWN_MAX_M, 0) : r + CROWN_MAX_M + 1, max(c - CROWN_MAX_M, 0) : c + CROWN_MAX_M + 1]
	crown = math.sqrt((win >= height / 2).sum() / math.pi)
	trees.append([round(x0 + c + 0.5, 1), round(y1 - r - 0.5, 1), height, round(min(max(crown, 1.2), CROWN_MAX_M), 1)])
found = len(trees)
trees = trees[:KEEP]
json.dump({'trees': trees, 'extent': [round(v) for v in (x0, y0, x1, y1)], 'acquired': when, 'credit': 'Canopy height: Meta and World Resources Institute (CC BY 4.0)'}, open(os.path.join(ROOT, 'public/ground/trees.json'), 'w'), separators=(',', ':'))
hs = np.array([t[2] for t in trees])
print(f'{found} trees found over {w} × {h} m; kept the tallest {len(trees)} (from {hs.min()} m; median {np.median(hs):.0f} m, tallest {hs.max()} m); canopy over {MIN_H} m covers {(chm >= MIN_H).mean() * 100:.1f} % of the ground; picture taken {when}')
