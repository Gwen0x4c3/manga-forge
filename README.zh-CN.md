<h1 align="center">MangaForge</h1>
<p align="center"><strong>开源的 AI 连载漫画续画工作台</strong></p>
<p align="center">
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white" alt="Python 3.12+"></a>
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI"></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>
<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>
<p align="center"><a href="https://gwen0x4c3.github.io/manga-forge/zh/">项目官网</a> · <a href="#漫画续画">漫画续画</a> · <a href="#小说转漫画">小说转漫画</a> · <a href="#本地启动">本地启动</a> · <a href="#使用声明">使用声明</a></p>

MangaForge 从已有漫画中提取角色、道具与伏笔，帮助你沿着原作的故事续画下一话。也支持按卷导入小说，改编成漫画。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/studio_desk_dark.webp">
  <img src="docs/assets/showcase/studio_desk.webp" width="900" alt="工作台上的《门口的晴香》、成稿选页和近期作品">
</picture>

顶栏可切换中英文界面，以及浅色、深夜和护眼主题。 [浅色](docs/assets/showcase/studio_desk.webp) · [深夜](docs/assets/showcase/studio_desk_dark.webp) · [作品库](docs/assets/showcase/project_library.webp)

## 漫画续画

### 读原漫，建立人物与素材库

从本地图片、压缩包或 MangaDex 导入章节。工作台按阅读顺序理解剧情，从原画裁出人物、服装与道具参考图。

| 章节工作台 | 创作资产库 |
| :---: | :---: |
| <a href="docs/assets/showcase/project_workbench.jpg"><img src="docs/assets/showcase/project_workbench.jpg" width="410" alt="《异世界舅舅》的章节目录、理解状态与续画入口"></a> | <a href="docs/assets/showcase/asset_library_items.webp"><img src="docs/assets/showcase/asset_library_items.webp" width="410" alt="选中关键物品和道具的资产库，展开菜单可见全部类型"></a> |

<p>
  <a href="docs/assets/showcase/ref_ojisan.jpg"><img src="docs/assets/showcase/ref_ojisan.jpg" height="84" alt="舅舅"></a>
  <a href="docs/assets/showcase/ref_takafumi.jpg"><img src="docs/assets/showcase/ref_takafumi.jpg" height="84" alt="敬文"></a>
  <a href="docs/assets/showcase/ref_elf.jpg"><img src="docs/assets/showcase/ref_elf.jpg" height="84" alt="精灵"></a>
  <a href="docs/assets/showcase/ref_mabel.jpg"><img src="docs/assets/showcase/ref_mabel.jpg" height="84" alt="梅贝尔"></a>
  <a href="docs/assets/showcase/ref_fujimiya.jpg"><img src="docs/assets/showcase/ref_fujimiya.jpg" height="84" alt="藤宫澄夏"></a>
</p>

《异世界舅舅》原漫画格中提取的五位角色。

### 追踪跨话线索

用人物图谱查同场角色，在时间线上看伏笔从埋下到回收。剧情问答可追溯到章节。[剧情侦探提问界面](docs/assets/showcase/story_atlas_qa.jpg)

| 人物共现关系 | 伏笔时间线 |
| :---: | :---: |
| <a href="docs/assets/showcase/character_graph.webp"><img src="docs/assets/showcase/character_graph.webp" width="410" alt="带原漫头像的人物关系图和出场档案"></a> | <a href="docs/assets/showcase/clue_timeline.webp"><img src="docs/assets/showcase/clue_timeline.webp" width="410" alt="跨章节的伏笔、推进节点与选中线索的详情"></a> |

### 从分镜到下一话

选定角色与伏笔，审阅分镜后按整页绘制，每页一次生图。可以单格重绘、本地排字，导出 PDF、CBZ 或长条 PNG。

| 世界观与设定 | 编辑气泡与排字 |
| :---: | :---: |
| <a href="docs/assets/showcase/world_rules.webp"><img src="docs/assets/showcase/world_rules.webp" width="410" alt="《异世界舅舅》的主线、世界规则与连载设定"></a> | <a href="docs/assets/showcase/bubble_studio.jpg"><img src="docs/assets/showcase/bubble_studio.jpg" width="410" alt="漫画页面上的气泡和右侧样式面板"></a> |

**续画成稿** · 第 5 话接续第 4 话，第 6 话沿用上一话写回的剧情和线索。[右开双页阅读](docs/assets/showcase/rtl_reader.jpg)

