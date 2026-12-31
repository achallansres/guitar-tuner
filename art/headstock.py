# Renders the headstock used by the tuner. Run:
#   Blender -b --factory-startup -P headstock.py -- out.png [width] [samples]
# Layout is in "page units": x 0..360, y 0..640, matching the overlay in app.js. 100 units = 1 metre here.
import bpy, math, sys
from mathutils import Vector
args = sys.argv[sys.argv.index('--') + 1:]
OUT, W, SPP = args[0], int(args[1]) if len(args) > 1 else 585, int(args[2]) if len(args) > 2 else 64
CAM = 13.0
X = lambda x: (x - 180) / 100
Y = lambda y: (320 - y) / 100
NUT = 340
PEG_Y = [262, 172, 82, 82, 172, 262]              # strings 6 to 1
POST_X = [122, 126, 130, 230, 234, 238]
SLOT_X = [147.5, 160.5, 173.5, 186.5, 199.5, 212.5]
BUTTON_X = [34, 34, 34, 326, 326, 326]
GAUGE = [.0185, .0150, .0120, .0095, .0068, .0056]

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
col = sc.collection

# ---------- materials ----------
def mat(name, color=(.8, .8, .8), rough=.4, metal=0, coat=0, coat_rough=.05, spec=.5):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal; b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = coat_rough; b.inputs['Specular IOR Level'].default_value = spec
    return m, m.node_tree, b
def node(t, kind, **inputs):
    n = t.nodes.new(kind)
    for k, v in inputs.items(): n.inputs[k.replace('_', ' ')].default_value = v
    return n
def ramp(t, stops):
    r = t.nodes.new('ShaderNodeValToRGB'); e = r.color_ramp.elements
    while len(e) < len(stops): e.new(.5)
    for el, (p, c) in zip(e, stops): el.position = p; el.color = (*c, 1)
    return r
def coords(t, scale, rot=(0, 0, 0)):
    c = t.nodes.new('ShaderNodeTexCoord'); m = t.nodes.new('ShaderNodeMapping')
    m.inputs['Scale'].default_value = scale; m.inputs['Rotation'].default_value = rot
    t.links.new(c.outputs['Object'], m.inputs['Vector']); return m.outputs['Vector']

def wood(name, stops, grain=5.0, coat=1.0, pores=.35, rough=.38):
    m, t, b = mat(name, rough=rough, coat=coat, coat_rough=.11)
    L = t.links.new
    warp = node(t, 'ShaderNodeTexNoise', Scale=1.0, Detail=3.0); L(coords(t, (1.1, .55, 1)), warp.inputs['Vector'])
    base = coords(t, (1, .055, 1), (0, 0, .05))
    add = t.nodes.new('ShaderNodeVectorMath'); add.operation = 'MULTIPLY_ADD'; add.inputs[1].default_value = (.34, .05, 0)
    L(warp.outputs['Color'], add.inputs[0]); L(base, add.inputs[2])
    rings = node(t, 'ShaderNodeTexWave', Scale=grain, Distortion=1.6, Detail=5.0, Detail_Scale=1.1, Detail_Roughness=.7)
    rings.bands_direction = 'X'; L(add.outputs[0], rings.inputs['Vector'])
    fine = node(t, 'ShaderNodeTexNoise', Scale=17.0, Detail=9.0, Roughness=.74); L(add.outputs[0], fine.inputs['Vector'])
    mix = t.nodes.new('ShaderNodeMix'); mix.data_type = 'FLOAT'; mix.inputs[0].default_value = .70
    L(rings.outputs['Fac'], mix.inputs[2]); L(fine.outputs['Fac'], mix.inputs[3])
    r = ramp(t, stops); L(mix.outputs[0], r.inputs['Fac'])
    pore = node(t, 'ShaderNodeTexNoise', Scale=70.0, Detail=2.0); L(coords(t, (1, .045, 1), (0, 0, .03)), pore.inputs['Vector'])
    pr = ramp(t, [(.36, (1 - pores,) * 3), (.50, (1, 1, 1))]); L(pore.outputs['Fac'], pr.inputs['Fac'])
    mul = t.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs[0].default_value = 1
    L(r.outputs['Color'], mul.inputs[6]); L(pr.outputs['Color'], mul.inputs[7]); L(mul.outputs[2], b.inputs['Base Color'])
    wave = node(t, 'ShaderNodeTexNoise', Scale=2.2, Detail=1.0); L(coords(t, (1, 1, 1)), wave.inputs['Vector'])
    bump = node(t, 'ShaderNodeBump', Strength=.03, Distance=.05); L(wave.outputs['Fac'], bump.inputs['Height'])
    L(bump.outputs['Normal'], b.inputs['Coat Normal'])
    return m

