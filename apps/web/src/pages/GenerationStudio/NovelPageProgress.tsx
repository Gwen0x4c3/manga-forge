import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Image, Progress } from '@douyinfe/semi-ui'
import { useQuery } from '@tanstack/react-query'
import { generationService, storageFileUrl } from '@/services/project'
import type { GeneratedImage, GenerationRun, StoryboardPage } from '@/services/project'

const promptClass = 'my-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[var(--bg-elevated)] p-3 text-xs'
const cellBase = 'flex flex-col items-start gap-0.5 h-12 px-2 rounded-md border cursor-pointer transition-colors min-w-0'
const active = (run?: GenerationRun) => run?.status === 'queued' || run?.status === 'running'

export default function NovelPageProgress({ pages, runs, images, retryUrl, selected, onSelectPage, onPreview }: {
    pages: StoryboardPage[]
    runs: GenerationRun[]
    images: GeneratedImage[]
    retryUrl: string
    selected?: number
    onSelectPage: (pageNumber: number) => void
    onPreview?: () => void
}) {
    const [inspectRequest, setInspectRequest] = useState(false)
    const parent = runs.find(r => r.stage === 'novel_adapt')
    const render = runs.find(r => r.stage === 'render')
    const writing = active(parent) && (parent?.params?.phase === 'storyboard' || !parent?.params?.render)
    const drawing = active(render)
    const planned = parent?.status === 'succeeded' && pages.length ? pages.length
        : Math.max(pages.length, Number(parent?.params?.page_count || 0))
    const raw = render?.params?.current_page_request as { page_number: number; prompt: string; negative_prompt: string } | undefined
    const inFlight = drawing || render?.status === 'failed' ? raw : undefined
    const art = new Map<number, GeneratedImage>()
    for (const image of images) {
        if (typeof image.meta?.page_number === 'number' && typeof image.meta.page_art_path === 'string') {
            art.set(image.meta.page_number, image)
        }
    }
    const receipts = new Map<number, GenerationRun>()
    for (const run of runs) {
        if (run.stage !== 'novel_adapt' || run.params?.plan_id !== parent?.params?.plan_id) continue
        const recorded = run.params?.script_request_pages
        if (Array.isArray(recorded)) for (const n of recorded) {
            if (typeof n === 'number' && !receipts.has(n)) receipts.set(n, run)
        }
    }
    const numbers = [...new Set([...pages.map(p => p.page_number), ...art.keys(), ...receipts.keys(),
        ...(inFlight ? [inFlight.page_number] : [])])].sort((a, b) => a - b)
    const number = selected && numbers.includes(selected) ? selected
        : inFlight?.page_number ?? (writing ? pages.at(-1)?.page_number ?? numbers.at(-1) : numbers[0])
    const page = pages.find(p => p.page_number === number)
    const image = number ? art.get(number) : undefined
    const receipt = number ? receipts.get(number) : undefined
    const currentScriptRequest = Boolean(receipt && active(receipt) && number! > Number(receipt.params?.pages_completed || 0))
    const request = useQuery({
        queryKey: ['novel-script-request', receipt?.id, number, currentScriptRequest],
        queryFn: () => generationService.getStoryboardRequest(receipt!.id, number!),
        enabled: Boolean(inspectRequest && receipt && number),
        refetchInterval: inspectRequest && currentScriptRequest ? 3000 : false,
    })
    if (!parent && !pages.length && !art.size) return null
    const completed = Math.min(planned, Math.max(pages.length, writing ? Number(parent?.params?.pages_completed || 0) : 0))
    const actualPrompt = image?.meta?.submitted_prompt
    const cellState = (n: number) => {
        if (art.has(n)) return { text: '已有原画', border: 'var(--border)', color: 'var(--status-ok)' }
        if (inFlight && n === inFlight.page_number)
            return drawing ? { text: '绘制中', border: 'var(--status-warn)', color: 'var(--status-warn)' }
                : { text: '绘制失败', border: 'var(--status-danger)', color: 'var(--status-danger)' }
        if (pages.some(p => p.page_number === n)) return { text: '分镜', border: 'var(--border)', color: 'var(--text-secondary)' }
        return { text: '待写', border: 'var(--border)', color: 'var(--text-muted)' }
    }
    return <section aria-label="逐页生成进度" className="space-y-3 border border-[var(--border)] bg-[var(--bg-panel)] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px] font-semibold text-[var(--text-primary)]">
                <span className="mf-num">分镜已保存 {completed} / {planned || '…'} 页</span>
                <span className="mf-num font-normal text-[var(--text-secondary)]">已有整页原画 {art.size} 页</span>
            </strong>
        </div>
        {numbers.length > 0 && <div role="group" aria-label="选择预览页"
            className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1.5">
            {numbers.map(n => {
                const state = cellState(n)
                const isSel = n === number
                return <button key={n} type="button" aria-pressed={isSel} onClick={() => onSelectPage(n)}
                    className={`${cellBase} bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]`}
                    style={{ borderColor: state.border, outline: isSel ? '2px solid var(--accent)' : '2px solid transparent', outlineOffset: 1 }}>
                    <span className="mf-num text-[13px] text-[var(--text-primary)]">第 {n} 页</span>
                    <span className="text-[12px]" style={{ color: state.color }}>{state.text}</span>
                </button>
            })}
        </div>}
        {writing && planned > 0 && <Progress percent={Math.round(100 * completed / planned)} aria-label="分镜生成进度" />}
        {writing && completed < planned && <div className="flex flex-wrap items-baseline gap-x-3 text-[14px]">
            <span>{parent?.status === 'queued' ? '分镜任务排队中' : `正在编写第 ${completed + 1} 页分镜`}</span>
            <span className="text-[var(--text-secondary)]">确认分镜后开始绘制</span>
        </div>}
        {parent?.status === 'failed' && <div role="alert"
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md bg-[var(--status-danger-soft)] px-3 py-2 text-[14px] text-[var(--status-danger)]">
            <span>{parent.error}</span><Link to={retryUrl} className="mf-link">打开方案重试</Link>
        </div>}
        {page && <details onToggle={e => { if (e.currentTarget.open) onSelectPage(page.page_number) }}>
            <summary className="cursor-pointer text-[14px] text-[var(--text-primary)]">第 <span className="mf-num">{number}</span> 页分镜，<span className="mf-num">{page.panels.length}</span> 格，查看画面与草稿提示词</summary>
            {page.panels.map((panel, i) => <div key={panel.panel_id} className="mt-2">
                <strong className="text-[14px] font-semibold text-[var(--text-primary)]">第 <span className="mf-num">{i + 1}</span> 格，{panel.scene}</strong>
                <pre className={promptClass}>{panel.prompt}</pre>
            </div>)}
        </details>}
        {!receipt && page && <p className="text-[13px] text-[var(--text-secondary)]">这页只保留了分镜草稿，未记录当时的模型输入。</p>}
        {receipt && <details open={inspectRequest} onToggle={e => {
            setInspectRequest(e.currentTarget.open)
            if (e.currentTarget.open && number) onSelectPage(number)
        }}>
            <summary className="cursor-pointer text-[14px] text-[var(--text-primary)]">查看第 <span className="mf-num">{number}</span> 页实际分镜模型输入</summary>
            {inspectRequest && (request.data ? request.data.messages.map((message, i) =>
                <div key={i}><strong className="mf-label">{message.role}</strong><pre className={promptClass}>{message.content}</pre></div>)
                : <p>{request.isError ? '读取分镜请求失败' : '读取分镜请求中…'}</p>)}
        </details>}
        {inFlight && number === inFlight.page_number && <details>
            <summary className="cursor-pointer text-[14px] text-[var(--text-primary)]">第 <span className="mf-num">{number}</span> 页{drawing ? '正在绘制' : '绘制失败'}，查看本次作画提示词</summary>
            <pre className={promptClass}>{inFlight.prompt}</pre>
            {inFlight.negative_prompt && <pre className={promptClass}>负面提示词：{inFlight.negative_prompt}</pre>}
        </details>}
        {image && <div className="space-y-2">
            <div className="mf-paper-sheet rounded-[4px] w-[220px]">
                <Image src={storageFileUrl(String(image.meta!.page_art_path))} alt={`第 ${number} 页整页原画`}
                width={220} imgStyle={{ height: 'auto' }} className="mf-manga-img" />
            </div>
            {typeof actualPrompt === 'string' && <details>
                <summary className="cursor-pointer text-[14px] text-[var(--text-primary)]">查看这张原画实际使用的整页提示词</summary>
                <pre className={promptClass}>{actualPrompt}</pre>
                {typeof image.meta?.submitted_negative_prompt === 'string' &&
                    <pre className={promptClass}>负面提示词：{image.meta.submitted_negative_prompt}</pre>}
            </details>}
        </div>}
        {onPreview && !writing && pages.length > 0 && !drawing && parent?.status !== 'failed' && !art.size &&
            <button type="button" onClick={onPreview} className="mf-link text-[14px]">预览整页作画提示词和参考图</button>}
    </section>
}
