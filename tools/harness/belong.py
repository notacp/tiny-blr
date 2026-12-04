"""
How far the live models stand out from the painted scene (docs/BLEND.md §4), from two pictures of one view at one
moment: the page as it is, and the same with the 3D layer hidden. Both from

  node tools/harness/shot.mjs on.png --off off.png --query "?tug=1&night=0" --at 640,362,8 --size 1400x700

usage: python3 tools/harness/belong.py on.png off.png [--box x0,y0,x1,y1]   (the box leaves out the panel and credits)
Prints each measure with its aim; exits 1 when any is over. A guard, not the judge: the owner's eye is.

Model pixels are where the two pictures differ plainly; the ground is the second picture. Brightness is Rec. 709
luma of the screen's values, 0 to 1; saturation is HSV's.
"""
import sys

import numpy as np
from PIL import Image

MODEL_DIFF = 0.10  # a pixel belongs to a model when any channel differs by more than this
RIM_PX = 3  # the ground "under" a model is read in a rim this wide round it (the model hides the rest)
BESIDE_PX = 14  # open ground "beside" it: from the rim out to this far


def luma(a):
	return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]


def saturation(a):
	hi = a.max(axis=2)
	return np.where(hi > 0, (hi - a.min(axis=2)) / np.maximum(hi, 1e-6), 0)


def grown(mask, px):
	"""`mask` spread by `px` pixels every way."""
	out = mask.copy()
	for _ in range(px):
		m = out.copy()
		m[1:] |= out[:-1]
		m[:-1] |= out[1:]
		m[:, 1:] |= out[:, :-1]
		m[:, :-1] |= out[:, 1:]
		out = m
	return out


def edges(y):
	"""How steeply brightness changes at each pixel."""
	gx = np.abs(np.diff(y, axis=1, prepend=y[:, :1]))
	gy = np.abs(np.diff(y, axis=0, prepend=y[:1]))
	return np.maximum(gx, gy)


def measure(on_path, off_path, box=None):
	on = np.asarray(Image.open(on_path).convert('RGB'), dtype=np.float32) / 255
	off = np.asarray(Image.open(off_path).convert('RGB'), dtype=np.float32) / 255
	if box:
		on, off = (a[box[1]:box[3], box[0]:box[2]] for a in (on, off))
	model = np.abs(on - off).max(axis=2) > MODEL_DIFF
	if model.mean() < 0.002:
		raise SystemExit('belong: the pictures do not differ: no models in view, or the same picture twice')
	y_on, y_off = luma(on), luma(off)
	rim = grown(model, RIM_PX) & ~model
	beside = grown(model, BESIDE_PX) & ~grown(model, RIM_PX + 2)
	# A lit white fuselage: the brightest of the models' unsaturated pixels, against the ground round the models.
	white = model & (saturation(on) < 0.12)
	out = {}
	out['white over apron'] = (float(np.percentile(y_on[white], 95) - np.median(y_off[grown(model, BESIDE_PX) & ~model])), None, 0.05)
	out['saturation p95'] = (float(np.percentile(saturation(on)[model], 95)), None, 0.55)
	out['ground darkest 1% minus models darkest 1%'] = (float(np.percentile(y_off, 1) - np.percentile(y_on[model], 1)), None, 0.08)
	# The contact shade: how much darker the ground is in the rim than further out, in the picture with the models,
	# less the same difference without them (what the painting has there anyway).
	out['contact shade'] = (float((np.median(y_on[beside]) - np.median(y_on[rim])) - (np.median(y_off[beside]) - np.median(y_off[rim]))), 0.03, 0.08)
	# Edges: the models' steepest against the ground's steepest.
	out['edge strength, models over ground'] = (float(np.percentile(edges(y_on)[grown(model, 1)], 99) / max(np.percentile(edges(y_off), 99), 1e-6)), None, 1.5)
	out['_models share of frame'] = (float(model.mean()), None, None)
	return out


if __name__ == '__main__':
	args = sys.argv[1:]
	box = [int(v) for v in args[args.index('--box') + 1].split(',')] if '--box' in args else None
	over = False
	for name, (value, low, high) in measure(args[0], args[1], box).items():
		bad = (low is not None and value < low) or (high is not None and value > high)
		over |= bad
		aim = '' if high is None else f'  aim {"" if low is None else f"{low} to "}{"at most " if low is None else ""}{high}'
		print(f'{"OVER" if bad else "ok  "} {name.strip("_"):44s} {value:+.3f}{aim}')
	sys.exit(1 if over else 0)
