import type { ReactNode } from 'react'
import { LocaleProvider } from '@douyinfe/semi-ui'
import zh_CN from '@douyinfe/semi-ui/lib/es/locale/source/zh_CN'
import en_US from '@douyinfe/semi-ui/lib/es/locale/source/en_US'
import { useTranslation } from 'react-i18next'
import { activeLocale } from './index'

/**
 * Semi UI ships its own copy for built-in strings (pagination, pickers, modal buttons…).
 * Keep it in step with the app locale so those widgets follow the language switch too.
 *
 * The provider is keyed by locale on purpose: Semi components (e.g. Select) cache the label of
 * the selected option, so switching language in place would leave stale text behind. Remounting
 * the tree is the one reliable way to make every widget pick up the new language.
 */
export function SemiLocaleBridge({ children }: { children: ReactNode }) {
    useTranslation() // subscribe so the bridge re-renders on language change
    const locale = activeLocale()
    return (
        <LocaleProvider key={locale} locale={locale === 'en-US' ? en_US : zh_CN}>
            {children}
        </LocaleProvider>
    )
}
