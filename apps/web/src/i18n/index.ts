import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { resources } from './resources'

export const LOCALE_KEY = 'mf-locale'
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const
export type Locale = (typeof SUPPORTED_LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'zh-CN'

/** Every namespace we ship; `common` is the default for bare `useTranslation()`. */
export const NAMESPACES = Object.keys(resources[DEFAULT_LOCALE]) as Array<keyof (typeof resources)[typeof DEFAULT_LOCALE]>

/**
 * Browsers report bare tags or other regions (`en`, `en-GB`, `zh-TW`). Fold each onto the
 * locale we actually ship so detection never falls through to the default by accident.
 */
function toSupportedLocale(lng: string): string {
    const language = lng.toLowerCase().split(/[-_]/)[0]
    if (language === 'en') return 'en-US'
    if (language === 'zh') return 'zh-CN'
    return lng
}

void i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
        resources,
        ns: NAMESPACES,
        defaultNS: 'common',
        supportedLngs: SUPPORTED_LOCALES,
        fallbackLng: DEFAULT_LOCALE,
        load: 'currentOnly',
        // React escapes interpolated values itself; skipping i18next's escaping keeps
        // `<strong>`-style markup in translations working via <Trans>.
        interpolation: { escapeValue: false },
        returnNull: false,
        detection: {
            order: ['localStorage', 'navigator', 'htmlTag'],
            lookupLocalStorage: LOCALE_KEY,
            caches: ['localStorage'],
            convertDetectedLanguage: toSupportedLocale,
        },
    })

/** The locale actually in use, with region (`zh-CN` / `en-US`), for Intl and `lang` attributes. */
export function activeLocale(): Locale {
    return i18n.resolvedLanguage === 'en-US' ? 'en-US' : 'zh-CN'
}

export function changeLocale(locale: Locale) {
    return i18n.changeLanguage(locale)
}

function applyLocaleToDocument() {
    if (typeof document === 'undefined') return
    const locale = activeLocale()
    document.documentElement.lang = locale
    document.title = i18n.t('common:app.title')
    document.querySelector('meta[name="description"]')?.setAttribute('content', i18n.t('common:app.description'))
}

i18n.on('languageChanged', applyLocaleToDocument)
applyLocaleToDocument()

declare module 'i18next' {
    interface CustomTypeOptions {
        defaultNS: 'common'
        resources: typeof resources['zh-CN']
    }
}

export default i18n
