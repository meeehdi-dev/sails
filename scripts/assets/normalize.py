"""Blender (headless) asset normalizer. Run via build.mjs:
  blender -b --factory-startup --python normalize.py -- build <config.json>
  blender -b --factory-startup --python normalize.py -- inspect <out.json> <glb>...
  blender -b --factory-startup --python normalize.py -- sheet <out.png> <side|top> <TEXTURE|VERTEX> <items.json>

Blender space: +Z up, +Y forward (the glTF exporter maps that to +Y up, forward -Z).
"""
import bpy, sys, json, math, os
import numpy as np
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index('--') + 1:]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for o in [o for o in bpy.data.objects if o not in before]:  # the importer adds bone-shape helper spheres
        if o.type == 'MESH' and not o.data.materials and o.name.startswith('Icosphere'):
            bpy.data.objects.remove(o, do_unlink=True)
    return [o for o in bpy.data.objects if o not in before]


def eval_points(objs):
    """World-space vertices (evaluated: armature/shape keys applied) of the meshes in objs."""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in objs:
        if o.type != 'MESH':
            continue
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        co = np.empty(len(me.vertices) * 3, np.float64)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        m = np.array(e.matrix_world)
        out.append(co @ m[:3, :3].T + m[:3, 3])
        e.to_mesh_clear()
    return np.concatenate(out) if out else np.zeros((1, 3))


def tris_of(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs if o.type == 'MESH')


# ---------------------------------------------------------------- colors
def srgb_to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


_img_cache = {}


def image_array(img):
    if img.name not in _img_cache:
        img.colorspace_settings.name = 'Non-Color'  # raw 0..1 values, we decode sRGB ourselves
        w, h = img.size
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        _img_cache[img.name] = srgb_to_lin(px.reshape(h, w, 4)[:, :, :3].astype(np.float64))
    return _img_cache[img.name]


def material_source(mat):
    """-> (rgb linear, image or None)"""
    if mat is None or not mat.use_nodes:
        return np.ones(3), None
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        return np.ones(3), None
    inp = bsdf.inputs['Base Color']
    if inp.is_linked:
        stack = [inp.links[0].from_node]
        while stack:
            n = stack.pop()
            if n.type == 'TEX_IMAGE' and n.image:
                return np.ones(3), n.image
            for i in n.inputs:
                stack.extend(l.from_node for l in i.links)
    return np.array(inp.default_value[:3], np.float64), None


def bake_colors(obj, sample):
    """Per-corner COLOR from material base colors / textures; then one shared material."""
    me = obj.data
    nl, npoly = len(me.loops), len(me.polygons)
    mi = np.zeros(npoly, np.int32)
    me.polygons.foreach_get('material_index', mi)
    ls = np.zeros(npoly, np.int32)
    me.polygons.foreach_get('loop_start', ls)
    lt = np.diff(np.append(ls, nl))
    poly_of_loop = np.repeat(np.arange(npoly), lt)
    uv = None
    if me.uv_layers.active:
        uv = np.empty(nl * 2, np.float64)
        me.uv_layers.active.data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2)
        if sample == 'face':
            sums = np.add.reduceat(uv, ls, axis=0)
            uv = np.repeat(sums / lt[:, None], lt, axis=0)
    col = np.ones((nl, 4), np.float32)
    loop_mat = mi[poly_of_loop]
    for k, slot in enumerate(obj.material_slots):
        mask = loop_mat == k
        if not mask.any():
            continue
        rgb, img = material_source(slot.material)
        if img is not None and uv is not None:
            a = image_array(img)
            h, w = a.shape[:2]
            u = uv[mask]
            x = np.floor(u[:, 0] * w).astype(int) % w
            y = np.floor(u[:, 1] * h).astype(int) % h
            col[mask, :3] = a[y, x]
        else:
            col[mask, :3] = rgb
    for ca in list(me.color_attributes):
        me.color_attributes.remove(ca)
    ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
    ca.data.foreach_set('color', col.ravel())
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = me.color_attributes.find('Color')
    return col


def painted_material():
    m = bpy.data.materials.new('Painted')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (1, 1, 1, 1)
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Metallic'].default_value = 0.0
    return m


def set_material(obj, mat):
    me = obj.data
    me.materials.clear()
    me.materials.append(mat)
    me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), np.int32))


