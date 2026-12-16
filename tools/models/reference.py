"""
The input picture for an image-to-3D model (Claude outputs/generation-services.md: "render the scripted block model at
the right measures and use that as the input image"): a scripted model's GLB, rendered from a three-quarter front view
a little above it, in flat studio light, on a transparent background (so no background remover is needed), 1024 px.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/reference.py -- assets/models/car_dzire.glb out/models/ref/car_dzire.png
"""
import math
import os
import sys

import bpy
from mathutils import Vector

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
parts = [ob for ob in bpy.context.scene.objects if ob.type == 'MESH']
corners = [ob.matrix_world @ Vector(c) for ob in parts for c in ob.bound_box]
lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
centre, size = (lo + hi) / 2, (hi - lo).length
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sh = sc.display.shading
sh.light, sh.color_type, sh.show_object_outline, sh.show_shadows, sh.show_cavity = 'STUDIO', 'VERTEX', False, False, True
sc.view_settings.view_transform = 'Standard'
sc.render.film_transparent = True
sc.render.resolution_x = sc.render.resolution_y = 1024
sc.render.image_settings.file_format, sc.render.image_settings.color_mode = 'PNG', 'RGBA'
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.lens = 50
sc.collection.objects.link(cam)
sc.camera = cam
# glTF comes in y up and turned: Blender's import puts the model's forward (+x) back on +x, left on +y. Eye ahead and
# to the left of the nose, 20° above.
yaw, pitch = math.radians(35), math.radians(20)
away = Vector((math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), math.sin(pitch)))
cam.location = centre + away * size * 1.9
cam.rotation_euler = (-away).to_track_quat('-Z', 'Y').to_euler()
os.makedirs(os.path.dirname(out), exist_ok=True)
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
# Cut to the vehicle with an eighth of its size round it and made square again, so that it fills the picture (as
# image-to-3D models want), then back to 1024 px.
import numpy as np  # noqa: E402
img = bpy.data.images.load(out)
w, h = img.size
px = np.empty(w * h * 4, dtype=np.float32)
img.pixels.foreach_get(px)
px = px.reshape(h, w, 4)
rows, cols = np.flatnonzero(px[..., 3].any(1)), np.flatnonzero(px[..., 3].any(0))
side = int(max(rows[-1] - rows[0], cols[-1] - cols[0]) * 1.25)
cy, cx = (rows[0] + rows[-1]) // 2, (cols[0] + cols[-1]) // 2
square = np.zeros((side, side, 4), dtype=np.float32)
r0, c0 = cy - side // 2, cx - side // 2
for r in range(side):
	if 0 <= r0 + r < h:
		a, b = max(0, c0), min(w, c0 + side)
		square[r, a - c0:b - c0] = px[r0 + r, a:b]
cut = bpy.data.images.new('cut', side, side, alpha=True)
cut.pixels.foreach_set(square.ravel())
cut.scale(1024, 1024)
cut.filepath_raw, cut.file_format = out, 'PNG'
cut.save()
print('REFERENCE', out)
