#!/usr/bin/env python3
"""Repaints one building in the styled tiles with an image model, in one window round it (docs/SEAMS.md §3.3).

The styled tiles' buildings are paintings (compose.py). When a building's 3D model changes, its painting no longer
fits it. Repainting it block by block (restyle.mjs) puts a seam wherever a block edge crosses the roof. Here one
picture covers the whole building:
- the window: the styled tiles round the building, with the building's silhouette (footprint and roof, grown by
  GROW_M) taken from the new plain bake (public/tiles), so the model sees the new shape among painted surroundings;
- a mask of that silhouette: the model may change only those pixels (fal's mask_url), so nothing round it moves;
- the answer is brought back to the window's size, shifted by its colour difference over the ground just outside the
  silhouette (which it was asked to keep), checked for drift against the bake (edges inside the silhouette), and laid
  into each tile through the silhouette softened over FEATHER_M. Nothing outside the silhouette changes.
Writes the new tiles and a preview to --out, never to public/; carparks.py-style promotion is a separate step.

usage: python3 tools/bake/repaint.py --building "Terminal 2" --out out/t2/nb3 [--model google/nano-banana-3/edit]
           [--resolution 4K] [--input 2K] [--seed N] [--no-mask] [--dry]
       python3 tools/bake/repaint.py --out out/t2/nb3b --install   (lay a kept repaint into public/tiles-styled)
FAL_KEY from the environment. --dry builds the window and mask and stops before any call. Needs Pillow and numpy.
"""
import base64, io, json, math, os, sys, time, urllib.error, urllib.request
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
arg = lambda name, fallback: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else fallback
NAME = arg('--building', 'Terminal 2')
OUT = os.path.join(root, arg('--out', 'out/repaint'))
MODEL = arg('--model', 'google/nano-banana-3/edit')
RESOLUTION = arg('--resolution', '4K')
SEED = int(arg('--seed', 0)) or sum(ord(c) * 31 ** i for i, c in enumerate(NAME)) % 2 ** 31
DRY = '--dry' in sys.argv
plain_dir = os.path.join(root, 'public/tiles/0')
styled_dir = os.path.join(root, 'public/tiles-styled/0')
manifest = json.load(open(os.path.join(root, 'public/tiles/manifest.json')))
PX, PPM = manifest['px'], manifest['ppm']
TILT = math.sqrt(0.5)
TILE_M = (PX / PPM, PX / (PPM * TILT))
D = math.pi / 180
U = (math.sin(manifest['up'] * D), math.cos(manifest['up'] * D))
R = (math.cos(manifest['up'] * D), -math.sin(manifest['up'] * D))
# The silhouette is grown by this (m: eaves, canopies, outline) and softened over this (m) where it is laid back.
GROW_M = 4
FEATHER_M = 1
# Ground kept round the window (m), and the ring outside the silhouette the colour is matched over (m).
MARGIN_M = 24
RING_M = 6
# Pixels the model's tier holds (fal: tiers by area; 4K is about 4096 × 4096).
TIER_PX = {'1K': 1024 ** 2, '2K': 2048 ** 2, '4K': 4096 ** 2, '8K': 8192 ** 2}
# The model must keep this share of the bake's edges inside the silhouette (restyle.mjs keeps blocks over 0.3).
DRIFT_MIN = 0.3
PROMPT = ' '.join([
	f'This is a crop of a hand-drawn illustrated map of an airport, a miniature model seen from above at an angle. The masked',
	'area is one building, shown as a plain 3D render among painted surroundings. Repaint the masked area so that the',
	'building matches the rest of the picture exactly in style: flat painted colours with soft shading and a thin dark',
	'ink outline on every edge of every roof, wall, eave, skylight, planter and canopy. Keep the building exactly where',
	'it is, at the same size and shape, with every roof edge, skylight, planter, eave, wall, window band and canopy in',
	'the same place and in the same colours. Add small plausible detail where it belongs: rooftop units and vents,',
	'mullions on the glass, plants in the planters. Do not add aircraft, vehicles, people, text, numbers or labels.',
	'Change nothing outside the masked area. No border.',
])

# --no-mask: the whole window is repainted (only the silhouette is kept from the answer). On 14 Dec 2026 Nano Banana 3
# answered every masked request with "Could not generate images" (422), at 4K and at 2K input alike.
MASKED = '--no-mask' not in sys.argv
PROMPT_WHOLE = ' '.join([
	'Repaint this image as a hand-drawn illustration of a miniature model airport seen from above at an angle, in a',
	'clean isometric map style: flat painted colours with soft shading, and hairline outlines in a darker shade of each',
	"surface's own colour, never black, no heavier than the outlines on the roads and buildings already painted around it.",
	'Most of the picture is already painted in this style: the large building in the middle is a plain 3D render; make it',
	'match. It is one piece of a larger map, so treat it as a crop: keep the composition, scale and framing exactly the',
	'same. Keep every roof edge, skylight, planter, eave, wall, window band, road and marking exactly where it is, at the',
	'same size and shape, in the same colours. Add only a few small rooftop units with short pipe runs, mullions on the',
	'glass, and plants in the planters. Do not add posts, columns, legs or supports under or beside any part of the',
	'building; walls meet the ground directly. Draw each skylight once. Do not add aircraft, vehicles, people, text,',
	'numbers or labels. No border.',
])

