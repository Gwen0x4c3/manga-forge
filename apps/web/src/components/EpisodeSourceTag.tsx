import { Tag } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'

export default function EpisodeSourceTag({ source, linked }: { source: string; linked?: boolean }) {
    const { t } = useTranslation('projectDetail')
    if (source === 'novel' && linked) return <Tag color="cyan">{t('source.linked')}</Tag>
    if (source === 'novel') return <Tag color="purple">{t('source.novel')}</Tag>
    if (source === 'generated') return <Tag color="green">{t('source.generated')}</Tag>
    return <Tag color="blue">{t(source === 'import_mangadex' ? 'source.mangadexOriginal' : 'source.manga')}</Tag>
}
