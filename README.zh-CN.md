<h1 align="center">MangaForge</h1>
<p align="center"><strong>开源的 AI 连载漫画续画工作台</strong></p>
<p align="center">
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white" alt="Python 3.12+"></a>
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI"></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>
<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>
<p align="center"><a href="#漫画续画">漫画续画</a> · <a href="#小说转漫画">小说转漫画</a> · <a href="#本地启动">本地启动</a></p>

导入一部连载，MangaForge 会逐话提取人物、道具和伏笔。续画时，你可以指定出场角色、挑一条尚未回收的线索，让下一话沿着已有的故事往下走。也可以按卷导入小说，把文字改编成漫画。

<a href="docs/assets/showcase/rtl_reader.jpg"><img src="docs/assets/showcase/rtl_reader.jpg" width="900" alt="《异世界舅舅》续画成稿在工作台中的右开双页阅读效果"></a>

## 漫画续画

### 读原漫，建立人物与素材库

从本地图片、压缩包或 MangaDex 导入章节。系统按阅读顺序识别跨页和对白，从原画裁出角色、服装与道具。下图是《异世界舅舅》的实际项目，点开人物可以查看参考图和出场章节。

| 章节工作台 | 创作资产库 |
| :---: | :---: |
| <a href="docs/assets/showcase/project_workbench.jpg"><img src="docs/assets/showcase/project_workbench.jpg" width="410" alt="《异世界舅舅》的章节目录、理解状态与续画入口"></a> | <a href="docs/assets/showcase/asset_library.jpg"><img src="docs/assets/showcase/asset_library.jpg" width="410" alt="从原漫提取的角色和道具，附参考图"></a> |

<p>
  <a href="docs/assets/showcase/ref_ojisan.jpg"><img src="docs/assets/showcase/ref_ojisan.jpg" height="84" alt="舅舅"></a>
  <a href="docs/assets/showcase/ref_takafumi.jpg"><img src="docs/assets/showcase/ref_takafumi.jpg" height="84" alt="敬文"></a>
  <a href="docs/assets/showcase/ref_elf.jpg"><img src="docs/assets/showcase/ref_elf.jpg" height="84" alt="精灵"></a>
  <a href="docs/assets/showcase/ref_mabel.jpg"><img src="docs/assets/showcase/ref_mabel.jpg" height="84" alt="梅贝尔"></a>
  <a href="docs/assets/showcase/ref_fujimiya.jpg"><img src="docs/assets/showcase/ref_fujimiya.jpg" height="84" alt="藤宫澄夏"></a>
</p>

从原漫中提取的五张人物参考图，从左到右依次为舅舅、敬文、精灵、梅贝尔和藤宫澄夏。

### 追踪跨话线索

人物图谱记录谁在哪几话同场；伏笔时间线标出一条线索在哪里埋下、在哪一话推进或回收。准备下一话前，也可以直接向「剧情侦探」提问，点回答里的章节引证回看原文。

| 人物共现关系 | 伏笔时间线 |
| :---: | :---: |
| <a href="docs/assets/showcase/story_atlas_characters.jpg"><img src="docs/assets/showcase/story_atlas_characters.jpg" width="410" alt="带原漫头像的人物关系图和出场档案"></a> | <a href="docs/assets/showcase/story_atlas_timeline.jpg"><img src="docs/assets/showcase/story_atlas_timeline.jpg" width="410" alt="跨章节的伏笔、推进节点与选中线索的详情"></a> |

### 从分镜到下一话

选择起始章节，在分镜中指定角色和伏笔。每页只提交一次生图请求，模型按照格框、阅读顺序和每格的人物参考画出整页。对白和气泡在本地排版。需要调整一个表情时，可以只重画那一格。完成后导出 PDF、CBZ 或长条 PNG。

| 查阅剧情依据 | 编辑气泡与排字 |
| :---: | :---: |
| <a href="docs/assets/showcase/story_atlas_qa.jpg"><img src="docs/assets/showcase/story_atlas_qa.jpg" width="410" alt="剧情侦探的回答和可跳转的章节引证"></a> | <a href="docs/assets/showcase/bubble_studio.jpg"><img src="docs/assets/showcase/bubble_studio.jpg" width="410" alt="漫画页面上的气泡和右侧样式面板"></a> |

