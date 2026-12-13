#!/usr/bin/env python3
"""Lays the car parks of a new bake into the styled tiles, and nothing else (public/parking.js, 14 Dec 2026).

The styled tiles (compose.py) take what stands on the ground from the image model's paintings, through the mask. The
paintings have the parked cars where the old layout had them, so composing a tile again would put back what is not
there, and its block's colour shift (compose.py) would move every building in the block a little. So in each tile
given, only inside the car parks (their outlines grown by GROW_M, softened over FEATHER_M):
- what stands on the ground by the mask (buildings, houses, masts, lamp posts; mask.mjs leaves out the trees and the
  parked cars) keeps the styled tile's own pixels;
- the rest (the ground, the bays, the parked cars and their shadows, the trees) is the new bake's, as compose.py
  takes the ground.
Outside the car parks every pixel is the styled tile's own. Then the coarser tiles over them again, as compose.py makes
them, and the manifest's `made` bumped (the page puts it in each tile's address).

usage: python3 tools/bake/carparks.py --only i_j,... [--styled public/tiles-styled] [--plain public/tiles] [--airport data/airport.json]
Reads <plain>/0 (the new bake), <styled>/0, out/mask (mask.mjs, run for those tiles first); writes <styled>/0 and the
coarser levels. Needs Pillow and numpy.
"""
import json, math, os, sys, datetime
import numpy as np
from PIL import Image, ImageDraw

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
arg = lambda name, fallback: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else fallback
plain_dir = os.path.join(root, arg('--plain', 'public/tiles'))
styled_dir = os.path.join(root, arg('--styled', 'public/tiles-styled'))
mask_dir = os.path.join(root, 'out/mask')
airport = json.load(open(os.path.join(root, arg('--airport', 'data/airport.json'))))
only = [t for t in arg('--only', '').split(',') if t]
manifest = json.load(open(os.path.join(plain_dir, 'manifest.json')))
PX, PPM = manifest['px'], manifest['ppm']
TILT = math.sqrt(0.5)
TILE_M = (PX / PPM, PX / (PPM * TILT))
D = math.pi / 180
U = (math.sin(manifest['up'] * D), math.cos(manifest['up'] * D))
R = (math.cos(manifest['up'] * D), -math.sin(manifest['up'] * D))
# A car park's outline grown by this (m: a car's shadow and its height on the picture), then softened over this (m).
GROW_M = 6
FEATHER_M = 1
# The mask grown and softened as compose.py grows it (m).
MASK_GROW_M = 0.5
QUALITY = 90
LOTS = [lot['poly'] for lot in airport['parking'] if lot.get('use') != 'ground-service']


def blur(a, sigma):
	"""A Gaussian blur of a 2D float array (three box blurs), edges held."""
	if sigma <= 0:
		return a
	w = max(1, int(round(np.sqrt(4 * sigma * sigma + 1))) | 1)
	r = w // 2
	for axis in (0, 1):
		for _ in range(3):
			pad = [(0, 0)] * a.ndim
			pad[axis] = (r + 1, r)
			c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis, dtype=np.float64)
			n = a.shape[axis]
			a = ((np.take(c, np.arange(w, w + n), axis=axis) - np.take(c, np.arange(0, n), axis=axis)) / w).astype(np.float32)
	return a


def lots_in(name):
	"""The car parks on tile `name`'s picture, grown and softened: 0 to 1 a pixel."""
	i, j = map(int, name.split('_'))
	at = lambda x, y: ((x * R[0] + y * R[1] - i * TILE_M[0]) * PPM, ((j + 1) * TILE_M[1] - (x * U[0] + y * U[1])) * PPM * TILT)
	m = Image.new('L', (PX, PX), 0)
	d = ImageDraw.Draw(m)
	for poly in LOTS:
		pts = [at(*p) for p in poly]
		d.polygon(pts, fill=255)
		d.line(pts + [pts[0]], fill=255, width=int(2 * GROW_M * PPM), joint='curve')
	return blur(np.asarray(m, np.float32) / 255, FEATHER_M * PPM)


def read(folder, name, ext='webp', mode='RGB'):
	return np.asarray(Image.open(os.path.join(folder, f'{name}.{ext}')).convert(mode), dtype=np.float32)


def patch(name):
	new, old = read(os.path.join(plain_dir, '0'), name), read(os.path.join(styled_dir, '0'), name)
	grow = MASK_GROW_M * PPM
	m = np.clip((blur(read(mask_dir, name, 'png', 'L') / 255, grow) - 0.2) / 0.6, 0, 1)
	m = blur(m, grow)[..., None]
	r = lots_in(name)[..., None]
	out = r * (m * old + (1 - m) * new) + (1 - r) * old
	Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(os.path.join(styled_dir, '0', f'{name}.webp'), quality=QUALITY, method=4)


def parent(z, name):
	"""As compose.py: one tile of level z from the four under it, the plain bake's where the styled set has none."""
	i, j = map(int, name.split('_'))
	big = Image.new('RGBA', (2 * PX, 2 * PX), (0, 0, 0, 0))
	for dx in (0, 1):
		for dy in (0, 1):
			kid = os.path.join(str(z - 1), f'{2 * i + dx}_{2 * j + dy}.webp')
			f = next((f for f in (os.path.join(styled_dir, kid), os.path.join(plain_dir, kid)) if os.path.exists(f)), None)
			if f:
				big.paste(Image.open(f).convert('RGBA'), (dx * PX, (1 - dy) * PX))
	big = big.resize((PX, PX), Image.LANCZOS)
	(big if big.getextrema()[3][0] < 255 else big.convert('RGB')).save(os.path.join(styled_dir, str(z), f'{name}.webp'), quality=QUALITY, method=4)


if __name__ == '__main__':
	if not only:
		raise SystemExit('--only i_j,... : the level-0 tiles whose bake changed')
	styled = json.load(open(os.path.join(styled_dir, 'manifest.json')))
	for name in only:
		if not os.path.exists(os.path.join(mask_dir, f'{name}.png')):
			raise SystemExit(f'no mask for tile {name}: run node tools/bake/mask.mjs --only {name} first')
	for name in only:
		patch(name)
	made, changed = [], only
	for z in range(1, len(styled['tiles'])):
		have = set(styled['tiles'][z])
		changed = sorted({'_'.join(str(int(v) // 2) for v in n.split('_')) for n in changed} & have)
		for name in changed:
			parent(z, name)
			made.append(f'{z}/{name}')
	styled['made'] = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
	json.dump(styled, open(os.path.join(styled_dir, 'manifest.json'), 'w'))
	print(f'{len(only)} tiles laid with the new car parks, {len(made)} coarser tiles made again; manifest made {styled["made"]}')