ROSE = wood('rosewood', [(.26, (.022, .006, .003)), (.42, (.095, .026, .010)), (.54, (.200, .062, .022)), (.68, (.330, .120, .042)), (.82, (.43, .185, .070))], grain=2.1, pores=.55)
EBONY = wood('ebony', [(.25, (.006, .004, .003)), (.55, (.022, .013, .009)), (.85, (.060, .034, .022))], grain=7, coat=.25, rough=.45)
MAHOG = wood('mahogany', [(.2, (.07, .02, .008)), (.8, (.24, .085, .035))])
CREAM = mat('binding', (.80, .56, .27), .3, coat=.6)[0]
BLACK = mat('black', (.006, .006, .006), .25, coat=1)[0]
BONE = mat('bone', (.88, .74, .50), .28, coat=.5)[0]

def metal(name, color, rough, brushed=.0):
    m, t, b = mat(name, color, rough, 1)
    n = node(t, 'ShaderNodeTexNoise', Scale=9.0, Detail=5.0); t.links.new(coords(t, (1, 1, 1)), n.inputs['Vector'])
    r = t.nodes.new('ShaderNodeMapRange'); r.inputs[3].default_value = rough * .7; r.inputs[4].default_value = rough * 1.5
    t.links.new(n.outputs['Fac'], r.inputs[0]); t.links.new(r.outputs[0], b.inputs['Roughness']); return m
NICKEL = metal('nickel', (.80, .77, .72), .13)
BRASS = metal('brass', (.86, .60, .26), .2)

def pearl(name, tint, scale, strength):
    m, t, b = mat(name, tint, .18, coat=1, coat_rough=.03)
    L = t.links.new
    n = node(t, 'ShaderNodeTexNoise', Scale=scale, Detail=5.0, Roughness=.55, Distortion=1.8); L(coords(t, (1, 1.5, 1)), n.inputs['Vector'])
    a, c = tint, strength
    r = ramp(t, [(.30, (a[0] * (1 - c), a[1] * (1 - .75 * c), a[2] * (1 - .55 * c))), (.47, a), (.56, (min(1, a[0] * 1.08), a[1], a[2] * (1 - .3 * c))), (.70, (a[0] * (1 - .55 * c), a[1] * (1 - .25 * c), a[2]))])
    L(n.outputs['Fac'], r.inputs['Fac']); L(r.outputs['Color'], b.inputs['Base Color']); return m
BUTTON = pearl('button', (.88, .71, .44), 3.0, .38)
SHELL = pearl('shell', (.72, .84, .80), 9.0, .62)

def string_mat(name, color, wound):
    m, t, b = mat(name, color, .24, 1)
    if wound:
        w = node(t, 'ShaderNodeTexWave', Scale=wound); w.bands_direction = 'Y'
        t.links.new(coords(t, (1, 1, 1)), w.inputs['Vector'])
        bump = node(t, 'ShaderNodeBump', Strength=.45, Distance=.006); t.links.new(w.outputs['Fac'], bump.inputs['Height'])
        t.links.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m
STRING = [string_mat(f's{i}', (.90, .56, .25) if i < 4 else (.90, .89, .87), [46, 54, 62, 70, 0, 0][i]) for i in range(6)]

# ---------- shapes ----------
def link(o, m, smooth=False):
    if o.name not in col.objects: col.objects.link(o)
    if m: o.data.materials.clear(); o.data.materials.append(m)
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    return o
def outline(points, m, z, depth, bevel=.0, inset=0, name='shape'):
    """points: (x, y, 'corner radius' or None) in page units; a closed smooth outline made from sampled points."""
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'
    s = c.splines.new('POLY'); s.points.add(len(points) - 1); s.use_cyclic_u = True
    for p, (x, y) in zip(s.points, points): p.co = (X(x), Y(y), 0, 1)
    c.extrude = depth / 2; c.bevel_depth = bevel; c.bevel_resolution = 5; c.offset = -inset - bevel
    o = bpy.data.objects.new(name, c); o.location.z = z - depth / 2 - bevel; return link(o, m)
def bez(a, b, c, d, n=28):
    return [tuple((1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k] for k in (0, 1)) for t in (i / n for i in range(n))]
def mirrored(right):  # right half from top centre to bottom
    return right + [(360 - x, y) for x, y in reversed(right) if abs(x - 180) > .01]
def prim(kind, m, loc, rot=(0, 0, 0), bevel=0, **kw):
    getattr(bpy.ops.mesh, f'primitive_{kind}_add')(location=loc, rotation=rot, **kw)
    o = bpy.context.object
    if bevel:
        b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 4; b.limit_method = 'ANGLE'
    o.data.materials.append(m)
    for p in o.data.polygons: p.use_smooth = True
    n = o.modifiers.new('n', 'WEIGHTED_NORMAL'); n.keep_sharp = True
    return o
