import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Checkbox, Input, Modal, Spin, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { novelService } from '@/services/novel'
import type { NovelAssetSuggestion } from '@/services/novel'
import { assetImageService, storageFileUrl } from '@/services/project'
import type { Storyboard } from '@/services/project'
import { Field } from './fields'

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

function agentInstruction(projectId: string, scope: AssetScope, suggestions: NovelAssetSuggestion[]) {
    const context = 'chapterId' in scope ? { chapter_id: scope.chapterId } : 'planId' in scope
        ? { plan_id: scope.planId, episode_number: scope.index + 1 }
        : { episode_id: scope.episodeId }
    const assets = suggestions.map(({ asset_id, name, type, priority, issues, panel_ids, source_refs,
        reference_status, reference_image_id, reference_prompt }) => (
        { asset_id, name, type, priority, issues, panel_ids, source_refs, reference_status, reference_image_id, reference_prompt }
    ))
    return [
        '使用 manga-forge-asset-curator 为这个 MangaForge 小说改编范围补充资产。若未安装，运行：',
        installCommand,
        '',
        `实例地址：${window.location.origin}`,
        `项目 ID：${projectId}`,
        `改编范围：${JSON.stringify({ title: scope.title, ...context })}`,
        '',
        '只处理下列资产 ID。核对原文段落、已关联的书内插图和现有图集，按缺口补充可绘制的视觉描述和标签，或准备参考图。若书内资料不足，用作品名、角色原名和卷号检索出版社或作品官网，核实出处。保留原有标签、原文依据和可用参考图。',
        '上传已有图片时，使用书内插图、用户提供的文件或有明确授权的来源。记录 source_url（如有）及 source_note，写清作者、出处与使用依据。来源存疑或需要切换主图时，先请我确认。',
        '查不到可用形象时按本话的实际镜头判断。反复露脸、需要读者认出，或身形服饰关系到剧情的角色，可以用本作品的作图服务生成一张改编原创设定。只出现一次的普通路人可留给画格临场绘制。',
        `对需要固定形象的角色，POST ${window.location.origin}/api/v1/novels/series/${projectId}/assets/{asset_id}/original-design。JSON 填 framing（靠脸和表情辨认用 half_body，靠体态、制服全貌或装备辨认用 full_body）、reason（查找结果及定稿理由），可加 design_notes（原创辨识特征）。优先复用已有图。不要把原创造型写成原著事实。`,
        '完成后逐项列出「角色或资产｜找图结果和出处｜处理结果｜图片链接或待办」。明确区分找到可用图、查过但未找到、找到但不能采用、路人无需查图。写出哪些已上传或复用、哪些已原创定稿（含构图）、哪些留给画格临场画。仅在有出处时断言官方从未展示；请求失败要保留在待办里。',
        '',
        JSON.stringify(assets, null, 2),
    ].join('\n')
}

