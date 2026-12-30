---
name: quickcut-editing
description: 灵途快剪所有模板及无模板视频的剪辑策划、分镜、音画编排、OpenFilm 工程修订与成片审查。单纯管理任务、下载、发布或修改工作台界面时不触发。
---

# 灵途快剪通用剪辑

1. 分析原素材前读 [通用剪辑知识库](../../../docs/editing.md) 和 [平台合规避坑清单](../../../docs/platform-compliance.md)。读取匹配模板的 template.json、README.md 及其指定资料。用户明确选择、项目约定和模板的特定风格优先于通用建议。修订先看剪辑记录、当前时间线、锁定轨与用户手调内容，保留未涉及的部分。
2. 按任务直接读取本机 OpenFilm 技术说明。工程、预览和渲染读 [Film](../../../web/node_modules/openfilm/plugins/film/skills/film/SKILL.md)，放置镜头和关键帧加读 [Cut](../../../web/node_modules/openfilm/plugins/cut/skills/cut/SKILL.md)，选素材、转写和混音加读 [Media](../../../web/node_modules/openfilm/plugins/media/skills/media/SKILL.md)。仅用户需要画布、三维或专业调色时才查同目录 plugins 下 canvas、blender、davinci-resolve 的 skills/同名目录/SKILL.md。沿用本项目素材来源、生成、浏览器、确认和归档规则。无需启动其他应用或连接外部服务。依赖未安装时先用知识库规划。
3. 把知识落实到当次剪辑计划。按段标出源时间、成片位置、叙事目的、画面证据、声音和剪点依据，沿用已有配置或分镜表即可。先听后剪，有动作的段落同步看画面。依据素材选择下方方法，不把所有效果叠满。
4. 新建工程优先按镜头和音轨拆分。旧模板依赖连续动画时保留实现，在计划里保留分镜时码。按模板要求重建字幕与底板。生成后查看终端的工程检查，直接写 film.html 时运行 `npm --prefix web run review -- 工程目录`（会校验所有本地引用文件是否存在）。用 `npm --prefix web run check -- 工程目录 时间点或区间` 检查实际画面，听关键声段。修订或重构 `film.html` 并删除旧片段/临时素材时，若用户在 Studio 开着旧预览页，OpenFilm 的自动合并可能把已删旧轨道写回 `film.html`：如 `review` 或 `task ready` 报缺失媒体，或 `.openfilm/history/refs/openfilm/merges/` 出现合并记录，先清理 `.openfilm/history` 与 `.openfilm/media.json` 再重写干净的 `film.html`，并提醒用户关闭旧预览页重开。修订后复查改动处，再按项目约定登记 ready，等用户确认。
5. 确认后走面板导出或命令行 render 和 verify。面板审片结果在工程的 film-review.json，verify 在 verification.json 的 review 字段。按 findings 的秒数回看前后画面，区分刻意停顿和异常。检测失败或无结果需说明，不能据此声称整片无误。确有问题则修订并重新交预览。保留原始素材和已确认版本。
