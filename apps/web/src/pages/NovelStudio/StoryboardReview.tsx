import { useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Modal, Select, Spin, TextArea, Toast } from '@douyinfe/semi-ui'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { novelService } from '@/services/novel'
import type { NovelPanelReference, NovelPanelRenderPreview, NovelRenderPreview } from '@/services/novel'
import { episodeService, generationService } from '@/services/project'
import type { PanelBoxItem, Storyboard, StoryboardPage, StoryboardPanel } from '@/services/project'
import AssetReadiness from './AssetReadiness'
import { Field } from './fields'
import { describePageArt } from '@/utils/renderArt'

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

function PageMap({ page, boxes, sectionId }: { page: StoryboardPage; boxes: PanelBoxItem[]; sectionId: string }) {
    return (
        <div className="sm:sticky sm:top-16">
            <div aria-label={`第 ${page.page_number} 页画格位置`} className="relative aspect-[2/3] w-24 rounded border border-[var(--border)] bg-[var(--bg-panel)]">
                {boxes.map((box) => {
                    const index = page.panels.findIndex((panel) => panel.panel_id === box.panel_id)
                    if (index === -1) return null
                    return (
                        <button type="button" key={box.panel_id} aria-label={`查看第 ${index + 1} 格`}
                            className="absolute rounded-sm border border-[var(--border)] text-xs text-[var(--accent)] hover:border-current"
                            style={{ left: `${box.x_pct * 100}%`, top: `${box.y_pct * 100}%`, width: `${box.w_pct * 100}%`, height: `${box.h_pct * 100}%` }}
                            onClick={() => document.getElementById(`${sectionId}-${box.panel_id}`)?.scrollIntoView({ block: 'start' })}>
                            {index + 1}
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
        <details className="space-y-2">
            <summary className="cursor-pointer text-sm text-[var(--accent)]">编辑参考图</summary>
            {assets.map((ref, index) => {
                const asset = options.asset_options.find((item) => item.asset_id === ref.asset_id)
                return (
                    <div className="flex flex-wrap items-center gap-2" key={ref.asset_id}>
                        <span className="text-sm">{asset?.label ?? ref.asset_id}</span>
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
                    optionList={options.style_options.map((style) => ({ value: style.id, label: style.filename }))}
                    onChange={(value) => onChange({ novel_style_reference_ids: value as string[] })} />
            </Field>
            {(panel.novel_reference_assets !== undefined || panel.novel_style_reference_ids !== undefined) && (
                <Button size="small" onClick={() => onChange({ novel_reference_assets: undefined, novel_style_reference_ids: undefined })}>恢复自动参考图</Button>
            )}
        </details>
    )
}

function ReferenceImages({ references, emptyLabel }: { references: NovelPanelReference[]; emptyLabel: string }) {
    return (
        <div className="space-y-1">
            <h6 className="m-0 text-sm font-medium">参考图</h6>
            {references.length === 0 ? <p className="m-0 text-sm text-[var(--text-secondary)]">{emptyLabel}</p> : (
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                    {references.map((ref, offset) => (
                        <li className="max-w-36 text-xs" key={offset}>
                            {ref.image_url ? (
                                <a href={ref.image_url} target="_blank" rel="noreferrer" className="block space-y-1 text-[var(--accent)] underline">
                                    <img src={ref.image_url} alt={ref.label} className="h-20 w-full rounded bg-[var(--bg-elevated)] object-contain" loading="lazy" />
                                    <span>{ref.label}</span>
                                </a>
                            ) : (
                                <span className="inline-block rounded border border-[var(--border)] p-2">
                                    {ref.label}{ref.pending ? ' · 确认后绘制参考图' : ' · 暂无参考图'}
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
        <article id={id} className="scroll-mt-16 space-y-2 rounded border border-[var(--border)] p-3">
            <h5 className="m-0 text-sm font-semibold">格 {index + 1} · {panel.scene}</h5>
            {panel.camera && <p className="m-0 text-xs text-[var(--text-secondary)]">镜头 · {panel.camera}</p>}
            <NovelSourceLinks projectId={projectId} sources={panel.source_refs || []} />
            {panel.dialogue?.length > 0 && (
                <ul className="m-0 list-none space-y-1 p-0 text-sm text-[var(--text-secondary)]">
                    {panel.dialogue.map((line, offset) => <li key={offset}>{line.speaker ? `${line.speaker} · ` : ''}{line.text}</li>)}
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
                    <details open className="space-y-1">
                        <summary className="cursor-pointer text-sm font-medium">本格绘制描述</summary>
                        <p className="m-0 whitespace-pre-wrap break-words text-sm">{actual.prompt}</p>
                        {actual.negative_prompt && (
                            <p className="m-0 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">负面提示词 · {actual.negative_prompt}</p>
                        )}
                    </details>
                    <ReferenceImages references={actual.references} emptyLabel="此格没有参考图。" />
                    {editable && <PanelReferences panel={panel} preview={actual} options={preview} onChange={onChange} />}
                </>
            )}
        </article>
    )
}

export function ReviewForm({ projectId, episodeId, title, memoryId, initial, disabled, canRender, onRender, pageNumber }: {
    projectId: string
    episodeId: string
    title: string
    memoryId: string
    initial: Storyboard
    disabled: boolean
    canRender: boolean
    pageNumber?: number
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
    const render = useMutation({
        mutationFn: async () => {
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
            return onRender(savedMemoryId.current)
        },
        onSuccess: () => {
            setConfirming(false)
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            Toast.success('已提交绘制与排版任务')
        },
    })
    const valid = draft.pages.every((page) => page.panels.every((panel) => panel.prompt.trim().length > 0))
    const busy = disabled || render.isPending || save.isPending
    const canConfirm = canRender && current && Boolean(preview) && !previewLoading && !previewUnavailable && !busy && valid
        && draft.pages.every((page) => page.panels.every((panel) => panelPreviews.has(panel.panel_id)))

    return (
        <div className="space-y-3">
            {canRender && current && (
                <AssetReadiness projectId={projectId} scope={{ episodeId, title, storyboard: draft }}
                    onRefreshPreview={() => refresh.mutateAsync(draft).catch(() => undefined)} />
            )}
            {previewLoading && !preview && <Spin />}
            {previewUnavailable && <Banner type="danger" closeIcon={null} description="无法加载绘制预览。" />}
            {canRender && !current && <Banner type="info" closeIcon={null} description="分镜已修改。更新绘制预览后可按最新分镜检查资产并确认绘制。" />}
            {canRender && (!current || previewUnavailable) && (
                <Button size="small" loading={previewLoading} disabled={busy} onClick={() => refresh.mutate(draft)}>更新绘制预览</Button>
            )}
            <p className="m-0 text-sm text-[var(--text-secondary)]">{describePageArt(draft)}</p>
            <p className="m-0 text-sm text-[var(--text-secondary)]">同排画格从{draft.reading_direction === 'rtl' ? '右往左' : '左往右'}读</p>
            {draft.pages.map((page, pageIndex) => {
                if (pageNumber !== undefined && page.page_number !== pageNumber) return null
                const pagePreview = preview?.pages?.find((item) => item.page_number === page.page_number)
                const boxes = pagePreview?.boxes ?? []
                return (
                    <details key={page.page_number} open={pageNumber !== undefined || pageIndex === 0}
                        className="space-y-2 rounded border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
                        <summary className="cursor-pointer font-semibold">第 {page.page_number} 页 · {layoutLabels[page.layout] ?? page.layout} · {page.panels.length} 格</summary>
                        {current && pagePreview?.prompt && (
                            <details className="space-y-2 rounded border border-[var(--border)] p-3">
                                <summary className="cursor-pointer text-sm font-medium">整页生图请求{pagePreview.size && ` · ${pagePreview.size.join(' × ')}`}</summary>
                                <p className="m-0 whitespace-pre-wrap break-words text-sm">{pagePreview.prompt}</p>
                                {pagePreview.negative_prompt && (
                                    <p className="m-0 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">负面提示词 · {pagePreview.negative_prompt}</p>
                                )}
                                {pagePreview.references && (
                                    <ReferenceImages references={pagePreview.references} emptyLabel="此页没有参考图。" />
                                )}
                            </details>
                        )}
                        <div className="space-y-2 sm:flex sm:items-start sm:gap-3 sm:space-y-0">
                            {boxes.length > 0 && <PageMap page={page} boxes={boxes} sectionId={sectionId} />}
                            <div className="min-w-0 flex-1 space-y-2">
                                {page.panels.map((panel, panelIndex) => (
                                    <ReviewPanel key={panel.panel_id} id={`${sectionId}-${panel.panel_id}`} projectId={projectId} panel={panel}
                                        index={panelIndex} preview={preview} editable={canRender && !busy}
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
                    </details>
                )
            })}
            {canRender && (
                <div className="flex flex-wrap items-center gap-2">
                    <Button disabled={busy || !valid || draft === initial} loading={save.isPending} onClick={() => save.mutate()}>保存分镜</Button>
                    <Button theme="solid" disabled={!canConfirm} onClick={() => setConfirming(true)}>确认绘制整话（{draft.pages.length} 页）</Button>
                    {!valid && <span className="text-sm text-[var(--text-secondary)]">每格需填写分镜绘制提示词。</span>}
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

export default function StoryboardReview({ projectId, episodeId, title, disabled, canRender, initiallyOpen, onRender }: {
    projectId: string
    episodeId: string
    title: string
    disabled: boolean
    canRender: boolean
    initiallyOpen: boolean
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
        <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}
            className={`space-y-3 ${canRender ? 'rounded border border-[var(--accent)] p-3' : ''}`}>
            <summary className={`cursor-pointer font-semibold text-[var(--accent)] ${canRender ? 'text-base' : 'text-sm'}`}>
                {canRender ? '检查本话资产与分镜，确认绘制' : '查看分镜预览'}{storyboard && ` · 共 ${storyboard.pages.length} 页`}
            </summary>
            {open && memories.isPending && <Spin />}
            {open && memories.isError && <Banner type="danger" closeIcon={null} description="无法加载分镜。" />}
            {open && memories.isSuccess && !storyboard && <p className="m-0 text-sm text-[var(--text-secondary)]">此话暂无分镜。</p>}
            {storyboard && memory && <ReviewForm key={memory.id} projectId={projectId} episodeId={episodeId} title={title} memoryId={memory.id}
                initial={storyboard} disabled={disabled} canRender={canRender} onRender={onRender} />}
        </details>
    )
}
