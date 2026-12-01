import { useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Image, Modal, Select, TextArea, Toast } from '@douyinfe/semi-ui'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { novelService } from '@/services/novel'
import type { NovelPanelReference, NovelPanelRenderPreview, NovelRenderPreview } from '@/services/novel'
import { episodeService, generationService, isSampleRender, storageFileUrl } from '@/services/project'
import type { GenerationRun, PanelBoxItem, Storyboard, StoryboardPage, StoryboardPanel } from '@/services/project'
import AssetReadiness from './AssetReadiness'
import { Chevron, Field, summaryClass, TextSkeleton } from './fields'
import { describePageArt } from '@/utils/renderArt'
import { styleSourceLabels } from './visualLabels'

const layoutLabels: Record<string, string> = {
    splash: '整页单格',
    '2_cinematic': '宽银幕双格',
    '2_vertical': '上下双格',
    '3_panels': '上 1 下 2',
    '3_reaction_strip': '大格、窄反应格、收束格',
    '3_vertical': '纵向三格',
    '2x2': '两排双格',
    '4_manga_dynamic': '不对称四格',
    '5_panels': '五格蒙太奇',
    '6_panels': '三排双格',
    '7_panels': '两格、两格、三格',
}

const PAGE_ROW_GRID = 'grid grid-cols-[16px_64px_minmax(0,1fr)_minmax(0,72px)_minmax(0,120px)_40px] items-center gap-x-3'
const ROW_SUMMARY_CLASS = 'list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none'

function PageMap({ page, boxes, sectionId }: { page: StoryboardPage; boxes: PanelBoxItem[]; sectionId: string }) {
    return (
        <div className="shrink-0 sm:sticky sm:top-3">
            <div aria-label={`第 ${page.page_number} 页画格位置`} className="relative aspect-[2/3] w-24 rounded-md border border-[var(--border)] bg-[var(--bg-panel)]">
                {boxes.map((box) => {
                    const index = page.panels.findIndex((panel) => panel.panel_id === box.panel_id)
                    if (index === -1) return null
                    return (
                        <button type="button" key={box.panel_id} aria-label={`查看第 ${index + 1} 格`}
                            className="absolute cursor-pointer rounded-sm border border-[var(--border)] bg-transparent text-[12px] text-[var(--accent)] transition-colors hover:border-current"
                            style={{ left: `${box.x_pct * 100}%`, top: `${box.y_pct * 100}%`, width: `${box.w_pct * 100}%`, height: `${box.h_pct * 100}%` }}
                            onClick={() => document.getElementById(`${sectionId}-${box.panel_id}`)?.scrollIntoView({ block: 'start' })}>
                            <span className="mf-num">{index + 1}</span>
                        </button>
                    )
                })}
            </div>
        </div>
    )
}