function AssetEditor({ projectId, asset, onClose, onChange }: {
    projectId: string
    asset: NovelAssetSuggestion
    onClose: () => void
    onChange: () => Promise<void>
}) {
    const [saved, setSaved] = useState({ description: asset.description, visual_tags: asset.visual_tags })
    const [description, setDescription] = useState(saved.description)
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
        <Modal visible title={`检查资产 · ${asset.name}`} footer={null} onCancel={() => { if (!pending) onClose() }}>
            <div className="space-y-4">
                <NovelSourceLinks projectId={projectId} sources={asset.source_refs} />
                <Field label="视觉描述"><TextArea value={description} maxLength={4000} rows={4} disabled={pending} onChange={setDescription} /></Field>
                <Field label="视觉标签（以逗号分隔）"><Input value={tags} disabled={pending} onChange={setTags} /></Field>
                {asset.reference_prompt && <details className="space-y-2">
                    <summary className="cursor-pointer text-sm text-[var(--accent)]">查看参考图绘制提示词</summary>
                    <TextArea aria-label="参考图绘制提示词" value={asset.reference_prompt} readOnly rows={4} />
                </details>}
                <Button disabled={pending || changes.description === undefined && changes.visual_tags === undefined}
                    loading={save.isPending} onClick={() => save.mutate()}>保存资产视觉设定</Button>
                <div className="space-y-2 border-t border-[var(--border)] pt-3">
                    <h3 className="m-0 text-sm font-medium">参考图集</h3>
                    {images.isLoading && <Spin />}
                    {images.isError && <Banner type="warning" closeIcon={null} description="无法加载资产图集。" />}
                    {images.data?.items.length === 0 && <p className="m-0 text-sm text-[var(--text-secondary)]">尚无参考图。</p>}
                    {images.data && images.data.items.length > 0 && (
                        <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3">
                            {images.data.items.map((image, index) => (
                                <li key={image.id} className="min-w-0 space-y-1">
                                    <a href={storageFileUrl(image.image_path)} target="_blank" rel="noreferrer">
                                        <img src={storageFileUrl(image.image_path)} alt={`${asset.name}的图 ${index + 1}`}
                                            className="h-24 w-full rounded bg-[var(--bg-elevated)] object-contain" loading="lazy" />
                                    </a>
                                    {typeof image.meta?.source_note === 'string' && <p className="m-0 break-words text-xs">{image.meta.source_note}</p>}
                                    {image.meta?.manual_primary
                                        ? <Tag size="small" color="green">参考主图</Tag>
                                        : <Button size="small" disabled={pending} aria-label={`将图 ${index + 1} 设为参考主图`}
                                            onClick={() => choosePrimary.mutate(image.id)}>设为主图</Button>}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-2 border-t border-[var(--border)] pt-3">
                    <Field label="上传资产参考图">
                        <input key={fileVersion} type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={pending}
                            className="block w-full text-sm" onChange={(event) => setFile(event.target.files?.[0])} />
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

export default function AssetReadiness({ projectId, scope, onRefreshPreview }: {
    projectId: string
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
    const instruction = suggestions.length ? agentInstruction(projectId, scope, suggestions) : ''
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
        <section aria-labelledby={headingId}
            className={`space-y-3 rounded border p-3 ${suggestions.length ? 'border-[var(--accent)] bg-[var(--bg-elevated)]' : 'border-[var(--border)]'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={headingId} className="m-0 flex flex-wrap items-center gap-2 text-base font-semibold">
                    {'chapterId' in scope ? '本章资产检查' : '本话资产检查'}
                    {suggestions.length > 0 && <Tag color="amber">{suggestions.length} 项待补充</Tag>}
                </h3>
                <Button size="small" loading={readiness.isFetching} onClick={() => void refresh()}>刷新资产检查</Button>
            </div>
            {readiness.isPending && <Spin />}
            {readiness.isError && <Banner type="warning" closeIcon={null} description="暂时无法加载资产建议。可以继续改编。" />}
            {readiness.isSuccess && <p className="m-0 text-sm text-[var(--text-secondary)]">
                {readiness.data.basis === 'outline' ? '按本话所选原文预查候选资产。分镜完成后，绘制清单以实际入镜的人物和道具为准。'
                    : readiness.data.basis === 'storyboard' ? '根据分镜中实际出现的人物、道具等资产检查。' : ''}
                {suggestions.length === 0 ? '没有待补充的资产。' : '可补充视觉设定或参考图，也可直接继续。'}
            </p>}
            {suggestions.length > 0 && (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button size="small" theme="solid" onClick={() => void copy()}>复制 Agent 补充指令</Button>
                        <Button size="small" aria-expanded={showInstruction} onClick={() => setShowInstruction(!showInstruction)}>
                            {showInstruction ? '收起指令' : '查看指令'}
                        </Button>
                    </div>
                    {showInstruction && <TextArea id={`${headingId}-instruction`} aria-label="Agent 指令" value={instruction} readOnly rows={6} />}
                    <ul className="m-0 max-h-80 list-none space-y-2 overflow-auto p-0">
                        {suggestions.map((asset) => (
                            <li key={asset.asset_id} className="flex items-start gap-3 rounded border border-[var(--border)] p-2">
                                {asset.reference_image_url && <img src={asset.reference_image_url} alt={`${asset.name}当前参考图`}
                                    className="h-14 w-14 shrink-0 rounded bg-[var(--bg-elevated)] object-contain" loading="lazy" />}
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <strong className="text-sm">{asset.name}</strong>
                                        <Tag size="small">{assetTypes[asset.type] ?? asset.type}</Tag>
                                        {asset.priority === 'high' && <Tag size="small" color="blue">优先补充</Tag>}
                                        {asset.issues.map((issue) => <Tag key={issue} size="small" color="amber">{issueLabels[issue]}</Tag>)}
                                    </div>
                                    <p className="m-0 text-xs text-[var(--text-secondary)]">
                                        {referenceLabels[asset.reference_status]}{asset.panel_ids.length > 0 && ` · 关联 ${asset.panel_ids.length} 格`}
                                    </p>
                                    <NovelSourceLinks projectId={projectId} sources={asset.source_refs} />
                                </div>
                                <Button size="small" theme="light" aria-label={`补充${asset.name}的资产设定`} onClick={() => setEditing(asset)}>补充资产</Button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {editing && <AssetEditor projectId={projectId} asset={suggestions.find((asset) => asset.asset_id === editing.asset_id) ?? editing}
                onClose={() => setEditing(undefined)}
                onChange={() => refresh(editing.asset_id)} />}
        </section>
    )
}
