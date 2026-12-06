# 获取 Google Noto 3D 表情素材

公开仓库包含表情别名和上游许可文件。512 × 512 的透明 PNG 由用户按需下载。素材目录是 `web/assets/emoji/noto-emoji/3D/png/512/`。

## 下载单枚表情

从 [固定版本的上游素材目录](https://github.com/googlefonts/noto-emoji/tree/99701e07d3d1fe1bdbcdb14964547f0fd592966f/3D/png/512) 下载所需的 PNG，保留文件名并放到上述素材目录。例如 😳 对应 [emoji_u1f633.png](https://github.com/googlefonts/noto-emoji/blob/99701e07d3d1fe1bdbcdb14964547f0fd592966f/3D/png/512/emoji_u1f633.png)。

## 下载整套素材

在项目根目录运行以下命令（适用于 macOS、Linux 或 Windows 的 Git Bash）。首次下载需要联网。整套包含 4,007 张 PNG，约 890 MB，下载和复制期间建议预留 3 GB 磁盘空间。

```sh
noto_dir="$(mktemp -d)"
noto_destination="web/assets/emoji/noto-emoji/3D/png/512"

git -C "$noto_dir" init -q &&
git -C "$noto_dir" remote add origin https://github.com/googlefonts/noto-emoji.git &&
git -C "$noto_dir" sparse-checkout set 3D/png/512 &&
git -C "$noto_dir" fetch --depth=1 --filter=blob:none origin 99701e07d3d1fe1bdbcdb14964547f0fd592966f &&
git -C "$noto_dir" checkout --detach FETCH_HEAD &&
mkdir -p "$noto_destination" &&
cp -R "$noto_dir/3D/png/512/." "$noto_destination/"
```

复制完成后，可删除 `$noto_dir` 临时目录。

## 验证和使用

先按项目 README 安装 npm 依赖，再运行以下命令查询图标：

```sh
npm --prefix web run emoji -- '😳'
```

在命令末尾加上剪辑工程路径，就会把 PNG 和上游许可复制到工程内。之后预览与导出可离线使用。

素材适用 [上游许可证](LICENSE)。`checksums.json` 记录早期素材库的来源和 SHA-256，其中包含 Google 静态素材库版本的文件；同名上游文件的二进制内容可能有差异。
