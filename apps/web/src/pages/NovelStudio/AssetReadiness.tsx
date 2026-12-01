import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Checkbox, Input, Modal, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { novelService } from '@/services/novel'
import type { NovelAssetSuggestion } from '@/services/novel'
import { assetImageService, storageFileUrl } from '@/services/project'
import type { Storyboard } from '@/services/project'
import { Chevron, Field, summaryClass } from './fields'

const assetTypes: Record<string, string> = { character: '人物', location: '场景', item: '道具', outfit: '服装' }
const issueLabels: Record<NovelAssetSuggestion['issues'][number], string> = {
    missing_reference: '缺参考图',
    weak_reference: '建议核对参考图',
    missing_visual_details: '建议补充视觉设定',
}
const referenceLabels: Record<NovelAssetSuggestion['reference_status'], string> = {
    missing: '暂无参考图',
    generated: '现用自动生成图',
    original_design: '现用改编原创设定',
    user_primary: '已有手选主图',
    book_illustration: '现用书内插图',
    available: '已有可用参考图',
    selected: '已指定参考图',
    pending_design: '确认后可自动绘制参考图',
}

type AssetScope =
    | { chapterId: string; title: string }
    | { planId: string; index: number; title: string }
    | { episodeId: string; storyboard: Storyboard; title: string }

const installCommand = 'npx skills add gwen0x4c3/manga-forge'

function agentInstruction(projectId: string, sourceSeriesId: string, scope: AssetScope, suggestions: NovelAssetSuggestion[]) {
    const api = `${window.location.origin}/api/v1`
    const series = `${api}/novels/series/${projectId}`
    const context = 'chapterId' in scope ? { chapter_id: scope.chapterId } : 'planId' in scope
        ? { plan_id: scope.planId, episode_number: scope.index + 1 }
        : { episode_id: scope.episodeId }
    const assets = suggestions.map(({ asset_id, name, type, description, visual_tags, acting_notes, priority, issues, panel_ids,
        source_refs, reference_status, reference_image_id, reference_image_url, reference_prompt }) => ({
        asset_id, name, type, description, visual_tags, acting_notes, priority, issues, panel_ids, source_refs,
        reference_status, reference_image_id, reference_prompt,
        ...(reference_image_url ? { current_image: new URL(reference_image_url, window.location.origin).href } : {}),
        gallery_url: `${api}/projects/assets/${asset_id}/images`,
        ...(type === 'character' ? { original_design_url: `${series}/assets/${asset_id}/original-design` } : {}),
    }))
    return [
        '使用 manga-forge-asset-curator 为这个 MangaForge 小说改编范围补充资产。若未安装，运行：',
        installCommand,
        '',
        `实例地址：${window.location.origin}`,
        `项目 ID：${projectId}`,
        `改编范围：${JSON.stringify({ title: scope.title, ...context })}`,
        '',
        '只处理清单中的资产。已有可用图直接沿用；只在背景出现一次、无需辨认的路人记录为「临场绘制」即可。用户点名要固定形象的角色按需定稿。',
        `其余先查图集（GET gallery_url）和本卷相关书内插图（GET ${api}/novels/chapters/{chapter_id}，见 data.illustrations）。归属明确的书内图用 PUT ${api}/novels/illustrations/{illustration_id}/assignment，JSON 为 {"asset_id":"对应资产 ID"}。`,
        `书内没有可用图，再用「书名＋角色名或别名」做一轮网络图片搜索。书名可从 GET ${api}/projects/${sourceSeriesId} 的 data.title 读取。只核对最相关候选的身份和来源。找到可用图就 POST 到 gallery_url，multipart 字段为 file、kind=reference、source_url、source_note。`,
        '这一轮仍无可以确认并使用的图，就停止查找。已有查找结果直接接着用。无需查有没有漫画、翻漫画试读或逐页找人，也无需阅读 MangaForge 源码或查询数据库。',
        '对需要固定形象的角色，现在直接 POST 对应的 original_design_url（application/json）。例如 {"framing":"half_body","reason":"书内插图和图片搜索均未找到可用图，需跨镜头辨认"}。按实际情况填写理由；靠脸和上衣辨认选 half_body，身形、整套服装或装备重要时选 full_body。可在 design_notes 中写原创特征。',
        `只有需要纠正原文视觉信息时才 PATCH ${series}/assets/{asset_id}/visual-details，常态外貌写在 description 和 visual_tags（完整数组）。人物在特定情境下的反应单独写在 acting_notes，只供分镜选用。生成设定图无需先修改角色资料。`,
        '接口按作品设置作图并保存，data.status 为 created 或 reused 后记录 data.image_id 和 data.image_url 即完成，不必再上传或设主图。接口报错时记录 HTTP 状态和返回消息；如连接中断，先查图集再决定是否重试。',
        '逐项汇报「角色或资产｜找图结果及出处｜已沿用、上传、原创定稿、临场绘制或待办｜图片链接」。原创图写明构图，查不到只写查过哪些来源。',
        '',
        JSON.stringify(assets, null, 2),
    ].join('\n')
}

