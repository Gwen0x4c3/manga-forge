import { Link } from 'react-router-dom'
import { Tag } from '@douyinfe/semi-ui'
import type { NovelFinding, NovelSeries } from '@/services/novel'
import { Chevron, summaryClass } from './fields'

const groups = [
    { kind: 'fact', label: '原著事实' },
    { kind: 'foreshadow', label: '原著伏笔' },
    { kind: 'character', label: '人物' },
    { kind: 'location', label: '场景' },
    { kind: 'item', label: '道具' },
]

const clueStages: Record<string, string> = {
    planted: '铺设',
    echoed: '呼应',
    resolved: '回收',
}

export default function SourceFindings({ projectId, series, findings, onJump }: {
    projectId: string
    series: NovelSeries
    findings: NovelFinding[]
    onJump?: (chapterId: string, paragraph: number) => void
}) {
    const chapterLabels = new Map(series.volumes.flatMap((volume) => volume.chapters.map(
        (chapter) => [chapter.id, { volume: volume.title, chapter: chapter.title }] as const,
    )))

    return (
        <div className="space-y-6">
            {groups.map(({ kind, label }) => {
                const entries = findings.filter((item) => item.kind === kind)
                if (!entries.length) return null
                return (
                    <section key={kind} className="space-y-0">
                        <h3 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                            <span>{label}</span>
                            <span className="mf-label mf-num">{entries.length}</span>
                        </h3>
                        <ul className="m-0 list-none p-0">
                            {entries.map((item) => (
                                <li key={item.id} className="border-t border-[var(--border)] first:border-t-0">
                                    <details className="group">
                                        <summary className={`${summaryClass} py-2 text-[14px] font-medium`}>
                                            <Chevron />
                                            <span>{item.name}</span>
                                            <span className="mf-label mf-num">{item.evidence.length} 处原文</span>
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
                                                        <span>第 <span className="mf-num">{evidence.paragraph_number}</span> 段</span>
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
                                                            {evidence.stage && clueStages[evidence.stage] && <Tag size="small">{clueStages[evidence.stage]}</Tag>}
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