# ---------------------------------------------------------------- build
def select_only(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def join(objs, name):
    if len(objs) > 1:
        select_only(objs)
        bpy.ops.object.join()
        objs = [bpy.context.view_layer.objects.active]
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


def face_z(me, p, f):
    return f(me.vertices[v].co.z for v in p.vertices)


def recolor(obj, rules):
    """Move faces of material `from` with every vertex at z <= maxZ (source units) to material `to`."""
    slot = {s.material.name: i for i, s in enumerate(obj.material_slots) if s.material}
    me = obj.data
    for r in rules:
        a, b = slot[r['from']], slot[r['to']]
        for p in me.polygons:
            if p.material_index == a and face_z(me, p, max) <= r['maxZ']:
                p.material_index = b


def split_faces(obj, sel, name):
    """Separate the faces flagged in `sel` (bool per polygon) into a new object named `name`; returns it, or None."""
    if not any(sel):
        return None
    if all(sel):
        raise SystemExit(f'rig part {name} would take the whole hull')
    me = obj.data
    select_only([obj])
    # clear the vertex/edge selection left by the importer, else separate takes every selected vertex (the whole mesh)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type='FACE')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    me.polygons.foreach_set('select', sel)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')
    new = [o for o in bpy.context.selected_objects if o != obj]
    if new:
        new[0].name = new[0].data.name = name
    return new[0] if new else None


def face_parts(body, names, rig):
    """Index of the first rig part (cfg 'rig') each face of `body` belongs to, -1 = stays in the hull.
    body is already in output space; boxes are in output glTF axes (x right, y up, forward -z)."""
    me = body.data
    n = len(me.polygons)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    g = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)  # blender -> glTF axes
    oid = np.empty(n, np.int32)
    me.attributes['oid'].data.foreach_get('value', oid)
    mi = np.empty(n, np.int32)
    me.polygons.foreach_get('material_index', mi)
    mat_name = [s.material.name if s.material else '' for s in body.material_slots]
    tag = np.full(n, -1, np.int32)
    for k, part in enumerate(rig):
        objs = part.get('objects')
        mats = part.get('materials')
        box = part.get('box')
        for i, p in enumerate(me.polygons):
            if tag[i] >= 0:
                continue
            if objs is not None and names[oid[i]] not in objs:
                continue
            if mats is not None and mat_name[mi[i]] not in mats:
                continue
            if box is not None:
                v = g[list(p.vertices)]
                if not ((v >= np.array(box[0]) - 1e-4).all() and (v <= np.array(box[1]) + 1e-4).all()):
                    continue
            tag[i] = k
    return tag


