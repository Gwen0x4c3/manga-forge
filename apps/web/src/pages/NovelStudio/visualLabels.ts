import type { NovelVisualProfile } from '@/services/novel'

export const presetLabels: Record<NovelVisualProfile['style_preset'], string> = {
    manga_ink: '日漫内页（人物墨线）',
    anime_cel: '日系动画（赛璐璐）',
    anime_key_visual: '日系动画（主视觉）',
    custom: '自定义',
}

export const colorLabels: Record<NovelVisualProfile['color_mode'], string> = {
    color: '全彩',
    monochrome: '黑白',
    limited: '限定色',
}

export const styleSourceLabels = {
    book: '原著',
    upload: '上传',
    official: '漫画原作',
    continuation: '上一话续画成稿',
} as const
