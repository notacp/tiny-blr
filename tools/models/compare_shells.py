"""
The pictures for setting three makes of one vehicle side by side: the scripted model (assets/models) and the generated
shells cut to budget (out/models/gen: Hunyuan3D 2.1, never in assets/; TRELLIS.2 where it has been run).
Each GLB is drawn as common.sheet() draws a model (the page's view, 45° down, on the baked apron, in the page's
grade, with a contact shade), from behind-left and from ahead-right, large and at 8 and 4 px/m. One PNG a picture,
in out/models/compare/; tools/models/compare_page.py lays them out with their labels.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/compare_shells.py
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import CONTACT_BLUR_M, CONTACT_SHADE, INK, ROOT, SHADE_COLOUR, apron, blurred, graded, rgb, stretched, start  # noqa: E402

# (vehicle, the frame round it in metres, px/m of the large picture)
VEHICLES = (('car_dzire', (9.0, 6.5), 48), ('bus_switch_eiv12', (17.0, 12.0), 26))
# The scripted model, and generated shells fitted to it (tools/models/fit_generated.py), where they have been made.
MAKES = (('scripted', 'assets/models/{}.glb'), ('hunyuan', 'out/models/gen/{}_hunyuan.glb'), ('trellis', 'out/models/gen/{}_trellis.glb'))
VIEWS = (('rear', -115), ('front', 40))  # degrees round from the nose to where the eye stands, as common.sheet()
OUT = os.path.join(ROOT, 'out/models/compare')
os.makedirs(OUT, exist_ok=True)

for vehicle, (wide, high), large in VEHICLES:
	for make, path in MAKES:
		if not os.path.exists(os.path.join(ROOT, path.format(vehicle))):
			continue
		start()
		bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, path.format(vehicle)))
		parts = [ob for ob in bpy.data.objects if ob.type == 'MESH']
		sc = bpy.context.scene
		sc.render.engine = 'BLENDER_WORKBENCH'
		sh = sc.display.shading
		sh.light, sh.color_type, sh.show_object_outline, sh.show_shadows = 'STUDIO', 'VERTEX', True, False
		sh.object_outline_color = rgb(INK)
		sc.view_settings.view_transform = 'Standard'
		sc.render.film_transparent = True
		sc.render.image_settings.file_format = 'PNG'
		sc.render.image_settings.color_mode = 'RGBA'
		cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
		cam.data.type = 'ORTHO'
		cam.data.clip_end = 500
		sc.collection.objects.link(cam)
		sc.camera = cam
		bpy.context.view_layer.update()
		corners = [ob.matrix_world @ Vector(c) for ob in parts for c in ob.bound_box]
		centre = sum(corners, Vector()) / len(corners)
		ground = apron()
		for view, yaw in VIEWS:
			away = Vector((math.cos(math.radians(yaw)), math.sin(math.radians(yaw)), 1)).normalized()
			cam.location = centre + away * 100
			cam.rotation_euler = away.to_track_quat('Z', 'Y').to_euler()
			for px_m in (large, 8, 4):
				w, h = round(wide * px_m), round(high * px_m)
				sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
				cam.data.ortho_scale = w / px_m
				sc.render.filepath = os.path.join(OUT, '_view.png')
				bpy.ops.render.render(write_still=True)
				img = bpy.data.images.load(sc.render.filepath)
				img.alpha_mode = 'CHANNEL_PACKED'
				px = np.empty(w * h * 4, dtype=np.float32)
				img.pixels.foreach_get(px)
				bpy.data.images.remove(img)
				px = px.reshape(h, w, 4)
				cover = px[..., 3:]
				shade = CONTACT_SHADE * blurred(px[..., 3], CONTACT_BLUR_M * px_m)[..., None]
				under = stretched(ground, h, w)
				under = under + (np.array(SHADE_COLOUR, dtype=np.float32) - under) * shade
				px = np.concatenate([under * (1 - cover) + graded(px[..., :3]) * cover, np.ones((h, w, 1), dtype=np.float32)], axis=2)
				out = bpy.data.images.new('panel', w, h)
				out.pixels.foreach_set(px.astype(np.float32).ravel())
				out.filepath_raw, out.file_format = os.path.join(OUT, f'{vehicle}_{make}_{view}_{px_m}.png'), 'PNG'
				out.save()
				bpy.data.images.remove(out)
		tris = sum(len(p.vertices) - 2 for ob in parts for p in ob.data.polygons)
		with open(os.path.join(OUT, f'{vehicle}_{make}.txt'), 'w') as f:
			f.write(str(tris))
		print(f'COMPARE {vehicle} {make}: {tris} triangles, {len(parts)} parts')
os.remove(os.path.join(OUT, '_view.png'))
