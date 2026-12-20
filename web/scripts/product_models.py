"""Local, portable storyboard assets. Never load executable content from a product."""
import json
import math
import re
from pathlib import Path

import product_shapes as art
from product_library import product_folder, local_file

SHAPES = {
    "cross": [
        "#e5b34f 2,0 6,0 50,34 94,0 98,0 53,38 47,38",
        "#edb842 44,35 56,35 57,52 89,52 89,62 57,62 57,100 43,100 43,62 11,62 11,52 43,52",
        "#f3f1dc 23,55 50,59 77,55 54,66 50,86 46,66"
    ],
    "cup": [
        "#efa66f 0,9 100,9 87,96 73,100 28,100 12,96",
        "#f8f5e9 0,10 5,4 24,1 50,0 76,1 95,4 100,10 94,16 72,20 28,20 6,16",
        "#adc9bf 11,10 23,5 76,5 89,10 73,16 27,16",
        "#354343 35,12 65,12 65,16 35,16"
    ],
    "hood": [
        "#eaa5ab 0,47 13,26 38,16 48,0 64,19 86,26 100,48 92,96 63,100 67,74 32,74 36,100 8,96",
        "#fff5dd 14,58 28,39 72,39 86,58 77,87 23,87",
        "#364556 28,29 35,29 35,36 28,36",
        "#364556 66,29 73,29 73,36 66,36",
        "#dfad85 22,65 32,53 42,61 50,51 60,61 69,53 78,65 72,88 28,88"
    ],
    "vest": [
        "#db8152 0,14 23,0 31,22 66,21 76,0 100,16 83,42 88,98 12,98 17,42",
        "#354858 9,49 91,49 91,63 9,63",
        "#f9de99 42,43 58,43 58,69 42,69"
    ],
    "bag": [
        "#ad7950 24,32 30,5 68,5 76,32 68,32 62,14 36,14 32,32",
        "#dfab7e 7,28 93,28 100,93 89,100 9,100 0,93",
        "#965f45 7,38 94,38 95,44 6,44"
    ],
    "product": [
        "#e5a570 0,9 24,0 100,0 100,90 79,100 0,100",
        "#f5c891 0,9 79,9 100,0 24,0",
        "#ba7753 79,9 100,0 100,90 79,100",
        "#fff0cf 13,34 66,34 66,68 13,68"
    ]
}
ANCHORS = ("颈部", "手持", "头部", "狗背", "上身", "平放")
POLYGON = re.compile(r"#[0-9a-fA-F]{6}(?: (?:100|[0-9]{1,2}),(?:100|[0-9]{1,2})){3,64}")


def check_snapshot(data):
    if not isinstance(data, dict):
        raise ValueError("产品模型格式错误")
    label, shapes = data.get("label"), data.get("shapes")
    if (
        not isinstance(label, str)
        or not 0 < len(label) <= 80
        or not label.isprintable()
        or not isinstance(shapes, list)
        or not 1 <= len(shapes) <= 256
        or any(not isinstance(s, str) or not POLYGON.fullmatch(s) for s in shapes)
        or data.get("anchor") not in ANCHORS
    ):
        raise ValueError("请检查产品模型的名称、轮廓和使用位置")
    return dict(label=label, shapes=shapes, anchor=data["anchor"])



