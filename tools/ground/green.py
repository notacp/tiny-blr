# How green the ground is, from Sentinel-2 (Copernicus Sentinel data, free and open): NDVI = (B08 − B04) / (B08 + B04),
# near-infrared against red, at 10 m on the map's frame (as sentinel.py). Grass and crops in leaf read above about 0.4,
# bare earth and pavement under about 0.2. Written as the median over the cloud-free scenes of the last 12 months
# (public/ground/green.png) and of the dry and the wet season alone (green-dry.png, green-wet.png): grey pictures,
# 0 for NDVI 0 or less up to 255 for NDVI 1, with green.json saying so. Also ESA WorldCover 2021's class of each 10 m
# (public/ground/worldcover.png, the class number as the grey value: 10 trees, 20 shrub, 30 grass, 40 crop, 50 built,
# 60 bare, 80 water). plots.py reads both. docs/DATA.md §3.2.
#
# usage: python3 tools/ground/green.py [--fresh]   (needs rasterio, numpy, pillow)
# The scenes' bands are kept in out/ground/ and not fetched again (--fresh fetches again).
import json, math, os, sys, urllib.request, datetime
import numpy as np
import rasterio
from rasterio.warp import transform
from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
UA = 'tiny-blr/0.1 (personal prototype; local use)'  # as src/config.mjs
ORIGIN = (13.1983, 77.7065)  # as public/shared/geo.js
EXTENT = (-4300, -3500, 5100, 5500)  # map metres, as sentinel.py
TILE = '43PGQ'
MONTHS = 12
MAX_CLOUD = 10  # per cent of the whole scene
PER_MONTH = 2  # at most this many scenes from one month, the clearest
# Bengaluru's rain comes from June to November; the rest of the year is dry.
WET = {6, 7, 8, 9, 10, 11}
# Scene classification values that are not ground: no data, saturated, cloud shadow, cloud (medium, high), cirrus.
NOT_GROUND = [0, 1, 3, 8, 9, 10]
BOA_OFFSET = 1000
KEEP = os.path.join(ROOT, 'out/ground')
OUT = os.path.join(ROOT, 'public/ground')

KY = 6378137 * math.pi / 180
KX = KY * math.cos(ORIGIN[0] * math.pi / 180)
x0, y0, x1, y1 = EXTENT
w, h = (x1 - x0) // 10, (y1 - y0) // 10
X, Y = np.meshgrid(x0 + (np.arange(w) + 0.5) * 10, y1 - (np.arange(h) + 0.5) * 10)
LON, LAT = (ORIGIN[1] + X / KX), (ORIGIN[0] + Y / KY)


def window(url):
	"""The picture at `url` (a cloud-optimised GeoTIFF) sampled at every 10 m of the map: only its window is read."""
	with rasterio.Env(AWS_NO_SIGN_REQUEST='YES', GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_USERAGENT=UA):
		with rasterio.open('/vsicurl/' + url) as src:
			ux, uy = transform('EPSG:4326', src.crs, LON.ravel().tolist(), LAT.ravel().tolist())
			cols, rows = ~src.transform * (np.array(ux).reshape(h, w), np.array(uy).reshape(h, w))
			r0, c0 = max(0, int(rows.min()) - 2), max(0, int(cols.min()) - 2)
			block = src.read(1, window=((r0, int(rows.max()) + 3), (c0, int(cols.max()) + 3)))
	ri = np.clip(np.round(rows - r0).astype(int), 0, block.shape[0] - 1)
	ci = np.clip(np.round(cols - c0).astype(int), 0, block.shape[1] - 1)
	return block[ri, ci]


