import { Link } from 'react-router-dom'
import type { NovelSourceRange } from '@/services/novel'

export default function NovelSourceLinks({ projectId, sources }: { projectId: string; sources: NovelSourceRange[] }) {
    if (sources.length === 0) return null
    return (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-[var(--text-muted)]">原文依据</span>
            {sources.map(({ chapter_id, start, end }) => (
                <Link
                    key={`${chapter_id}-${start}-${end}`}
                    to={`/projects/${projectId}/novel?tab=source&chapter=${encodeURIComponent(chapter_id)}&paragraph=${start}&end=${end}`}
                    className="mf-link"
                >
                    {start === end ? `第 ${start} 段` : `第 ${start} 至 ${end} 段`}
                </Link>
            ))}
        </div>
    )
}
