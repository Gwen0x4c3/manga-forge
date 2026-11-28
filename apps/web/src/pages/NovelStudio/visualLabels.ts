import type { NovelVisualProfile } from '@/services/novel'

export const presetLabels: Record<NovelVisualProfile['style_preset'], string> = {
    anime_cel: '日系动画 · 赛璐璐',
    anime_key_visual: '日系动画 · 主视觉',
    custom: '自定义',
}

export const colorLabels: Record<NovelVisualProfile['color_mode'], string> = {
    color: '全彩',
    monochrome: '黑白',
    limited: '限定色',
}
