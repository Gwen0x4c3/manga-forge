import { useTranslation } from 'react-i18next'
import UsagePanel from '@/components/UsagePanel'
import PageHeader from '@/layouts/PageHeader'

export default function UsagePage() {
    const { t } = useTranslation('usage')
    return (
        <div className="mf-usage-page">
            <PageHeader title={t('title')} description={t('subtitle')} />
            <UsagePanel />
        </div>
    )
}
