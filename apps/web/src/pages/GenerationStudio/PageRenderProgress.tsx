import { Progress } from '@douyinfe/semi-ui'
import type { GeneratedImage, GenerationRun, StoryboardPage } from '@/services/project'

export default function PageRenderProgress({ run, pages, planned, images }: {
    run?: GenerationRun
    pages: StoryboardPage[]
    planned?: number
    images: GeneratedImage[]
}) {
    const params = run?.params
    const pageNumbers = pages.filter(page => page.panels.length).map(page => page.page_number)
    const total = Number(params?.page_count) || pageNumbers.length || planned || 0
    const request = params?.current_page_request as { page_number?: number } | undefined
    const current = request?.page_number
    const preparing = params?.preparing_page_number
    // Workers already running before page counters were added still publish page requests
    // and save each page atomically. Only use images belonging to this render attempt.
    let completed = 0
    if (run?.status === 'succeeded') completed = total
    else if (typeof params?.pages_completed === 'number') completed = params.pages_completed
    else if (run) {
        const saved = new Set(images.filter(image => image.generation_run_id === run.id && image.meta?.page_art_path)
            .map(image => image.meta?.page_number))
        completed = Math.max(current ? pageNumbers.indexOf(current) : 0,
            pageNumbers.findLastIndex(n => saved.has(n)) + 1)
    }
    completed = Math.min(completed, total)
    const percent = total > 0 ? Math.floor(100 * completed / total) : 0
    let status = '正在准备绘制'
    if (run?.status === 'failed') {
        const failed = current ?? preparing
        status = failed ? `第 ${failed} 页绘制失败` : '绘制失败'
    } else if (run?.status === 'succeeded') status = '整话原画已完成'
    else if (run?.status === 'queued') status = '绘制任务排队中'
    else if (current && (!pageNumbers.length || pageNumbers.indexOf(current) >= completed)) status = `正在绘制第 ${current} 页`
    else if (typeof preparing === 'number') status = `正在准备第 ${preparing} 页素材`
    else if (total > 0 && completed === total) status = '正在收尾'
    const cells = total > 0 && !pageNumbers.length
        ? Array.from({ length: total }, (_, i) => i + 1)
        : pageNumbers
    const cellState = (n: number) => {
        if (run?.status === 'succeeded' || pageNumbers.indexOf(n) < completed && pageNumbers.indexOf(n) >= 0)
            return { text: '已完成', border: 'var(--border)', color: 'var(--status-ok)' }
        if (run?.status === 'failed' && n === (current ?? preparing))
            return { text: '失败', border: 'var(--status-danger)', color: 'var(--status-danger)' }
        if (n === current || n === preparing) return { text: '绘制中', border: 'var(--status-warn)', color: 'var(--status-warn)' }
        return { text: '待绘制', border: 'var(--border)', color: 'var(--text-muted)' }
    }
    return <section aria-label="整页绘制进度" className="shrink-0 space-y-2 border-b border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2">
        <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 text-[14px]">
            <strong className="text-[var(--text-primary)]">{status}</strong>
            {total > 0 && <span className="flex items-baseline gap-x-3">
                <span className="mf-num">已完成 {completed} / {total} 页</span>
                <span className="mf-num text-[var(--text-secondary)]">{percent}%</span>
            </span>}
        </div>
        {total > 0 && <Progress percent={percent} aria-label="整页绘制完成比例" />}
        {cells.length > 0 && <div className="grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-1">
            {cells.map(n => {
                const state = cellState(n)
                return <div key={n} className="h-7 px-2 rounded-[4px] border flex items-center justify-between gap-1 min-w-0"
                    style={{ borderColor: state.border }}>
                    <span className="mf-num text-[12px] text-[var(--text-primary)]">{n}</span>
                    <span className="text-[12px] truncate" style={{ color: state.color }}>{state.text}</span>
                </div>
            })}
        </div>}
        {run?.status === 'failed' && run.error && <p className="m-0 text-[13px] text-[var(--status-danger)]">{run.error}</p>}
    </section>
}