| 第 5 话 · 第 1 页 | 第 6 话 · 第 2 页 |
| :---: | :---: |
| <a href="docs/assets/showcase/ep5_vertical_p1.jpg"><img src="docs/assets/showcase/ep5_vertical_p1.jpg" width="300" alt="第 5 话第一页的黑白续画成稿，使用竖排对白"></a> | <a href="docs/assets/showcase/ep6_p2.jpg"><img src="docs/assets/showcase/ep6_p2.jpg" width="300" alt="第 6 话第二页的黑白续画成稿"></a> |

### 派生平行世界线

想换个走向，可以从某一话末尾派生分支，在「导演剧情指令」写下转折或结局。《你也住这里？》从博道握住门把的那一刻分叉。门外真的是晴香，而她带来的行李够住很久。

| 分叉前 ·《猫眼外的访客》末页 | IF 世界线 ·《你也住这里？》首页 |
| :---: | :---: |
| <a href="docs/assets/showcase/remarriage_mf_p6.webp"><img src="docs/assets/showcase/remarriage_mf_p6.webp" width="300" alt="MangaForge 上一话末页，博道透过猫眼看见访客，手握门把"></a> | <a href="docs/assets/showcase/haruka_moves_in/page-01.webp"><img src="docs/assets/showcase/haruka_moves_in/page-01.webp" width="300" alt="MangaForge 世界线续画首页，博道开门，晴香抱住他"></a> |

