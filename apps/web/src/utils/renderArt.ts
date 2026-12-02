import type { GeneratedImage, Storyboard } from '@/services/project'
import i18n from '@/i18n'

/** Why the art model leaves speech balloons alone; appended to every page-art explanation. */
export function pageArtLettering() {
    return i18n.t('common:renderArt.lettering')
}

export function continuePageArt() {
    return i18n.t('common:renderArt.continuePage', { lettering: pageArtLettering() })
}

export function describePageArt(board?: Storyboard | null) {
    const pages = board?.pages?.filter((page) => page.panels?.length) ?? []
    if (!pages.length) return continuePageArt()
    const panelCount = pages.reduce((count, page) => count + page.panels.length, 0)
    return i18n.t('common:renderArt.describePage', { pages: pages.length, panels: panelCount, lettering: pageArtLettering() })
}

export function getSourcePageArt(image: GeneratedImage) {
    const path = image.meta?.page_art_path
    if (typeof path !== 'string' || !path) return null

    const pageNumber = image.meta?.page_number
    return {
        path,
        label: typeof pageNumber === 'number'
            ? i18n.t('common:renderArt.sourcePage', { number: pageNumber })
            : i18n.t('common:renderArt.sourcePageWhole'),
    }
}

