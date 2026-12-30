# 灵途快剪 · Lingtu QuickCut

**版本 V0.9** · [下载 V0.9 ZIP](https://github.com/jasonxu591-cmd/lingtu-quickcut/releases/download/V0.9/lingtu-quickcut-V0.9.zip) · [GitHub Releases](https://github.com/jasonxu591-cmd/lingtu-quickcut/releases) · [AI 批量剪辑工作流教程](https://link2.cn/t/video-editing-workflow)

把原片交给 Codex，批量剪口播、录屏或短视频。也可以给一条参考片，让 Codex 用你的素材还原它的开场、镜头节奏和字幕风格。剪好后在任务面板逐条打开工程，确认当前版本后再导出。

![V0.1 任务面板示意图](docs/images/dashboard-preview.png)

## 快速开始

1. **准备运行环境。** 安装 Node.js 22.13 或更新版本、npm 和 FFmpeg（含 FFprobe）。macOS 可以用 `brew install ffmpeg`。首次启动 Studio 需要联网下载 Chromium。 [FFmpeg 下载](https://ffmpeg.org/download.html)
2. **打开项目并安装依赖。** 解压 `lingtu-quickcut-V0.9.zip` 后，用 Codex 打开 `lingtu-quickcut-V0.9` 文件夹，在该目录运行下方命令。也可以克隆本仓库，在项目根目录运行同一条命令。

   ```sh
   npm --prefix web ci
   ```

   macOS 上如果 `unzip` 提示中文文件名乱码或 `Illegal byte sequence`，可在 ZIP 所在目录运行 `ditto -x -k lingtu-quickcut-V0.9.zip .`。

3. **把素材发给 Codex。** 可以直接说「参考这条样片的开场和镜头节奏，用我上传的素材剪一条，先给我预览工程。」批量剪辑时，一起说明每组素材对应哪条视频。
4. **打开任务面板。** 在项目根目录运行下方命令，再打开浏览器。 [本地任务面板](http://127.0.0.1:4318)

   ```sh
   npm --prefix web run dashboard
   ```

5. **预览并导出。** 在「剪辑任务」打开工程，在 Studio 检查剪点、字幕和声音。确认当前版本并准备好「发布方案」后，在任务面板点「导出」。面板显示进度，校验成片后归档 MP4 和 SRT，可在「成品库」播放和切换。

## V0.9 更新

- 新增视频任务广场，可按账号查看任务、整理制作素材，并在交付前核对成片、封面和文案。
- 生成设置支持图片模型和视频智能路由。新任务可按费用、均衡或效果选择档位，生成前可预估算力。
- 导出时自动检查 JPG、PNG 封面。尺寸偏小的 3:4 和 4:3 封面会在本地等比放大到 1080 × 1440 或 1440 × 1080，已达标的原图保持不变。
- 加强工程内本地素材引用检查，方便在导出前发现缺失文件。

## 升级已有工作流

1. 等当前任务结束，退出 Studio 和工作台，完整备份旧目录，包括隐藏的 `.workflow` 和自己的模板、素材、工程。保留备份。
2. 先在原路径更新程序。使用 Git 的用户检查本地修改后更新到 V0.9。使用 ZIP 的用户将新版解压到临时目录，只合并程序文件，保留原有数据、配置和自建模板，遇到自定义改动先核对差异。
3. 在原目录运行 `npm --prefix web ci` 和 `npm --prefix web run dashboard`，打开剪辑任务和成品库，核对状态及备注。需要换盘时，关闭服务后再复制完整目录，包含隐藏文件。只复制 MP4 不会带走备注。

## V0.5 功能回顾

- 产品库可按品牌或产品名查找参考图、查看来源和使用限制，也能旋转查看产品轮廓。初次使用请先安装下方的可选依赖。
- 在工作台右上角「生成设置」中选择新任务使用的 720P 视频模型和算力档位。菜单显示模型名称和标准算力，点击说明查看支持的输入、画幅和时长。需要已授权的灵途 CLI。切换后已有任务保留原选择，纯剪辑无需配置。
- 批量勾选成片后可复制清单，交给 Codex 匹配封面和发布文案。默认只在本地预览，确认目标并明确要求提交后才上传。
- 升级到 OpenFilm 0.5.8。新增时间线检查、成片逐帧检查和响度测量，便于按时间点复核异常画面。可运行 `npm --prefix web run review -- 工程目录` 检查工程。

## 产品库

在[产品库](http://127.0.0.1:4318/products)按产品目录名或中英文品牌名搜索。实体和虚拟产品同时存在时可按类型筛选。实体产品可旋转、缩放和全屏查看[产品模型](docs/产品模型.md)，虚拟产品优先展示界面截图。模型管理可复制建模指令，预览不会发起生成。

在产品说明下方查看参考图，点开后可查看用途、使用限制和来源原图。用左右方向键切换参考图。产品资料保存在项目根目录的 `产品素材/<产品名>/`，每个产品使用 `AI参考图/素材索引.json` 和 `产品素材清单.md`。产品库在切回工作台时和页面可见期间定期检查本地资料变化。macOS 上确认移除参考图后，快剪会将图片移到废纸篓，并更新索引、清单和选图预览。

在快剪项目里告诉 Codex「用商家分享码把产品加入产品库」，或附上实拍素材说「整理这款产品，补到已有图库」。[产品入库技能](.agents/skills/quickcut-product-intake/SKILL.md)会按本地目录和索引判断首次建库或补图。商家分享图初始用途为资料核对，选作镜头参考前再核对内容。

首次在新环境使用产品库时，在项目根目录用 Python 3.9 或更新版本安装依赖。

```sh
python3 -m venv .workflow/product-env
.workflow/product-env/bin/python -m pip install -r web/scripts/product-requirements.txt
```

Windows 上创建环境时使用 `py -3`，安装依赖时使用 `.workflow/product-env/Scripts/python.exe`。

## 素材和成片在哪里

每条视频在 `交付目录/` 下有一个 `YYYYMMDD_主题` 文件夹。

| 文件夹 | 内容 |
| --- | --- |
| `01-原素材/` | 归档的原片及其他素材 |
| `02-剪辑工程/latest/` | 当前可预览、可修改的剪辑工程 |
| `03-交付/latest/` | 成片、选定封面、适用的字幕文件和发布方案 |

## 本地演示与模板

- macOS 安装完依赖后，用 `npm --prefix web run demo` 试剪一条合成素材。首次生成的成片在 `web/output/demo/demo.mp4`。 [演示环境与工程预览](docs/advanced.md#运行本地演示)
- 公开版的模板库初始为空。可以安装自己有权使用的模板，再到「资产库」的「视频模板」分类浏览。 [安装和使用自己的模板](docs/advanced.md#安装和使用自己的模板)

## 更多文档

- 查看任务状态、命令行导出、录屏剪辑和灵途 CLI。 [进阶指南](docs/advanced.md)
- 查看素材处理、剪辑确认和交付归档约定。 [项目工作流](AGENTS.md)

## 发布授权

本项目维护方授权本仓库作为「灵途快剪 · Lingtu QuickCut」的公开发布渠道。授权范围为维护方审核并批准公开的内容。仓库中按开源许可证发布的内容适用下方许可证。

## 开源许可证

本项目自行开发的源代码采用 [GNU Affero General Public License v3.0（AGPL-3.0-only）](LICENSE)，可在本地运行、修改和分发，包括用于商业用途。

分发时须保留版权和许可声明，并按许可证提供对应源代码。分发改版时，还须显著标明修改及日期，并以同一许可证分发。通过网络提供改版时，须向与该改版交互的用户显著提供免费获取对应源代码的方式。

OpenFilm 由 npm 安装，采用 MIT 许可证。感谢 OpenFilm 贡献者。[OpenFilm 源码与许可证](https://github.com/openfilm/openfilm)

Google Noto Emoji 素材沿用上游许可。[Google Noto Emoji 许可证](web/assets/emoji/noto-emoji/LICENSE)

### 灵途品牌

源代码许可不包含对「灵途」名称、Logo 等品牌标识的商标授权。第三方组件和素材沿用各自的许可证，用户提供的素材和成片按各自的权利与授权使用。

## 联系我们

使用中遇到问题，欢迎扫码或搜索微信号 `yh8000m` 联系灵途 AI 团队。 [官方联系方式](https://ailingtu.com/contact)

<img src="docs/images/wechat-qr.png" width="220" alt="联系灵途 AI 团队的微信二维码">

## 灵途产品与相关链接

- 查找素材提取、视频拆解和其他跨境电商工具。 [灵途 AI 导航（LINK2.cn）](https://link2.cn/)
- 管理多个 TikTok 带货账号和批量发布任务。 [灵途 AI](https://ailingtu.com/)
- 生成短视频和图文所需的图片与视频素材。 [灵途代做](https://create.ailingtu.cn/)
- 查看第三方 GPT 订阅服务。 [PassGo](https://passgo.me/)