PROFILES = [
    ("项链|吊坠", "cross", "项链", .85, "颈部"),
    ("杯|水壶", "cup", "杯身", .72, "手持"),
    ("头套", "hood", "头套", 1.1, "头部"),
    ("狗背心|宠物背心", "vest", "背心", 1.2, "狗背"),
    ("内衣|背心", "vest", "上衣", .8, "上身"),
    ("背包|手袋", "bag", "提包", 1, "手持"),
    ("被子|凉被", "quilt", "展开", 1.35, "平放"),
    ("小房子", "house", "正面", .86, "平放"),
    ("发髻|hair bun", "bun", "发髻", 1.2, "头部"),
]
EXTRA = {
    "house": ["#c48a56 2,99 2,39 39,39 39,19 68,0 98,19 98,99",
              "#905434 0,41 20,27 39,41", "#905434 32,21 68,0 100,21",
              "#ffecb0 48,26 87,26 87,48 48,48", "#ffecb0 48,61 87,61 87,88 48,88",
              "#ffecb0 9,49 31,49 31,65 9,65", "#8c5633 0,91 100,91 100,100 0,100"],
    "quilt": ["#b1cdd1 0,0 96,0 100,94 76,100 24,95 0,100", "#f1e7d6 0,0 96,0 99,22 2,23"],
    "bun": ["#825d47 0,42 16,10 50,0 87,9 100,55 81,91 50,100 13,88",
            "#b1815f 9,47 44,12 86,26 44,24", "#68412f 22,61 52,40 85,55 56,77"],
}
def catalog(root, product):
    folder = product_folder(root, product) if product else None
    if not folder:
        raise ValueError("未找到产品")
    kind, label, aspect, anchor = next((p[1:] for p in PROFILES if re.search(p[0], product, re.I)),
                                      ("product", "通用占位", 1, "平放"))
    base = dict(id="basic", label=label, aspect=aspect, anchor=anchor,
                shapes=EXTRA.get(kind) or SHAPES[kind], level="基础")
    views = [base]
    path = local_file(folder, "来源素材/产品模型/views.json")
    if path:
        custom = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(custom, list) or len(custom) > 100:
            raise ValueError("模型视图列表无效")
        for v in custom:
            if (not isinstance(v, dict) or not isinstance(v.get("id"), str)
                    or not re.fullmatch("[a-z0-9_-]{1,32}", v["id"])
                    or any(i["id"] == v["id"] for i in views)
                    or v.get("anchor") not in ANCHORS or not isinstance(v.get("label"), str)
                    or not 1 <= len(v["label"]) <= 40):
                raise ValueError("模型视图配置无效")
            if "faces" in v:
                faces = v["faces"]
                if not isinstance(faces, list) or not 1 <= len(faces) <= 256:
                    raise ValueError("请简化模型")

            else:
                check_snapshot(v)
                if type(v.get("aspect")) not in (float, int) or not .05 <= v["aspect"] <= 20:
                    raise ValueError("模型比例无效")
            views.append(dict(v, level="3D" if "faces" in v else "精细"))
    if kind=="quilt":
        views[0]["shapes"]=art.quilt("spread")
    for key,name,ratio,placement,shapes in art.additional_views(kind,base["shapes"]):
        if not any(v["id"]==key for v in views):
            views.append(dict(id=key,label=name,aspect=ratio,anchor=placement,shapes=shapes,level="基础"))
    return views


def separated(polygon, other):
    # Visible faces wind clockwise in projected coordinates.
    for (x,y,_), (u,v,_) in zip(polygon, polygon[1:]+polygon[:1]):
        if all((u-x)*(b-y)-(v-y)*(a-x) >= -1e-10 for a,b,_ in other):
            return True
    return False


def visible_planes(planes):
    # Painter order by separating planes. A tiny window must stay over the entire wall
    # even when its centre is farther from the camera than the centre of the wall.
    planes.sort(key=lambda plane: -plane[0])
    behind = [set() for _ in planes]
    bounds = []
    for _, _, pts in planes:
        xs, ys, _ = zip(*pts)
        bounds.append((min(xs), max(xs), min(ys), max(ys)))
    for i, (_, _, pts) in enumerate(planes):
        x, y, z = pts[0]
        dx, dy, dz = (n-m for n,m in zip(pts[1], pts[0]))
        ex, ey, ez = (n-m for n,m in zip(pts[2], pts[0]))
        nx, ny, nz = dy*ez-dz*ey, dz*ex-dx*ez, dx*ey-dy*ex
        l, r, t, b = bounds[i]
        for j, (_, _, other) in enumerate(planes):
            left, right, top, bottom = bounds[j]
            if i == j or left >= r or right <= l or top >= b or bottom <= t:
                continue
            if separated(pts, other) or separated(other, pts):
                continue
            distances = [nx*(a-x)+ny*(b1-y)+nz*(c-z) for a,b1,c in other]
            if max(distances) <= 1e-9 and min(distances) < -1e-9:
                behind[i].add(j)
    pending = set(range(len(planes)))
    result = []
    while pending:
        index = min(pending, key=lambda k: (len(behind[k] & pending), k))
        pending.remove(index)
        result.append(planes[index])
    return result


