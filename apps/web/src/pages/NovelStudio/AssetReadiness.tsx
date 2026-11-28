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
    user_primary: '已有手选主图',
    book_illustration: '现用书内插图',
    available: '已有可用参考图',
    selected: '已指定参考图',
    pending_design: '确认后可自动绘制参考图',
}

type AssetScope =
    | { chapterId: string; title: string }
    | { episodeId: string; storyboard: Storyboard; title: string }

const installCommand = 'npx skills add gwen0x4c3/manga-forge'

function agentInstruction(projectId: string, scope: AssetScope, suggestions: NovelAssetSuggestion[]) {
    const context = 'chapterId' in scope ? { chapter_id: scope.chapterId } : { episode_id: scope.episodeId }
    const assets = suggestions.map(({ asset_id, name, type, priority, issues, panel_ids, source_refs }) => (
        { asset_id, name, type, priority, issues, panel_ids, source_refs }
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
        '只使用书内插图、用户提供的文件或有明确授权的来源。上传素材时记录 source_url（如有）及 source_note，写清作者、出处、授权或生成方式。来源存疑或需要切换主图时，先请我确认。',
        '提交后复查资产 ID、图集、主图和来源，并告诉我已更新的内容与仍需确认的缺口。',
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
    const readiness = useQuery({
        queryKey: [
            'novel-asset-readiness', projectId,
            'chapterId' in scope ? scope.chapterId : scope.episodeId,
            'storyboard' in scope ? scope.storyboard : 'chapter',
        ],
        queryFn: () => 'chapterId' in scope
            ? novelService.chapterAssetReadiness(scope.chapterId)
            : novelService.storyboardAssetReadiness(scope.episodeId, scope.storyboard),
        retry: false,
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
            Toast.info('已选中指令，可手动复制')
        }
    }

    return (
        <section aria-labelledby={headingId} className="space-y-3 rounded border border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={headingId} className="m-0 text-sm font-semibold">
                    {'chapterId' in scope ? '本章资产检查' : '绘制前资产检查'}
                </h3>
                <Button size="small" loading={readiness.isFetching} onClick={() => void refresh()}>刷新资产检查</Button>
            </div>
            {readiness.isPending && <Spin />}
            {readiness.isError && <Banner type="warning" closeIcon={null} description="暂时无法加载资产建议。可以继续改编。" />}
            {readiness.isSuccess && suggestions.length === 0 && <p className="m-0 text-sm text-[var(--text-secondary)]">当前范围没有待补充的资产。</p>}
            {suggestions.length > 0 && (
                <>
                    <p className="m-0 text-sm text-[var(--text-secondary)]">可优先核对以下 {suggestions.length} 项资产。可以补充设定或参考图，也可以直接继续。</p>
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
                                <Button size="small" aria-label={`补充${asset.name}的资产设定`} onClick={() => setEditing(asset)}>补充资产</Button>
                            </li>
                        ))}
                    </ul>
                    <details className="space-y-2">
                        <summary className="cursor-pointer text-sm text-[var(--accent)]">交给 Agent 补充资产</summary>
                        <div className="flex flex-wrap items-center gap-2">
                            <code className="break-all text-xs">{installCommand}</code>
                            <Button size="small" onClick={() => void copy()}>复制 Agent 指令</Button>
                        </div>
                        <TextArea id={`${headingId}-instruction`} aria-label="Agent 指令" value={instruction} readOnly rows={6} />
                    </details>
                </>
            )}
            {editing && <AssetEditor projectId={projectId} asset={editing} onClose={() => setEditing(undefined)}
                onChange={() => refresh(editing.asset_id)} />}
        </section>
    )
}