def build(cfg):
    reset()
    _img_cache.clear()
    objs = import_glb(cfg['src'])
    rot = cfg.get('rot', [0, 0, 0])
    R = (Matrix.Rotation(math.radians(rot[2]), 4, 'Z') @ Matrix.Rotation(math.radians(rot[1]), 4, 'Y')
         @ Matrix.Rotation(math.radians(rot[0]), 4, 'X'))
    if cfg.get('pca'):  # align the longest horizontal axis with +Y
        p = eval_points([o for o in bpy.data.objects if o.type == 'MESH']) @ np.array(R)[:3, :3].T
        w, v = np.linalg.eigh(np.cov(p[:, :2].T))
        ax = v[:, 1]
        R = Matrix.Rotation(math.atan2(ax[0], ax[1]) , 4, 'Z') @ R  # rotate ax -> +Y
    R = Matrix.Rotation(math.radians(cfg.get('flip', 0)), 4, 'Z') @ R
    animated = any(o.type == 'ARMATURE' for o in objs) or any(o.type == 'MESH' and o.data.shape_keys for o in objs)
    # junk: unmaterialed helper spheres and bone-end empties
    for o in list(objs):
        if o.name in bpy.data.objects and o.type == 'EMPTY' and o.name.endswith('_end'):
            bpy.data.objects.remove(o, do_unlink=True)
    objs = [o for o in bpy.data.objects]
    meshes = [o for o in objs if o.type == 'MESH']
    mat = painted_material()
    sample = cfg.get('sample', 'corner')
    rig = cfg.get('rig', [])

    if not animated:
        for o in meshes:  # bake world transform into the vertices
            mw = o.matrix_world.copy()
            o.parent = None
            o.data.transform(mw)
            o.matrix_world = Matrix.Identity(4)
            if mw.determinant() < 0:
                o.data.flip_normals()
        for o in [o for o in bpy.data.objects if o.type == 'EMPTY']:
            bpy.data.objects.remove(o, do_unlink=True)
        names = [o.name for o in meshes]
        for i, o in enumerate(meshes):  # remember each face's source object across the join
            a = o.data.attributes.new('oid', 'INT', 'FACE')
            a.data.foreach_set('value', np.full(len(o.data.polygons), i, np.int32))
        body = join(meshes, 'Hull' if cfg['kind'] == 'boat' else cfg['name'])
        recolor(body, cfg.get('recolor', []))
        if cfg.get('decimate') and tris_of([body]) > cfg['decimate']:
            mod = body.modifiers.new('dec', 'DECIMATE')
            mod.ratio = cfg['decimate'] / tris_of([body])
            with bpy.context.temp_override(object=body, active_object=body):
                bpy.ops.object.modifier_apply(modifier=mod.name)
        pts = eval_points([body]) @ np.array(R)[:3, :3].T
        mn, mx = pts.min(0), pts.max(0)
        s = target_scale(cfg, mn, mx)
        pivot = origin_point(cfg, mn, mx, s, body, np.array(R)[:3, :3])
        T = Matrix.Translation(-Vector(pivot)) @ Matrix.Scale(s, 4) @ R
        body.data.transform(T)
        body.data.update()
        tag = face_parts(body, names, rig) if rig else None  # needs the material slots, so before set_material
        bake_colors(body, sample)
        set_material(body, mat)
        final = [body]
        if rig:
            pa = body.data.attributes.new('part', 'INT', 'FACE')  # survives each separate, which renumbers faces
            pa.data.foreach_set('value', tag)
            for k, part in enumerate(rig):
                pv = np.empty(len(body.data.polygons), np.int32)
                body.data.attributes['part'].data.foreach_get('value', pv)
                new = split_faces(body, [bool(v == k) for v in pv], part['node'])
                if new is not None and new is not body:
                    final.append(new)
        for o in final:
            for n in ('oid', 'part'):
                if n in o.data.attributes:
                    o.data.attributes.remove(o.data.attributes[n])
    else:
        for o in meshes:
            if not (cfg.get('keepColors') and o.data.color_attributes):
                bake_colors(o, sample)
            set_material(o, mat)
        roots = [o for o in bpy.data.objects if o.parent is None]
        root = bpy.data.objects.new('Normalized', None)
        bpy.context.scene.collection.objects.link(root)
        for o in roots:
            o.parent = root
        root.matrix_basis = Matrix.Identity(4)
        pts = eval_points(meshes) @ np.array(R)[:3, :3].T
        mn, mx = pts.min(0), pts.max(0)
        s = target_scale(cfg, mn, mx)
        root.matrix_basis = Matrix.Scale(s, 4) @ R
        pts = eval_points(meshes)
        pivot = origin_point(cfg, pts.min(0), pts.max(0), 1.0, None, np.eye(3))
        root.matrix_basis = Matrix.Translation(-Vector(pivot)) @ root.matrix_basis
        final = meshes

    pts = eval_points(final if not animated else meshes)
    mn, mx = pts.min(0), pts.max(0)
    if cfg['kind'] == 'boat':
        ay = cfg.get('lampAnchor') or [0.0, mn[1] + 0.35, 1.6]
        e = bpy.data.objects.new('LampAnchor', None)
        e.location = ay
        bpy.context.scene.collection.objects.link(e)
    for im in list(bpy.data.images):
        bpy.data.images.remove(im)
    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(cfg['out']), exist_ok=True)
    kw = dict(filepath=cfg['out'], export_format='GLB', use_selection=False, export_yup=True,
              export_image_format='NONE', export_apply=False, export_cameras=False, export_lights=False,
              export_extras=False, export_animations=animated, export_skins=True, export_morph=True,
              export_vertex_color='ACTIVE')
    if animated:
        kw['export_animation_mode'] = 'ACTIONS'
    bpy.ops.export_scene.gltf(**kw)
    print('BUILT', cfg['name'], 'scale', s)


AXIS = {'x': 0, 'y': 1, 'z': 2}


def target_scale(cfg, mn, mx):
    d = mx - mn
    ax = cfg['sizeAxis']
    cur = max(d[0], d[1]) if ax == 'maxHoriz' else d.max() if ax == 'max' else d[AXIS[ax]]
    return cfg['size'] / cur


def origin_point(cfg, mn, mx, s, body, R3):
    """Pivot in the (rotated) pre-scale space, so that it becomes the origin after scaling."""
    c = (mn + mx) / 2
    o = cfg.get('origin', 'center')
    if o == 'bottom':
        return Vector((c[0], c[1], mn[2])) * s
    if o == 'waterline':
        wl = cfg.get('waterline')
        if wl is None:
            wl = 0.3 * (mx[2] - mn[2]) * s
        return Vector((c[0] * s, c[1] * s, mn[2] * s + wl))
    return Vector(c) * s


