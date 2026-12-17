# 灵途快剪 · Lingtu QuickCut

**版本 V0.4** · [下载 V0.4 ZIP](https://github.com/jasonxu591-cmd/lingtu-quickcut/releases/download/V0.4/lingtu-quickcut-V0.4.zip) · [GitHub Releases](https://github.com/jasonxu591-cmd/lingtu-quickcut/releases) · [使用指南（飞书）](https://ecn3g2p9cy8r.feishu.cn/wiki/SBCcwYyKIiWmdkko1sYcYVbenrc)

把原片交给 Codex，批量剪口播、录屏或短视频。也可以给一条参考片，让 Codex 用你的素材还原它的开场、镜头节奏和字幕风格。剪好后在任务面板逐条打开工程，确认当前版本后再导出。

![V0.1 任务面板示意图](docs/images/dashboard-preview.png)

## 快速开始

1. **准备运行环境。** 安装 Node.js 22.13 或更新版本、npm 和 FFmpeg（含 FFprobe）。macOS 可以用 `brew install ffmpeg`。首次启动 Studio 需要联网下载 Chromium。 [FFmpeg 下载](https://ffmpeg.org/download.html)
2. **打开项目并安装依赖。** 解压 `lingtu-quickcut-V0.4.zip` 后，用 Codex 打开 `lingtu-quickcut-V0.4` 文件夹，在该目录运行下方命令。也可以克隆本仓库，在项目根目录运行同一条命令。

   ```sh
   npm --prefix web ci
   ```

   macOS 上如果 `unzip` 提示中文文件名乱码或 `Illegal byte sequence`，可在 ZIP 所在目录运行 `ditto -x -k lingtu-quickcut-V0.4.zip .`。

3. **把素材发给 Codex。** 可以直接说「参考这条样片的开场和镜头节奏，用我上传的素材剪一条，先给我预览工程。」批量剪辑时，一起说明每组素材对应哪条视频。
4. **打开任务面板。** 在项目根目录运行下方命令，再打开浏览器。 [本地任务面板](http://127.0.0.1:4318)

   ```sh
   npm --prefix web run dashboard
   ```

5. **预览并导出。** 在「剪辑任务」打开工程，在 Studio 检查剪点、字幕和声音。确认当前版本并准备好「发布方案」后，在任务面板点「导出」。面板显示进度，校验成片后归档 MP4 和 SRT，可在「成品库」播放和切换。

## V0.4 更新

- 同事想复用你调好的带货视频样式时，在「剪辑模板」将鼠标移到卡片右上角，点击「导出模板包」。把 `.quickcut` 文件发给对方，对方点击「导入模板包」即可安装。文件传递不需要登录。
- 点击卡片即可展开预览。版本号和更新时间显示在卡片底部。支持查看云端更新提示、确认更新和备份旧版，检测到本地修改会停止覆盖。云端推送、链接安装和版本检查需要灵途创作模板服务开放。
- 升级到 OpenFilm 0.5.7。升级时先退出旧面板，将新版解压到新目录并安装依赖。备份并迁移自己的模板子目录和交付资料，保留新版共用脚本。不要覆盖旧项目。

## 素材和成片在哪里

每条视频在 `交付目录/` 下有一个 `YYYYMMDD_主题` 文件夹。

| 文件夹 | 内容 |
| --- | --- |
| `01-原素材/` | 归档的原片及其他素材 |
| `02-剪辑工程/latest/` | 当前可预览、可修改的剪辑工程 |
| `03-交付/latest/` | 成片、选定封面、适用的字幕文件和发布方案 |

## 本地演示与模板

- macOS 安装完依赖后，用 `npm --prefix web run demo` 试剪一条合成素材。首次生成的成片在 `web/output/demo/demo.mp4`。 [演示环境与工程预览](docs/advanced.md#运行本地演示)
- 公开版的模板库初始为空。可以安装自己有权使用的模板，再从「剪辑模板」浏览。 [安装和使用自己的模板](docs/advanced.md#安装和使用自己的模板)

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
- 生成短视频和图文所需的图片与视频素材。 [灵途创作](https://create.ailingtu.cn/)
- 查看第三方 GPT 订阅服务。 [PassGo](https://passgo.me/)