function PanelReferences({ panel, preview, options, onChange }: {
    panel: StoryboardPanel
    preview: NovelPanelRenderPreview
    options: NovelRenderPreview
    onChange: (changes: Partial<StoryboardPanel>) => void
}) {
    const assets = panel.novel_reference_assets ?? preview.references.flatMap((ref) =>
        ref.kind === 'asset' && ref.asset_id ? [{ asset_id: ref.asset_id, image_id: ref.image_id, role: ref.role }] : [],
    )
    const styles = panel.novel_style_reference_ids ?? preview.references.flatMap((ref) =>
        ref.kind === 'style' && ref.style_reference_id ? [ref.style_reference_id] : [],
    )
    const remainingAssets = options.asset_options.filter((asset) => !assets.some((ref) => ref.asset_id === asset.asset_id))

    return (
        <details className="group">
            <summary className={`${summaryClass} h-8 text-[13px] font-medium`}>
                <Chevron />
                <span>编辑参考图</span>
            </summary>
            <div className="space-y-2 pb-1">
                {assets.map((ref, index) => {
                    const asset = options.asset_options.find((item) => item.asset_id === ref.asset_id)
                    return (
                        <div className="flex flex-wrap items-center gap-2" key={ref.asset_id}>
                            <span className="text-[14px]">{asset?.label ?? ref.asset_id}</span>
                            <Select size="small" aria-label={`${asset?.label ?? '资产'}参考图`} value={ref.image_id ?? ''}
                                optionList={[
                                    { value: '', label: '自动选择或绘制' },
                                    ...((asset?.images ?? []).map((image) => ({ value: image.image_id, label: image.label }))),
                                ]}
                                onChange={(value) => onChange({
                                    novel_reference_assets: assets.map((item, offset) => offset === index ? { asset_id: ref.asset_id, image_id: String(value || '') || null } : item),
                                })}
                            />
                            <Button size="small" type="danger"
                                onClick={() => onChange({ novel_reference_assets: assets.filter((_, offset) => offset !== index) })}>移除此资产图</Button>
                        </div>
                    )
                })}
                {remainingAssets.length > 0 && <Select size="small" aria-label="添加资产参考图" placeholder="添加资产参考图" value={undefined}
                    optionList={remainingAssets.map((asset) => ({ value: asset.asset_id, label: asset.label }))}
                    onChange={(value) => onChange({ novel_reference_assets: [...assets, { asset_id: String(value), image_id: null }] })} />}
                <Field label="画风参考图">
                    <Select size="small" multiple value={styles}
                        optionList={options.style_options.map((style) => ({ value: style.id, label: `${style.filename} · ${styleSourceLabels[style.source]}` }))}
                        onChange={(value) => onChange({ novel_style_reference_ids: value as string[] })} />
                </Field>
                {(panel.novel_reference_assets !== undefined || panel.novel_style_reference_ids !== undefined) && (
                    <Button size="small" theme="light" onClick={() => onChange({ novel_reference_assets: undefined, novel_style_reference_ids: undefined })}>恢复自动参考图</Button>
                )}
            </div>
        </details>
    )
}

