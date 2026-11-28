---
name: manga-forge-asset-curator
description: Curate the asset library for a MangaForge novel adaptation. Use when asked to prioritize, create, refine, tag, illustrate, or upload references for characters, outfits, items, or locations before storyboarding or from a current episode’s asset readiness report.
---

# MangaForge 小说资产策展

使用用户提供的 MangaForge 地址和作品项目 ID。小说的 series ID 与 project ID 相同。自托管实例默认无应用层认证。反向代理需要凭据时，使用该实例已有的认证方式。成功响应正文取 `data`。按用户请求区分推荐、补图和直接编辑的授权。

## 确定候选

- 用户提供分镜或章节检查清单时，使用其中的资产 ID、分格和原文区间。重读建议可用 `GET /api/v1/novels/chapters/{chapter_id}/asset-readiness` 或 `GET /api/v1/novels/episodes/{episode_id}/asset-readiness`。检查只列当前范围内需要关注的资产，已指定参考图及待绘制设定以该分格配置为准。
- `GET /api/v1/novels/series/{project_id}` 提供卷章清单和 `findings`。每条视觉发现有 `kind`、`asset_id`、`description`、`lock_design` 和附原文引句的 `evidence`。
- `GET /api/v1/novels/chapters/{chapter_id}` 提供编号段落、分析和插图。优先查看用户所选章节的插图、场景摘要和相关段落。分析尚未覆盖的章节按原文判断，并注明覆盖范围。
- `GET /api/v1/projects/{project_id}/assets?page=1&page_size=100` 提供已有资产，按 `data.total` 继续翻页。用 `findings[].asset_id` 关联已有资产，并核实别名、同名实体以及不同卷中的同一角色。对选中资产查阅 `GET /api/v1/projects/assets/{asset_id}/images`。
- 优先满足用户点名的资产。其余候选按剧情影响、跨场景复用和视觉辨识度排序，同时记录已有参考与缺口。频次可用独立章节数和独立证据段落数衡量，按 `(chapter_id, paragraph_number)` 去重。这个数字表示证据覆盖，原文别名和代词需人工结合上下文复核。即使只出现一次，推动剧情且形状独特的道具也值得优先做。常见背景物件、临时群众或只有文字情报作用的事实通常可以跳过。角色用通用基础造型，关键换装单列 `outfit` 并关联角色。
- 推荐清单用三级优先级，并给每项写一行证据。**高**适用于多章反复出镜、尚缺可靠主图的主角，也适用于只出现一次却直接触发反转、必须画对的物件。**中**适用于在几个镜头内反复辨认的配角、特殊服装或固定地点。**低**适用于一次性的通用房间、桌椅、普通人群，可由分格现场作画。已经有可靠书内插图的高优先资产，动作可写「核对并沿用」，无需再找一套图。
- 每项记录名称与类型、优先级、覆盖的卷章与去重证据段落数、出镜理由、现有参考和下一步。将原文明示的特征与需要创作者决定的造型分开写。

## 在素材库编辑

- 创建使用 `POST /api/v1/projects/{project_id}/assets`，字段为 `type`、`name`、`description`、`tags`，创建服装时可传当前作品角色的 `parent_asset_id`。已有实体按真实资产 ID 用 `PUT /api/v1/projects/assets/{asset_id}` 更新 `name`、`description`、`tags`。
- 名称采用用户确认的称呼。设计描述突出可画、可复用的特征，例如轮廓、材质、标志配饰和配色。 `tags.visual_tags` 用短字符串数组。若原资产已有 `tags.novel_art_direction`，它会优先于普通描述，更新最终造型时一并更新该值。更新 `tags` 会替换整个对象，先读取现值再合并，保留已有键。
- 已有关联发现的资产沿用来源证据。手建或改名的资产可用 `tags.novel_source_appearances` 标注出处，例如 `{"chapter-id":[2,7]}`。用真实章节 ID 和经原文核实的段号；专名、别名及上下文提及均可在验证后标注。新方案仅使用本次所选章节中的有效段号。新建角色也可以凭原文使用的角色名进入候选。只有用户所需的稳定造型才设置 `tags.novel_lock_design=true`。
- 根据资产检查清单补充已有资产时，使用 `PATCH /api/v1/novels/series/{project_id}/assets/{asset_id}/visual-details`，只传需要修改的 `description` 或 `visual_tags`。有标签改动时，把要保留的标签和新标签一并传入。更新后刷新当前分镜的绘制预览，新的描述和标签会用于绘制；已确认提交的任务保留其快照。
- 参考图上传默认添加到图集。自动选图可使用这张图填补缺口。已指定参考图的分格保留原选择，需要使用新图时，在刷新预览后由用户在分格上选择。

## 核实并补充参考图

- 先检查书内插图。核对图注、附近段落、画面主体和现有匹配。角色归属明确且用户要求保存时，使用 `PUT /api/v1/novels/illustrations/{illustration_id}/assignment` 传入 `{"asset_id":"..."}`，系统保留书内出处。候选匹配或置信度不足时交给用户判断。全书画风参考走小说的画风配置。
- 需要站外查找时，以作品原名、角色原名或别名，加上卷号、服装或关键道具检索。优先查看出版社试读、作品官网和官方角色页。百科或图片搜索可帮助定位原始出处。打开来源页，核对造型所属的媒介和卷次，再把图与原文比对。小说、漫画与动画的造型冲突时，记录差异与各自出处。只能核实文字时，先补文字并留下图片缺口。
- 作品已有正式漫画且用户希望贴近漫画时，打开出版社试读内页，挑同一角色的一张表情近景和一张叙事格，与当前样稿并看。人物档案记录可核实的脸型、刘海、眼色和标志配饰，眼色用彩页或书内彩图核对。画风设定记录眼睫、发束、用线和背景取舍。已有 AI 设定图时也做这一步，把可见冲突和出处告诉用户。黑白内页可用于核对造型，成稿色彩沿用项目设置。
- 书内图缺失或画面不足以作为设定时，从用户提供的照片、可使用的官方图或获授权素材中补充。生成新设定须在请求范围内，并在来源备注中写明生成方式和有出处的参考。来源备注可记录作者、授权、版次、裁切或改绘。作品、实体、服装和版本需要一致。
- `missing_reference=true` 只用于初筛，表示资产没有 `reference` 或 `turnaround`。查看图集和 `meta` 区分书内图、手选图、以前生成的图和已上传候选。保留可用的书内图和旧参考，避免重复上传。已有文件可直接设主图。
- `POST /api/v1/projects/assets/{asset_id}/images` 使用 multipart 字段 `file`、`kind=reference` 和可选的 `source_url`、`source_note`。上传 PNG、JPEG、WebP 或 GIF 文件，最大 20 MiB。来源 URL 作为出处，上传文件由 Agent 提供。已确认要替换时可传 `set_primary=true`，或调用 `POST /api/v1/projects/asset-images/{image_id}/set-primary`。手选主图优先参与画格生成，确认后再切换。
- 写入后重读资产和图集，确认归属、名称、设计、来源和主图。汇报已更新的资产和候选图，指出仍缺图或需确认来源的资产。

curl 示例见[参考图接口说明](https://github.com/gwen0x4c3/manga-forge/blob/main/docs/character-reference-agent.md)。
