import type { NovelVisualProfile } from '@/services/novel'

/** i18n keys for the visual-profile enums; resolve with `t(key)` at render time so they follow the UI language. */
export const presetLabelKeys = {
    manga_ink: 'common:visual.preset.mangaInk',
    anime_cel: 'common:visual.preset.animeCel',
    anime_key_visual: 'common:visual.preset.animeKeyVisual',
    custom: 'common:visual.preset.custom',
} as const satisfies Record<NovelVisualProfile['style_preset'], string>

export const colorLabelKeys = {
    color: 'common:visual.colorMode.color',
    monochrome: 'common:visual.colorMode.monochrome',
    limited: 'common:visual.colorMode.limited',
} as const satisfies Record<NovelVisualProfile['color_mode'], string>

export const styleSourceLabelKeys = {
    book: 'common:visual.source.book',
    upload: 'common:visual.source.upload',
    official: 'common:visual.source.official',
    continuation: 'common:visual.source.continuation',
} as const

