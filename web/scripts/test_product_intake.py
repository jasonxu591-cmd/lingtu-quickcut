"""Offline regression tests. No production credentials or product directories required."""

import io
import json
import shutil
import subprocess
import sys
import unittest
from email.message import Message
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image

import merchant_product_import as merchant
from check_library import check, sha256
from product_library import INDEX, MERCHANT_DOCUMENT, read_index, read_products


def run(script, *args):
    return subprocess.run([sys.executable, "-B", str(Path(__file__).with_name(script)), *args],
                          check=True, capture_output=True, text=True).stdout


class ProductIntake(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.product = self.root / "产品素材" / "测试 商品"

    def test_build_supplement_and_revision(self):
        folder = self.product
        run("init_product_library.py", folder)
        source = folder / "来源素材/实拍"
        source.mkdir()
        original = source / "正面.png"
        Image.new("RGB", (300, 240), "blue").save(original)
        (source / "实况.HEIC").write_bytes(b"still")
        (source / "实况.MOV").write_bytes(b"motion")
        batch = self.root / "补图"
        batch.mkdir()
        shutil.copy(original, batch / "重命名.png")
        shutil.copy(original, batch / "重复.png")
        totals = json.loads(run("inventory.py", folder, "来源素材"))["totals"]
        self.assertEqual(totals["heic_mov_pairs"], 1)
        ref = folder / "AI参考图/单图/B01-正面.jpg"
        run("prepare_reference.py", original, ref, "--crop", "20", "20", "220", "220")
        data = read_index(folder)
        item = dict(id="B01", path=ref.relative_to(folder).as_posix(), dimensions=[200, 200],
                    sha256=sha256(ref), source_sha256=sha256(original), color="蓝", view="正面",
                    use_mode="生图主参考", uses=["开箱"], sources=["来源素材/实拍/正面.png"])
        data.update(asset_groups=["product_references"], preview_groups=["product_references"],
                    product_references=[item], page_lookup=[dict(page="开箱", color="蓝", primary=["B01"], optional=[])])
        index = folder / INDEX
        index.write_text(json.dumps(data))
        run("build_preview.py", folder)
        run("init_product_library.py", folder)
        self.assertEqual(check(folder, INDEX), (1, 1))
        report = json.loads(run("inventory.py", batch, ".", "--compare", folder))
        self.assertEqual(report["totals"]["duplicate_files"], 1)
        self.assertEqual(report["captures"][0]["files"][0]["library_matches"][0]["id"], "B01")
        old = sha256(ref)
        item["local_revision"] = {"replaced_sha256": [old]}
        index.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "已停用"):
            check(folder, INDEX)
        run("prepare_reference.py", original, ref, "--replace", "--crop", "0", "0", "150", "150")
        item.update(sha256=sha256(ref), dimensions=[150, 150])
        index.write_text(json.dumps(data))
        run("build_preview.py", folder)
        self.assertEqual(check(folder, INDEX), (1, 1))

    def test_compress_only_independent_copies(self):
        folder = self.root / "来源素材"
        folder.mkdir()
        photo = folder / "独立.webp"
        Image.effect_noise((2150, 1400), 90).convert("RGB").save(photo, lossless=True)
        self.assertGreater(photo.stat().st_size, 2 * 1024**2)
        paired = folder / "实况.webp"
        shutil.copy(photo, paired)
        before = sha256(paired)
        (folder / "实况.MOV").write_bytes(b"motion")
        run("compress_product_intake.py", self.root, "来源素材/独立.webp", "来源素材/实况.webp")
        self.assertEqual(before, sha256(paired))
        with Image.open(photo) as result:
            self.assertEqual(result.width, 2048)

    @patch.object(merchant, "build_opener")
    def test_offline_share(self, opener):
        document = "# 产品资料\n\n完整文档\n"
        target = dict(productName=self.product.name, document=document, images=[{"id": "1"}, {"id": "2"}])
        buf = io.BytesIO()
        Image.new("RGB", (80, 50), "green").save(buf, "PNG")
        image = buf.getvalue()

        def respond(request, timeout):
            action = json.loads(request.data)["action"]
            self.assertIn(action, ("verify", "reference"))
            reply = io.BytesIO(image if action == "reference" else json.dumps(target).encode())
            reply.headers = Message()
            reply.headers["Content-Type"] = "image/png" if action == "reference" else "application/json"
            return reply

        opener.return_value.open.side_effect = respond

        def receive():
            return merchant.save_merchant_product(self.root, "TEST2345")

        self.assertFalse(receive()["existing"])
        self.assertTrue(receive()["existing"])
        self.assertEqual((self.product / MERCHANT_DOCUMENT).read_text(), document)
        self.assertEqual(check(self.product, INDEX), (1, 0))
        self.assertEqual(read_products(self.root)[0]["assets"][0]["mode"], "资料核对")
        target["images"] = []
        self.assertEqual(receive()["product"], self.product.name + " (2)")
        target.update(document="", images=[{"id": "3"}])
        self.assertFalse(receive()["existing"])
        target["used"] = True
        with self.assertRaises(merchant.ImportFailure):
            receive()
        target.update(used=False, document="损坏的图片")
        image = b"broken"
        with self.assertRaises(merchant.ImportFailure):
            receive()
        self.assertEqual(len(list(self.product.parent.iterdir())), 3)


if __name__ == "__main__":
    unittest.main()
