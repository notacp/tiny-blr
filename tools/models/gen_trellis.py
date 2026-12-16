"""
A body shell from one picture with TRELLIS.2 (Microsoft, MIT licence; the 4B model, pipeline 512, no texture), on this
Mac, for comparing with the scripted model (Claude outputs/generation-services.md). Runs in the Mac port's own
environment (github.com/shivampkumar/trellis-mac, set up in ~/ml/trellis-mac with its setup.sh):

  ~/ml/trellis-mac/.venv/bin/python tools/models/gen_trellis.py out/models/ref/car_dzire.png out/models/gen/raw/car_dzire_trellis

It runs the port's own generate.py with --no-texture, with one change: the background remover (briaai/RMBG-2.0, a
non-commercial licence) is replaced by a stand-in that is never called, so it is never downloaded or loaded. TRELLIS.2
uses a picture's own transparency when it has some, and the input is a render of the scripted model on a transparent
background (tools/models/reference.py). The image encoder, DINOv3, is gated on Hugging Face under Meta's DINOv3
licence: the owner's login and accepted access are needed. No text prompt: the model takes the picture alone.
Settings and the time taken are written beside the output as <name>.json.
"""
import json
import os
import sys
import time

HERE = os.path.expanduser('~/ml/trellis-mac')
SEED, PIPELINE = 42, '512'

src, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
os.makedirs(os.path.dirname(out), exist_ok=True)
sys.path.insert(0, HERE)
os.chdir(HERE)
import generate  # noqa: E402  (sets the backends and paths, as when run itself)
from trellis2.pipelines import rembg  # noqa: E402


class NoBackgroundRemover:
	"""Stands in for RMBG-2.0: the input has its own transparency, so it is never called."""

	def __init__(self, *args, **kwargs):
		pass

	def to(self, device):
		return self

	def cpu(self):
		return self

	def __call__(self, image):
		raise RuntimeError('the input picture needs a transparent background (tools/models/reference.py)')


rembg.BiRefNet = NoBackgroundRemover
t0 = time.time()
sys.argv = ['generate.py', src, '--output', out, '--seed', str(SEED), '--pipeline-type', PIPELINE, '--no-texture']
generate.main()
info = {'model': 'microsoft/TRELLIS.2-4B', 'port': 'shivampkumar/trellis-mac', 'input': os.path.relpath(src), 'seed': SEED, 'pipeline_type': PIPELINE, 'texture': False, 'background_remover': 'none (input is transparent)', 'seconds': round(time.time() - t0)}
with open(out + '.json', 'w') as f:
	json.dump(info, f, indent=1)
print('TRELLIS', json.dumps(info))
