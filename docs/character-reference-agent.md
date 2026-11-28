# 用个人 Agent 整理小说资产和参考图

把 [MangaForge 小说资产策展技能](../skills/manga-forge-asset-curator/SKILL.md) 交给你的 Agent，并提供 MangaForge 地址、项目 ID 和改编章节。技能可从书内插图和原文证据整理人物、服装、道具和地点，按出场频次、剧情作用和视觉特征提出制作建议，也可按你的要求编辑资产并上传参考图。参考图上传接口适用于所有资产类型。

在项目的「创作资产库」里用「新增资产」创建角色。角色名填写原文中的名字，创建后可以直接上传立绘。用「上传并设为主图」或已有图片上的「设为主图」更换当前主图，旧参考图会继续留在图集。此前已理解的小说章节无需重新理解。在新建分话方案时，原文出现的角色名会让该角色进入分镜候选；已有分镜可在漫画编辑器里重新出图以使用新主图。

也可以让自己的 Agent 在它的环境里查找并下载有权使用的图片，再把文件上传到 MangaForge。来源 URL 和备注只保存为出处，MangaForge 不会下载这些链接。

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

对于已确认的图片，也可以在上传时追加 `-F 'set_primary=true'`，一步完成上传和切换主图。重复上传会增加一条图片记录；若只需切换回已有图片，直接使用其现有 ID。
