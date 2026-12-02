import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Tag } from '@douyinfe/semi-ui'
import type { NovelFinding, NovelSeries } from '@/services/novel'
import { Chevron, summaryClass } from './fields'

const groups = [
    { kind: 'fact', labelKey: 'finding.kind.fact' },
    { kind: 'foreshadow', labelKey: 'finding.kind.foreshadow' },
    { kind: 'character', labelKey: 'finding.kind.character' },
    { kind: 'location', labelKey: 'finding.kind.location' },
    { kind: 'item', labelKey: 'finding.kind.item' },
] as const

const clueStages = {
    planted: 'finding.stage.planted',
    echoed: 'finding.stage.echoed',
    resolved: 'finding.stage.resolved',
} as const

export default function SourceFindings({ projectId, series, findings, onJump }: {
    projectId: string
    series: NovelSeries
    findings: NovelFinding[]
    onJump?: (chapterId: string, paragraph: number) => void
}) {
    const { t } = useTranslation('novel')
    const chapterLabels = new Map(series.volumes.flatMap((volume) => volume.chapters.map(
        (chapter) => [chapter.id, { volume: volume.title, chapter: chapter.title }] as const,
    )))

    return (
        <div className="space-y-6">
            {groups.map(({ kind, labelKey }) => {
                const entries = findings.filter((item) => item.kind === kind)
                if (!entries.length) return null
                return (
                    <section key={kind} className="space-y-0">
                        <h3 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                            <span>{t(labelKey)}</span>
                            <span className="mf-label mf-num">{entries.length}</span>
                        </h3>
                        <ul className="m-0 list-none p-0">
                            {entries.map((item) => (
                                <li key={item.id} className="border-t border-[var(--border)] first:border-t-0">
                                    <details className="group">
                                        <summary className={`${summaryClass} py-2 text-[14px] font-medium`}>
                                            <Chevron />
                                            <span>{item.name}</span>
                                            <span className="mf-label mf-num">{t('finding.evidenceCount', { count: item.evidence.length })}</span>
                                        </summary>
                                        <p className="mb-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{item.description}</p>
                                        <ul className="m-0 mb-3 list-none space-y-2 p-0">
                                            {item.evidence.map((evidence, index) => {
                                                const source = chapterLabels.get(evidence.chapter_id)
                                                const params = new URLSearchParams({
                                                    tab: 'source', chapter: evidence.chapter_id, paragraph: String(evidence.paragraph_number),
                                                })
                                                const place = (
                                                    <>
                                                        {source && <span>{source.volume}</span>}
                                                        {source && <span>{source.chapter}</span>}
                                                        <span>{t('paragraph.numbered', { number: evidence.paragraph_number })}</span>
                                                    </>
                                                )
                                                return (
                                                    <li key={index} className="text-[13px]">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            {source && (onJump ? (
                                                                <button type="button" onClick={() => onJump(evidence.chapter_id, evidence.paragraph_number)}
                                                                    className="mf-link flex cursor-pointer flex-wrap gap-x-2 border-0 bg-transparent p-0 text-[13px]">{place}</button>
                                                            ) : (
                                                                <Link to={`/projects/${projectId}/novel?${params}`} className="mf-link flex flex-wrap gap-x-2 text-[13px]">{place}</Link>
                                                            ))}
                                                            {evidence.stage && evidence.stage in clueStages && <Tag size="small">{t(clueStages[evidence.stage as keyof typeof clueStages])}</Tag>}
                                                        </div>
                                                        <blockquote className="m-0 mt-1 border-l-2 pl-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]"
                                                            style={{ borderColor: 'var(--border)' }}>{evidence.quote}</blockquote>
                                                    </li>
                                                )
                                            })}
                                        </ul>
                                    </details>
                                </li>
                            ))}
                        </ul>
                    </section>
                )
            })}
        </div>
    )
}
