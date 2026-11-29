import type { GeneratedImage, Storyboard } from '@/services/project'

export const PAGE_ART_LETTERING = '对白和气泡由本地排版添加。'
export const CONTINUE_PAGE_ART = `分镜确定后，生图模型按版式一次画出整页，每页提交一次漫画原画请求。${PAGE_ART_LETTERING}`

export function describePageArt(board?: Storyboard | null) {
    const pages = board?.pages?.filter((page) => page.panels?.length) ?? []
    if (!pages.length) return `生图模型按版式一次画出整页，每页提交一次漫画原画请求。${PAGE_ART_LETTERING}`
    const panelCount = pages.reduce((count, page) => count + page.panels.length, 0)
    return `共 ${pages.length} 页、${panelCount} 格。每页按指定版式一次画出整页，计划 ${pages.length} 次漫画原画请求，复用已有原画时会减少。${PAGE_ART_LETTERING}`
}

export function getSourcePageArt(image: GeneratedImage) {
    const path = image.meta?.page_art_path
    if (typeof path !== 'string' || !path) return null

    const pageNumber = image.meta?.page_number
    return {
        path,
        label: typeof pageNumber === 'number' ? `第 ${pageNumber} 页原画` : '整页原画',
    }
}
