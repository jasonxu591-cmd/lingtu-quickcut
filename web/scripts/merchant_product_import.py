"""Save a shared merchant product in the local product library."""

from getpass import getpass
import hashlib
import io
import json
import os
import re
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from PIL import Image

from check_library import check
from product_library import INDEX, MERCHANT_DOCUMENT, product_folder, read_index, rows, text


PREVIEW = "AI参考图/选图预览.jpg"
IMAGE_EXTENSIONS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}
PREVIEW_SCRIPT = Path(__file__).with_name("build_preview.py")


MAX_PIXELS = 32_000_000
MAX_REFERENCE_BYTES = 10 * 1024 * 1024
ENDPOINT = "https://create.ailingtu.cn/api/recommended-covers/receive"


class ImportFailure(Exception):
    pass


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def creative_request(action, token, **payload):
    token = token.strip().upper()
    if not re.fullmatch(r"[2-9A-HJ-NP-Z]{8}", token):
        raise ImportFailure("请输入 8 位商家分享码")
    request = Request(ENDPOINT, data=json.dumps({"action": action, "token": token, **payload}).encode(),
                      headers={"Content-Type": "application/json"}, method="POST")
    try:
        with build_opener(NoRedirects()).open(request, timeout=45) as remote:
            if action == "reference":
                content = remote.read(MAX_REFERENCE_BYTES + 1)
                if remote.headers.get_content_type() not in {"image/jpeg", "image/png", "image/webp"} or len(content) > MAX_REFERENCE_BYTES:
                    raise ImportFailure("商家参考图格式不支持或超过 10 MiB")
                return content
            result = json.loads(remote.read(1024 * 1024 + 1))
            if not isinstance(result, dict):
                raise ImportFailure("无法读取商家产品信息")
            return result
    except HTTPError as error:
        error.close()
        if error.code in {400, 403, 404, 409}:
            raise ImportFailure("无法读取商家分享，请检查分享码是否有效") from None
        raise ImportFailure("灵途创作暂时无法处理请求，请稍后重试") from None
    except (OSError, ValueError):
        raise ImportFailure("暂时无法读取灵途创作的产品资料，请稍后重试") from None


def folder_name(product):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', " ", product).strip(" .")
    name = " ".join(name.split()).encode("utf-8")[:200].decode("utf-8", errors="ignore").rstrip(" .")
    if re.fullmatch(r"(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", name):
        name = "商家产品 " + name
    return name or "商家产品"


def existing_import(library, fingerprint):
    for entry in library.iterdir():
        if entry.name.startswith(".") or entry.is_symlink() or not entry.is_dir():
            continue
        try:
            if read_index(entry).get("merchant_import") == fingerprint:
                return entry.name
        except (OSError, RuntimeError, ValueError):
            continue
    return None


def save_images(stage, token, images):
    assets = []
    seen = set()
    for shared in images:
        image_id = text(shared.get("id"))
        if not image_id:
            raise ImportFailure("商家参考图信息不完整，请重新读取")
        content = creative_request("reference", token, imageId=image_id)
        digest = hashlib.sha256(content).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
        try:
            with Image.open(io.BytesIO(content), formats=list(IMAGE_EXTENSIONS)) as image:
                if image.width * image.height > MAX_PIXELS:
                    raise ValueError("image too large")
                extension = IMAGE_EXTENSIONS[image.format]
                dimensions = list(image.size)
                image.load()
        except (OSError, ValueError, Image.DecompressionBombError):
            raise ImportFailure("有一张商家参考图无法读取，产品尚未保存") from None
        identifier = f"SH{len(assets) + 1:02d}"
        relative = f"AI参考图/商家参考图/{identifier}{extension}"
        path = stage / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        assets.append({
            "id": identifier, "title": text(shared.get("title")) or f"商家参考图 {len(assets) + 1}",
            "path": relative, "sources": [], "color": None, "view": "商家分享",
            "uses": ["资料核对"], "use_mode": "资料核对", "dimensions": dimensions, "sha256": digest,
        })
    return assets


