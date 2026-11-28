# MangaForge 小说改编漫画调研

2026-11-28 · 仓库基线 `main@93ff201` · 核对了四个改编项目的源码、图像模型的原始论文与实现，并在 MangaForge 和中文样句上做了三项离线验证。

**建议做。** 最值得做的第一版是让作者导入三章小说，选择改成一话或两话，为这本书定一次美术设定，然后拿到可编辑、有原文依据、人物形象连续的漫画。MangaForge 已有逐格分镜、资产库、重画、气泡和排版。新增工作的重心是原文怎样拆成漫画、哪些形象值得定稿，以及怎么证明定稿图真的传到了生图后端。[现有分镜结构](../apps/api/app/schemas/storyboard.py#L34-L79) · [逐格渲染](../apps/api/app/services/render_agent.py#L531-L596) · [单格重画与候选](../apps/api/app/routers/generation.py#L518-L592)

## 第一版的三个产品决定

- **每本小说绑定一份可编辑的视觉设定。** 世界、时代、色彩模式用独立字段，角色外观落在人物卡，自由标签补充细节。改成另一种画风可以另存版本。
- **小说章与漫画话独立编排。** 一章可拆多话，多章可合一话，每话还可取不同章的部分段落。作者先看分话方案和预计页数，再花钱出图。
- **先画会影响读者辨认和理解的资产。** 经常登场的主角、决定案件真相的缺角铜钱值得定稿。路过的街摊可以现场画。每格只传这幅画真正需要的参考图。

## 一、四个项目，哪些能拿来用

| 项目与核对版本 | 在源码中看到的做法 | MangaForge 的取舍与依据 |
| --- | --- | --- |
| **Inkstone** · 小说转静态漫画 · `c7e1c93` · MIT | 导入时能记录标准化原文的章节区间。有检查「必画事件」有无覆盖的小函数，渲染时能按本格人物收集定稿照、去重，并选带上一格。视觉设定支持时代、色板、服饰限制和角色年龄阶段。 | **最适合直接移植小函数。** 优先取事件覆盖、按格选图的逻辑，适配我们的资产 ID。上游的区块归属只有一个来源单元，遇到多个完整章会返回空。我们的拆合需要另存多段来源。其页级原文核对也是可选步骤。[原文切分](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/comic/segmentation.py#L58-L94) · [区块归属](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/comic/adaptation.py#L58-L99) · [事件覆盖](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/comic/key_beats.py#L28-L39) · [选图](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/comic/consistency.py#L165-L208) · [实际渲染调用](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/pipelines/creative_comic.py#L3861-L3899) · [许可](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/LICENSE) |
| **Toonflow** · 小说转短剧 · v2.0.12，`2112d7c` · 此版本 MIT | 仓内随附的 `v118workflow` 有逐集大纲。每集写明用了哪些章段、为何压缩或拆开、悬念在哪铺和收。项目级资产可跨集复用，候选设定图要区分生成与采用。 | **可改编这一版本的大纲、定稿模板。** 漫画把时长换成页数、翻页揭示和格内信息量。大纲里的来源描述还需落成可点击的精确区间。保留我们已有的任务队列和编辑器。旧版另有许可条款，取用时以固定版本为准。[分集大纲](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/packages/skills/v118workflow/references/storySkeleton.md#L25-L54) · [跨集资产](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/packages/skills/v118workflow/SKILL.md#L19-L67) · [候选与定稿](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/packages/skills/v118workflow/references/generateAssets.md#L30-L52) · [许可](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/LICENSE) · [版本说明](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/README.md#L556-L562) |
| **火宝短剧 Huobao Drama** · `24d4c17` · CC BY-NC-SA 4.0 | 项目中有人物、场景和道具，分集和分镜各自关联资产。创建分镜时校验所属项目，提交视频任务时实际传入该镜头选中的参考图。 | **借鉴数据关系，自行实现。** 可沿用「本话涉及谁」与「本格看得到谁」两个粒度。此快照有非商业及相同方式共享条款，适合用来核对设计，MangaForge 的 MIT 代码应独立编写。[数据关系](https://github.com/chatfire-AI/huobao-drama/blob/24d4c17612e71cf10c8eeb1a8b6439afa73e2c07/backend/src/db/schema.ts#L26-L154) · [分镜写入](https://github.com/chatfire-AI/huobao-drama/blob/24d4c17612e71cf10c8eeb1a8b6439afa73e2c07/backend/src/agents/tools/storyboard-tools.ts#L72-L104) · [视频任务实参](https://github.com/chatfire-AI/huobao-drama/blob/24d4c17612e71cf10c8eeb1a8b6439afa73e2c07/frontend/app/views/drama/episode.vue#L3388-L3413) · [许可](https://github.com/chatfire-AI/huobao-drama/blob/24d4c17612e71cf10c8eeb1a8b6439afa73e2c07/LICENSE) |
| **AI Comic Factory** · 漫画生成 · `c5dc3c7` · Apache-2.0 | 同一个画风预设分别定义给编剧模型的描述、出图提示和负面提示。 | **借鉴一个设置生成多种提示的接口。** 用户选一次黑白网点，分镜模型据此安排光暗和轮廓，图像模型则接收适合自己的线条、网点指令。使用我们自己的预设词表。[预设类型与示例](https://github.com/jbilcke-hf/ai-comic-factory/blob/c5dc3c7dafeb593efa3b7c95431ee982965bb524/src/app/engine/presets.ts#L18-L51) · [许可](https://github.com/jbilcke-hf/ai-comic-factory/blob/c5dc3c7dafeb593efa3b7c95431ee982965bb524/LICENCE.md) |

实际移植时应在仓库记下文件、上游提交和修改点，随代码保留 MIT 版权与许可声明。引入 Apache-2.0 代码时随附许可证、保留适用的 NOTICE 并标明修改。模型权重、训练数据和样例漫画各看自己的许可。[MangaForge 许可](../LICENSE) · [Apache-2.0 再分发条款](https://www.apache.org/licenses/LICENSE-2.0#redistribution)

## 二、每部小说的画面怎样定

建议在项目里加「改编设定 → 视觉设定」。一个小说项目保存一份当前采用的设定及历史版本。在导入时，模型可从原文提出建议并列出依据，作者可以套预设、改选项或补 TAG。预设展开后可逐项改，一个项目也可以同时有古代城市、异世界来客和现代回忆。Inkstone 已有可参考的字段，Toonflow 则示范了怎样把抽象的风格词写成能在画面中检查的细节。[Inkstone 视觉设定模型](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/schemas.py#L1382-L1501) · [Toonflow 全局美术设定](https://github.com/HBAI-Ltd/Toonflow-app/blob/2112d7cd65374d11ce67f64790705618c261f597/packages/skills/workflow/references/globalStyle.md#L7-L43)

| 用户能设什么 | 保存和使用方式 | 同一本虚构小说的例子 |
| --- | --- | --- |
| 世界、地域文化、时代和技术 | 分开选择或自填，允许全书默认、特定场景覆盖。用建筑、衣料、交通、照明等可见细节表达时代。 | 架空世界，仿宋海港，木船、油灯、木板栈桥。回忆中的现代车站只覆盖这一场。 |
| 族群、血统、体貌和服装 | 作品可说明哪些群体生活在这个世界。具体人物的族群与外观分别记在人物卡，注明「原文明确」「作者指定」或「待定」。只将与画面有关的特征传给模型。 | 作者为阿棠定稿为深棕肤色、短卷发。阿临有断眉和浅色长衫。其他人物按各自的原文描写和作者设定选角。 |
| 黑白、限色或全彩 | 将色彩模式与画法分别保存。黑白模式定义留白、黑块、网点明度。全彩可选肤色色样、场景色板和光线。 | 黑白版用稳定网点表现阿棠的肤色，剪影能分辨两人。全彩版用靛青与赭石区分港口轮廓和夜间灯光。 |
| 自由 TAG、排除项和风格参考 | 标签标注适用范围，可绑定全书、场景或人物。可选一张已采用的风格图。后端支持独立负面提示时再单列，否则改写成可见的正向描述。 | 全书「干笔线条」，海港「潮湿木纹、油灯」，揭晓家世时才启用「钱背家徽特写」。 |

**设定要能追溯到这一格用的是哪一版。** 原文写明的事件和特征随原文保存，作者补足或明确改编的设计另记版本。每格按所处场景、故事时间和人物状态选适用值。回忆里取少年定稿，面具揭开前取戴面具的参考图。书级设置修改后，先列出受影响的格和定稿，供作者选择重画范围。

现有 `story_bible.art_style` 来自漫画读图，理解任务会更新它，旧的世界观保存接口还会替换大部分顶层字段。建议给用户手工设定独立的 `visual_profile` 和按版本更新的接口。原有漫画项目继续使用已有的画风读取路径。[自动写入画风](../apps/api/app/services/understanding_service.py#L1185-L1202) · [世界观写入](../apps/api/app/services/memory_service.py#L210-L221) · [渲染读取画风](../apps/api/app/services/render_agent.py#L179-L193)

## 三、从原文生成可拆、可合的漫画

| 步骤 | 产物与设计决定 |
| --- | --- |
| **1. 导入并保留原文** | 第一版收 TXT、Markdown 和粘贴文本，预览章界并可修正。保留原文件及标准化文本版本、章、段落和字符区间。长章按场景或段落切块，模型读相邻少量上下文，同一段重复读到的事件按原文位置去重。 |
| **2. 理解小说** | 逐章提取事件、出场及别名、地点、道具状态、伏笔埋设与揭晓，并给每条记录附原句。跨章归并同一实体，保留名称相似但证据不足的候选。可疑线索先记为推测，读到呼应原句再记录进展或回收。区分原文事实与美术补充。新增章节复用前文的人物表、未解伏笔和有关原段。 |
| **3. 规划分话** | 支持指定「这几章改成 X 话」「每 X 章合成一话」及按目标页数自动建议。先安排必画事件、可压缩过场、揭晓时点，再分配页数。每话存有序的多个来源区间及取舍原因，可拖动断点重新预览。如果篇幅装不下，显示将被压缩的事件，允许调页数。 |
| **4. 原著改编分镜** | 给每页安排视觉动作、站位、留白、对白和翻页点。内心戏可用动作表达，必要时补短旁白。例如「他认出了钱，却没开口」可以画阿临的手停在缺口上，读者稍后才看到钱背。分镜格引用事件与原句，有意新增的转场注明为改编。 |
| **5. 出图、排版与回查** | 逐格解析可见资产与视觉版本，生成原画，再复用气泡、排版、候选切换和单格重画。读者可从伏笔或格跳到原文。重画沿用该格采用的版本，作者改计划、设定或参考图时只重算受影响部分。 |

**拆合示例。** 三章八页一话，可把「拾钱、拒收、辨认」放在同一话。相同三章改两话，第一话用第 1 章和第 2 章前半，以拒收作翻页悬念，第二话从第 2 章后半接第 3 章。第 2 章的两个区间分别属于两话。单独把一个长章改成两话也用同一机制。跳叙或回放可再次引用同一段，并标为回忆。这样作者换页数时还能逐项核对素材去向。

原文版本保存章段，事件和伏笔引用章段区间。改编方案保存每话的有序来源区间，各格再引用具体事件。原文与漫画各有自己的时间顺序。规划器可以读后文安排伏笔，逐格生图只读当格允许展示的描述和图片。仓库现有 `Episode` 面向漫画成品，`Pit` 的首次出场必须关联一个漫画话 ID。建议原著伏笔先挂原文，在相应漫画话建立后关联过去。漫画分支的原创情节也单独回写，原著事实可一直回查。[现有导入入口](../apps/api/app/routers/episodes.py#L85-L136) · [漫画伏笔外键](../apps/api/app/models/pit.py#L16-L32) · [已有续写提示](../apps/api/app/prompts/script_generate.py#L4-L27)

原文引用建议同时存段落 ID、原文版本、段内字符区间、引文及必要的前后文。服务端用切片验证引文，遇到重名或改稿导致的歧义时标为待核对。跨前后端约定 Unicode 码点计数，对带表情及生僻字的文本测试浏览器高亮。W3C 已定义按位置和按引文定位的表示法，Inkstone 的页级检查也有由服务端重取原句的实现。[W3C 位置选择器](https://www.w3.org/TR/annotation-model/#text-position-selector) · [W3C 引文选择器](https://www.w3.org/TR/annotation-model/#text-quote-selector) · [Inkstone 原句回读](https://github.com/phaethix/inkstone/blob/c7e1c939e12757ce1b25bea36d3d1751497169ee/core/screenwriter.py#L1120-L1146)

接入 MangaForge 时，可以让现有 `main_llm` 逐章理解和写改编分镜，沿用 `Storyboard` 的页、格和对白字段，再把通过检查的分镜交给现有 `image_gen`、渲染和排版任务。改编提示要告诉编剧可用的原文范围、必画事件和揭晓边界。长连载可按章缓存原文版本与提取结果，方案重排时复用原文分析。用户只做大纲时，流程在调用生图前即可结束。[模型角色](../apps/api/app/core/provider_runtime.py#L19) · [渲染任务入口](../workers/tasks/render.py#L123) · [排版任务入口](../workers/tasks/layout.py#L37)

## 四、哪些资产先画，哪一格传哪些图

| 处理方式 | 判断依据 | 例子 |
| --- | --- | --- |
| **先做设定图并锁定采用版** | 跨场景会反复辨认，或外观的一处差异会改变剧情。可先给少量候选，作者可任选、替换或上传现成图。 | 主角的脸及特定时期的装束，识破身份的缺角铜钱，关键逃生戏中必须固定的门窗布局。道具即使只出场一次也可能值得定稿。 |
| **首次出现时画，同场沿用** | 只在一场内要求连续，且出一张独立设计图的收益低。首个合适的格可作为同场后续格的参考，再次成为重要地点时可升为固定资产。 | 客栈柜台、两人对谈的包间。切场、换年代或换人物时重新选图，避免把上一格的人带过来。 |
| **格内描述，现场发挥** | 通用物件或背景对情节和辨认无影响。可以留下文字记录，普通镜头无需为其占用参考图名额。 | 远处的行人、竹篮、阴雨天的路面。抽象伏笔只记录原文与进展，出现可见载体时再决定是否做图。 |

例如「阿棠把铜钱交给阿临」这一格，渲染请求携带阿棠当前造型、阿临当前造型、铜钱的三张定稿图，提示中写清谁在左、谁在右、谁持物、缺口朝向。格内的竹篮只写入场景描述。下一格若只是铜钱特写，取铜钱图和本书画风即可。格外对白提到的角色也不占参考图名额。

仓库已有 `Asset`、多张 `AssetImage` 及每格传图能力。应用当前把每格参考图上限设为 8 张，其中风格资产最多取 1 张，其余每项最多取 2 张。建议依据后端真实容量优先保留本格必需的角色和剧情道具，再考虑环境、风格图和上一格。处于伪装、年龄或换装阶段时锁定具体图 ID。必需图超限时可重排为特写或拆格，并向作者显示原因。[资产类型](../apps/api/app/models/asset.py#L17-L29) · [资产图片](../apps/api/app/models/asset_image.py#L16-L24) · [应用参考图上限](../apps/api/app/services/render_agent.py#L28) · [当前选图及记录](../apps/api/app/services/render_agent.py#L538-L596)

## 五、图像技术怎么选

| 可选路径 | 对本项目的价值 | 建议 |
| --- | --- | --- |
| **官方多参考图 API** | MangaForge 的 Gemini 适配器已有逐张附上图像数据的请求路径。可以把当前项目的同一组人物和道具直接送给已配置、支持多图的官方模型。 | **用于首轮样片。** 先核对所选模型和配置中的官方端点，以同框双人、交接道具实测身份及位置。这个方案使用开发者 API 鉴权，试片单独核算调用费用。整条小说流程可以独立于 Google Flow 浏览器扩展运行。[Gemini 官方图像文档](https://ai.google.dev/gemini-api/docs/image-generation) · [本仓库适配器](../apps/api/app/core/image_backend.py#L346-L399) · [现行 Flow 提醒](../README.zh-CN.md#google-flow) |
| **本地扩散模型 + IP-Adapter** | 用图像作为扩散条件，Diffusers 有多参考图与区域遮罩示例。可把左右两个人的参考图分别绑定到对应区域，适合测同框串脸。 | **作为本地对照。** 固定基础模型、适配器权重及工作流，并检查图像条件接入采样器。腾讯 IP-Adapter 代码为 Apache-2.0。常见的 ComfyUI_IPAdapter_plus 节点是 GPLv3 且标为仅维护，可作为独立 ComfyUI 环境的可选节点。所选权重与基础模型的许可分别核对。[IP-Adapter 源码与许可](https://github.com/tencent-ailab/IP-Adapter/blob/62e4af9d0c1ac7d5f8dd386a0ccf2211346af1a2/LICENSE) · [Diffusers 多图和区域示例](https://huggingface.co/docs/diffusers/using-diffusers/ip_adapter#ip-adapter-masking) · [节点维护状态](https://github.com/cubiq/ComfyUI_IPAdapter_plus/blob/a0f451a5113cf9becb0847b92884cb10cbdec0ef/README.md#L7-L13) · [节点许可](https://github.com/cubiq/ComfyUI_IPAdapter_plus/blob/a0f451a5113cf9becb0847b92884cb10cbdec0ef/LICENSE) |
| **DiffSensei** · CVPR 2025 | 专门研究黑白漫画的多角色控制。演示代码把每个角色的图和位置框一一配对，另传对白框位置。这给了我们一个具体思路，能让画面给后续气泡留出空间。 | **作为黑白双人分镜的研究对照。** 首版可以先保存左右站位和气泡留白，待可用后端支持时传区域坐标。模型卡标 MIT，该源码快照根目录未见许可文件，作者另说明原始漫画图片未随数据发布。将分镜方法、源码、权重与原画的采用分别评估。[论文](https://openaccess.thecvf.com/content/CVPR2025/html/Wu_DiffSensei_Bridging_Multi-Modal_LLMs_and_Diffusion_Models_for_Customized_Manga_CVPR_2025_paper.html) · [参考图与位置实现](https://github.com/jianzongwu/DiffSensei/blob/9fed2ab50c89f19da12d7796edfa6a41eebf23c8/scripts/demo/gradio.py#L65-L94) · [数据发布说明](https://github.com/jianzongwu/DiffSensei/blob/9fed2ab50c89f19da12d7796edfa6a41eebf23c8/README.md#L102-L109) · [模型卡](https://huggingface.co/jianzongwu/DiffSensei) |

## 六、这次实际验证了什么

| 离线实验 | 可复现的输入与结果 | 对实现的影响 |
| --- | --- | --- |
| **中文原文精确定位** | LangExtract 1.7.2（Apache-2.0），输入「阿棠在渡口捡到一枚缺角铜钱。次日，她把缺角铜钱交给阿临。」按原文顺序预先给定五次提及。调用 `Resolver.align`，关闭模糊匹配和较短匹配。默认分词精确定位 **0/5**，显式选 `UnicodeTokenizer` 后 **5/5**。两次铜钱分别落在从 0 计的半开区间 `[9,13)` 和 `[19,23)`。 | 可把对齐器接在现有文本模型之后。这里验证了已知引文的定位，文学实体的抽取准确率仍需单独测。第一版用段内精确匹配覆盖简单情况，用这五处引文及其他歧义样本做回归测试，再决定是否引入整个库。[发布包](https://pypi.org/project/langextract/1.7.2/) · [分词器实现](https://github.com/google/langextract/blob/9ed9613d9d55b8d1b15d25a1a03a85184547d895/langextract/core/tokenizer.py) · [对齐器](https://github.com/google/langextract/blob/9ed9613d9d55b8d1b15d25a1a03a85184547d895/langextract/resolver.py) · [许可](https://github.com/google/langextract/blob/9ed9613d9d55b8d1b15d25a1a03a85184547d895/LICENSE) |
| **ComfyUI 的参考图有无进入工作流** | 对当前默认 `_build_workflow` 固定提示、尺寸、种子 7，分别输入空列表及两个参考文件名。两份节点图完全相同，均 7 个节点、0 个 `LoadImage`。另用带两个槽的自定义模板能替换出正确文件名。本项只组装节点图。 | 「上传成功」不足以说明画面使用了定稿。默认图可用于普通背景。有必需参考图的格应选能把图像条件连入采样器的工作流，记录该工作流版本，再以成图检查效果。[模板与默认工作流](../apps/api/app/core/image_backend.py#L819-L870) · [上传后组图](../apps/api/app/core/image_backend.py#L892-L903) |
| **OpenAI 兼容适配器的降级** | 在当前适配器接入内存测试客户端，传 2 张参考图，令编辑调用返回 `405 unsupported`。实际走了 1 次编辑、1 次纯文本生成。成功请求里没有图片参数，结果却仍记录 `references=2`、`endpoint=generations`。 | 必需图没有进入最终请求时，要让该格可重试并给出具体原因。普通格可显式允许纯文本。记录计划图 ID、最终发送图 ID、端点或工作流、采用图版本，再由视觉验收确认是否画对。[降级分支](../apps/api/app/core/image_backend.py#L169-L205) · [结果元数据](../apps/api/app/core/image_backend.py#L222-L231) |

三项结果均来自离线测试。双人同框的身份保持、黑白网点的稳定度、单话耗时和采用一格的真实成本，仍需在指定后端上生成样片才能回答。

## 七、先做哪一步，怎样决定是否扩到整本书

1. **先交付可编辑的分话预览。** 导入三章原创样稿，生成原文证据、资产清单、两种分话方案和本书视觉设定。作者可以改分界、改标签、把物件标为「须定稿」。跑通同一个长章拆两话和三章合一话，验证重排后引文仍可点击。
2. **再做两话成品。** 采用两名主要角色和一件剧情道具的定稿，在选定的官方直连接口或本地工作流上生成。接入已有的分镜、排版与单格重画。第一话能埋下铜钱，第二话能让读者认出同一枚钱，人物换衣前后仍认得出，才有继续扩大规模的理由。
3. **用同一份分镜比较收益。** 分别跑纯文字与按格选图两组，使用相同模型版本、尺寸、生成次数和支持时的种子，两组都覆盖黑白与全彩。预算允许时增加「所有可传图都传」组，检验多画、多传的边际收益。盲评时隐藏组别，随机顺序展示格图和定稿，也让读者按顺序读一遍成品检查叙事。

### 首轮样片的建议验收目标

| 指标 | 样片怎么判 |
| --- | --- |
| 原著与分话 | 选定的必画事件全部能从漫画格跳回正确原句。重大揭晓提前 0 次。拆合后，标为必须保留的段落均有去向。 |
| 人物、道具与画风 | 每种色彩模式至少标注 20 次主要人物出镜，盲评可正确辨认至少 18 次。逐一检查双人站位、肤色或对应网点、服饰阶段、铜钱缺口，并单列身份互换次数。黑白与全彩分别统计。 |
| 请求与故障恢复 | 含必需图的采用格，全部能查到具体图 ID 和最终请求路径。人为中断一次，重跑可复用已采用的设定图和已完成的格，失败范围能定位到单格。 |
| 时间与成本 | 分别记首话和复用设定后的第二话。单个采用格成本用文本、设定图、候选、废稿和重画的总费用除以最终采用格数。本地后端另记 GPU 时间。并列给出总墙钟时间、重画率、每格参考图数和实际改善的错误类型。 |

**扩到全书的判断依据**是同一原文能稳定重排、参考图确实改善人物或关键道具的一致性、首话设定投入能在后续复用。如果主要失败集中在引用错误，优先修原文与分镜的对应。如果请求已正确传图却仍频繁串脸，再投入区域控制或更换生图后端。这样第一轮就能看出工程时间和出图预算应花在哪里。