function AssetEditor({ projectId, sourceSeriesId, asset, onClose, onChange }: {
    projectId: string
    sourceSeriesId: string
    asset: NovelAssetSuggestion
    onClose: () => void
    onChange: () => Promise<void>
}) {
    const [saved, setSaved] = useState({ description: asset.description, visual_tags: asset.visual_tags, acting_notes: asset.acting_notes || '' })
    const [description, setDescription] = useState(saved.description)
    const [acting, setActing] = useState(saved.acting_notes)
    const [tags, setTags] = useState(saved.visual_tags.join('，'))
    const [file, setFile] = useState<File>()
    const [fileVersion, setFileVersion] = useState(0)
    const [sourceUrl, setSourceUrl] = useState('')
    const [sourceNote, setSourceNote] = useState('')
    const [primary, setPrimary] = useState(false)
    const images = useQuery({
        queryKey: ['asset-images', asset.asset_id],
        queryFn: () => assetImageService.list(asset.asset_id),
    })
    const visualTags = [...new Set(tags.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean))]
    const changes = {
        description: description.trim() !== saved.description ? description.trim() : undefined,
        acting_notes: acting.trim() !== saved.acting_notes ? acting.trim() : undefined,
        visual_tags: JSON.stringify(visualTags) !== JSON.stringify(saved.visual_tags) ? visualTags : undefined,
    }
    const save = useMutation({
        mutationFn: () => novelService.saveAssetVisualDetails(projectId, asset.asset_id, changes),
        onSuccess: async (details) => {
            setSaved(details)
            await onChange()
            Toast.success('视觉设定已保存')
        },
    })
    const upload = useMutation({
        mutationFn: (selected: File) => assetImageService.upload(asset.asset_id, selected, 'reference', primary, {
            url: sourceUrl.trim(), note: sourceNote.trim(),
        }),
        onSuccess: async () => {
            setFile(undefined)
            setFileVersion((version) => version + 1)
            setSourceUrl('')
            setSourceNote('')
            setPrimary(false)
            await onChange()
            Toast.success('参考图已上传')
        },
    })
    const choosePrimary = useMutation({
        mutationFn: assetImageService.setPrimary,
        onSuccess: async () => {
            await onChange()
            Toast.success('参考主图已设置')
        },
    })
    const pending = save.isPending || upload.isPending || choosePrimary.isPending

    return (
        <Modal visible title={`检查资产：${asset.name}`} footer={null} onCancel={() => { if (!pending) onClose() }}>
            <div className="space-y-5">
                <div className="space-y-3">
                    <NovelSourceLinks projectId={sourceSeriesId} sources={asset.source_refs} />
                    <Field label="视觉描述"><TextArea value={description} maxLength={4000} rows={4} disabled={pending} onChange={setDescription} /></Field>
                    <Field label="视觉标签（以逗号分隔）"><Input value={tags} disabled={pending} onChange={setTags} /></Field>
                    {asset.type === 'character' && <Field label="表演备注（分镜按情境选用）">
                        <TextArea value={acting} maxLength={1000} rows={2} disabled={pending} onChange={setActing}
                            placeholder="例如，被问到心事时会避开对方的视线" />
                    </Field>}
                    {asset.reference_prompt && (
                        <details className="group">
                            <summary className={`${summaryClass} h-7 text-[13px] font-medium`}>
                                <Chevron />
                                <span>查看参考图绘制提示词</span>
                            </summary>
                            <TextArea aria-label="参考图绘制提示词" value={asset.reference_prompt} readOnly rows={4} />
                        </details>
                    )}
                    <Button size="small" theme="light" disabled={pending || Object.values(changes).every((value) => value === undefined)}
                        loading={save.isPending} onClick={() => save.mutate()}>保存资产视觉设定</Button>
                </div>
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                    <h3 className="m-0 text-[13px] font-semibold">参考图集</h3>
                    {images.isLoading && (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2" aria-busy="true">
                            {[0, 1, 2].map((index) => <div key={index} className="mf-skeleton aspect-square w-full rounded-md" />)}
                        </div>
                    )}
                    {images.isError && <Banner type="danger" closeIcon={null} description="无法加载资产图集。" />}
                    {images.data?.items.length === 0 && <p className="m-0 text-[14px] text-[var(--text-secondary)]">尚无参考图。</p>}
                    {images.data && images.data.items.length > 0 && (
                        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3 p-0">
                            {images.data.items.map((image, index) => (
                                <li key={image.id} className="min-w-0 space-y-1">
                                    <a href={storageFileUrl(image.image_path)} target="_blank" rel="noreferrer" className="block">
                                        <img src={storageFileUrl(image.image_path)} alt={`${asset.name}的图 ${index + 1}`}
                                            className="aspect-square w-full rounded-md bg-[var(--bg-elevated)] object-contain" loading="lazy" />
                                    </a>
                                    {typeof image.meta?.source_note === 'string' && <p className="m-0 break-words text-[12px] leading-4">{image.meta.source_note}</p>}
                                    {image.meta?.manual_primary
                                        ? <Tag size="small" color="green">参考主图</Tag>
                                        : <Button size="small" theme="light" disabled={pending} aria-label={`将图 ${index + 1} 设为参考主图`}
                                            onClick={() => choosePrimary.mutate(image.id)}>设为主图</Button>}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                    <Field label="上传资产参考图">
                        <input key={fileVersion} type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={pending}
                            className="block w-full text-[13px]" onChange={(event) => setFile(event.target.files?.[0])} />
                    </Field>
                    <Field label="图片出处网址（可选）"><Input value={sourceUrl} disabled={pending} onChange={setSourceUrl} /></Field>
                    <Field label="图片来源备注（可选）"><Input value={sourceNote} maxLength={1000} disabled={pending} onChange={setSourceNote} /></Field>
                    <div className="flex flex-wrap items-center gap-3">
                        <Checkbox checked={primary} disabled={pending} onChange={(event) => setPrimary(Boolean(event.target.checked))}>上传后设为主图</Checkbox>
                        <Button theme="solid" loading={upload.isPending} disabled={pending || !file}
                            onClick={() => { if (file) upload.mutate(file) }}>上传参考图</Button>
                    </div>
                </div>
            </div>
        </Modal>
    )
}

export default function AssetReadiness({ projectId, sourceSeriesId = projectId, scope, onRefreshPreview }: {
    projectId: string
    sourceSeriesId?: string
    scope: AssetScope
    onRefreshPreview?: () => Promise<unknown>
}) {
    const headingId = useId()
    const queryClient = useQueryClient()
    const [editing, setEditing] = useState<NovelAssetSuggestion>()
    const [showInstruction, setShowInstruction] = useState(false)
    const scopeKey = 'chapterId' in scope ? [scope.chapterId, 'chapter'] : 'planId' in scope
        ? ['plan', scope.planId, scope.index]
        : [scope.episodeId, scope.storyboard]
    const readiness = useQuery({
        queryKey: ['novel-asset-readiness', projectId, ...scopeKey],
        queryFn: () => 'chapterId' in scope
            ? novelService.chapterAssetReadiness(scope.chapterId)
            : 'planId' in scope ? novelService.plannedEpisodeAssetReadiness(projectId, scope.planId, scope.index)
                : novelService.storyboardAssetReadiness(scope.episodeId, scope.storyboard),
        retry: false,
        refetchOnWindowFocus: false,
    })
    const suggestions = readiness.data?.suggestions ?? []
    const instruction = suggestions.length ? agentInstruction(projectId, sourceSeriesId, scope, suggestions) : ''
    const refresh = async (assetId?: string) => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId] }),
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] }),
            queryClient.invalidateQueries({ queryKey: ['novel-render-preview'], refetchType: 'none' }),
            ...(assetId ? [queryClient.invalidateQueries({ queryKey: ['asset-images', assetId] })] : []),
            onRefreshPreview?.(),
        ])
    }
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(instruction)
            Toast.success('Agent 指令已复制')
        } catch {
            const field = document.getElementById(`${headingId}-instruction`)
            if (field instanceof HTMLTextAreaElement) {
                field.focus()
                field.select()
                if (document.execCommand('copy')) {
                    Toast.success('Agent 指令已复制')
                    return
                }
            }
            setShowInstruction(true)
            Toast.info('请从指令文本框手动复制')
        }
    }

    return (
        <section aria-labelledby={headingId} className="space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={headingId} className="m-0 flex flex-wrap items-center gap-2 text-[13px] font-semibold">
                    <span>{'chapterId' in scope ? '本章资产检查' : '本话资产检查'}</span>
                    {suggestions.length > 0 && <Tag size="small" color="amber">{suggestions.length} 项待补充</Tag>}
                </h3>
                <Button size="small" theme="light" loading={readiness.isFetching} onClick={() => void refresh()}>刷新资产检查</Button>
            </div>
            {readiness.isPending && (
                <div className="space-y-3" aria-busy="true">
                    {[0, 1, 2].map((index) => (
                        <div key={index} className="flex items-start gap-3">
                            <div className="mf-skeleton h-14 w-14 shrink-0 rounded-md" />
                            <div className="flex-1 space-y-2 pt-1">
                                <div className="mf-skeleton h-3.5 w-1/4" />
                                <div className="mf-skeleton h-3.5 w-2/3" />
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {readiness.isError && <Banner type="danger" closeIcon={null} description="暂时无法加载资产建议。可以继续改编。" />}
            {readiness.isSuccess && (
                <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                    {readiness.data.basis === 'outline' ? '按本话所选原文预查候选资产。分镜完成后，绘制清单以实际入镜的人物和道具为准。'
                        : readiness.data.basis === 'storyboard' ? '根据分镜中实际出现的人物、道具等资产检查。' : ''}
                    {suggestions.length === 0 ? '没有待补充的资产。' : '可补充视觉设定或参考图，也可直接继续。'}
                </p>
            )}
            {suggestions.length > 0 && (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button size="small" theme="light" onClick={() => void copy()}>复制 Agent 补充指令</Button>
                        <Button size="small" theme="borderless" aria-expanded={showInstruction} onClick={() => setShowInstruction(!showInstruction)}>
                            {showInstruction ? '收起指令' : '查看指令'}
                        </Button>
                    </div>
                    {showInstruction && <TextArea id={`${headingId}-instruction`} aria-label="Agent 指令" value={instruction} readOnly rows={6} />}
                    <ul className="m-0 list-none p-0">
                        {suggestions.map((asset) => (
                            <li key={asset.asset_id} className="flex flex-wrap items-start gap-3 border-t border-[var(--border)] py-3 first:border-t-0">
                                {asset.reference_image_url && (
                                    <img src={asset.reference_image_url} alt={`${asset.name}当前参考图`} loading="lazy"
                                        className="h-14 w-14 shrink-0 rounded-md bg-[var(--bg-elevated)] object-contain" />
                                )}
                                <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <strong className="text-[14px] font-medium">{asset.name}</strong>
                                        <Tag size="small">{assetTypes[asset.type] ?? asset.type}</Tag>
                                        {asset.priority === 'high' && <span className="text-[12px] font-medium text-[var(--text-primary)]">优先补充</span>}
                                        {asset.issues.map((issue) => <span key={issue} className="text-[12px] text-[var(--status-warn)]">{issueLabels[issue]}</span>)}
                                    </div>
                                    <p className="m-0 flex flex-wrap gap-x-3 text-[13px] leading-5 text-[var(--text-secondary)]">
                                        <span>{referenceLabels[asset.reference_status]}</span>
                                        {asset.panel_ids.length > 0 && <span>关联 <span className="mf-num">{asset.panel_ids.length}</span> 格</span>}
                                    </p>
                                    <NovelSourceLinks projectId={sourceSeriesId} sources={asset.source_refs} />
                                </div>
                                <Button size="small" theme="light" aria-label={`补充${asset.name}的资产设定`} onClick={() => setEditing(asset)}>补充资产</Button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {editing && <AssetEditor projectId={projectId} sourceSeriesId={sourceSeriesId} asset={suggestions.find((asset) => asset.asset_id === editing.asset_id) ?? editing}
                onClose={() => setEditing(undefined)}
                onChange={() => refresh(editing.asset_id)} />}
        </section>
    )
}
