import { Link } from 'react-router-dom'
import { Tag } from '@douyinfe/semi-ui'
import type { NovelFinding, NovelSeries } from '@/services/novel'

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
        (chapter) => [chapter.id, `${volume.title} · ${chapter.title}`] as const,
    )))

    return (
        <div className="space-y-4">
            {groups.map(({ kind, label }) => {
                const entries = findings.filter((item) => item.kind === kind)
                if (!entries.length) return null
                return (
                    <div key={kind} className="space-y-2">
                        <h3 className="m-0 text-sm font-semibold">{label} <span className="font-normal text-[var(--text-muted)]">{entries.length}</span></h3>
                        {entries.map((item) => (
                            <details key={item.id} className="rounded border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                                <summary className="cursor-pointer text-sm font-medium">
                                    {item.name} <span className="font-normal text-[var(--text-muted)]">· {item.evidence.length} 处原文</span>
                                </summary>
                                <p className="my-2 text-sm text-[var(--text-secondary)]">{item.description}</p>
                                <ul className="m-0 space-y-2 p-0 list-none">
                                    {item.evidence.map((evidence, index) => {
                                        const sourceLabel = chapterLabels.get(evidence.chapter_id)
                                        const text = `${sourceLabel || '原文章节'} · 第 ${evidence.paragraph_number} 段`
                                        const params = new URLSearchParams({
                                            tab: 'source', chapter: evidence.chapter_id, paragraph: String(evidence.paragraph_number),
                                        })
                                        return (
                                            <li key={index} className="border-t border-[var(--border)] pt-2 text-sm">
                                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                                    {sourceLabel && (onJump ? (
                                                        <button type="button" onClick={() => onJump(evidence.chapter_id, evidence.paragraph_number)} className="cursor-pointer border-0 bg-transparent p-0 text-[var(--accent)] hover:underline">{text}</button>
                                                    ) : (
                                                        <Link to={`/projects/${projectId}/novel?${params}`} className="text-[var(--accent)] hover:underline">{text}</Link>
                                                    ))}
                                                    {evidence.stage && clueStages[evidence.stage] && <Tag size="small">{clueStages[evidence.stage]}</Tag>}
                                                </div>
                                                <blockquote className="m-0 mt-1 border-l-2 border-[var(--border)] pl-2 text-[var(--text-secondary)]">{evidence.quote}</blockquote>
                                            </li>
                                        )
                                    })}
                                </ul>
                            </details>
                        ))}
                    </div>
                )
            })}
        </div>
    )
}
