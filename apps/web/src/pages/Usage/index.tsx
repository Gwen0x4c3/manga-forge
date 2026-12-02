import { useTranslation } from 'react-i18next'
import UsagePanel from '@/components/UsagePanel'

export default function UsagePage() {
    const { t } = useTranslation('usage')
    return (
        <div className="space-y-8">
            <header className="space-y-1">
                <h1 className="text-[24px] font-semibold m-0 text-[var(--text-primary)]">
                    {t('title')}
                </h1>
                <p className="text-[14px] leading-relaxed m-0 max-w-[60ch] text-[var(--text-secondary)]">
                    {t('subtitle')}
                </p>
            </header>
            <UsagePanel />
        </div>
    )
}
