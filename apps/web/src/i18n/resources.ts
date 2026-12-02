import zhCommon from '@/locales/zh-CN/common.json'
import zhLayout from '@/locales/zh-CN/layout.json'
import zhHome from '@/locales/zh-CN/home.json'
import zhProjects from '@/locales/zh-CN/projects.json'
import zhProjectDetail from '@/locales/zh-CN/projectDetail.json'
import zhEpisode from '@/locales/zh-CN/episode.json'
import zhGenerate from '@/locales/zh-CN/generate.json'
import zhModels from '@/locales/zh-CN/models.json'
import zhUsage from '@/locales/zh-CN/usage.json'
import zhNovel from '@/locales/zh-CN/novel.json'
import zhNovelPlanning from '@/locales/zh-CN/novelPlanning.json'
import zhStoryAtlas from '@/locales/zh-CN/storyAtlas.json'
import zhMangadex from '@/locales/zh-CN/mangadex.json'
import enCommon from '@/locales/en-US/common.json'
import enLayout from '@/locales/en-US/layout.json'
import enHome from '@/locales/en-US/home.json'
import enProjects from '@/locales/en-US/projects.json'
import enProjectDetail from '@/locales/en-US/projectDetail.json'
import enEpisode from '@/locales/en-US/episode.json'
import enGenerate from '@/locales/en-US/generate.json'
import enModels from '@/locales/en-US/models.json'
import enUsage from '@/locales/en-US/usage.json'
import enNovel from '@/locales/en-US/novel.json'
import enNovelPlanning from '@/locales/en-US/novelPlanning.json'
import enStoryAtlas from '@/locales/en-US/storyAtlas.json'
import enMangadex from '@/locales/en-US/mangadex.json'

/** All UI strings, keyed by locale then namespace; `zh-CN` is the fallback and the type source. */
export const resources = {
    'zh-CN': {
        common: zhCommon,
        layout: zhLayout,
        home: zhHome,
        projects: zhProjects,
        projectDetail: zhProjectDetail,
        episode: zhEpisode,
        generate: zhGenerate,
        models: zhModels,
        usage: zhUsage,
        novel: zhNovel,
        novelPlanning: zhNovelPlanning,
        storyAtlas: zhStoryAtlas,
        mangadex: zhMangadex,
    },
    'en-US': {
        common: enCommon,
        layout: enLayout,
        home: enHome,
        projects: enProjects,
        projectDetail: enProjectDetail,
        episode: enEpisode,
        generate: enGenerate,
        models: enModels,
        usage: enUsage,
        novel: enNovel,
        novelPlanning: enNovelPlanning,
        storyAtlas: enStoryAtlas,
        mangadex: enMangadex,
    },
}
