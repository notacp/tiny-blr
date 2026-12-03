# Farm plots and village houses round the airport, drawn from an open Sentinel-2 scene (Copernicus Sentinel data; see
# sentinel.py) and the map's own data. Outside the aerodrome's fence the land is a patchwork of small farm plots, too
# small for 10 m pixels to show: this lays out plots as long rectangles (strips, as Karnataka's plots are), turned to
# the fields' own direction where the scene shows it, each coloured by what the scene sees there. Where the scene shows
# built-up ground with no building mapped, it places small houses. Writes public/ground/plots.json:
#   { cell: size (m), palette: ['#rrggbb', ...], cells: { 'i,j': [[colour, x1, y1, x2, y2, ...], ...] },
#     houses: [[x, y, w, l, h, angle in degrees, colour], ...] }   in map metres, x east and y north.
# Inside the fence a zone is grass where the map says so (a mapped polygon wins) or where Sentinel-2's greenness
# (green.py's NDVI, the year's median) reaches GRASS_NDVI; outside it, where OpenStreetMap maps no cover, a plot that
# ESA WorldCover 2021 calls water or trees is painted as that. docs/DATA.md §3.2.
# usage: python3 tools/ground/plots.py [scene id]   (rasterio, pillow, numpy; run after sentinel.py and green.py)
import json, math, random, sys
import numpy as np
import rasterio
from rasterio.warp import transform
from PIL import Image, ImageDraw

SCENE = sys.argv[1] if len(sys.argv) > 1 else 'S2B_T43PGQ_20260313T052208_L2A'
ORIGIN = (13.1983, 77.7065)
EXTENT = (-4300, -3500, 5100, 5500)
CELL_M = 240  # plots are laid out in cells this size, each with its own field direction
PLOT_M = (18, 80)  # a plot's shortest and longest side
MASK_M = 2.5  # resolution of the masks plots and houses are kept out of
SEED = 42
random.seed(SEED)

KY = 6378137 * math.pi / 180
KX = KY * math.cos(ORIGIN[0] * math.pi / 180)
x0, y0, x1, y1 = EXTENT