def write_library(stage, product, fingerprint, document, assets):
    groups = ["product_references"] if assets else []
    index = {
        "schema_version": 1, "product": product, "relative_to_index": "..",
        "asset_groups": groups, "preview_groups": groups, "preview": PREVIEW if assets else "",
        "confirmed": {}, "pending": {}, "page_lookup": [], "merchant_import": fingerprint,
    }
    if assets:
        index["product_references"] = assets
    path = stage / INDEX
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    source = stage / MERCHANT_DOCUMENT
    source.parent.mkdir(parents=True, exist_ok=True)
    if document.strip():
        source.write_bytes(document.encode("utf-8"))
    links = [f"[素材索引]({INDEX})"]
    if assets:
        links.append(f"[选图预览]({PREVIEW})")
    if document.strip():
        links.append(f"[商家产品文档]({MERCHANT_DOCUMENT})")
    (stage / "产品素材清单.md").write_text(
        f"# {product}｜产品素材清单\n\n## 从哪开始\n\n{' · '.join(links)}\n\n"
        "## 确认与待确认\n\n## 按页面选图\n\n"
        "| 页面用途 | 款式或色款 | 首选 | 备选 | 用法 |\n| --- | --- | --- | --- | --- |\n\n"
        "## 素材分类与来源\n\n灵途创作商家分享。参考图供资料核对。\n\n## 后续可补拍\n\n暂无\n",
        encoding="utf-8",
    )
    if assets:
        subprocess.run([sys.executable, str(PREVIEW_SCRIPT), str(stage)],
                       check=True, capture_output=True, timeout=45)


def existing_result(library, saved):
    check(library / saved, INDEX)
    return {"product": saved, "existing": True}


def save_merchant_product(root, token):
    target = creative_request("verify", token)
    organization_name = text(target.get("organizationName"))
    product_name = text(target.get("productName"))
    if not product_name:
        raise ImportFailure("分享码未返回产品档案")
    expires_at = target.get("expiresAt")
    if target.get("used") or (expires_at and
            datetime.fromisoformat(expires_at.replace("Z", "+00:00")) <= datetime.now(timezone.utc)):
        raise ImportFailure("分享码已失效，请重新读取")
    document = target.get("document")
    document = document if isinstance(document, str) else ""
    raw_images = target.get("images")
    images = rows(raw_images)
    if raw_images is not None and (not isinstance(raw_images, list) or len(images) != len(raw_images)):
        raise ImportFailure("商家参考图信息不完整，请重新读取")
    if not document.strip() and not images:
        raise ImportFailure("这个产品没有可保存的文档或参考图")
    fingerprint = hashlib.sha256(json.dumps(
        [organization_name, product_name, document, images], sort_keys=True, ensure_ascii=False,
    ).encode("utf-8")).hexdigest()

    (root / "产品素材").mkdir(exist_ok=True)
    library = product_folder(root)
    if library is None:
        raise OSError("local product library unavailable")
    if saved := existing_import(library, fingerprint):
        return existing_result(library, saved)

    state = root / ".workflow"
    state.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix=".merchant-import-", dir=library) as temporary:
        stage = Path(temporary) / "product"
        stage.mkdir()
        assets = save_images(stage, token, images)
        # Separate AI sessions can download concurrently. Serialize publication and name selection.
        with closing(sqlite3.connect(state / "merchant-import.sqlite3", timeout=60)) as lock:
            lock.execute("BEGIN IMMEDIATE")
            if saved := existing_import(library, fingerprint):
                return existing_result(library, saved)
            base_name = folder_name(product_name)
            name, number = base_name, 2
            while os.path.lexists(library / name):
                name = f"{base_name} ({number})"
                number += 1
            if stage.name != name:
                stage = stage.rename(stage.with_name(name))
            write_library(stage, name, fingerprint, document, assets)
            check(stage, INDEX)
            stage.rename(library / name)
            return {"product": name, "existing": False}


def main():
    root = Path(__file__).resolve().parents[2]
    token = getpass("商家分享码：") if sys.stdin.isatty() else sys.stdin.readline().strip()
    try:
        result = save_merchant_product(root, token)
    except ImportFailure as error:
        sys.exit(str(error))
    except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error, subprocess.SubprocessError):
        sys.exit("暂时无法保存完整产品资料，请重试")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
