import json
import tempfile
from pathlib import Path
from unittest import TestCase

import product_models as models


class ProductModels(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.product = '测试项链'
        self.folder = self.root / '产品素材' / self.product / '来源素材/产品模型'
        self.folder.mkdir(parents=True)

    def test_views(self):
        view = dict(id='fine', label='平铺', anchor='平放', aspect=2, shapes=['#abcdef 0,0 100,0 100,100'])
        (self.folder / 'views.json').write_text(json.dumps([view]))
        self.assertAlmostEqual(models.render(self.root, self.product, 'fine', roll=90)['aspect'], .5)
        for product in ('../', '', 'missing'):
            with self.assertRaises(ValueError):
                models.render(self.root, product)
        with self.assertRaises(ValueError):
            models.render(self.root, self.product, 'missing')

    def test_projection(self):
        def panel(color, x, y, z, size):
            return [color, [[x,y,z], [x+size,y,z], [x+size,y,z+size], [x,y,z+size]]]
        view = dict(label='灯', anchor='平放', faces=[
            panel('#ffffff', .1, -.02, .1, .2), panel('#888888', 0, 0, 0, 1)])
        model = models.project(view, 25, 15)
        wall, window = model["snapshot"]["shapes"]
        self.assertGreater(int(window[1:3], 16), int(wall[1:3], 16))

    def test_builtins_and_model_request(self):
        from product_library import library_request
        for name in ["项链", "吊坠", "杯", "头套", "狗背心", "内衣", "背包", "被子", "小房子", "发髻", "其他"]:
            (self.root / "产品素材" / name).mkdir()
            for view in models.catalog(self.root, name):
                result = library_request(self.root, "model", dict(product=name, view=view["id"]))
                self.assertTrue(result["snapshot"]["shapes"])
        for params in [dict(product="../"), dict(product=self.product, yaw="181"), dict(product=self.product, pitch="NaN")]:
            self.assertEqual(library_request(self.root, "model", params)["status"], 400)

    def test_digital_and_legacy(self):
        from product_library import INDEX, library_request
        folder = self.root / "产品素材" / "软件"
        index = folder / INDEX
        index.parent.mkdir(parents=True)
        index.write_text(json.dumps(dict(
            product_type="software", brand_profile=dict(display_name_en="Example", brand_colors=["#334455"]),
            asset_groups=["screens"], screens=[dict(id="S01", path="AI参考图/S01.png", asset_kind="ui_screenshot",
                                                    feature="搜索", render_policy="composite_only", platform="Web")],
        )), encoding="utf-8")
        doc = folder / "来源素材/资料/产品文档.md"
        doc.parent.mkdir(parents=True)
        doc.write_text("## 说明\n<script>alert(1)</script>", encoding="utf-8")
        (folder / "产品素材清单.md").write_text("## 从哪开始\n[说明](来源素材/资料/产品文档.md)", encoding="utf-8")
        items = {p["id"]: p for p in library_request(self.root, "list", {})["products"]}
        self.assertEqual(items[self.product]["product_type"], "physical")
        item = items["软件"]
        self.assertEqual(item["product_type"], "digital")
        self.assertEqual(item["brand_profile"]["display_name_en"], "Example")
        self.assertEqual(item["assets"][0]["render_policy"], "composite_only")
        self.assertIn("说明", item["description"])
        self.assertNotIn("<script>", item["description"])