# The scene at 10 m on the map's grid (as sentinel.py), unsmoothed.
w10, h10 = (x1 - x0) // 10, (y1 - y0) // 10
X, Y = np.meshgrid(x0 + (np.arange(w10) + 0.5) * 10, y1 - (np.arange(h10) + 0.5) * 10)
year, month = SCENE.split('_')[2][:4], int(SCENE.split('_')[2][4:6])
url = f'/vsicurl/https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/43/P/GQ/{year}/{month}/{SCENE}/TCI.tif'
with rasterio.Env(AWS_NO_SIGN_REQUEST='YES', GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR'):
	with rasterio.open(url) as src:
		ux, uy = transform('EPSG:4326', src.crs, (ORIGIN[1] + X.ravel() / KX).tolist(), (ORIGIN[0] + Y.ravel() / KY).tolist())
		cols, rows = ~src.transform * (np.array(ux).reshape(h10, w10), np.array(uy).reshape(h10, w10))
		r0, c0 = int(rows.min()) - 2, int(cols.min()) - 2
		block = src.read(window=((r0, int(rows.max()) + 3), (c0, int(cols.max()) + 3)))
rgb = block[:, np.round(rows - r0).astype(int), np.round(cols - c0).astype(int)].transpose(1, 2, 0).astype(np.float32) / 255
rgb = np.clip(rgb ** 0.8 * 1.08, 0, 1)  # graded as sentinel.py does
lum = 0.3 * rgb[..., 0] + 0.59 * rgb[..., 1] + 0.11 * rgb[..., 2]

# How green each 10 m is over the year (0 to 1) and its WorldCover class, on the same grid (green.py).
ndvi = np.asarray(Image.open('public/ground/green.png'), dtype=np.float32) / 255
worldcover = np.asarray(Image.open('public/ground/worldcover.png'))
# NDVI from which ground is grass in leaf. The mown runway strips read 0.32 at the median (0.29 in the dry season,
# 0.48 after the rains), the runways 0.05 and the aprons 0: so 0.3, not the 0.4 of wetter country.
GRASS_NDVI = 0.3
WC_TREES, WC_WATER = 10, 80
# As public/basemap.js paints mapped grass, woods and water.
GRASS, WOOD, WATER = '#9dbd86', '#9fbf8c', '#5d7766'
def px10(x, y):
	return min(max(int((y1 - y) / 10), 0), h10 - 1), min(max(int((x - x0) / 10), 0), w10 - 1)

def at10(x, y):
	"""The scene's colour at map point (x, y), a 3×3 average of 10 m pixels."""
	c, r = int((x - x0) / 10), int((y1 - y) / 10)
	c, r = min(max(c, 1), w10 - 2), min(max(r, 1), h10 - 2)
	return rgb[r - 1 : r + 2, c - 1 : c + 2].reshape(-1, 3).mean(0)

# The fields' direction, from the structure tensor of the scene's brightness averaged over a cell.
gy, gx = np.gradient(lum)
gy = -gy  # rows run south
def box(a, n):
	c = np.cumsum(np.cumsum(np.pad(a, ((1, 0), (1, 0))), 0), 1)
	h, w = a.shape
	r = np.arange(h)[:, None]; q = np.arange(w)[None, :]
	ra, rb = np.clip(r - n, 0, h), np.clip(r + n + 1, 0, h)
	qa, qb = np.clip(q - n, 0, w), np.clip(q + n + 1, 0, w)
	return (c[rb, qb] - c[ra, qb] - c[rb, qa] + c[ra, qa]) / ((rb - ra) * (qb - qa))
n = CELL_M // 20
Jxx, Jyy, Jxy = box(gx * gx, n), box(gy * gy, n), box(gx * gy, n)
def direction(x, y):
	c, r = int((x - x0) / 10), int((y1 - y) / 10)
	c, r = min(max(c, 0), w10 - 1), min(max(r, 0), h10 - 1)
	return 0.5 * math.atan2(2 * Jxy[r, c], Jxx[r, c] - Jyy[r, c])

# Masks at MASK_M: the aerodrome (its fence), water, mapped buildings and roads.
airport = json.load(open('data/airport.json'))
wm, hm = int((x1 - x0) / MASK_M), int((y1 - y0) / MASK_M)
P = lambda pts: [((x - x0) / MASK_M, (y1 - y) / MASK_M) for x, y in pts]
def mask(polys=(), lines=()):
	m = Image.new('1', (wm, hm), 0)
	d = ImageDraw.Draw(m)
	for p in polys:
		if len(p) > 2: d.polygon(P(p), fill=1)
	for line, width in lines:
		if len(line) > 1: d.line(P(line), fill=1, width=max(1, round(width / MASK_M)))
	return np.array(m)
WIDTH = {'motorway': 16, 'trunk': 14, 'primary': 12, 'secondary': 10, 'tertiary': 9, 'unclassified': 7, 'residential': 6, 'service': 5}
fence = mask(airport['airfield'])
water = mask([c['poly'] for c in airport['cover'] if c['kind'] == 'water'])
green = mask([c['poly'] for c in airport['cover'] if c['kind'] == 'green'])
mapped = mask([c['poly'] for c in airport['cover']])
built = mask([b['poly'] for b in airport['buildings']] + [p['poly'] for p in airport['parking']])
roads = mask(lines=[(r['line'], WIDTH.get(r['cls'], 6) + 6) for r in airport['roads']])
def hit(m, x, y):
	c, r = int((x - x0) / MASK_M), int((y1 - y) / MASK_M)
	return 0 <= c < wm and 0 <= r < hm and m[r, c]

def clip(poly, bx0, by0, bx1, by1):
	"""Sutherland–Hodgman: `poly` cut to the box."""
	for edge in [(0, bx0, 1), (0, bx1, -1), (1, by0, 1), (1, by1, -1)]:
		k, v, s = edge
		out = []
		for i in range(len(poly)):
			a, b = poly[i - 1], poly[i]
			ia, ib = (a[k] - v) * s >= 0, (b[k] - v) * s >= 0
			if ia != ib:
				t = (v - a[k]) / (b[k] - a[k])
				out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
			if ib: out.append(b)
		poly = out
		if not poly: return []
	return poly

def split(u0, u1, v0, v1, out):
	"""Splits a rectangle in the field's frame into plots: strips, mostly cut across their length."""
	du, dv = u1 - u0, v1 - v0
	big = max(du, dv)
	if big < PLOT_M[0] * 2 or (big < PLOT_M[1] and random.random() < 0.5):
		out.append((u0, u1, v0, v1)); return
	t = random.uniform(0.3, 0.7)
	if du >= dv:
		m = u0 + du * t; split(u0, m, v0, v1, out); split(m, u1, v0, v1, out)
	else:
		m = v0 + dv * t; split(u0, u1, v0, m, out); split(u0, u1, m, v1, out)

# Each cell's region is the ground nearer its seed (its centre, moved at random) than any neighbour's: irregular
# regions, so that where two fields' directions meet the line between them is not a straight grid line.
def seed(i, j):
	r = random.Random(i * 100003 + j * 7919 + SEED)
	return ((i + 0.5 + r.uniform(-0.35, 0.35)) * CELL_M, (j + 0.5 + r.uniform(-0.35, 0.35)) * CELL_M)

HEX = lambda c: np.array([int(c[i : i + 2], 16) / 255 for i in (1, 3, 5)])
cells, colours = {}, []
for i in range(int(x0 // CELL_M), int(x1 // CELL_M)):
	for j in range(int(y0 // CELL_M), int(y1 // CELL_M)):
		cx, cy = seed(i, j)
		near = [(a, b, seed(a, b)) for a in (i - 1, i, i + 1) for b in (j - 1, j, j + 1)]
		ang = direction(cx, cy)
		ca, sa = math.cos(ang), math.sin(ang)
		rects = []
		R = CELL_M * 1.1
		split(-R, R, -R, R, rects)
		plots = []
		for u0, u1, v0, v1 in rects:
			corners = [(cx + u * ca - v * sa, cy + u * sa + v * ca) for u, v in [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]]
			mx, my = sum(p[0] for p in corners) / 4, sum(p[1] for p in corners) / 4
			# Kept only by the region its middle lies in.
			if min(near, key=lambda n: (n[2][0] - mx) ** 2 + (n[2][1] - my) ** 2)[:2] != (i, j): continue
			# Only farmland: not inside the fence, on water.
			if any(hit(fence, *p) or hit(water, *p) for p in corners): continue
			# Where OpenStreetMap maps no cover and WorldCover sees water or trees, the plot is painted as that.
			wc = worldcover[px10(mx, my)] if not hit(mapped, mx, my) else 0
			colours.append(HEX(WATER) if wc == WC_WATER else HEX(WOOD) if wc == WC_TREES else at10(mx, my))
			plots.append([len(colours) - 1] + [round(v, 1) for p in corners for v in p])
		if plots: cells[f'{i},{j}'] = plots

# The plots' colours, reduced to a palette so the file stays small.
cols = np.array(colours)
pal_img = Image.fromarray((cols[None] * 255).astype(np.uint8)).quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
index = np.array(pal_img)[0]
pal = np.array(pal_img.getpalette()[: 96 * 3]).reshape(-1, 3)
palette = ['#%02x%02x%02x' % tuple(p) for p in pal]
for plots in cells.values():
	for p in plots: p[0] = int(index[p[0]])

# Village houses: where the scene is bright and grey (concrete roofs) outside the fence, off water, roads and mapped
# buildings, one small house to each such 10 m square, set along the local field direction.
sat = rgb.max(2) - rgb.min(2)
village = (lum > 0.62) & (sat < 0.16)
HOUSE = ['#e9e6df', '#dcd8cf', '#c9c6bf', '#e6d9c4', '#b85c3c', '#d7c9a8', '#a8b4bf']
houses = []
for r, c in zip(*np.nonzero(village)):
	x, y = x0 + (c + 0.5) * 10, y1 - (r + 0.5) * 10
	if hit(fence, x, y): continue
	for k in range(1 if random.random() < 0.75 else 2):
		hx, hy = x + random.uniform(-3, 3), y + random.uniform(-3, 3)
		if hit(water, hx, hy) or hit(built, hx, hy) or hit(roads, hx, hy): continue
		ang = math.degrees(direction(hx, hy)) + random.choice([0, 90]) + random.uniform(-4, 4)
		houses.append([round(hx, 1), round(hy, 1), round(random.uniform(5, 8), 1), round(random.uniform(6, 10), 1), round(random.choice([3.2, 3.4, 6.4, 6.6]) + random.uniform(0, 0.4), 1), round(ang), random.choice(range(len(HOUSE)))])

# Inside the fence the land is not farmed: mown grass, dry grass, bare red earth, pale sand where building goes on,
# and scrub. It is laid out as zones on a grid of ZONE_M with its corners moved at random (irregular four-sided
# zones), each given one of a few ground classes found by clustering the scene's colours there, then smoothed so
# that single zones do not speckle. Zones of one class draw as one patch, with clean edges.
ZONE_M = 30
CLASSES = 6
inside = []
for gx in np.arange(x0, x1, ZONE_M):
	for gy in np.arange(y0, y1, ZONE_M):
		if hit(fence, gx + ZONE_M / 2, gy + ZONE_M / 2) and not hit(water, gx + ZONE_M / 2, gy + ZONE_M / 2):
			inside.append((gx, gy))
cols_in = np.array([at10(gx + ZONE_M / 2, gy + ZONE_M / 2) for gx, gy in inside])
# k-means, from evenly spread starting colours (sorted by brightness), a fixed number of rounds: repeatable.
order = np.argsort(cols_in.sum(1))
centres = cols_in[order[np.linspace(0, len(order) - 1, CLASSES).astype(int)]].copy()
for _ in range(25):
	label = np.argmin(((cols_in[:, None] - centres[None]) ** 2).sum(2), 1)
	centres = np.array([cols_in[label == k].mean(0) if (label == k).any() else centres[k] for k in range(CLASSES)])
grid = {(round((gx - x0) / ZONE_M), round((gy - y0) / ZONE_M)): int(k) for (gx, gy), k in zip(inside, label)}
# Grass, one class more: where the map has a grass polygon, else where the zone's 3×3 of 10 m squares is green enough.
def grassy(gx, gy):
	mx, my = gx + ZONE_M / 2, gy + ZONE_M / 2
	r, c = px10(mx, my)
	return hit(green, mx, my) or ndvi[max(r - 1, 0) : r + 2, max(c - 1, 0) : c + 2].mean() >= GRASS_NDVI
for gx, gy in inside:
	if grassy(gx, gy): grid[(round((gx - x0) / ZONE_M), round((gy - y0) / ZONE_M))] = CLASSES
# Each zone takes its neighbourhood's commonest class (a 3x3 majority), once: enough to clear lone specks.
for _ in range(1):
	grid = {(i, j): max(set(v), key=v.count) for (i, j) in grid for v in [[grid[(i + a, j + b)] for a in (-1, 0, 1) for b in (-1, 0, 1) if (i + a, j + b) in grid]]}
rz = random.Random(SEED + 1)
jit = {}
def corner(i, j):
	if (i, j) not in jit: jit[(i, j)] = (x0 + i * ZONE_M + rz.uniform(-0.35, 0.35) * ZONE_M, y0 + j * ZONE_M + rz.uniform(-0.35, 0.35) * ZONE_M)
	return jit[(i, j)]
infield = {}
for (i, j), k in grid.items():
	quad = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]
	mx, my = sum(p[0] for p in quad) / 4, sum(p[1] for p in quad) / 4
	key = f'{int(mx // CELL_M)},{int(my // CELL_M)}'
	infield.setdefault(key, []).append([k] + [round(v, 1) for p in quad for v in p])
# Classes brighter than SAND_LUM are concrete and roofs the scene sees, not ground: they are painted pale sand.
SAND_LUM = 0.82
SAND = (0.86, 0.78, 0.63)
centres = np.array([SAND if c @ np.array([0.3, 0.59, 0.11]) > SAND_LUM else c for c in centres])
infield_palette = ['#%02x%02x%02x' % tuple(int(v * 255) for v in c) for c in centres] + [GRASS]

json.dump({'cell': CELL_M, 'palette': palette, 'houseColours': HOUSE, 'cells': cells, 'houses': houses, 'infield': infield, 'infieldPalette': infield_palette, 'infieldGrass': CLASSES, 'credit': 'Contains modified Copernicus Sentinel data 2026'}, open('public/ground/plots.json', 'w'), separators=(',', ':'))
share = sum(1 for k in grid.values() if k == CLASSES) / len(grid)
print(f'{share * 100:.0f} % of the zones inside the fence are grass')
print(f'{sum(len(p) for p in cells.values())} plots in {len(cells)} cells, {len(houses)} houses, {len(grid)} infield zones in {CLASSES} classes {infield_palette}')