**续画成稿** · 第 5 话接续第 4 话结尾。将第 5 话的剧情和新线索写回作品记忆后，再续画第 6 话。点图可查看整页。

| 第 5 话 · 第 1 页 | 第 6 话 · 第 2 页 |
| :---: | :---: |
| <a href="docs/assets/showcase/ep5_vertical_p1.jpg"><img src="docs/assets/showcase/ep5_vertical_p1.jpg" width="300" alt="第 5 话第一页的黑白续画成稿，使用竖排对白"></a> | <a href="docs/assets/showcase/ep6_p2.jpg"><img src="docs/assets/showcase/ep6_p2.jpg" width="300" alt="第 6 话第二页的黑白续画成稿"></a> |

## 小说转漫画

按卷导入 EPUB、TXT 或 Markdown。人物设定和书内插图可跨卷复用；一章可以拆成几话，几章也可以合成一话。先选成稿语言、画风和页数，再预览整页生图提示词、编辑各格镜头与对白、核对参考图，确认后按页绘制。

| 绘制前的分镜与人物参考 | 全彩成稿《门口的新家人》 |
| :---: | :---: |
| <a href="docs/assets/showcase/novel_storyboard_review.jpg"><img src="docs/assets/showcase/novel_storyboard_review.jpg" width="365" alt="门口相遇一页的三格分镜、原文段落和逐格人物参考图"></a> | <a href="docs/assets/showcase/novel_doorstep_ink.webp"><img src="docs/assets/showcase/novel_doorstep_ink.webp" width="365" alt="时雨在门口自我介绍，博道愣住，把她认成了晴香"></a> |

这页取材于海空りく《我和女友的妹妹接吻了。》第一卷的故事设定。人物造型参考加藤かきと绘制的漫画，Codex ImageGen 按「登场近景 → 眼神反应 → 双人镜头」一次绘制整页，MangaForge 在本地排入简体中文对白。[官方漫画试读](https://www.ganganonline.com/title/1552/chapter/65929)

## 技术栈与模型

前端使用 React 19、TypeScript、Vite 和 Semi UI。FastAPI 提供项目与生成接口，Celery 和 Redis 调度读图与绘制任务；MySQL 保存剧情与分镜，MinIO 存放图片，Qdrant 支持向量检索。[架构文档](docs/architecture.md)

在模型中心可为剧情推理、漫画识图、生图和向量检索分别选用服务商，并查看各项任务的耗时、Token 用量与缓存命中。生图可使用本机 Codex CLI、OpenAI、Gemini 或 ComfyUI。

<details>
<summary>查看模型中心和用量看板</summary>

| 模型角色与服务商 | 模型用量 |
| :---: | :---: |
| <a href="docs/assets/showcase/model_hub.jpg"><img src="docs/assets/showcase/model_hub.jpg" width="410" alt="按文本、视觉和生成任务配置服务商"></a> | <a href="docs/assets/showcase/usage_dashboard.jpg"><img src="docs/assets/showcase/usage_dashboard.jpg" width="410" alt="用量、耗时与缓存统计"></a> |

</details>

## 本地启动

安装 uv、Node.js 22.13+、Docker 和 Docker Compose，在仓库根目录运行以下命令。

```sh
cp -n .env.example .env
make install
make infra
# 等 MySQL 就绪后执行迁移
make migrate
make -j3 api web worker
```

打开工作台，在「模型与服务商」配置模型。使用本机 Codex 生图时，用运行 API 和 Worker 的系统账号执行 `codex login`。[本地工作台](http://localhost:5173) · [API 文档](http://localhost:8000/docs) · [配置示例](.env.example)

想让自己的 Agent 查找角色资料、补图并回传到素材库，可在 Agent 的项目目录运行 `npx skills add gwen0x4c3/manga-forge`。[素材补全技能](skills/manga-forge-asset-curator/SKILL.md)

<a id="google-flow"></a>

> **Google Flow** · 请勿使用 MangaForge 的 Flow 浏览器自动化上传素材或生成内容。测试期间 Google 显示了异常活动提醒。已连接的扩展可在弹窗中点「暂停接收任务」。

[MIT 许可证](LICENSE)