airport = json.load(open(os.path.join(root, 'data/airport.json')))
b = next(x for x in airport['buildings'] if x.get('name') == NAME)
ring = b['poly']
# Screen metres: across the view (r) and up it (u, a height z adds to it), as tiles are laid (app.js tileRange).
across = lambda x, y: x * R[0] + y * R[1]
up = lambda x, y, z=0: x * U[0] + y * U[1] + z
rs = [across(*p) for p in ring]
us = [up(*p) for p in ring] + [up(*p, b['h']) for p in ring]
i0, i1 = math.floor((min(rs) - MARGIN_M) / TILE_M[0]), math.floor((max(rs) + MARGIN_M) / TILE_M[0])
j0, j1 = math.floor((min(us) - MARGIN_M) / TILE_M[1]), math.floor((max(us) + MARGIN_M) / TILE_M[1])
tiles = [(i, j) for i in range(i0, i1 + 1) for j in range(j0, j1 + 1)]
W, H = (i1 - i0 + 1) * PX, (j1 - j0 + 1) * PX
# Window pixels: tile (i, j) at column i − i0, row j1 − j (rows go up the view).
at = lambda x, y, z=0: ((across(x, y) - i0 * TILE_M[0]) * PPM, ((j1 + 1) * TILE_M[1] - up(x, y, z)) * PPM * TILT)


def read(folder, i, j, fallback=None):
	f = os.path.join(folder, f'{i}_{j}.webp')
	if not os.path.exists(f) and fallback:
		f = os.path.join(fallback, f'{i}_{j}.webp')
	return Image.open(f).convert('RGB') if os.path.exists(f) else Image.new('RGB', (PX, PX), (0, 0, 0))


def window(folder, fallback=None):
	img = Image.new('RGB', (W, H))
	for i, j in tiles:
		img.paste(read(folder, i, j, fallback), ((i - i0) * PX, (j1 - j) * PX))
	return img


def silhouette(grow):
	"""The building's footprint, roof and walls on the window's picture, grown by `grow` m: 255 inside."""
	m = Image.new('L', (W, H), 0)
	d = ImageDraw.Draw(m)
	width = max(1, int(2 * grow * PPM))
	for z in (0, b['h'] + 1):
		pts = [at(*p, z) for p in ring]
		d.polygon(pts, fill=255)
		d.line(pts + [pts[0]], fill=255, width=width, joint='curve')
	for k in range(len(ring)):
		p, q = ring[k], ring[(k + 1) % len(ring)]
		d.polygon([at(*p), at(*q), at(*q, b['h'] + 1), at(*p, b['h'] + 1)], fill=255)
	return m


def edges(a):
	g = a.mean(axis=2)
	return np.hypot(np.diff(g, axis=1)[:-1, :], np.diff(g, axis=0)[:, :-1])


def data_uri(img, fmt):
	buf = io.BytesIO()
	img.save(buf, fmt, **({'quality': 95} if fmt == 'JPEG' else {}))
	return f'data:image/{fmt.lower()};base64,' + base64.b64encode(buf.getvalue()).decode()