def project(view, yaw=0, pitch=0, roll=0):
    if any(type(a) != int or abs(a) > 180 for a in (yaw, pitch, roll)):
        raise ValueError("角度范围为 -180 至 180")
    mesh = "faces" in view
    if not mesh and not roll:
        return dict(aspect=view["aspect"], snapshot=check_snapshot(view))
    if not mesh:
        yaw = pitch = 0
    (c,s),(u,v),(a,b) = [(math.cos(math.radians(t)), math.sin(math.radians(t))) for t in (yaw,pitch,roll)]
    planes = []
    if mesh:
        for color, vertices in view["faces"]:
            if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise ValueError("模型颜色无效")
            if not isinstance(vertices, list) or not 3 <= len(vertices) <= 64:
                raise ValueError("模型面无效")
            coords = []
            for x,y,z in vertices:
                if not all(type(n) in (int,float) and abs(n) <= 1e6 for n in (x,y,z)):
                    raise ValueError("模型坐标无效")
                h,d = c*x+s*y, c*y-s*x
                coords.append((h, -v*d-u*z, u*d-v*z))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise ValueError("模型面无效")
            area = sum(p[0]*q[1]-p[1]*q[0] for p,q in zip(coords, coords[1:] + coords[:1]))
            if area >= -1e-9:
                continue
            # A small tone change makes the side and roof readable in a sketch.
            x0,y0,z0 = coords[0]
            x1,y1,z1 = coords[1]
            x2,y2,z2 = coords[2]
            nx = (y1-y0)*(z2-z0)-(z1-z0)*(y2-y0)
            ny = (z1-z0)*(x2-x0)-(x1-x0)*(z2-z0)
            nz = (x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)
            tone = 1 + .18*(nx+ny)/max(math.hypot(nx,ny,nz),1e-9)
            color = "#" + "".join(f"{min(255,round(tone*c)):02x}" for c in bytes.fromhex(color[1:]))
            planes.append((sum(p[2] for p in coords)/len(coords), color, coords))
        planes = visible_planes(planes)
    else:
        for shape in view["shapes"]:
            color, *points = shape.split()
            planes.append((0, color, [(x*view["aspect"], y, 0) for x,y in
                                       (map(int, pt.split(",")) for pt in points)]))
    polygons = [(color, [(a*x-b*y,b*x+a*y) for x,y,_ in pts]) for _,color,pts in planes]
    xs, ys = zip(*(pt for _,pts in polygons for pt in pts))
    left, top = min(xs), min(ys)
    w, h = max(xs)-left, max(ys)-top
    shapes = [color+" "+" ".join(f"{round(100*(x-left)/w)},{round(100*(y-top)/h)}" for x,y in pts)
              for color,pts in polygons]
    label = view["label"] + (f" 水平{yaw}° 俯仰{pitch}°" if mesh else "") + (f" 旋转{roll}°" if roll else "")
    return dict(aspect=w/h, snapshot=check_snapshot(dict(label=label, shapes=shapes, anchor=view["anchor"])))


def render(root, product, view="basic", yaw=0, pitch=0, roll=0):
    views = catalog(root, product)
    selected = next((v for v in views if v["id"] == view), None)
    if not selected:
        raise ValueError("产品视角不存在")
    return dict(views=[{k:v[k] for k in ("id","label","level")} for v in views],
                **project(selected, yaw, pitch, roll))


if __name__ == "__main__":
    import sys
    print(json.dumps(render(Path(__file__).resolve().parents[2], sys.argv[1])["views"], ensure_ascii=False))
