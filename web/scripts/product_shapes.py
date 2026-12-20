"""Generic local product silhouettes."""
import math

WOOD = "#c58a55"
OAK = "#805339"
SILVER = "#d6dee7"


class Art(list):
    def poly(self, fill, *coords):
        points = zip(coords[::2], coords[1::2])
        self.append(
            fill
            + " "
            + " ".join(f"{max(0, min(100, round(x)))},{max(0, min(100, round(y)))}" for x, y in points)
        )

    def box(self, fill, x, y, w, h, r=0):
        r = min(r, w / 2, h / 2)
        if not r:
            self.poly(fill, x, y, x + w, y, x + w, y + h, x, y + h)
            return
        pts = []
        for i, (u, v) in enumerate(
            [(x + w - r, y + r), (x + w - r, y + h - r), (x + r, y + h - r), (x + r, y + r)]
        ):
            for j in range(5):
                a = (i - 1 + j / 4) * math.pi / 2
                pts.extend([u + r * math.cos(a), v + r * math.sin(a)])
        self.poly(fill, *pts)

    def oval(self, fill, x, y, rx, ry=None):
        pts = []
        for i in range(28):
            a = math.tau * i / 28
            pts.extend([x + rx * math.cos(a), y + (ry or rx) * math.sin(a)])
        self.poly(fill, *pts)

    def bar(self, fill, x, y, u, v, w):
        scale = w / (2 * max(1, math.hypot(u - x, v - y)))
        a, b = (v - y) * scale, (x - u) * scale
        self.poly(fill, x + a, y + b, u + a, v + b, u - a, v - b, x - a, y - b)


QUILTS = {
    "spread": ("展开", 1.35),
    "heap": ("堆在床尾", 3.1),
    "fold": ("折叠", 1.55),
    "lift": ("局部掀起", 1.2),
    "pull": ("手持拉起", 1.3),
    "cover": ("覆盖身体", 1.22),
    "hang": ("自然垂落", 0.9),
}


def soften(shapes):
    # Corner cutting on cloth edges. Small stitches retain their contour.
    result = Art()
    for shape in shapes:
        color, *points = shape.split()
        pts = [tuple(map(int, p.split(","))) for p in points]
        if 4 <= len(pts) <= 16:
            for _ in range(2):
                pts = [
                    ((1 - r) * x + r * u, (1 - r) * y + r * v)
                    for (x, y), (u, v) in zip(pts, pts[1:] + pts[:1])
                    for r in (0.19, 0.81)
                ]
        result.poly(color, *(n for pt in pts for n in pt))
    return result


def quilt(key):
    d = Art()
    shade, light = "#aabacb", "#edf2f8"
    if key == "heap":
        d.poly(shade, 1, 62, 14, 38, 43, 24, 69, 35, 91, 23, 99, 81, 75, 98, 42, 88, 8, 96)
        d.poly(
            SILVER,
            1,
            60,
            6,
            28,
            17,
            14,
            32,
            29,
            50,
            3,
            69,
            14,
            78,
            9,
            91,
            23,
            99,
            66,
            82,
            56,
            61,
            72,
            37,
            56,
            19,
            81,
        )
        d.poly(light, 6, 28, 18, 14, 32, 29, 43, 13, 27, 54, 16, 31)
        d.poly(light, 47, 10, 68, 14, 81, 42, 62, 22, 56, 48)
    elif key == "fold":
        for y in (65, 42, 19):
            d.box(SILVER, 2, y, 96, 33, 10)
            d.box(light, 9, y + 9, 84, 12, 4)
        d.poly(light, 3, 24, 25, 2, 97, 2, 92, 24)
    elif key == "hang":
        d.poly(shade, 3, 8, 79, 1, 99, 29, 88, 81, 22, 98)
        d.poly(SILVER, 3, 8, 79, 1, 70, 91, 54, 98, 31, 89, 12, 98)
        d.poly(light, 18, 10, 28, 9, 31, 89, 18, 95)
        d.poly(light, 55, 6, 68, 4, 55, 95, 47, 92)
    else:
        if key == "cover":
            d.poly(SILVER, 1, 94, 5, 35, 25, 27, 37, 6, 57, 2, 72, 19, 92, 29, 99, 99, 52, 93)
            d.poly(light, 5, 35, 25, 27, 37, 6, 58, 3, 69, 17, 47, 11, 30, 41, 5, 49)
        elif key == "pull":
            d.poly(SILVER, 3, 30, 19, 20, 38, 22, 62, 9, 97, 1, 100, 96, 71, 92, 49, 99, 1, 96)
            d.poly(light, 3, 30, 19, 20, 38, 22, 62, 9, 97, 1, 98, 14, 62, 18, 36, 31, 18, 26)
            d.poly(shade, 6, 32, 54, 50, 20, 41)
            d.poly(light, 5, 32, 34, 89, 15, 68)
        else:
            d.poly(SILVER, 1, 3, 96, 1, 99, 94, 76, 99, 24, 94, 1, 99)
            d.poly(light, 1, 3, 96, 1, 98, 18, 58, 23, 2, 19)
        for x, y in [(24, 48), (54, 40), (82, 48), (33, 78), (68, 72)]:
            d.oval("#b5c4d4", x, y, 2, 2)
        if key == "lift":
            d.poly(shade, 1, 99, 10, 44, 55, 23, 49, 81)
            d.poly(light, 1, 99, 10, 44, 55, 23, 42, 40, 34, 72)
    return soften(d)


