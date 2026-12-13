# Makes the base map's ground-colour picture from an open Sentinel-2 scene (Copernicus Sentinel data, free and open;
# credit "Contains modified Copernicus Sentinel data 2026"): the true colour of every 10 m of ground round the airport,
# resampled onto the map's own frame (metres east and north of geo.js's ORIGIN, north up) and graded a little lighter
# for an illustration. Writes public/ground/sentinel.png and sentinel.json (its extent in map metres).
#
# usage: python3 tools/ground/sentinel.py [scene id]   (needs rasterio and pillow: pip install rasterio pillow)
# The default scene is from the dry season (13 Mar 2026), which is how the ground looks most of the year.
import json, math, sys
import numpy as np
import rasterio
from rasterio.warp import transform
from PIL import Image, ImageFilter

SCENE = sys.argv[1] if len(sys.argv) > 1 else 'S2B_T43PGQ_20260313T052208_L2A'
ORIGIN = (13.1983, 77.7065)  # as public/shared/geo.js
EXTENT = (-4300, -3500, 5100, 5500)  # map metres: x0, y0, x1, y1, round the map's data with a margin
M_PER_PX = 10  # Sentinel-2's own resolution

KY = 6378137 * math.pi / 180
KX = KY * math.cos(ORIGIN[0] * math.pi / 180)
x0, y0, x1, y1 = EXTENT
w, h = (x1 - x0) // M_PER_PX, (y1 - y0) // M_PER_PX
# Every output pixel's centre, in map metres, then latitude and longitude, then the scene's UTM.
gx = x0 + (np.arange(w) + 0.5) * M_PER_PX
gy = y1 - (np.arange(h) + 0.5) * M_PER_PX
X, Y = np.meshgrid(gx, gy)
lat = ORIGIN[0] + Y / KY
lon = ORIGIN[1] + X / KX
year, month = SCENE.split('_')[2][:4], int(SCENE.split('_')[2][4:6])
url = f'/vsicurl/https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/43/P/GQ/{year}/{month}/{SCENE}/TCI.tif'
with rasterio.Env(AWS_NO_SIGN_REQUEST='YES', GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR'):
	with rasterio.open(url) as src:
		ux, uy = transform('EPSG:4326', src.crs, lon.ravel().tolist(), lat.ravel().tolist())
		ux, uy = np.array(ux).reshape(h, w), np.array(uy).reshape(h, w)
		inv = ~src.transform
		cols, rows = inv * (ux, uy)
		r0, r1 = int(rows.min()) - 2, int(rows.max()) + 3
		c0, c1 = int(cols.min()) - 2, int(cols.max()) + 3
		block = src.read(window=((r0, r1), (c0, c1)))
# Nearest sample of the scene for each map pixel (the frames differ by under a degree; 10 m is the data's own grain).
ri = np.clip(np.round(rows - r0).astype(int), 0, r1 - r0 - 1)
ci = np.clip(np.round(cols - c0).astype(int), 0, c1 - c0 - 1)
rgb = block[:, ri, ci].transpose(1, 2, 0).astype(np.float32) / 255
# Lighter and a touch softer than the raw scene: lift the mid-tones and the haze-dark shadows.
rgb = np.clip(rgb ** 0.8 * 1.08, 0, 1)
img = Image.fromarray((rgb * 255).astype(np.uint8))
# Simplified into flat patches with clean edges, as farmland and bare earth look from above, rather than 10 m pixels
# blurred together: enlarged UPSCALE times, smoothed within patches (median), reduced to a palette of COLOURS (k-means),
# and cleaned of specks (each pixel takes its neighbourhood's commonest colour).
UPSCALE = 4
COLOURS = 28
big = img.resize((img.width * UPSCALE, img.height * UPSCALE), Image.BICUBIC).filter(ImageFilter.MedianFilter(9))
flat = big.quantize(colors=COLOURS, method=Image.Quantize.MEDIANCUT, kmeans=3, dither=Image.Dither.NONE)
flat = flat.convert('RGB').filter(ImageFilter.ModeFilter(7))
flat.save('public/ground/sentinel.png', optimize=True)
flat.save('public/ground/sentinel.webp', lossless=True, method=6)
json.dump({'scene': SCENE, 'credit': 'Contains modified Copernicus Sentinel data 2026', 'extent': EXTENT, 'mPerPx': M_PER_PX / UPSCALE}, open('public/ground/sentinel.json', 'w'))
print(flat.size, 'from', SCENE)
