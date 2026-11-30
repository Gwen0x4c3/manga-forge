# 用个人 Agent 整理小说资产和参考图

把 [MangaForge 小说资产策展技能](../skills/manga-forge-asset-curator/SKILL.md) 交给你的 Agent，并提供 MangaForge 地址、项目 ID 和改编章节。技能可从书内插图和原文证据整理人物、服装、道具和地点，按出场频次、剧情作用和视觉特征提出制作建议，也可按你的要求编辑资产并上传参考图。参考图上传接口适用于所有资产类型。

在项目的「创作资产库」里用「新增资产」创建角色。角色名填写原文中的名字，创建后可以直接上传立绘。用「上传并设为主图」或已有图片上的「设为主图」更换当前主图，旧参考图会继续留在图集。此前已理解的小说章节无需重新理解。在新建分话方案时，原文出现的角色名会让该角色进入分镜候选；已有分镜可在漫画编辑器里重新出图以使用新主图。

也可以让自己的 Agent 在它的环境里查找并下载有权使用的图片，再把文件上传到 MangaForge。来源 URL 和备注只保存为出处，MangaForge 不会下载这些链接。

## 针对当前画格补资料

在章节、分话计划或分镜预览的资产检查里点击「复制 Agent 补充指令」。每项带有资产 ID、原文范围和图集地址，角色还带有自己的原创定稿地址。Agent 用这些 HTTP 接口就能完成交付，无需检出或阅读 MangaForge 的项目代码。若该 Agent 尚未安装技能，在它的项目目录运行：

```sh
npx skills add gwen0x4c3/manga-forge
```

读取已保存的分镜建议可用下面的请求。若用户正在预览未保存的改稿，以复制的画格清单为准。已经选定的图片会保留在对应画格，当前任务提交时会保存一份绘制快照。

```sh
curl --fail-with-body -sS \
  "$MANGAFORGE_URL/api/v1/novels/episodes/$EPISODE_ID/asset-readiness"
```

用复制清单中的真实 ID 提交视觉设定。只传需要修改的字段。传入 `visual_tags` 时，数组应包含需要保留的标签。完成后回到工作台点「刷新资产检查」即可看到本次补充。

```sh
curl --fail-with-body -sS -X PATCH -H 'Content-Type: application/json' \
  -d '{"description":"黑棕色偏分短发，家中穿深青色圆领上衣","visual_tags":["短发","深青色上衣"]}' \
  "$MANGAFORGE_URL/api/v1/novels/series/$PROJECT_ID/assets/$ASSET_ID/visual-details"
```

## 查找候选与上传

把 `MANGAFORGE_URL` 设为你的 MangaForge 地址，例如 `http://localhost:8000`，并填写项目 ID（可从项目页面 URL 取得）。默认自托管 API 没有应用层登录或 API token；若部署在带鉴权的反向代理后，Agent 请求需使用该代理所要求的凭据。

```sh
curl --fail-with-body -sS \
  "$MANGAFORGE_URL/api/v1/projects/$PROJECT_ID/assets?type=character&missing_reference=true&page=1&page_size=100"
```

读取响应的 `data.items`（包含每个角色的 `id`、`name` 和 `description`）及 `data.total`。该筛选返回没有设定图或三视图的角色，包括仅有缩略图的角色；已归档的插图不会计入。去掉 `missing_reference=true` 可查看所有角色。

Agent 将下载好的文件作为 multipart 上传，支持 PNG、JPEG、WebP 或 GIF，最大 20 MiB。推荐先上传为候选参考图，待确认角色和出处后再设为主图。

```sh
curl --fail-with-body -sS \
  -F 'kind=reference' \
  -F 'file=@./character.webp' \
  -F 'source_url=https://example.org/character' \
  -F 'source_note=Official character sheet' \
  "$MANGAFORGE_URL/api/v1/projects/assets/$ASSET_ID/images"
```

保存返回的 `data.id` 作为 `IMAGE_ID`。同一角色的图集可用 `GET /api/v1/projects/assets/{asset_id}/images` 查看，来源字段位于每张图片的 `meta` 字段中。

```sh
curl --fail-with-body -sS -X POST \
  "$MANGAFORGE_URL/api/v1/projects/asset-images/$IMAGE_ID/set-primary"
```

只有用户明确要求更换主图时才需要上面的设主图操作，也可以在上传时追加 `-F 'set_primary=true'`。日常补图上传一次即可，重复上传会增加一条图片记录。

## 没有可用形象的角色

例如，同一位无名店员在多页接待主角，读者需要认出他。先看现有图集和相关书内插图，再用「书名＋角色名或别名」做一轮图片搜索。仍无可用图就直接调用作品的作图服务定稿。一次性背景顾客可留给画格临场绘制。阅读配套漫画仅适用于用户专门要求对照漫画的任务。交付时列出已找到参考、已原创定稿、临场绘制和仍待处理的素材。

```sh
curl --fail-with-body -sS -X POST -H 'Content-Type: application/json' \
  -d '{"framing":"half_body","reason":"卷内插图及作者角色页未找到店员形象，第2、7页需认出同一人","design_notes":"窄方框眼镜，墨绿围裙"}' \
  "$MANGAFORGE_URL/api/v1/novels/series/$PROJECT_ID/assets/$ASSET_ID/original-design"
```

对话角色通常用 `half_body`。依靠体态、全套服装或装备辨认的角色用 `full_body`。`reason` 记录查找结果和定稿理由，`design_notes` 可选，只写改编提出的造型。接口使用作品画风，与漫画绘制共用生图配置，可能消耗额度。

成功后读取 `data.image_url` 查看图片，`data.image_id` 可用于分镜。`data.status` 标记新建（`created`）或复用（`reused`），`data.source` 标记实际来源。生成的图在资产图集里标为「改编原创设定」。同一角色已有可用图时会返回原图；连接中断后可先查图集，再用相同参数重试。