def tube(points, radius, m, name='tube'):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '3D'; c.bevel_depth = radius; c.bevel_resolution = 6; c.use_fill_caps = True
    s = c.splines.new('POLY'); s.points.add(len(points) - 1)
    for p, q in zip(s.points, points): p.co = (*q, 1)
    s.use_smooth = True
    return link(bpy.data.objects.new(name, c), m)

# Headstock: soft crown, gentle taper, waist into the nut.
half = bez((180, 22), (206, 22), (222, 34), (246, 30)) + bez((246, 30), (262, 27), (275, 33), (273, 52)) \
     + bez((273, 52), (270, 120), (262, 205), (256, 262)) + bez((256, 262), (252, 300), (226, 304), (226, 344), 34) + [(226, 344)]
shape = mirrored(half)
outline(shape, MAHOG, -.03, .24, .02, name='body')
outline(shape, CREAM, 0, .06, .012, name='binding')
outline(shape, BLACK, .003, .02, 0, .050, name='line')
outline(shape, ROSE, .006, .02, 0, .062, name='face')

# Inlay: a small group of pearl diamonds.
def star(cx, cy, rx, ry, pinch=.12):
    tips = [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]; pts = []
    for i in range(4):
        a, b = tips[i], tips[(i + 1) % 4]; k = lambda p: (cx + (p[0] - cx) * pinch, cy + (p[1] - cy) * pinch)
        pts += bez(a, k(a), k(b), b, 16)
    return pts
for cy, rx, ry in ((108, 10, 21), (76, 4, 7), (140, 4, 7)):
    outline(star(180, cy, rx, ry, .97), SHELL, .010, .01, 0, name='inlay')

# Truss rod cover.
cov = mirrored(bez((180, 254), (190, 254), (193, 262), (193, 272)) + bez((193, 272), (194, 292), (204, 300), (206, 333)) + [(206, 333)])
outline(cov, CREAM, .028, .02, .003, name='cover edge'); outline(cov, BLACK, .036, .02, .004, .012, name='cover')
for sy in (264, 325):
    prim('cylinder', BRASS, (0, Y(sy), .038), radius=.026, depth=.014, vertices=32, bevel=.005)
    prim('cube', BLACK, (0, Y(sy), .0455), (0, 0, .5), size=1).scale = (.040, .005, .002)

# Tuners.
for i in range(6):
    side = -1 if i < 3 else 1
    px, y, bx = X(POST_X[i]), Y(PEG_Y[i]), X(BUTTON_X[i])
    prim('cylinder', NICKEL, (px, y, .016), radius=.140, depth=.024, vertices=72, bevel=.009)
    prim('cylinder', NICKEL, (px, y, .046), (0, 0, .2 + i), radius=.112, depth=.042, vertices=6, bevel=.010)
    prim('cylinder', NICKEL, (px, y, .078), radius=.078, depth=.03, vertices=64, bevel=.010)
    prim('cylinder', NICKEL, (px, y, .15), radius=.056, depth=.22, vertices=64)
    prim('cylinder', NICKEL, (px, y, .285), radius=.074, depth=.07, vertices=64, bevel=.018)
    prim('cylinder', BLACK, (px, y, .318), radius=.022, depth=.006, vertices=40)
    # shaft, collar and button
    edge = side * .80
    prim('cylinder', NICKEL, ((edge + bx) / 2, y, -.10), (0, math.pi / 2, 0), radius=.036, depth=abs(bx - edge), vertices=40)
    prim('cylinder', NICKEL, (side * 1.03, y, -.10), (0, math.pi / 2, 0), radius=.066, depth=.10, vertices=48, bevel=.016)
    prim('cylinder', NICKEL, (bx - side * .275, y, -.10), (0, math.pi / 2, 0), radius=.082, depth=.05, vertices=48, bevel=.014)
    b = prim('cube', BUTTON, (bx, y, -.08), size=1); b.scale = (.54, .50, .17); bpy.context.view_layer.update()
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    # Softly waisted, like a vintage button.
    v = b.modifiers.new('v', 'BEVEL'); v.affect = 'VERTICES'; v.width = .001
    b.modifiers.clear()
    me = b.data
    import bmesh
    bm = bmesh.new(); bm.from_mesh(me)
    vert = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > .1]
    bmesh.ops.bevel(bm, geom=vert, offset=.17, segments=14, profile=.5, affect='EDGES')
    rim = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < .001 and len(e.link_faces) == 2 and abs(e.link_faces[0].normal.z - e.link_faces[1].normal.z) > .5]
    bmesh.ops.bevel(bm, geom=rim, offset=.055, segments=7, profile=.5, affect='EDGES')
    bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    w = b.modifiers.new('n', 'WEIGHTED_NORMAL'); w.keep_sharp = False

