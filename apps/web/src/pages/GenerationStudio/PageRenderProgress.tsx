import { Progress } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import type { GeneratedImage, GenerationRun, StoryboardPage } from '@/services/project'

export default function PageRenderProgress({ run, pages, planned, images }: {
    run?: GenerationRun
    pages: StoryboardPage[]
    planned?: number
    images: GeneratedImage[]
}) {
    const { t } = useTranslation('generate')
    const params = run?.params
    const pageNumbers = pages.filter(page => page.panels.length).map(page => page.page_number)
    const total = Number(params?.page_count) || pageNumbers.length || planned || 0
    const request = params?.current_page_request as { page_number?: number } | undefined
    const current = request?.page_number
    const preparing = params?.preparing_page_number
    const done = Array.isArray(params?.pages_done) ? new Set(params.pages_done) : undefined
    const proofs = params?.proof_results as Record<string, { status: string; evidence?: string }> | undefined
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
    let status: string = t('renderProgress.preparing')
    if (run?.status === 'failed') {
        const failed = current ?? preparing
        status = failed ? t('renderProgress.pageFailed', { page: failed }) : t('renderProgress.failed')
    } else if (run?.status === 'succeeded') status = t('renderProgress.done')
    else if (run?.status === 'queued') status = t('renderProgress.queued')
    else if (current && (done ? !done.has(current) : !pageNumbers.length || pageNumbers.indexOf(current) >= completed)) status = t('renderProgress.drawingPage', { page: current })
    else if (typeof preparing === 'number') status = t('renderProgress.preparingPage', { page: preparing })
    else if (total > 0 && completed === total) status = t('renderProgress.finishing')
    const cells = total > 0 && !pageNumbers.length
        ? Array.from({ length: total }, (_, i) => i + 1)
        : pageNumbers
    const cellState = (n: number) => {
        if (run?.status === 'succeeded' || (done ? done.has(n) : pageNumbers.indexOf(n) < completed && pageNumbers.indexOf(n) >= 0))
            return { text: t('renderProgress.cell.done'), border: 'var(--border)', color: 'var(--status-ok)' }
        if (run?.status === 'failed' && n === (current ?? preparing))
            return { text: t('renderProgress.cell.failed'), border: 'var(--status-danger)', color: 'var(--status-danger)' }
        if (n === current || n === preparing) return { text: t('renderProgress.cell.drawing'), border: 'var(--status-warn)', color: 'var(--status-warn)' }
        return { text: t('renderProgress.cell.pending'), border: 'var(--border)', color: 'var(--text-muted)' }
    }
    return <section aria-label={t('renderProgress.ariaLabel')} className="shrink-0 space-y-2 border-b border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2">
        <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 text-[14px]">
            <strong className="text-[var(--text-primary)]">{status}</strong>
            {total > 0 && <span className="flex items-baseline gap-x-3">
                <span className="mf-num">{t('renderProgress.completed', { completed, total })}</span>
                <span className="mf-num text-[var(--text-secondary)]">{percent}%</span>
            </span>}
        </div>
        {total > 0 && <Progress percent={percent} aria-label={t('renderProgress.progressAria')} />}
        {Array.isArray(params?.proof_pages) && params.proof_pages.length > 0 && (
            <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                <span>{t('progress.proofs', { pages: params.proof_pages.join(', '), used: Number(params.auto_redraws_used || 0), limit: Number(params.auto_redraw_limit) })}</span>
                {Object.entries(proofs || {}).map(([page, check]) => <p key={page} className="m-0">
                    {t('page.number', { number: page })} · {t(check.status === 'corrected' ? 'progress.corrected'
                        : check.status === 'passed' ? 'progress.verified' : check.status === 'reused' ? 'progress.reused'
                        : check.status === 'flagged' ? 'progress.flagged' : 'progress.unverified')}
                    {check.status === 'flagged' && check.evidence && ` · ${check.evidence}`}
                </p>)}
            </div>
        )}
        {cells.length > 0 && <details className="mf-page-progress">
            <summary>{t('renderProgress.details')}</summary>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-1">
            {cells.map(n => {
                const state = cellState(n)
                return <div key={n} className="h-7 px-2 rounded-[4px] border flex items-center justify-between gap-1 min-w-0"
                    style={{ borderColor: state.border }}>
                    <span className="mf-num text-[12px] text-[var(--text-primary)]">{n}</span>
                    <span className="text-[12px] truncate" style={{ color: state.color }}>{state.text}</span>
                </div>
            })}
            </div>
        </details>}
        {run?.status === 'failed' && run.error && <p className="m-0 text-[13px] text-[var(--status-danger)]">{run.error}</p>}
    </section>
}