if '--install' in sys.argv:
	# Lays a kept repaint's tiles (--out) into public/tiles-styled, then the coarser tiles over them and the manifest's
	# `made`, as carparks.py does. The tiles replaced are copied to <out>/before/ first.
	import importlib.util, shutil
	spec = importlib.util.spec_from_file_location('carparks', os.path.join(root, 'tools/bake/carparks.py'))
	carparks = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(carparks)
	names = sorted(f[:-5] for f in os.listdir(os.path.join(OUT, '0')) if f.endswith('.webp'))
	os.makedirs(os.path.join(OUT, 'before'), exist_ok=True)
	for n in names:
		shutil.copy2(os.path.join(styled_dir, f'{n}.webp'), os.path.join(OUT, 'before', f'{n}.webp'))
		shutil.copy2(os.path.join(OUT, '0', f'{n}.webp'), os.path.join(styled_dir, f'{n}.webp'))
	styled = json.load(open(os.path.join(root, 'public/tiles-styled/manifest.json')))
	made, changed = [], names
	for z in range(1, len(styled['tiles'])):
		changed = sorted({'_'.join(str(int(v) // 2) for v in n.split('_')) for n in changed} & set(styled['tiles'][z]))
		for n in changed:
			carparks.parent(z, n)
			made.append(f'{z}/{n}')
	styled['made'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
	json.dump(styled, open(os.path.join(root, 'public/tiles-styled/manifest.json'), 'w'))
	print(f'{len(names)} tiles laid into public/tiles-styled, {len(made)} coarser tiles made again')
	raise SystemExit(0)

os.makedirs(OUT, exist_ok=True)
styled, plain = window(styled_dir, plain_dir), window(plain_dir)
inside = silhouette(GROW_M)
S, P, M = (np.asarray(x, np.float32) for x in (styled, plain, inside))
M = M[..., None] / 255
model_input = Image.fromarray((S * (1 - M) + P * M + 0.5).astype(np.uint8))
model_input.save(os.path.join(OUT, 'input.png'))
inside.save(os.path.join(OUT, 'mask.png'))
# The picture sent is at most the INPUT tier's size (a 4K input is refused); the answer comes at RESOLUTION.
INPUT = arg('--input', '2K')
k = min(1, math.sqrt(TIER_PX[INPUT] / (W * H)))
size = (round(W * k), round(H * k))
print(f'{NAME}: window {W}×{H} px over {len(tiles)} tiles ({i0}..{i1}, {j0}..{j1}); sent at {size[0]}×{size[1]} ({INPUT}), answer at {RESOLUTION}; seed {SEED}')
if DRY:
	raise SystemExit('dry run: no call made')

key = os.environ.get('FAL_KEY')
if not key:
	raise SystemExit('FAL_KEY is not set')
body = {'prompt': PROMPT if MASKED else PROMPT_WHOLE, 'image_urls': [data_uri(model_input.resize(size, Image.LANCZOS), 'JPEG')],
	'resolution': RESOLUTION, 'output_format': 'png', 'seed': SEED, 'num_images': 1, 'aspect_ratio': 'auto'}
if MASKED:
	body['mask_url'] = data_uri(inside.resize(size, Image.NEAREST).point(lambda v: 255 if v > 127 else 0), 'PNG')
t0 = time.time()
req = urllib.request.Request(f'https://fal.run/{MODEL}', data=json.dumps(body).encode(), headers={'Authorization': f'Key {key}', 'Content-Type': 'application/json'})
try:
	with urllib.request.urlopen(req, timeout=900) as r:
		result = json.load(r)
except urllib.error.HTTPError as e:
	raise SystemExit(f'fal answered {e.code}: {e.read().decode()[:600]}')
with urllib.request.urlopen(result['images'][0]['url'], timeout=300) as r:
	raw = Image.open(io.BytesIO(r.read())).convert('RGB')
raw.save(os.path.join(OUT, 'answer.png'))
seconds = time.time() - t0
O = np.asarray(raw.resize((W, H), Image.LANCZOS), np.float32)
# Its colour brought back over the ground it was to keep, just outside the silhouette.
near = (np.asarray(silhouette(GROW_M + RING_M), np.float32) / 255 > 0.5) & (M[..., 0] < 0.5)
shift = (S[near] - O[near]).mean(axis=0)
O = O + shift
# Drift: how much of the bake's edge strength inside the silhouette the answer's edges keep, where they line up.
e_p, e_o = edges(P), edges(O)
m = M[:-1, :-1, 0] > 0.5
match = float((np.minimum(e_p, e_o)[m]).sum() / max(1e-6, e_p[m].sum()))
soft = np.asarray(inside.filter(ImageFilter.GaussianBlur(FEATHER_M * PPM)), np.float32)[..., None] / 255
out = Image.fromarray(np.clip(S * (1 - soft) + O * soft + 0.5, 0, 255).astype(np.uint8))
out.save(os.path.join(OUT, 'window.png'))
os.makedirs(os.path.join(OUT, '0'), exist_ok=True)
for i, j in tiles:
	box = ((i - i0) * PX, (j1 - j) * PX, (i - i0 + 1) * PX, (j1 - j + 1) * PX)
	if inside.crop(box).getbbox():
		out.crop(box).save(os.path.join(OUT, '0', f'{i}_{j}.webp'), quality=90, method=4)
meta = {'building': NAME, 'model': MODEL, 'prompt': body['prompt'], 'masked': MASKED, 'usage': result.get('usage'), 'seed': SEED, 'resolution': RESOLUTION, 'sent': size, 'window': [W, H],
	'tiles': [f'{i}_{j}' for i, j in tiles], 'colour_shift': [round(float(v), 2) for v in shift], 'edges_kept': round(match, 3),
	'ok': match >= DRIFT_MIN, 'seconds': round(seconds, 1), 'made': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'), indent=1)
print(json.dumps({k: meta[k] for k in ('edges_kept', 'ok', 'colour_shift', 'seconds', 'usage')}))