# ---------------------------------------------------------------- inspect
def inspect(out, paths):
    res = {}
    for p in paths:
        reset()
        objs = import_glb(p)
        meshes = [o for o in objs if o.type == 'MESH']
        pts = eval_points(meshes)
        mn, mx = pts.min(0), pts.max(0)
        # blender (x,y,z) -> gltf (x, z, -y)
        gmin = [mn[0], mn[2], -mx[1]]
        gmax = [mx[0], mx[2], -mn[1]]
        res[p] = {
            'min': [round(float(v), 3) for v in gmin], 'max': [round(float(v), 3) for v in gmax],
            'size': [round(float(b - a), 3) for a, b in zip(gmin, gmax)],
            'tris': tris_of(meshes),
            'bones': sum(len(o.data.bones) for o in objs if o.type == 'ARMATURE'),
            'shapeKeys': sum(len(o.data.shape_keys.key_blocks) - 1 for o in meshes if o.data.shape_keys),
            'actions': sorted(a.name for a in bpy.data.actions),
            'colorAttr': all(len(o.data.color_attributes) > 0 for o in meshes),
        }
    json.dump(res, open(out, 'w'))


# ---------------------------------------------------------------- sheet
def sheet(out, view, ctype, items, ncols=6, final=False):
    reset()
    cell, fit = 10.0, 6.6
    nrows = math.ceil(len(items) / ncols)
    for i, it in enumerate(items):
        col, row = i % ncols, i // ncols
        new = import_glb(it['glb'])
        meshes = [o for o in new if o.type == 'MESH']
        pts = eval_points(meshes)
        mn, mx = pts.min(0), pts.max(0)
        c = (mn + mx) / 2
        s = fit / (mx - mn).max()
        holder = bpy.data.objects.new('h', None)
        bpy.context.scene.collection.objects.link(holder)
        for o in new:
            if o.parent is None:
                o.parent = holder
        P = Vector((0, col * cell, -row * cell)) if view == 'side' else Vector((col * cell, -row * cell, 0))
        holder.scale = (s, s, s)
        holder.location = P - Vector(c) * s
        d = mx - mn
        label = f"{it['label']}  {d[0]:.2f}x{d[2]:.2f}x{d[1]:.2f}"  # w x h x l (gltf axes)
        cu = bpy.data.curves.new('t', 'FONT')
        cu.body = label
        cu.size = 0.55
        cu.align_x = 'CENTER'
        t = bpy.data.objects.new('t', cu)
        bpy.context.scene.collection.objects.link(t)
        if view == 'side':
            t.location = P + Vector((0, 0, -4.6))
            t.rotation_euler = (math.pi / 2, 0, math.pi / 2)
        else:
            t.location = P + Vector((0, -4.6, 0))
        if final:  # origin marker: thin slab through the model's origin
            bpy.ops.mesh.primitive_cube_add(size=1)
            m = bpy.context.active_object
            m.parent = holder
            m.scale = (6 / s, 6 / s, 0.015 / s) if view == 'side' else (0.02 / s, 6 / s, 0.02 / s)
            if view == 'side':
                m.scale = (6 / s, 6 / s, 0.02 / s)
    W, H = ncols * cell, nrows * cell
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(W, H)
    cam.data.clip_end = 1000
    sc.collection.objects.link(cam)
    if view == 'side':
        cam.location = (200, (W - cell) / 2, -(H - cell) / 2)
        cam.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    else:
        cam.location = ((W - cell) / 2, -(H - cell) / 2, 200)
    sc.camera = cam
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.render.resolution_x = int(W * 50)
    sc.render.resolution_y = int(H * 50)
    sc.render.filepath = out
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'
    sh = sc.display.shading
    sh.light = 'STUDIO'
    sh.color_type = ctype
    sh.show_object_outline = False
    w = bpy.data.worlds.new('w')
    w.color = (0.16, 0.2, 0.26)
    sc.world = w
    bpy.ops.render.render(write_still=True)


mode = ARGS[0]
if mode == 'build':
    build(json.load(open(ARGS[1])))
elif mode == 'inspect':
    inspect(ARGS[1], ARGS[2:])
elif mode == 'sheet':
    sheet(ARGS[1], ARGS[2], ARGS[3], json.load(open(ARGS[4])), final=len(ARGS) > 5 and ARGS[5] == 'final')