# Neck, frets, markers, nut.
def board(half0, half1, z, depth, m, y0=346, y1=668, bev=.01, name='board'):
    return outline([(180 - half0, y0), (180 + half0, y0), (180 + half1, y1), (180 - half1, y1)], m, z, depth, bev, name=name)
board(46, 52, .055, .16, CREAM, name='neck binding'); board(43.6, 49.6, .062, .06, EBONY, bev=.002, name='fretboard')
for k, fy in enumerate((412, 475, 534, 590, 643)):
    w = .455 + (fy - 346) / 322 * .06
    o = prim('cylinder', NICKEL, (0, Y(fy), .062), (0, math.pi / 2, 0), radius=.026, depth=2 * w - .03, vertices=40, bevel=.012); o.scale.x = .9
for cy in (504.5, 616.5):
    prim('cylinder', SHELL, (0, Y(cy), .060), radius=.072, depth=.008, vertices=64)
prim('cube', BONE, (0, Y(NUT), .07), size=1, bevel=.02).scale = (.915, .095, .18)
bpy.context.view_layer.update()

# Strings: wrapped on the post, over the nut, down the neck.
for i in range(6):
    side = -1 if i < 3 else 1
    r = GAUGE[i]; px, py = X(POST_X[i]), Y(PEG_Y[i]); R0 = .056 + r
    turns = 3 if i < 4 else 4; pts = []; start = 0 if side < 0 else math.pi; n = 40 * turns
    for k in range(n + 1):
        u = k / n; ang = start - side * -1 * (1 - u) * turns * 2 * math.pi
        pts.append((px + R0 * math.cos(ang), py + R0 * math.sin(ang), .235 - (1 - u) * 0 - u * turns * r * 2.05))
    z0 = pts[-1][2]; sx = X(SLOT_X[i]); zn = .162 + r * .4
    x0, y0 = pts[-1][0], pts[-1][1]
    pts += [(x0 + (sx - x0) * t, y0 + (Y(NUT) - y0) * t, z0 + (zn - z0) * t) for t in (j / 24 for j in range(1, 25))]
    ex = 180 + (SLOT_X[i] - 180) * 1.12
    pts += [(sx + (X(ex) - sx) * t, Y(NUT) + (Y(672) - Y(NUT)) * t, zn + .02 * t) for t in (j / 24 for j in range(1, 25))]
    tube(pts, r, STRING[i], f'string{i}')

# ---------- light ----------
def area(loc, target, size, power, color, size_y=None):
    l = bpy.data.lights.new('a', 'AREA'); l.energy = power; l.color = color; l.size = size
    if size_y: l.shape = 'RECTANGLE'; l.size_y = size_y
    o = bpy.data.objects.new('a', l); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); col.objects.link(o); o.visible_camera = False; return o
area((-3.4, 3.4, 5.0), (-.2, .6, 0), 2.4, 230, (1, .90, .76), 2.4)       # key, upper left
area((4.2, .6, 2.2), (.4, 0, 0), .7, 95, (.72, .84, 1), 5.0)             # cool strip, right
area((-4.4, -1.4, 1.6), (0, -.6, 0), .5, 45, (1, .78, .55), 4.0)         # warm strip, left
glare = area((1.5, 1.9, 12.2), (1.5, 1.9, 0), 1.5, 62, (1, .93, .84), 9)     # soft diagonal sheen in the lacquer
glare.rotation_euler.z += math.radians(-38)
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
t = w.node_tree; e = t.nodes.new('ShaderNodeTexEnvironment')
import os, glob
e.image = bpy.data.images.load(glob.glob(os.path.join(bpy.utils.resource_path('LOCAL'), 'datafiles/studiolights/world/studio.exr'))[0])
t.links.new(e.outputs['Color'], t.nodes['Background'].inputs['Color']); t.nodes['Background'].inputs['Strength'].default_value = .22

# ---------- camera and render ----------
cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('c', cd); col.objects.link(cam); sc.camera = cam
cam.location = (0, 0, CAM); cd.sensor_fit = 'HORIZONTAL'; cd.sensor_width = 36; cd.lens = 36 * CAM / 3.6
sc.render.engine = 'CYCLES'; p = bpy.context.preferences.addons['cycles'].preferences
p.compute_device_type = 'METAL'; p.get_devices()
for d in p.devices: d.use = d.type == 'METAL'
sc.cycles.device = 'GPU'; sc.cycles.samples = SPP; sc.cycles.use_denoising = True; sc.cycles.max_bounces = 8
sc.render.resolution_x = W; sc.render.resolution_y = round(W * 640 / 360); sc.render.film_transparent = True
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; sc.view_settings.exposure = .35
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