def additional_views(kind, base):
    """Generic silhouettes only. Custom views from the product folder win by ID."""
    if kind == "quilt":
        for key, (name, ratio) in QUILTS.items():
            if key != "spread":
                yield key, name, ratio, "手持" if key in ("pull", "lift") else "平放", quilt(key)
    if kind == "cross":
        yield (
            "flat",
            "平铺",
            1.05,
            "平放",
            [
                "#e1b451 50,2 92,28 52,60 48,60 8,28 50,2 50,6 14,28 50,57 86,28 50,6",
                "#f2c568 46,58 54,58 54,69 68,69 68,76 54,76 54,98 46,98 46,76 32,76 32,69 46,69",
            ],
        )
        d = Art()
        d.box("#335367", 1, 1, 98, 98, 8)
        d.box("#f5ebdf", 7, 7, 86, 86, 4)
        d.poly("#e1b451", 18, 12, 50, 51, 82, 12, 86, 12, 51, 55, 49, 55, 14, 12)
        d.poly(
            "#e8b04c",
            46,
            52,
            54,
            52,
            54,
            61,
            66,
            61,
            66,
            69,
            54,
            69,
            54,
            85,
            46,
            85,
            46,
            69,
            34,
            69,
            34,
            61,
            46,
            61,
        )
        yield "gift", "礼盒展示", 0.95, "平放", d
        yield "worn", "佩戴", 0.87, "颈部", base
        yield "held", "手持悬垂", 0.48, "手持", base
    if kind == "bag":
        d = Art()
        d.box(OAK, 35, 1, 30, 33, 6)
        d.box("#e5b573", 5, 17, 90, 81, 11)
        d.oval(OAK, 50, 25, 44, 18)
        d.oval("#573c2a", 50, 25, 38, 12)
        d.box(WOOD, 21, 52, 58, 35, 7)
        yield "opened", "敞开", 1, "平放", d
        d = Art()
        d.poly(WOOD, 14, 7, 49, 1, 83, 18, 97, 89, 69, 100, 5, 90)
        d.poly("#edbd82", 14, 7, 46, 21, 69, 100, 5, 90)
        d.box(OAK, 18, 45, 34, 32, 5)
        yield "side", "侧面", 0.58, "平放", d
        d = Art()
        d.box(OAK, 34, 2, 32, 26, 6)
        d.box("#ad7950", 11, 13, 78, 85, 18)
        d.box("#e7b365", 19, 52, 62, 38, 6)
        d.bar(OAK, 22, 64, 78, 64, 3)
        yield "carried", "背负", 0.81, "上身", d
