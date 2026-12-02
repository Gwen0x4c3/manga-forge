import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { NovelSourceRange } from '@/services/novel'

export default function NovelSourceLinks({ projectId, sources }: { projectId: string; sources: NovelSourceRange[] }) {
    const { t } = useTranslation('projectDetail')
    if (sources.length === 0) return null
    return (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-[var(--text-muted)]">{t('sourceLinks.label')}</span>
            {sources.map(({ chapter_id, start, end }) => (
                <Link
                    key={`${chapter_id}-${start}-${end}`}
                    to={`/projects/${projectId}/novel?tab=source&chapter=${encodeURIComponent(chapter_id)}&paragraph=${start}&end=${end}`}
                    className="mf-link"
                >
                    {start === end ? t('sourceLinks.paragraph', { number: start }) : t('sourceLinks.paragraphRange', { start, end })}
                </Link>
            ))}
        </div>
    )
}
