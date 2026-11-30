---
name: manga-forge-asset-curator
description: Complete a MangaForge novel adaptation’s asset checklist through its HTTP API. Use to match book illustrations, find reusable images, generate original character designs, or update asset names, descriptions and visual tags.
---

# MangaForge 小说资产补全

从用户提供的实例地址、项目 ID 和本话清单开始。小说的 series ID 就是 project ID。网页复制的清单已包含角色描述、分格、原文区间和可直接调用的地址。只需通过实例的 HTTP API 操作，不需要仓库源码、本机数据库或作图服务商密钥。反向代理有认证时使用用户为该实例提供的认证方式，成功响应取 `data`。

## 逐项处理本话清单

1. **先判断是否需要固定。** 用户点名要定稿、在不同镜头里需要认出是同一个人、或独特造型影响剧情的角色优先。只出现一次且无辨识要求的路人、普通背景物件，记录「临场绘制」即可。重要道具即使只出镜一次也值得核实。
2. **查现有图和小说插图。** 已有可用参考就沿用，包括此前为这部改编生成的设定图。查 `GET gallery_url`（或 `GET /api/v1/projects/assets/{asset_id}/images`）的 `data.items`。再看所引章节或同卷「插图」章的 `GET /api/v1/novels/chapters/{chapter_id}`，用 `data.illustrations[].image_url`、图注和相邻段落核实身份。找到尚未绑定且归属明确的书内图，用 `PUT /api/v1/novels/illustrations/{illustration_id}/assignment` 提交 `{"asset_id":"对应资产 ID"}`。已有其他角色归属的群像保留原归属。
3. **做一轮网络图片搜索。** 书内缺图时用「书名＋角色名或原文别名」搜图片；书名在 `GET /api/v1/projects/{project_id}` 的 `data.title`。只打开最相关候选的来源页，核实人物身份和是否可用。找到可靠图就上传。搜索无结果、只找到文字、无法确认人物或使用权时，到这里结束检索。沿用本次任务已经做过的查找。常规补图无需确认有无漫画改编，也不用翻漫画章节、试读或动画找人；用户另外点名对照某部漫画时才做这项工作。
4. **需要固定形象且仍缺图，直接请求原创设定。** 网页的「补充资产」指令已委托这一步。按下面的接口生成并保存一张角色图。只请推荐的任务则报告建议。非角色资产可补已核实的视觉描述或已有参考图，角色定稿接口仅接受人物。
5. **逐项交付。** 记录角色或资产、查找结果及出处、最终动作和图片链接。保留「未找到可用图 → 已原创定稿（半身／全身）」「无需查图 → 临场绘制」和「接口失败 → 待处理」等行。只能确认搜不到时，写明查过的来源。原创造型在报告中标「改编原创」。

## 调用接口

**原创定稿。** 对该角色的 `original_design_url` 发一次 JSON POST。手工拼地址时用实例地址加 `/api/v1/novels/series/{project_id}/assets/{asset_id}/original-design`。靠脸、发型和上衣辨认用 `half_body`，依靠身形、完整服装或装备辨认用 `full_body`。按实际查找结果填写理由，原创特征只写在可选的 `design_notes`。服务会读取该角色已有描述和作品画风。

```sh
curl --fail-with-body -sS -H 'Content-Type: application/json' \
  -d '{"framing":"half_body","reason":"书内插图及图片搜索均未找到可用图，本话两次出场需要辨认","design_notes":"细方框眼镜，墨绿针织背心"}' \
  "$ORIGINAL_DESIGN_URL"
```

当 `data.status` 为 `created` 或 `reused` 时，图片已在资产图集中，分镜可以直接复用。记录 `data.source`、`data.image_id` 和 `data.image_url`（相对路径拼上实例地址）；`source=novel_original_design` 表示改编原创。到此完成，不必再上传、调用设主图接口或翻代码确认渲染逻辑。连接中断时先重查图集；接口返回错误时，报告 HTTP 状态和消息，连接或参数纠正后再试。

**上传已有图片。** `POST gallery_url`，以 multipart 提交 `file`、`kind=reference`，以及 `source_url`（如有）和 `source_note`（出处、版本和使用依据）。支持 PNG、JPEG、WebP、GIF，最大 20 MiB。上传结果取 `data.id` 和 `data.image_path`；图片地址为实例下的 `/api/v1/storage/file/{image_path}`。可用图上传一次即可。用户明确要求替换主图时才传 `set_primary=true` 或调用 `POST /api/v1/projects/asset-images/{image_id}/set-primary`。

**编辑已有档案。** 有新的原文依据时，用 `PATCH /api/v1/novels/series/{project_id}/assets/{asset_id}/visual-details` 记录设定。发型、体型、服饰等常态特征写入 `description` 和 `visual_tags`，标签传完整的保留列表。角色在特定情境下的表演单独写入 `acting_notes`，例如「被问到心事时避开视线」。分镜按当前情节选用。生成原创图无需先改人物档案。用户要求新建、改名或编辑标签时，可用 `POST /api/v1/projects/{project_id}/assets` 创建，或通过 `GET` / `PUT /api/v1/projects/assets/{asset_id}` 读取、更新。创建字段为 `type`、`name`、`description`、`tags`，服装可附 `parent_asset_id`。写入 `tags` 时合并原值。核实的出场段号可记入 `tags.novel_source_appearances`，需要锁定的设计可设 `tags.novel_lock_design=true`。

## 没有网页清单时

按用户给定的范围取建议。章节用 `GET /api/v1/novels/chapters/{chapter_id}/asset-readiness`，已存分镜用 `GET /api/v1/novels/episodes/{episode_id}/asset-readiness`，分话计划用 `GET /api/v1/novels/series/{project_id}/plans/{plan_id}/episodes/{index}/asset-readiness`（从 0 开始）。未保存的改稿以用户复制的清单为准。

用户要整理整部作品时，可用 `GET /api/v1/novels/series/{project_id}` 查看卷章与发现，用 `GET /api/v1/projects/{project_id}/assets?page=1&page_size=100` 分页取资产。用资产 ID 关联同一角色和别名。按出场章节、镜头复用和剧情作用排优先级，普通环境与道具排在需要辨认的形象之后。
