# 灵途快剪进阶指南

以下命令从项目根目录执行。按锁文件安装的 OpenFilm 版本为 1.0.0。可运行 `ffmpeg -version` 和 `ffprobe -version` 检查媒体工具是否可用。浏览器预览代理需要支持 `-enc_time_base demux` 的 FFmpeg。 [快速开始](../README.md#快速开始)

## 构建启动器

安装 Web 依赖后，可在装有 Go、Node.js 和 Command Line Tools 的 macOS 上运行 `./launcher/build.sh`。脚本在项目根目录生成「灵途快剪.app」和 `Lingtu-QuickCut-Windows-x64.exe`。macOS 应用采用本地临时签名，Windows EXE 未签名。也可用 `npm --prefix web run dashboard` 直接启动。

## 参考片拆解与剪辑规则

Agent 在本机分析参考片，输出逐镜头证据和可复用规则。公开作品链接按项目下载流程获取，商家参考片只分析风格。命令在工作流根目录执行。把分析结果放进本条视频的 02-剪辑工程，保留原素材。

```sh
npm --silent --prefix web run remake -- analyze "参考.mp4" "拆解目录"
npm --silent --prefix web run remake -- plan "拆解目录/rules.json" "本片.json"
npm --silent --prefix web run remake -- apply "拆解目录/rules.json" "本片.json" "新工程目录"
npm --silent --prefix web run remake -- batch "拆解目录/rules.json" "批量清单.json"
```

1. **拆解**。打开 `拆解.md` 和镜头截图，用 `analysis.json` 核对前 3 秒、镜头起止时间、色调、运动量、音量与停顿。默认读取同名 VTT、SRT 或可解码的内嵌字幕，也可传 `--captions=字幕文件`。烧录文字和语音需要结合画面与声音另行核对。默认切镜阈值 0.24，降低 `--threshold=0.18` 会增加候选。闪光和渐变可能误判，用 `--cuts=1.2,3.6,5.8` 在新目录生成修正结果。时长上限 30 分钟，单次最多 500 镜。
2. **整理规则**。保留 `rules.json`。其中的 slots 保存剪辑顺序、角色、时长权重和画面特征。Agent 对照原片补充每段的表达目的，可把 role 改成 problem、demo、result 等，同时给新素材标注对应角色。参考片的截图、音频、具体台词和素材地址不写入规则。内容相同的参考文件即使改名也会被拒绝。
3. **准备本片**。配置中的文件相对配置文件定位。以下示例适用于三个镜头。先运行 plan 核对实际素材、每段原片入出点、成片时间和裁切。默认按新旁白长度等比调整镜头时长，没有旁白时可用 duration 指定总秒数，未指定时沿用规则时长。新旁白会静音画面原声。也可显式设置 mute。字幕选用本片 captions 文件，或按镜头提供 lines 字符串数组。
4. **生成预览**。apply 只写入新目录。保留本片素材副本、可编辑时间线、`remake.json` 和工程检查结果。工程内没有旁白或字幕时留意 warnings。新画幅默认居中裁满，按实际主体检查构图。更新已有工程时先生成到临时目录，按项目约定核验后更新 latest。交预览前按规则登记 ready，确认当前版本后才导出。
5. **批量应用**。清单格式为 `[{"input":"A/本片.json","out":"A/新工程"},{"input":"B/本片.json","out":"B/新工程"}]`，路径相对清单。逐条返回结果，某条失败时继续其余条目，进程返回非零。重做时只选失败项，保留成功的工程。

```json
{
  "sources": [
    {"file":"开场.mp4","slot":"shot-001","in":0.5},
    {"file":"操作.mp4","role":"body","in":1,"out":8},
    {"file":"效果.mp4","role":"ending"}
  ],
  "voiceover":"本片旁白.wav",
  "lines":["出门带这么多东西？","一拉就能收好","放进背包就走"],
  "size":[1080,1920]
}
```

指定 slot 时该段从 in 开始，其他镜头按角色、运动量、冷暖倾向和使用次数选取连续区间。新素材从入点起抽样最多 6 秒，可用 energy（active 或 steady）和 tone（warm、neutral 或 cool）覆写。剪点由权重决定，语义和口型需复核。素材不足时报告缺少的镜头和所需秒数，避免循环拼接。已安装公共素材库时可在规则或本片配置中加入 finish，使用本片设置优先，按实际时码核对强调、调色、变速和标注。

## 私密审片

在「剪辑任务」中选择已导出工程的「更多 → 私密审片」。核对文件名、工作区和有效期，按需设置密码，确认上传后复制链接或分享二维码。灵途创作只接收选中的 MP4 和审片信息，单条上限 100 MiB。未设置密码时，持有完整链接的人都可以观看、提意见或确认。建议单独发送密码。撤销或到期后，原链接停止提供视频，已取得的副本无法收回。撤销邀请不会撤回正式交付。

客户无需账号即可打开邀请。点击「暂停并圈选」，在视频上拖动框选并填写意见。已提意见的版本进入待改稿状态。工作台运行时每 15 秒轮询一份活跃邀请，也可在弹窗内立即同步。制作方按「查看反馈」定位画面，改稿后重新预览，确认导出，再用「提交改稿」更新原链接。审核通过后版本锁定。邀请有效期从首次创建算起，新版本不延长有效期。每份邀请最多 30 版，每版最多 100 条意见。

Agent 使用 `npm --silent --prefix web run task -- 归档编号 screen 操作`，分组工程加 `--version "工程版本"`。除 plan 和 sync 外，参数通过标准输入传入单个 JSON 对象。授权沿用本机灵途创作账号。链接包含访问凭证，本机邀请和用于提取原帧的审片副本仅在私有工作区保存，不要提交或打包。跨端分享请使用完整链接，勿截掉井号后的内容。

1. **送审**　`plan` 返回成片清单、`sha256` 和工程标识 `edit`。确认后将这两项和 `days`（1–30 天）传给 `create`，可带 `password`（6–80 位）、`workspace` 与 `summary`。在工作台上传时默认 7 天。
2. **改稿**　`sync` 拉取邀请状态并保存意见，用 `feedback list` 核对时间、坐标、截图与版本。修改后按反馈点复核，再用 `feedback resolve 意见编号` 标记已处理。新成片导出后重新 `plan`，将新版 `sha256`、`edit` 和原邀请最新的 `id`、`revision`、改稿说明 `summary` 传给 `revise`。原邀请的 `id` 可传给 `revoke` 终止访问。
3. **交付**　`sync` 显示 `approved` 后，向 `preview` 传 `target`（交付链接或任务编号）、可选的 `platform` 和 `ratio`。美国市场明确指定 `TikTok US`。核对预览，收到用户明确提交授权后，将预览返回的完整 JSON 传给 `deliver`。系统复核当前工程、成片摘要、封面和文案，查重后复用客户确认的云端视频。结果不明时先 `sync` 核对 `delivery` 和交付页，禁止重复提交。

## 画面圈选反馈

在剪辑任务卡的「更多操作」选择「圈选反馈」，滑动时间轴或输入秒数后点「定位」。在当前工程的预览图上拖框或点选，填写意见并保存。展开已保存的反馈可查看原始截图和坐标。按 Esc 或关闭按钮取消。此操作不会提交改稿、生成或导出。

```sh
npm --silent --prefix web run task -- "YYYYMMDD_主题" feedback list
npm --silent --prefix web run task -- "YYYYMMDD_主题" feedback resolve "反馈编号"
npm --silent --prefix web run task -- "YYYYMMDD_主题" feedback reopen "反馈编号"
```

分组工程追加 `--version "任务清单返回的版本"`。反馈存入 `02-剪辑工程/画面反馈`，随本地归档保留。time 为成片秒数，box 为相对左上角的比例，pixels 为工程像素，image 指向已保存的原始预览截图。clips 列出可见轨道的候选片段及可计算的原片时间，仍要结合框选区域判断对象。stale 表示工程已变更，先对照旧图和当前工程再处理。修订后按反馈点回看，核对完成再标为已处理。

## 自动审片、版本恢复与草稿导出

以下命令从项目根目录执行。Agent 可以直接使用任务清单中的归档编号。分组工程在 `audit`、`history`、`draft` 后追加 `--version "清单中的工程版本"`，例如 `latest/第一条`。同一归档有多个工程时需明确选择。

```sh
npm --silent --prefix web run task -- "YYYYMMDD_主题" audit
npm --silent --prefix web run task -- "YYYYMMDD_主题" history list
npm --silent --prefix web run task -- "YYYYMMDD_主题" history save "修改开头前"
npm --silent --prefix web run task -- "YYYYMMDD_主题" history restore "快照ID" "当前revision"
npm --silent --prefix web run task -- "YYYYMMDD_主题" draft jianying
npm --silent --prefix web run task -- "YYYYMMDD_主题" draft capcut
```

- **审片**。登记 `task ready` 和导出前检查时间线、本地媒体、可见的 WebVTT 字幕轨。用 `audit` 查当前工程检查结果和上次面板成片报告。报告中的 `samples` 给出抽帧时间与本机缓存图片，`findings` 给出疑点，`warnings` 提示检查缺项。按秒回看画面和听音，单独复核平台安全区和字幕可读性。手动导出后运行 `verify`，结果在 `verification.json`。缓存清理后抽帧图片可能失效。
- **版本**。每次用 `task ready` 登记预览时，按剪辑记录保存当前 latest 快照。快照存于 `02-剪辑工程/.quickcut-history`，按工程分别管理。快照复制工程内的文件，不含 Studio 状态目录、审片报告和外部引用的源文件。请保留原素材，留意磁盘空间。旧项目从首次保存开始有记录。用户要求恢复时先关闭该工程的 Studio 预览，按 `history list` 返回的目标 `id` 和顶层 `revision` 恢复。恢复前自动备份，恢复后重新预览，已有交付文件保留。
- **剪映和 CapCut**。先执行不带确认码的命令检查工程。用户明确确认当前预览并要求导出该格式后，沿用同一命令，追加 `--confirm "返回的confirmation"`。工程发生变化后重新预览。草稿和复制的媒体存入 `03-交付/latest/` 对应的剪映草稿或 CapCut草稿目录，按返回的 `dir` 查找。已有草稿保留。需要在编辑器打开时，将整个草稿文件夹连同 media 放入相应桌面软件的草稿目录。代码动画可能转为视频，字体、特效和布局需在目标软件中复核。草稿导出不代替 MP4 成片交付。
- **性能**。运行 `npm --silent --prefix web run benchmark`，用临时合成素材分别测试 4 秒竖屏字幕、字幕叠加页面动画，均为 1080×1920、30 fps。可追加 `-- "另一份受信任的本机 openfilm 包目录"` 进行同机对比。结果含引擎版本、渲染秒数、每秒处理帧数、编码器和尝试次数。计时不含造素材和完整解码。短片结果受启动开销和机器负载影响。

## 运行本地演示

在 macOS 上可用合成素材试跑完整流程。运行前用 `say -v '?'` 确认系统语音列表中有 Tingting（婷婷）。如果没有，先在系统设置的朗读语音中下载婷婷。

```sh
npm --prefix web run demo
```

演示使用 macOS `say` 的 Tingting 音色、本地合成的杯子占位视频和测试音轨，不调用付费服务。演示配音分句生成，根据每句真实时长确定剪点，按句对齐。脚本会在 `web/demo/assets/` 生成素材，并写入 `web/demo/project.json`。

第一次运行输出 `web/output/demo/demo.mp4`，并自动执行完整解码检查。任务面板只扫描 `交付目录/`，默认演示输出在 `web/output/`，请用下方的 Studio 命令打开演示工程。再次运行使用带时间戳的新目录，避免覆盖编辑结果。也可用 `npm --prefix web run demo -- web/output/my-demo` 指定新目录。

```sh
# 打开 Studio，可修改镜头、字幕、构图和音量
npm --prefix web run preview -- --browser

# 打开指定剪辑工程
npm --prefix web run preview -- --browser web/output/demo

# 检查画面和工程资源
npm --prefix web run check -- web/output/demo

# 确认当前版本后导出带字幕成片
npm --prefix web run render -- web/output/demo --subtitles

# 校验尺寸、音画时长，并完整解码扫描成片
npm --prefix web run verify -- web/output/demo
```

`npm --prefix web run preview -- 工程目录` 只打印 Studio 地址。加 `--browser` 会主动打开浏览器，或切回 Chrome 中已打开该工程的标签页。省略工程目录时使用最近可用的工程。

## 剪辑任务面板

「剪辑任务」可搜索项目并按状态或日期筛选，支持批量移除任务列表条目。打开工程时优先使用 `02-剪辑工程/latest`，兼容旧版工程和同一归档下的多条视频。面板会监听归档变化并自动刷新。

项目进入脚本化剪辑、检查、导出或成片校验时，面板自动显示正在执行的步骤。归档已有的视频和工程也会显示。素材分析、校对字幕或其他脚本外步骤用 `npm --prefix web run task` 登记，例如：

```sh
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" editing "正在校正字幕"
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" paused "等待补充素材"
npm --prefix web run task -- "交付目录/YYYYMMDD_主题" ready "当前工程已更新，等待确认"
```

脚本异常退出会标记为「意外中断」。手动登记的「剪辑中」超过 30 分钟未更新时也会标记，并显示原因。成片归档后，任务会显示「已导出」。

打开 Studio 确认剪点、画面和字幕后，把 `发布方案.md` 放在当前剪辑工程或对应的交付目录。在「待确认」任务上点「导出」，面板将渲染带字幕的 MP4，检查尺寸、音画时长和完整解码，并把 MP4、SRT、发布方案和已有的选定封面归档到对应交付目录。发布方案可用 `## 抖音` 和 `## 小红书` 分节，每节写标题、正文和末行话题标签。

登记预览时可给任务命令追加 `--note "第 2 版：提前展示结果画面"`，记录到 `02-剪辑工程/剪辑记录.md`。面板导出完成后也会记录结果。

「成品库」可按日期筛选和在线播放成片，同一项目有多条成片时可在播放器里切换，也可编辑单条成片的备注。macOS 支持打开归档目录，以及在确认后将选定的成片移到废纸篓。

任务状态存储在项目根目录的 `.workflow/projects.sqlite`。升级后会自动读取旧版任务状态文件，备份时请一并保留数据库。

从 V0.6 起，首次在原目录打开新版工作台后，项目中的 `.quickcut-task.json` 保存剪辑状态、删除标记和建档时的视频和图片模型选择，已有成片备注同步到 `.quickcut-delivery-notes.json`。迁移时请完整复制项目，包括隐藏文件，并保留成片在 `03-交付/` 下的相对路径和文件名。运行中的进程不会迁移。换电脑后请重新安装依赖。

## 安装和使用自己的模板

「资产库」中的「视频模板」可浏览本地模板。公开版的模板库初始为空。将自己有权使用的模板放在项目根目录的 `templates/<模板名>/`，每个模板需有 `template.json`，至少填写 `id`、`name`、`description` 和相对于模板目录的 `entry`。可选的 `preview.html` 和 `preview.jpg` 用于面板预览。运行 `npm --prefix web run template -- --list` 查看模板，或运行 `npm --prefix web run template -- 模板名 源工程目录 新输出目录` 应用模板。

### 分享与更新

1. 选中模板卡片，点击详情区的「上传到云端」，核对清单并确认后，让 Agent 从在线模板库获取分享链接。接收方把完整分享链接或已有的 `.quickcut` 文件交给 Agent 安装。安装前先确认来源，模板脚本会在套用时运行，具有当前用户的本机文件访问权限。
2. 可分享的模板使用小写字母、数字、短横线或下划线构成的 ID，填写三段数字版本号、名称、说明和入口 `apply.mjs`。须包含 `README.md`、`preview.html`、`preview.jpg` 或 `thumbnail.jpg` 作为封面。模板包最多 128 个文件、10 MB。仅收录支持的脚本、说明、样式和素材，隐藏文件与符号链接会跳过。上传前请逐项核对文件内容和分发权，勿包含原片、账号或个人资料。
3. 云端功能以灵途创作模板服务开放情况为准。直接推送需在启动面板的环境中配置 `LINGTU_CLI_KEY`，可选用 `LINGTU_WORKSPACE_ID` 指定工作区。密钥只保存在本机。也可以登录网页上传模板包。内容变化时自动递增版本末位，确认时可取消向旧版用户分发。新版默认不公开，旧分享链接保留原版本。
4. 支持更新的安装包和分享链接可在打开模板页、切回页面及页面可见期间每五分钟检查更新。旧安装通过模板包摘要匹配来源。点击新版提示并确认后才安装，旧版备份到本机 `.workflow/template-backups/`。检测到本地修改会停止覆盖。手动导入同名模板不会覆盖原目录。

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

## 灵途 CLI 和项目技能

项目随附 [公开媒体下载](../.agents/skills/lingtu-link2-media-download/SKILL.md) 和 [灵途创作](../.agents/skills/lingtu-content-create/SKILL.md) 两项 Codex 技能。第一次用公开作品链接下载素材或生成图片时，Codex 会检查灵途 CLI，并在需要时提示安装。只用本地素材剪辑可以跳过。安装后重新打开终端，运行 `lingtu --version` 检查。Windows 使用 `lingtu-cli.exe`。 [灵途 CLI 安装指南](https://login.lingtuzaowu.com/cli#install-guide)

需要同时升级 CLI 和同步本项目的技能时，在项目根目录运行：

```sh
lingtu update --skills-directory .agents/skills
```

技能更新会写入本地项目目录。维护者发布前可用 `git diff -- .agents/skills` 审查变更。

## 视频智能路由

首次使用默认选择「经济档 · Auto」。在右上角「生成设置」的「视频」菜单中选择经济档、标准档或旗舰档，再选「智能路由 · Auto」或具体模型。手动选择沿用原视频目录和 CLI。Auto 档位决定候选范围，实际算力以工作区对该镜头的报价为准。启动工作台和执行任务时均需配置灵途创作授权，`LINGTU_CLI_KEY` 和 `LINGTU_WORKSPACE_ID` 应指向同一账号下的目标工作区。

Auto 使用 720P 和固定秒数。首次询价时，灵途创作按实际规格与素材推荐模型，快剪再指定该模型核价。成功后将模型和请求记录保存在归档的 `02-剪辑工程/.video-routing/`。同一归档后续镜头和重试沿用该模型。规格不符、服务不可用或超出预算时停止。不同任务可以选中不同模型。

在项目根目录执行以下命令。将路径替换为实际归档和输入文件路径。输入文件使用视频 input 对象，填写 prompt、ratio、duration 和 audio。参考素材沿用同一工作区上传所得的 mediaIds、referenceImages、referenceVideoFileIds 和 referenceAudioFileIds。省略 model、routingTier 和 useModelAudio，由脚本填写。

```json
{"prompt":"海浪拍打礁石","ratio":"9:16","duration":5,"audio":true}
```

```sh
npm --silent --prefix web run task -- "归档目录" video-model
npm --silent --prefix web run task -- "归档目录" video-preview "输入文件绝对路径"
```

预估返回 selected、priceCredits 和 requestId，不创建生成任务或预占算力。核对模型并确认生成授权和算力上限后，才使用下方第一条命令提交，把 requestId 和 priceCredits 替换成该镜头返回的值。第二条命令可查询原任务的状态、预占、实扣和成片链接。提交结果不明时只查询原编号，失败后按项目规则暂停。

```sh
npm --silent --prefix web run task -- "归档目录" video-submit requestId priceCredits
npm --silent --prefix web run task -- "归档目录" video-status requestId
```