os.makedirs(KEEP, exist_ok=True)
fresh = '--fresh' in sys.argv
listing = os.path.join(KEEP, 'scenes.json')
if fresh or not os.path.exists(listing):
	# The scenes of the last 12 months over the airport with little cloud, from Element 84's open catalogue.
	end = datetime.datetime.utcnow()
	start = end - datetime.timedelta(days=30.5 * MONTHS)
	body = {'collections': ['sentinel-2-c1-l2a'], 'bbox': [LON.min(), LAT.min(), LON.max(), LAT.max()], 'datetime': f'{start:%Y-%m-%dT00:00:00Z}/{end:%Y-%m-%dT23:59:59Z}', 'query': {'eo:cloud_cover': {'lt': MAX_CLOUD}}, 'limit': 200}
	req = urllib.request.Request('https://earth-search.aws.element84.com/v1/search', json.dumps(body).encode(), {'Content-Type': 'application/json', 'User-Agent': UA})
	found = json.load(urllib.request.urlopen(req, timeout=60))['features']
	scenes = [{'id': f['id'], 'date': f['properties']['datetime'][:10], 'cloud': f['properties']['eo:cloud_cover'], **{k: f['assets'][k]['href'] for k in ('red', 'nir', 'scl')}} for f in found if TILE in f['id']]
	json.dump(scenes, open(listing, 'w'))
scenes = json.load(open(listing))
# The clearest few of each month, so that no season outweighs another.
by_month = {}
for s in sorted(scenes, key=lambda s: s['cloud']):
	by_month.setdefault(s['date'][:7], [])
	if len(by_month[s['date'][:7]]) < PER_MONTH: by_month[s['date'][:7]].append(s)
used = sorted((s for m in by_month.values() for s in m), key=lambda s: s['date'])
print(f'{len(scenes)} scenes under {MAX_CLOUD} % cloud; using {len(used)} from {len(by_month)} months')

stack, wet = [], []
for s in used:
	f = os.path.join(KEEP, s['id'] + '.npz')
	if fresh or not os.path.exists(f):
		np.savez_compressed(f, red=window(s['red']), nir=window(s['nir']), scl=window(s['scl']))
	d = np.load(f)
	# Reflectance is stored × 10,000 with BOA_OFFSET added (processing baseline 04.00 on).
	red, nir = (np.maximum(d[k].astype(np.float32) - BOA_OFFSET, 1) for k in ('red', 'nir'))
	ndvi = (nir - red) / (nir + red)
	ndvi[np.isin(d['scl'], NOT_GROUND)] = np.nan
	stack.append(ndvi)
	wet.append(int(s['date'][5:7]) in WET)
	print(f"  {s['date']} cloud {s['cloud']:.1f} %: {np.isnan(ndvi).mean() * 100:.1f} % of the map hidden, median NDVI {np.nanmedian(ndvi):.2f}")
stack, wet = np.array(stack), np.array(wet)
save = lambda a, name: Image.fromarray((np.clip(np.nan_to_num(a), 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, name), optimize=True)
with np.errstate(all='ignore'):
	save(np.nanmedian(stack, 0), 'green.png')
	if (~wet).any(): save(np.nanmedian(stack[~wet], 0), 'green-dry.png')
	if wet.any(): save(np.nanmedian(stack[wet], 0), 'green-wet.png')

# ESA WorldCover 2021 (CC BY 4.0): the class of each 10 m.
cover = os.path.join(KEEP, 'worldcover.npy')
if fresh or not os.path.exists(cover):
	np.save(cover, window('https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N12E075_Map.tif'))
wc = np.load(cover)
Image.fromarray(wc.astype(np.uint8)).save(os.path.join(OUT, 'worldcover.png'), optimize=True)
names = {10: 'trees', 20: 'shrub', 30: 'grass', 40: 'crop', 50: 'built', 60: 'bare', 80: 'water', 90: 'wetland'}
print('WorldCover 2021:', ', '.join(f'{names.get(int(k), int(k))} {100 * n / wc.size:.0f} %' for k, n in zip(*np.unique(wc, return_counts=True))))
json.dump({'extent': EXTENT, 'mPerPx': 10, 'ndvi': 'grey value / 255, 0 for NDVI 0 or less', 'scenes': [s['id'] for s in used], 'dry': [s['id'] for s, k in zip(used, wet) if not k], 'wet': [s['id'] for s, k in zip(used, wet) if k], 'worldcover': 'ESA WorldCover 10 m 2021 v200, class number as the grey value', 'credit': 'Contains modified Copernicus Sentinel data 2026; ESA WorldCover 2021'}, open(os.path.join(OUT, 'green.json'), 'w'))