function ReferenceImages({ references, emptyLabel }: { references: NovelPanelReference[]; emptyLabel: string }) {
    return (
        <div className="space-y-2">
            <h6 className="m-0 text-[13px] font-medium">参考图</h6>
            {references.length === 0 ? <p className="m-0 text-[13px] leading-5 text-[var(--text-secondary)]">{emptyLabel}</p> : (
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                    {references.map((ref, offset) => (
                        <li className="max-w-36 text-[12px] leading-4" key={offset}>
                            {ref.image_url ? (
                                <a href={ref.image_url} target="_blank" rel="noreferrer" className="mf-link block space-y-1">
                                    <img src={ref.image_url} alt={ref.label} className="h-20 w-full rounded-md bg-[var(--bg-panel)] object-contain" loading="lazy" />
                                    <span>{ref.label}</span>
                                </a>
                            ) : (
                                <span className="inline-flex flex-wrap gap-x-2 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] p-2">
                                    <span>{ref.label}</span>
                                    <span className="text-[var(--text-secondary)]">{ref.pending ? '确认后绘制参考图' : '暂无参考图'}</span>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

function ReviewPanel({ id, projectId, panel, index, preview, editable, onChange }: {
    id: string
    projectId: string
    panel: StoryboardPanel
    index: number
    preview: NovelRenderPreview | undefined
    editable: boolean
    onChange: (changes: Partial<StoryboardPanel>) => void
}) {
    const actual = preview?.panels.find((item) => item.panel_id === panel.panel_id)
    return (
        <article id={id} className="mf-well scroll-mt-16 space-y-2 p-3">
            <h5 className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px] font-semibold">
                <span>格 <span className="mf-num">{index + 1}</span></span>
                <span className="font-medium">{panel.scene}</span>
            </h5>
            {panel.camera && <p className="m-0 text-[12px] leading-4 text-[var(--text-secondary)]">镜头：{panel.camera}</p>}
            <NovelSourceLinks projectId={projectId} sources={panel.source_refs || []} />
            {panel.dialogue?.length > 0 && (
                <ul className="m-0 list-none space-y-1 p-0 text-[14px] leading-[1.6] text-[var(--text-secondary)]">
                    {panel.dialogue.map((line, offset) => (
                        <li key={offset} className="flex flex-wrap gap-x-2">
                            {line.speaker && <span className="font-medium text-[var(--text-primary)]">{line.speaker}</span>}
                            <span>{line.text}</span>
                        </li>
                    ))}
                </ul>
            )}
            {editable && (
                <>
                    <Field label="分镜绘制提示词">
                        <TextArea value={panel.prompt} rows={3} onChange={(prompt) => onChange({ prompt })} />
                    </Field>
                    <Field label="分镜负面提示词">
                        <TextArea value={panel.negative_prompt ?? ''} rows={2}
                            onChange={(negative_prompt) => onChange({ negative_prompt })} />
                    </Field>
                </>
            )}
            {actual && preview && (
                <>
                    <details open className="group">
                        <summary className={`${summaryClass} h-8 text-[13px] font-medium`}>
                            <Chevron />
                            <span>本格绘制描述</span>
                        </summary>
                        <div className="space-y-2 pb-1">
                            <p className="m-0 whitespace-pre-wrap break-words text-[14px] leading-[1.7]">{actual.prompt}</p>
                            {actual.negative_prompt && (
                                <p className="m-0 whitespace-pre-wrap break-words text-[13px] leading-[1.6] text-[var(--text-secondary)]">负面提示词：{actual.negative_prompt}</p>
                            )}
                        </div>
                    </details>
                    <ReferenceImages references={actual.references} emptyLabel="此格没有参考图。" />
                    {editable && <PanelReferences panel={panel} preview={actual} options={preview} onChange={onChange} />}
                </>
            )}
        </article>
    )
}

export function ReviewForm({ projectId, sourceSeriesId, episodeId, title, memoryId, initial, disabled, canRender, onRender, pageNumber, allowSample = false }: {
    projectId: string
    sourceSeriesId?: string
    episodeId: string
    title: string
    memoryId: string
    initial: Storyboard
    disabled: boolean
    canRender: boolean
    pageNumber?: number
    allowSample?: boolean
    onRender: (memoryId: string) => Promise<unknown>
}) {
    const sectionId = useId()
    const savedMemoryId = useRef(memoryId)
    const [draft, setDraft] = useState(initial)
    const [refreshed, setRefreshed] = useState<{ board: Storyboard; preview: NovelRenderPreview }>()
    const [confirming, setConfirming] = useState(false)
    const queryClient = useQueryClient()
    const current = draft === (refreshed?.board ?? initial)
    const initialPreview = useQuery({
        queryKey: ['novel-render-preview', episodeId, memoryId],
        queryFn: () => novelService.renderPreview(episodeId, initial),
        refetchOnWindowFocus: false,
    })
    const refresh = useMutation({
        mutationFn: (board: Storyboard) => novelService.renderPreview(episodeId, board),
        onSuccess: (preview, board) => setRefreshed({ board, preview }),
    })
    const preview = refreshed?.preview ?? initialPreview.data
    const previewUnavailable = refresh.isError || !preview && initialPreview.isError
    const previewLoading = initialPreview.isFetching || refresh.isPending
    const panelPreviews = new Map(preview?.panels.map((panel) => [panel.panel_id, panel]))
    const save = useMutation({
        mutationFn: async () => {
            if (!current || !preview) await novelService.renderPreview(episodeId, draft)
            return generationService.updateStoryboard(episodeId, draft, savedMemoryId.current)
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            Toast.success('分镜已保存')
        },
    })
    const prepareRenderStoryboard = async () => {
        const board = {
            ...draft,
            pages: draft.pages.map((page) => ({
                ...page,
                panels: page.panels.map((panel) => {
                    const references = panelPreviews.get(panel.panel_id)?.references ?? []
                    return {
                        ...panel,
                        novel_reference_assets: references.flatMap((ref) => ref.kind === 'asset' && ref.asset_id
                            ? [{ asset_id: ref.asset_id, image_id: ref.image_id, role: ref.role }]
                            : []),
                        novel_style_reference_ids: references.flatMap((ref) => ref.kind === 'style' && ref.style_reference_id
                            ? [ref.style_reference_id]
                            : []),
                    }
                }),
            })),
        }
        if (JSON.stringify(board) !== JSON.stringify(initial)) {
            const saved = await generationService.updateStoryboard(episodeId, board, savedMemoryId.current)
            savedMemoryId.current = saved.id
        }
        return savedMemoryId.current
    }
    const runKey = ['generation-runs', episodeId]
    const sampleRuns = useQuery({
        queryKey: runKey,
        queryFn: () => generationService.listEpisodeRuns(episodeId),
        enabled: allowSample,
        refetchInterval: query => query.state.data?.items.some(run =>
            isSampleRender(run) && (run.status === 'queued' || run.status === 'running')
        ) ? 2500 : false,
    })
    const activeSample = allowSample && sampleRuns.data?.items.some(run =>
        isSampleRender(run) && (run.status === 'queued' || run.status === 'running')
    )
    const sample = useMutation({
        mutationFn: async (page: number) => {
            const storyboardMemoryId = await prepareRenderStoryboard()
            const result = await generationService.renderSample(episodeId, storyboardMemoryId, page)
            return { ...result, storyboardMemoryId }
        },
        onSuccess: async ({ run_id, page_number, storyboardMemoryId }) => {
            queryClient.setQueryData<{ items: GenerationRun[] }>(runKey, (previous = { items: [] }) => (
                previous.items.some(run => run.id === run_id) ? previous : {
                    items: [{
                        id: run_id,
                        episode_id: episodeId,
                        stage: 'render',
                        status: 'queued',
                        params: { sample_page_number: page_number, storyboard_memory_id: storyboardMemoryId },
                    }, ...previous.items],
                }
            ))
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: runKey }),
                queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] }),
            ])
        },
        onError: () => {
            void queryClient.invalidateQueries({ queryKey: runKey })
            void queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
        },
    })
    const render = useMutation({
        mutationFn: async () => onRender(await prepareRenderStoryboard()),
        onSuccess: () => {
            setConfirming(false)
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            Toast.success('已提交绘制与排版任务')
        },
    })
    const valid = draft.pages.every((page) => page.panels.every((panel) => panel.prompt.trim().length > 0))
    const busy = disabled || render.isPending || save.isPending || sample.isPending || activeSample
    const canConfirm = canRender && current && Boolean(preview) && !previewLoading && !previewUnavailable && !busy && valid
        && draft.pages.every((page) => page.panels.every((panel) => panelPreviews.has(panel.panel_id)))

    const describePage = (page: StoryboardPage) => {
        const pagePreview = preview?.pages?.find((item) => item.page_number === page.page_number)
        const missing = page.panels.filter((panel) => !panel.prompt.trim()).length
        let status = { text: '预览就绪', className: 'text-[var(--status-ok)]' }
        if (missing > 0) status = { text: `${missing} 格缺提示词`, className: 'text-[var(--status-danger)]' }
        else if (previewUnavailable) status = { text: '预览不可用', className: 'text-[var(--status-danger)]' }
        else if (!current) status = { text: '待更新预览', className: 'text-[var(--status-warn)]' }
        else if (!pagePreview) status = { text: previewLoading ? '预览加载中' : '预览缺失', className: 'text-[var(--text-secondary)]' }
        return { pagePreview, missing, status }
    }
    const pageSamples = (number: number) => sampleRuns.data?.items.filter(run => isSampleRender(run) &&
        run.params?.sample_page_number === number && run.params?.storyboard_memory_id === memoryId) || []
    const sampleStatus = (run?: GenerationRun) => run?.status === 'queued' ? '试绘排队中' : run?.status === 'running' ? '试绘中…'
        : run?.status === 'failed' ? '试绘失败' : run?.status === 'succeeded' ? '试绘完成' : ''
    const renderSamplePage = (page: StoryboardPage, pagePreview?: NonNullable<NovelRenderPreview['pages']>[number]) => {
        if (!allowSample) return null
        const runs = pageSamples(page.page_number)
        const latest = runs[0]
        const success = runs.find(run => run.status === 'succeeded' && typeof run.params?.sample_page_image_path === 'string')
        const path = success?.params?.sample_page_image_path
        if (!canRender && !latest) return null
        const pageReady = current && !previewLoading && !previewUnavailable && Boolean(pagePreview)
            && page.panels.every(panel => panel.prompt.trim() && panelPreviews.has(panel.panel_id))
        const submitting = sample.isPending && sample.variables === page.page_number
        const status = sampleStatus(latest)
        return (
            <section aria-label={`第 ${page.page_number} 页试绘`} className="mf-well space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-3">
                    {canRender && <Button size="small" theme="light" loading={submitting}
                        disabled={busy || !pageReady} onClick={() => sample.mutate(page.page_number)}>
                        {latest ? `重新试绘第 ${page.page_number} 页` : `试绘第 ${page.page_number} 页`}
                    </Button>}
                    {status && <span role="status" className="text-[13px]">{status}</span>}
                </div>
                {typeof path === 'string' && (
                    <figure className="m-0 space-y-1">
                        <Image src={storageFileUrl(path)} alt={`第 ${page.page_number} 页试绘原画`}
                            imgStyle={{ maxHeight: 520, maxWidth: '100%', objectFit: 'contain' }} />
                        <figcaption className="text-[13px] text-[var(--text-secondary)]">
                            {latest === success ? '试绘原画' : '上一次完成的试绘原画'}。正式绘制时会复用符合当前设置的试样。
                        </figcaption>
                    </figure>
                )}
                {latest?.status === 'failed' && latest.error && <Banner type="danger" closeIcon={null} description={latest.error} />}
            </section>
        )
    }
    const renderPageBody = (page: StoryboardPage, pageIndex: number, editable: boolean, pagePreview?: NonNullable<NovelRenderPreview['pages']>[number]) => {
        const boxes = pagePreview?.boxes ?? []
        return (
            <div className="space-y-3 pb-4 pt-1">
                {renderSamplePage(page, pagePreview)}
                {current && pagePreview?.prompt && (
                    <details open className="group">
                        <summary className={`${summaryClass} h-8 text-[13px] font-medium`}>
                            <Chevron />
                            <span>整页生图请求</span>
                            {pagePreview.size && <span className="mf-num text-[var(--text-secondary)]">{pagePreview.size.join(' × ')}</span>}
                        </summary>
                        <div className="space-y-2 pb-3">
                            <p className="m-0 whitespace-pre-wrap break-words text-[14px] leading-[1.7]">{pagePreview.prompt}</p>
                            {pagePreview.negative_prompt && (
                                <p className="m-0 whitespace-pre-wrap break-words text-[13px] leading-[1.6] text-[var(--text-secondary)]">负面提示词：{pagePreview.negative_prompt}</p>
                            )}
                            {pagePreview.references && (
                                <ReferenceImages references={pagePreview.references} emptyLabel="此页没有参考图。" />
                            )}
                        </div>
                    </details>
                )}
                <div className="flex flex-col items-start gap-4 sm:flex-row">
                    {boxes.length > 0 && <PageMap page={page} boxes={boxes} sectionId={sectionId} />}
                    <div className="min-w-0 flex-1 space-y-3">
                        {page.panels.map((panel, panelIndex) => (
                            <ReviewPanel key={panel.panel_id} id={`${sectionId}-${panel.panel_id}`} projectId={sourceSeriesId || projectId} panel={panel}
                                index={panelIndex} preview={preview} editable={editable}
                                onChange={(changes) => setDraft((board) => ({
                                    ...board,
                                    pages: board.pages.map((item, index) => index === pageIndex ? {
                                        ...item,
                                        panels: item.panels.map((item, index) => index === panelIndex ? { ...item, ...changes } : item),
                                    } : item),
                                }))} />
                        ))}
                    </div>
                </div>
            </div>
        )
    }
    const editable = canRender && !busy

    return (
        <div className="space-y-4">
            {canRender && current && (
                <AssetReadiness projectId={projectId} sourceSeriesId={sourceSeriesId} scope={{ episodeId, title, storyboard: draft }}
                    onRefreshPreview={() => refresh.mutateAsync(draft).catch(() => undefined)} />
            )}
            {previewLoading && !preview && <TextSkeleton lines={[40, 100, 100, 80]} />}
            {previewUnavailable && <Banner type="danger" closeIcon={null} description="无法加载绘制预览。" />}
            {canRender && !current && <Banner type="info" closeIcon={null} description="分镜已修改。更新绘制预览后可按最新分镜检查资产并确认绘制。" />}
            {canRender && (!current || previewUnavailable) && (
                <Button size="small" theme="light" loading={previewLoading} disabled={busy} onClick={() => refresh.mutate(draft)}>更新绘制预览</Button>
            )}
            <p className="m-0 flex flex-wrap gap-x-6 gap-y-1 text-[13px] leading-5 text-[var(--text-secondary)]">
                <span>{describePageArt(draft)}</span>
                <span>同排画格从{draft.reading_direction === 'rtl' ? '右往左' : '左往右'}读</span>
            </p>
            {pageNumber !== undefined ? (
                draft.pages.map((page, pageIndex) => {
                    if (page.page_number !== pageNumber) return null
                    const { pagePreview, status } = describePage(page)
                    return (
                        <div key={page.page_number} className="space-y-3">
                            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[var(--border)] pb-2 text-[13px]">
                                <span className="font-semibold">第 <span className="mf-num">{page.page_number}</span> 页</span>
                                <span className="text-[var(--text-secondary)]">{layoutLabels[page.layout] ?? page.layout}，<span className="mf-num">{page.panels.length}</span> 格</span>
                                <span className="text-[var(--text-secondary)]"><span className="mf-num">{page.panels.reduce((count, panel) => count + (panel.dialogue?.length ?? 0), 0)}</span> 句对白</span>
                                <span className={status.className}>{status.text}</span>
                            </div>
                            {renderPageBody(page, pageIndex, editable, pagePreview)}
                        </div>
                    )
                })
            ) : (
                <div className="border-t border-[var(--border)]">
                    <div className={`${PAGE_ROW_GRID} h-9 text-[12px]`}>
                        <span />
                        <span className="mf-label">页</span>
                        <span className="mf-label">画格数</span>
                        <span className="mf-label">对白数</span>
                        <span className="mf-label">状态</span>
                        <span className="mf-label">操作</span>
                    </div>
                    {draft.pages.map((page, pageIndex) => {
                        const { pagePreview, status } = describePage(page)
                        return (
                            <details key={page.page_number} open={pageIndex === 0} className="group border-t border-[var(--border)]">
                                <summary className={`${ROW_SUMMARY_CLASS} ${PAGE_ROW_GRID} h-10 text-[13px]`}>
                                    <Chevron className="text-[var(--text-secondary)]" />
                                    <span className="font-semibold">第 <span className="mf-num">{page.page_number}</span> 页</span>
                                    <span className="flex min-w-0 items-baseline gap-2">
                                        <span><span className="mf-num">{page.panels.length}</span> 格</span>
                                        <span className="truncate text-[var(--text-secondary)]">{layoutLabels[page.layout] ?? page.layout}</span>
                                    </span>
                                    <span><span className="mf-num">{page.panels.reduce((count, panel) => count + (panel.dialogue?.length ?? 0), 0)}</span> 句</span>
                                    <span>
                                        <span className={status.className}>{status.text}</span>
                                        {allowSample && pageSamples(page.page_number)[0] && <span className="ml-2 text-[var(--text-secondary)]">
                                            {sampleStatus(pageSamples(page.page_number)[0])}
                                        </span>}
                                    </span>
                                    <span className="text-[var(--text-secondary)]">
                                        <span className="group-open:hidden">检查</span>
                                        <span className="hidden group-open:inline">收起</span>
                                    </span>
                                </summary>
                                {renderPageBody(page, pageIndex, editable, pagePreview)}
                            </details>
                        )
                    })}
                </div>
            )}
            {canRender && (
                <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
                    <Button size="small" theme="light" disabled={busy || !valid || draft === initial} loading={save.isPending} onClick={() => save.mutate()}>保存分镜</Button>
                    <Button size="small" theme="solid" disabled={!canConfirm} onClick={() => setConfirming(true)}>确认绘制整话（<span className="mf-num">{draft.pages.length}</span> 页）</Button>
                    {!valid && <span className="text-[13px] text-[var(--text-secondary)]">每格需填写分镜绘制提示词。</span>}
                </div>
            )}
            <Modal title="确认绘制并排版" visible={confirming} okText="开始绘制" cancelText="继续检查"
                confirmLoading={render.isPending} okButtonProps={{ disabled: !canConfirm }} onOk={() => { if (canConfirm) render.mutate() }}
                onCancel={() => { if (!render.isPending) setConfirming(false) }}>
                {describePageArt(draft)}
            </Modal>
        </div>
    )
}

export default function StoryboardReview({ projectId, sourceSeriesId, episodeId, title, disabled, canRender, initiallyOpen, onRender, allowSample }: {
    projectId: string
    sourceSeriesId?: string
    episodeId: string
    title: string
    disabled: boolean
    canRender: boolean
    initiallyOpen: boolean
    allowSample?: boolean
    onRender: (memoryId: string) => Promise<unknown>
}) {
    const [open, setOpen] = useState(initiallyOpen)
    const memories = useQuery({
        queryKey: ['episode-memories', episodeId],
        queryFn: () => episodeService.getMemories(episodeId),
        enabled: open,
    })
    const memory = memories.data?.findLast((item) => item.type === 'storyboard_json')
    const storyboard = memory?.content as unknown as Storyboard | undefined

    return (
        <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group">
            <summary className={`${summaryClass} h-9 text-[13px] ${canRender ? 'font-semibold text-[var(--text-primary)]' : 'font-medium text-[var(--text-secondary)]'}`}>
                <Chevron />
                <span>{canRender ? '检查本话资产与分镜，确认绘制' : '查看分镜预览'}</span>
                {storyboard && <span className="mf-label mf-num">共 {storyboard.pages.length} 页</span>}
            </summary>
            {open && memories.isPending && <TextSkeleton lines={[30, 100, 90]} className="py-2" />}
            {open && memories.isError && <Banner type="danger" closeIcon={null} description="无法加载分镜。" />}
            {open && memories.isSuccess && !storyboard && <p className="m-0 py-2 text-[14px] text-[var(--text-secondary)]">此话暂无分镜。</p>}
            {storyboard && memory && <ReviewForm key={memory.id} projectId={projectId} sourceSeriesId={sourceSeriesId} episodeId={episodeId} title={title} memoryId={memory.id}
                initial={storyboard} disabled={disabled} canRender={canRender} onRender={onRender} allowSample={allowSample && open} />}
        </details>
    )
}
