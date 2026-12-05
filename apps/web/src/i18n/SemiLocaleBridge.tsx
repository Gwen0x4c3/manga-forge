import type { ReactNode } from 'react'
import { LocaleProvider } from '@douyinfe/semi-ui'
import zh_CN from '@douyinfe/semi-ui/lib/es/locale/source/zh_CN'
import en_US from '@douyinfe/semi-ui/lib/es/locale/source/en_US'
import { useTranslation } from 'react-i18next'

export function SemiLocaleBridge({ children }: { children: ReactNode }) {
    const { i18n } = useTranslation()
    return <LocaleProvider locale={i18n.resolvedLanguage === 'en-US' ? en_US : zh_CN}>
        {children}
    </LocaleProvider>
}
