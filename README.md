# 灵途快剪 · Lingtu QuickCut

**当前版本 V0.2** · [下载 V0.2 ZIP](https://github.com/jasonxu591-cmd/lingtu-quickcut/releases/download/V0.2/lingtu-quickcut-V0.2.zip) · [快速开始](#快速开始) · [使用指南（飞书）](https://ecn3g2p9cy8r.feishu.cn/wiki/SBCcwYyKIiWmdkko1sYcYVbenrc) · [联系我们](#联系我们)

把参考视频和自己的素材交给 Codex，灵途快剪会在本地生成可编辑的 OpenFilm 工程。你可以在任务面板跟踪多条视频的进度，用 OpenFilm Studio 核对画面、剪点和字幕，确认后再导出。

![V0.1 任务面板示意图](docs/images/dashboard-preview.png)

## 可以用它做什么

- **参考视频剪辑**。拆解参考片的开场、镜头节奏和字幕，用自己的素材剪出新视频。
- **批量剪辑**。一次提交多条素材，按共用要求制作，在任务面板逐条预览和确认。
- **录屏口播剪辑**。保留原声，整理剪点和字幕，按需导出带字幕的 MP4。

## 快速开始

1. 准备 Node.js 22.13+、npm 和 FFmpeg（含 FFprobe）。macOS 可运行 `brew install ffmpeg`。用 `ffmpeg -version` 和 `ffprobe -version` 确认命令可用。生成浏览器预览代理需要支持 `-enc_time_base demux` 的 FFmpeg。 [FFmpeg 下载页](https://ffmpeg.org/download.html)
2. 下载页面顶部的 ZIP 并解压。macOS 上如果终端的 `unzip` 提示中文文件名乱码或 `Illegal byte sequence`，可以在 ZIP 所在目录运行：

   ```sh
   ditto -x -k lingtu-quickcut-V0.2.zip .
   ```

   用 Codex 打开解压后的 `lingtu-quickcut-V0.2` 文件夹，并在该目录运行：

   ```sh
   npm --prefix web ci
   ```

   也可以运行 `git clone https://github.com/jasonxu591-cmd/lingtu-quickcut.git` 获取最新版，在克隆后的项目根目录运行同一条安装命令。npm 会按锁文件安装 OpenFilm 0.5.3。首次运行 OpenFilm 需要联网下载 Chromium。
3. 把素材和剪辑要求交给 Codex。例如「参考这条视频的开场和镜头节奏，用我上传的素材剪一条，先给我预览工程。」
4. 运行 `npm --prefix web run dashboard` 并打开任务面板。工程生成后，点击任务卡片，在 Studio 确认画面和字幕，再导出。 [本地任务面板](http://127.0.0.1:4318)

想先试跑完整流程，可以使用项目自带的 [本地演示](#运行本地演示)。

## 灵途 CLI 和项目技能

项目随附 [公开媒体下载](.agents/skills/lingtu-link2-media-download/SKILL.md) 和 [灵途创作](.agents/skills/lingtu-content-create/SKILL.md) 两项 Codex 技能。第一次用公开作品链接下载素材或生成图片时，Codex 会检查灵途 CLI，并在需要时提示安装。只用本地素材剪辑可以跳过。安装后重新打开终端，运行 `lingtu --version` 检查。Windows 使用 `lingtu-cli.exe`。 [灵途 CLI 安装指南](https://login.lingtuzaowu.com/cli#install-guide)

需要同时升级 CLI 和同步本项目的技能时，在项目根目录运行：

```sh
lingtu update --skills-directory .agents/skills
```

技能更新会写入本地项目目录。维护者发布前可用 `git diff -- .agents/skills` 审查变更。

## 项目目录

| 目录 | 用途 |
| --- | --- |
| `web/` | 任务面板、剪辑脚本、运行依赖和共用素材 |
| `.agents/skills/` | 下载公开作品和灵途创作的 Codex 技能 |
| `交付目录/` | 每条视频的原素材、剪辑工程和成片 |

下文命令从项目根目录执行，命令参数中的相对路径也以项目根目录为准。

## 项目归档

每条视频归档到项目内的 `交付目录/YYYYMMDD_主题/`。素材放在 `01-原素材/`，当前工程放在 `02-剪辑工程/latest/`。确认后导出的成片、适用的字幕、选定封面及发布方案放在 `03-交付/latest/`。发布方案包含视频号、抖音、小红书和 B 站各自的标题、正文和标签。归档内容保存在本机，Git 只保留目录占位文件。 [项目工作流](AGENTS.md)

## 运行本地演示

在 macOS 上可用合成素材试跑完整流程。运行前用 `say -v '?'` 确认系统语音列表中有 Tingting（婷婷）。如果没有，先在系统设置的朗读语音中下载婷婷。

```sh
npm --prefix web run demo
```

演示使用 macOS `say` 的 Tingting 音色、本地合成的杯子占位视频和测试音轨，不调用付费服务。演示配音分句生成，根据每句真实时长确定剪点；这是句级对齐，不是逐字强制对齐。脚本会在 `web/demo/assets/` 生成素材，并写入 `web/demo/project.json`。

第一次运行输出 `web/output/demo/demo.mp4`，并自动执行完整解码检查。任务面板只扫描 `交付目录/`，默认演示输出在 `web/output/`，请用下方的 Studio 命令打开演示工程。再次运行使用带时间戳的新目录，避免覆盖编辑结果。也可用 `npm --prefix web run demo -- web/output/my-demo` 指定新目录。

```sh
# 打开 Studio，可修改镜头、字幕、构图和音量
npm --prefix web run preview -- --browser

# 打开指定剪辑工程
npm --prefix web run preview -- --browser web/output/demo

# OpenFilm 检查：接触表、画面确定性、页面/资源问题
npm --prefix web run check -- web/output/demo

# 必须带 --subtitles，字幕才会烧录到成片
npm --prefix web run render -- web/output/demo --subtitles

# 校验尺寸、音画时长，并完整解码扫描成片
npm --prefix web run verify -- web/output/demo
```

`npm --prefix web run preview -- 工程目录` 只打印 Studio 地址。加 `--browser` 会主动打开浏览器，或切回 Chrome 中已打开该工程的标签页。省略工程目录时使用最近可用的工程。

## 剪辑任务面板

在工作流目录运行 `npm --prefix web run dashboard`，再访问 [本机面板](http://127.0.0.1:4318)。「剪辑任务」可搜索项目并按状态或日期筛选，支持批量移除任务列表条目。打开工程时优先使用 `02-剪辑工程/latest`，兼容旧版工程和同一归档下的多条视频。面板会监听归档变化并自动刷新。

项目进入脚本化剪辑、检查、导出或成片校验时，面板自动显示正在执行的步骤。归档已有的视频和工程也会显示。素材分析、校对字幕或其他脚本外步骤用 `npm --prefix web run task` 登记，例如：

```sh
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" editing "正在校正字幕"
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" paused "等待补充素材"
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" ready "当前工程已更新，等待确认"
```

脚本异常退出会标记为「意外中断」。手动登记的「剪辑中」超过 30 分钟未更新时也会标记，并显示原因。成片归档后，任务会显示「已导出」。

「成品库」可按日期筛选和在线播放成片，同一项目有多条成片时可在播放器里切换。macOS 支持打开归档目录，以及在确认后将选定的成片移到废纸篓。

任务状态存储在项目根目录的 `.workflow/projects.sqlite`。升级后会自动读取旧版任务状态文件，备份时请一并保留数据库。

「剪辑模板」可浏览本地模板。公开版的模板库初始为空。将自己有权使用的模板放在项目根目录的 `templates/<模板名>/`，每个模板需有 `template.json`，至少填写 `id`、`name`、`description` 和相对于模板目录的 `entry`。可选的 `preview.html` 和 `preview.jpg` 用于面板预览。运行 `npm --prefix web run template -- --list` 查看模板，或运行 `npm --prefix web run template -- 模板名 源工程目录 新输出目录` 应用模板。

## 从素材配置生成工程

1. 新建 `web/input/`，放入原视频和最终配音（MP3/WAV 等）。
2. 在 `web/input/project.json` 写配置。所有素材路径相对于该配置文件。
3. 根据配音试听结果填写每句的 `start` / `end`，然后生成项目。

```json
{
  "title": "产品核心卖点",
  "badge": "产品名称",
  "cta": "了解更多 →",
  "disclaimer": "",
  "width": 1080,
  "height": 1920,
  "voiceover": "voiceover.wav",
  "segments": [
    {
      "text": "第一句口播文案",
      "start": 0,
      "end": 4,
      "file": "original-a.mp4",
      "in": 2,
      "position": "50% 50%"
    },
    {
      "text": "第二句口播文案",
      "start": 4,
      "end": 9.5,
      "file": "original-b.mp4",
      "in": 0,
      "position": "50% 50%"
    }
  ]
}
```

这个例子要求配音约 9.5 秒，素材 A 至少 6 秒，素材 B 至少 5.5 秒。时间单位均为秒：`start/end` 是成片时间，`in` 是原素材入点。镜头按原速播放，默认居中铺满并裁切；横屏素材可用 `position` 调整保留区域。

可选添加 `"music": "music.mp3"`。音乐长度必须不短于成片；原视频声音默认静音，配音音量 1，音乐音量 0.08，结尾有淡出。

```sh
npm --prefix web run build -- web/input/project.json web/output/product-v1
npm --prefix web run preview -- --browser web/output/product-v1
npm --prefix web run check -- web/output/product-v1
npm --prefix web run render -- web/output/product-v1 --subtitles
```

生成器会检查：输入媒体可读、存在视频/音频流、镜头长度足够、分段连续、尺寸有效、文案非空，最后一个分段结束与配音时长相差不超过 0.08 秒。不合格时停止并显示错误。

## 输出项目

```text
web/output/product-v1/
├── film.html          # OpenFilm 原生时间线，可在 Studio 编辑
├── overlay.html       # 标题、演示标记与结尾 CTA
├── assets/            # 复制的素材、配音、配套 VTT、可选音乐
├── subtitles.srt      # 通用字幕副本；Studio 字幕以音频旁 VTT 为准
├── manifest.json      # 生成时间、输入配置与所用片段记录
└── product-v1.mp4     # 导出后产生
```

源素材不裁剪、不重编码，由 OpenFilm 在时间线上引用入出点。生成器拒绝覆盖已有 `film.html`；需要新版本时使用 `web/output/product-v2`，保留 Studio 手动编辑。

`manifest.json` 和根目录 SRT 是生成时快照。后续在 Studio 修改时间线或字幕后，请从 Studio 导出最新字幕并保存命名版本；快照不会自动更新。

## 剪辑确认

Codex 根据素材和剪辑要求生成工程。OpenFilm Studio 用于编辑时间线、检查画面和渲染成片。确认前逐条审看镜头、字幕和声音，尤其是长字幕、横屏裁切以及自动识别的口播内容。

## 已有录屏的剪辑

`web/scripts/edit-recording.mjs` 支持保留原声的录屏剪辑。先根据新素材整理 `edit-plan.json` 和源时间轴字幕 `captions.json`，再生成可在 Studio 打开的工程；原片不修改。

```sh
# 输出到一个新目录，保留已有版本
npm --prefix web run edit-recording -- web/input/edit-plan.json web/output/recording-v1
npm --prefix web run preview -- --browser web/output/recording-v1
npm --prefix web run check -- web/output/recording-v1
npm --prefix web run render -- web/output/recording-v1 --subtitles --workers 2
npm --prefix web run verify -- web/output/recording-v1
```

可使用 `web/scripts/transcribe-local.py` 辅助识别，再整理字幕与剪点。它的可选依赖为 faster-whisper 1.2.1，安装在 `web/.tools/transcription/` 虚拟环境；模型缓存在 `web/.tools/models/`。识别在本机完成，不上传音视频。转录结果需要人工修正，不能仅凭自动识别就删减口播。

## 共用表情素材

使用贴纸前，先按 [Google Noto 3D 获取说明](web/assets/emoji/noto-emoji/SOURCE.md) 下载透明 PNG。下载后可离线使用。

```sh
# 查询本地图标
npm --prefix web run emoji -- '😳'

# 复制到剪辑工程，并返回贴纸图层可引用的项目相对路径
npm --prefix web run emoji -- '😳' '/path/to/openfilm-project'
```

预览和导出读取剪辑工程内的同一份素材。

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
