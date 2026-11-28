# MangaForge

[English](README.md) · **简体中文**

把小说画成漫画，或接着已有的连载画下一话。MangaForge 在本地运行，你可以逐格修改分镜、指定人物参考图，再绘制和排字。

<a href="docs/assets/showcase/novel_doorstep_ink.webp"><img src="docs/assets/showcase/novel_doorstep_ink.webp" width="460" alt="全彩漫画三格：时雨在门口自我介绍，博道愣住，把她认成了晴香。"></a>

**《门口的新家人》** · 取材于海空りく《我和女友的妹妹接吻了。》第一卷的故事设定。MangaForge 用 Codex ImageGen 绘制三格，排入简体中文对白。人物造型参考了加藤かきと绘制的官方漫画。[官方漫画试读](https://www.ganganonline.com/title/1552/chapter/65929)

## 创作流程

- **从小说开始。** 按卷导入 EPUB、TXT 或 Markdown，复用书中插图和跨卷人物设定。选好成稿语言、画风和页数，就能把一章拆成几话，或把几章合成一话。
- **从漫画开始。** 导入本地漫画或 MangaDex 章节，查看谁在哪一话登场、哪些伏笔还没回收，再选一话开始续画。[人物关系图谱](docs/assets/showcase/story_atlas_characters.jpg)
- **逐格定稿。** 绘制前可编辑提示词和参考图，绘制后可单格重画、拖动气泡、切换横竖排，最后导出 PDF、CBZ 或长条 PNG。[气泡编辑器](docs/assets/showcase/bubble_studio.jpg)

## 本地启动

安装 uv、Node.js 22.13+、Docker 和 Docker Compose，在仓库根目录依次运行以下命令。

```sh
cp -n .env.example .env
make install
make infra
# 等 MySQL 就绪后执行迁移
make migrate
make -j3 api web worker
```

打开工作台，在「模型与服务商」分别配置文本、识图和生图模型。使用本机 Codex 生图时，先用运行 API 和 Worker 的系统账号执行 `codex login`。[打开本地工作台](http://localhost:5173)

<a id="google-flow"></a>

> **Google Flow** · 请勿使用 MangaForge 的 Flow 浏览器自动化上传素材或生成内容。测试期间 Google 显示了异常活动提醒。已连接的扩展可在弹窗中点「暂停接收任务」。

[配置示例](.env.example) · [Agent 素材补全技能](skills/manga-forge-asset-curator/SKILL.md) · [系统架构](docs/architecture.md) · [MIT 许可证](LICENSE)