[跟着截图派生自己的世界线](https://gwen0x4c3.github.io/manga-forge/zh/guides/parallel-timelines/) · [看四页成稿](docs/assets/showcase/haruka_moves_in/README.zh-CN.md#四页成稿)

### 按原著小说续画

《我和女友的妹妹接吻了》第一卷。左栏是官方第二期「第一話-2」，右栏是 MangaForge 用第一期的人物、画风和后续小说绘制的六页续篇选页。 [图文教程](https://gwen0x4c3.github.io/manga-forge/zh/guides/source-guided-continuation/#walkthrough) · [查看六页成稿](https://gwen0x4c3.github.io/manga-forge/zh/guides/source-guided-continuation/#finished-pages)

| 官方漫画 · 加藤かきと | MangaForge 续画 |
| :---: | :---: |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p3.webp" width="300" alt="父亲宣布再婚 · 第 3 页"></a><br>第 3 页 | <a href="docs/assets/showcase/remarriage_mf_p2.webp"><img src="docs/assets/showcase/remarriage_mf_p2.webp" width="300" alt="父亲宣布再婚 · 第 2 页"></a><br>第 2 页 |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p7.webp" width="300" alt="谁搬进来，谁去美国 · 第 7 页"></a><br>第 7 页 | <a href="docs/assets/showcase/remarriage_mf_p4.webp"><img src="docs/assets/showcase/remarriage_mf_p4.webp" width="300" alt="谁搬进来，谁去美国 · 第 4 页"></a><br>第 4 页 |
| <a href="https://www.ganganonline.com/title/1552/chapter/65929"><img src="docs/assets/showcase/remarriage_original_p13.webp" width="300" alt="猫眼外的访客 · 第 13 页"></a><br>第 13 页 | <a href="docs/assets/showcase/remarriage_mf_p6.webp"><img src="docs/assets/showcase/remarriage_mf_p6.webp" width="300" alt="猫眼外的访客 · 第 6 页"></a><br>第 6 页 |

## 小说转漫画

导入 EPUB、TXT 或 Markdown，跨卷复用人物设定和书内插图。点「自动生成下一话」，后台会从正文完成分话、绘制和排字。想自己把关时，也可以先调整分镜、对白和参考图。[分镜审校界面](docs/assets/showcase/novel_storyboard_review.jpg)

**海空りく《我和女友的妹妹接吻了》· 第 1 话《黑白青春的自白》**。第 10 页用 Codex，第 26 页用 Agy，均为一次整页出图，再由 MangaForge 排入简体中文对白。

| 第 10 页 · 晴香递来果汁 | 第 26 页 · 父亲来电 |
| :---: | :---: |
| <a href="docs/assets/showcase/novel_ch1_p10.webp"><img src="docs/assets/showcase/novel_ch1_p10.webp" width="365" alt="晴香递来果汁"></a> | <a href="docs/assets/showcase/novel_ch1_p26.webp"><img src="docs/assets/showcase/novel_ch1_p26.webp" width="365" alt="博道在家接到父亲的电话"></a> |

**成稿阅读** · 在缩略图总览中浏览本话 32 页，点任意一页即可放大翻阅。

<a href="docs/assets/showcase/novel_ch1_thumbnails.webp"><img src="docs/assets/showcase/novel_ch1_thumbnails.webp" width="900" alt="成稿阅读的缩略图视图，按页码展示《黑白青春的自白》全话"></a>

## 手机端

窄于 60rem 时全局菜单收进抽屉，阅读页让画稿占满宽度，编辑器自动适应页面并把工具栏折成两行。

| 章节阅读 | 漫画编辑器 | 小说原文 |
| :---: | :---: | :---: |
| <a href="docs/assets/showcase/mobile_reader.jpg"><img src="docs/assets/showcase/mobile_reader.jpg" width="230" alt="手机阅读器收起工具后按屏幕宽度显示画稿"></a> | <a href="docs/assets/showcase/mobile_editor.jpg"><img src="docs/assets/showcase/mobile_editor.jpg" width="230" alt="手机漫画编辑器中的画稿与编辑工具"></a> | <a href="docs/assets/showcase/mobile_novel.jpg"><img src="docs/assets/showcase/mobile_novel.jpg" width="230" alt="手机上的小说原文：章节选择在阅读列上方"></a> |

## 技术栈与模型

React 19、TypeScript 与 Semi UI 构建工作台，FastAPI 提供接口，Celery 和 Redis 调度生成任务。存储与检索使用 MySQL、MinIO 和 Qdrant。[架构文档](docs/architecture.md)

模型中心可分别指定推理、识图、生图和向量模型，按任务查看用量。生图支持 Agy、本机 Codex CLI、OpenAI、Gemini 和 ComfyUI。

<details>
<summary>查看模型中心和用量看板</summary>

| 模型角色与服务商 | 模型用量 |
| :---: | :---: |
| <a href="docs/assets/showcase/model_hub.jpg"><img src="docs/assets/showcase/model_hub.jpg" width="410" alt="分别为分镜、识图、作画和向量检索分配模型"></a> | <a href="docs/assets/showcase/usage_dashboard.jpg"><img src="docs/assets/showcase/usage_dashboard.jpg" width="410" alt="按时段查看用量、每日趋势和模型调用明细"></a> |

</details>

## 本地启动

支持容器镜像的版本可直接 [通过 Docker Compose 部署](docs/docker.md)，无需克隆仓库。

安装 uv、Node.js 22.13+、Docker 和 Docker Compose，在仓库根目录运行以下命令。

```sh
cp -n .env.example .env
make install
make infra
# 等 MySQL 就绪后执行迁移
make migrate
make -j3 api web worker
```

在「模型与服务商」配置模型。使用本机 Codex 生图时，可选择启动命令（默认 `codex`），并用运行 API 和 Worker 的系统账号登录。[本地工作台](http://localhost:5173) · [API 文档](http://localhost:8000/docs) · [配置示例](.env.example) · [在 Docker 中使用 Codex](docs/docker.md#codex-imagegen)

想让自己的 Agent 查找角色资料、补图并回传到素材库，可在 Agent 的项目目录运行 `npx skills add gwen0x4c3/manga-forge`。[素材补全技能](skills/manga-forge-asset-curator/SKILL.md)

<a id="google-flow"></a>

> **Google Flow** · 请勿使用 MangaForge 的 Flow 浏览器自动化上传素材或生成内容。测试期间 Google 显示了异常活动提醒。已连接的扩展可在弹窗中点「暂停接收任务」。

## 使用声明

MangaForge 面向个人学习和技术研究。项目展示的漫画样例、小说改编样例及相关素材仅供个人学习和技术演示，**请勿用于商业用途**。原作、角色及其他第三方素材的相关权利归各自权利人所有。

用户应对自己上传、生成和传播的内容负责。使用本工具时，请遵守适用法律及相关服务条款。导入、改编、公开发布、分发或商用第三方内容前，请取得所需授权。在适用法律允许的范围内，项目维护者不对用户滥用本工具、侵权或其他违法行为及其后果承担责任。

项目代码按 [MIT 许可证](LICENSE)发布。

[最新版本](https://github.com/Gwen0x4c3/manga-forge/releases/latest) · [变更日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md)
