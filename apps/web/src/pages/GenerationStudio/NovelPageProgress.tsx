import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Image, Progress, Select } from '@douyinfe/semi-ui'
import { useQuery } from '@tanstack/react-query'
import { generationService, storageFileUrl } from '@/services/project'
import type { GeneratedImage, GenerationRun, StoryboardPage } from '@/services/project'

const promptClass = 'my-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--bg-app)] p-3 text-xs'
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
    return <section aria-label="逐页生成进度" className="space-y-3 rounded border border-[var(--border)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>分镜已保存 {completed} / {planned || '…'} 页 · 已有整页原画 {art.size} 页</strong>
            {numbers.length > 0 && <Select size="small" aria-label="选择预览页" value={number}
                optionList={numbers.map(n => ({ value: n, label: `第 ${n} 页` }))}
                onChange={value => onSelectPage(Number(value))} />}
        </div>
        {writing && planned > 0 && <Progress percent={Math.round(100 * completed / planned)} aria-label="分镜生成进度" />}
        {writing && completed < planned && <div className="text-sm">
            {parent?.status === 'queued' ? '分镜任务排队中' : `正在编写第 ${completed + 1} 页分镜`} · 确认分镜后开始绘制
        </div>}
        {parent?.status === 'failed' && <div className="text-sm" role="alert">{parent.error}　<Link to={retryUrl}>打开方案重试</Link></div>}
        {page && <details onToggle={e => { if (e.currentTarget.open) onSelectPage(page.page_number) }}>
            <summary className="cursor-pointer">第 {number} 页分镜 · {page.panels.length} 格 · 查看画面与草稿提示词</summary>
            {page.panels.map((panel, i) => <div key={panel.panel_id} className="mt-2">
                <strong className="text-sm">第 {i + 1} 格　{panel.scene}</strong>
                <pre className={promptClass}>{panel.prompt}</pre>
            </div>)}
        </details>}
        {!receipt && page && <p className="text-xs text-[var(--text-secondary)]">这页只保留了分镜草稿，未记录当时的模型输入。</p>}
        {receipt && <details open={inspectRequest} onToggle={e => {
            setInspectRequest(e.currentTarget.open)
            if (e.currentTarget.open && number) onSelectPage(number)
        }}>
            <summary className="cursor-pointer">查看第 {number} 页实际分镜模型输入</summary>
            {inspectRequest && (request.data ? request.data.messages.map((message, i) =>
                <div key={i}><strong className="text-xs">{message.role}</strong><pre className={promptClass}>{message.content}</pre></div>)
                : <p>{request.isError ? '读取分镜请求失败' : '读取分镜请求中…'}</p>)}
        </details>}
        {inFlight && number === inFlight.page_number && <details>
            <summary className="cursor-pointer">第 {number} 页{drawing ? '正在绘制' : '绘制失败'} · 查看本次作画提示词</summary>
            <pre className={promptClass}>{inFlight.prompt}</pre>
            {inFlight.negative_prompt && <pre className={promptClass}>负面提示词 · {inFlight.negative_prompt}</pre>}
        </details>}
        {image && <div className="space-y-2">
            <Image src={storageFileUrl(String(image.meta!.page_art_path))} alt={`第 ${number} 页整页原画`}
                width={220} imgStyle={{ height: 'auto' }} />
            {typeof actualPrompt === 'string' && <details>
                <summary className="cursor-pointer">查看这张原画实际使用的整页提示词</summary>
                <pre className={promptClass}>{actualPrompt}</pre>
                {typeof image.meta?.submitted_negative_prompt === 'string' &&
                    <pre className={promptClass}>负面提示词 · {image.meta.submitted_negative_prompt}</pre>}
            </details>}
        </div>}
        {onPreview && !writing && pages.length > 0 && !drawing && parent?.status !== 'failed' && !art.size &&
            <button type="button" onClick={onPreview} className="text-sm text-[var(--accent)] underline">预览整页作画提示词和参考图</button>}
    </section>
}
