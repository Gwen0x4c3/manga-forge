export const defaultNovelLanguage = 'zh-CN'

export const novelLanguages = [
    { value: 'zh-CN', label: '简体中文' },
    { value: 'zh-TW', label: '繁體中文' },
    { value: 'ja', label: '日本語' },
    { value: 'en', label: 'English' },
    { value: 'ko', label: '한국어' },
    { value: 'fr', label: 'Français' },
    { value: 'es', label: 'Español' },
    { value: 'de', label: 'Deutsch' },
]

export function novelLanguageLabel(value?: string) {
    const language = value || defaultNovelLanguage
    return novelLanguages.find((option) => option.value === language)?.label || language
}

export function normalizeNovelLanguage(value: string) {
    try {
        return Intl.getCanonicalLocales(value.trim())[0] || ''
    } catch {
        return ''
    }
}
