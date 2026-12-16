"""
A body shell from one picture with Hunyuan3D 2.1 (Tencent; shape model only, no texture), on this Mac, for comparing
with the scripted model (Claude outputs/generation-services.md). Runs in the Mac port's own environment
(github.com/VladimirTalyzin/hunyuan3d-2.1-mac-rocm, installed in ~/ml/hunyuan3d-mac with `install.sh --shape-only`;
weights tencent/Hunyuan3D-2.1, its dit and vae v2-1):

  ~/ml/hunyuan3d-mac/venv/bin/python tools/models/gen_hunyuan.py out/models/ref/car_dzire.png out/models/gen/raw/car_dzire_hunyuan.glb

Licence: the Tencent Hunyuan 3D 2.1 Community License, which does not cover the EU, the UK or South Korea, nor showing
its output there. Nothing made with it goes on the page or into the repository until the owner has seen the
comparison and decided (generation-services.md, 15 Dec 2026). The GLB goes to out/, which is not committed.

The input is a render of the scripted model (tools/models/reference.py) on a transparent background, so the port's
background remover is not used. No text prompt: the model takes the picture alone. Settings and the time taken are
printed and written beside the GLB as <name>.json.
"""
import json
import os
import shutil
import sys
import time

HERE = os.path.expanduser('~/ml/hunyuan3d-mac')
STEPS, GUIDANCE, OCTREE, SEED = 30, 5.0, 192, 1234

src, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
sys.path.insert(0, HERE)
os.chdir(HERE)
import gradio_app  # noqa: E402
from PIL import Image  # noqa: E402

t0 = time.time()
glb, state, log, stats = gradio_app.generate_3d(Image.open(src), False, STEPS, GUIDANCE, OCTREE, SEED, False, 'en')
if not glb:
	raise SystemExit(f'no mesh made:\n{log}')
os.makedirs(os.path.dirname(out), exist_ok=True)
shutil.copy(glb, out)
info = {'model': 'tencent/Hunyuan3D-2.1 (hunyuan3d-dit-v2-1, hunyuan3d-vae-v2-1)', 'port': 'VladimirTalyzin/hunyuan3d-2.1-mac-rocm', 'input': os.path.relpath(src), 'steps': STEPS, 'guidance': GUIDANCE, 'octree': OCTREE, 'seed': SEED, 'remove_background': False, 'seconds': round(time.time() - t0), 'vertices': state.get('original_vertices'), 'faces': state.get('original_faces')}
with open(os.path.splitext(out)[0] + '.json', 'w') as f:
	json.dump(info, f, indent=1)
print('HUNYUAN', json.dumps(info))
