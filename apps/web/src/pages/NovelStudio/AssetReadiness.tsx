import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Checkbox, Input, Modal, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { novelService } from '@/services/novel'
import type { NovelAssetSuggestion } from '@/services/novel'
import { assetImageService, storageFileUrl } from '@/services/project'
import type { Storyboard } from '@/services/project'
import type { TFunction } from 'i18next'
import { Trans, useTranslation } from 'react-i18next'
import { Chevron, Field, summaryClass } from './fields'

const assetTypeKeys = { character: 'assetType.character', location: 'assetType.location', item: 'assetType.item', outfit: 'assetType.outfit' } as const
const issueLabelKeys = {
    missing_reference: 'issue.missing_reference',
    weak_reference: 'issue.weak_reference',
    missing_visual_details: 'issue.missing_visual_details',
} as const satisfies Record<NovelAssetSuggestion['issues'][number], string>
const referenceStatusLabelKeys = {
    missing: 'referenceStatus.missing',
    generated: 'referenceStatus.generated',
    original_design: 'referenceStatus.original_design',
    user_primary: 'referenceStatus.user_primary',
    book_illustration: 'referenceStatus.book_illustration',
    available: 'referenceStatus.available',
    selected: 'referenceStatus.selected',
    pending_design: 'referenceStatus.pending_design',
} as const satisfies Record<NovelAssetSuggestion['reference_status'], string>

type AssetScope =
    | { chapterId: string; title: string }
    | { planId: string; index: number; title: string }
    | { episodeId: string; storyboard: Storyboard; title: string }

const installCommand = 'npx skills add gwen0x4c3/manga-forge'

function agentInstruction(t: TFunction<'novelPlanning'>, projectId: string, sourceSeriesId: string, scope: AssetScope, suggestions: NovelAssetSuggestion[]) {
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
        t('agent.intro'),
        installCommand,
        '',
        t('agent.instance', { url: window.location.origin }),
        t('agent.projectId', { id: projectId }),
        t('agent.scope', { scope: JSON.stringify({ title: scope.title, ...context }) }),
        '',
        t('agent.onlyListed'),
        t('agent.gallery', { api }),
        t('agent.webSearch', { api, seriesId: sourceSeriesId }),
        t('agent.stop'),
        t('agent.originalDesign'),
        t('agent.visualDetails', { series }),
        t('agent.apiDone'),
        t('agent.report'),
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
    const { t } = useTranslation('novelPlanning')
    const [saved, setSaved] = useState({ description: asset.description, visual_tags: asset.visual_tags, acting_notes: asset.acting_notes || '' })
    const [description, setDescription] = useState(saved.description)
    const [acting, setActing] = useState(saved.acting_notes)
    const [tags, setTags] = useState(saved.visual_tags.join(t('editor.tagSeparator')))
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
            Toast.success(t('editor.toastSaved'))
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
            Toast.success(t('editor.toastUploaded'))
        },
    })
    const choosePrimary = useMutation({
        mutationFn: assetImageService.setPrimary,
        onSuccess: async () => {
            await onChange()
            Toast.success(t('editor.toastPrimary'))
        },
    })
    const pending = save.isPending || upload.isPending || choosePrimary.isPending

    return (
        <Modal visible title={t('editor.title', { name: asset.name })} footer={null} onCancel={() => { if (!pending) onClose() }}>
            <div className="space-y-5">
                <div className="space-y-3">
                    <NovelSourceLinks projectId={sourceSeriesId} sources={asset.source_refs} />
                    <Field label={t('editor.description')}><TextArea value={description} maxLength={4000} rows={4} disabled={pending} onChange={setDescription} /></Field>
                    <Field label={t('editor.tags')}><Input value={tags} disabled={pending} onChange={setTags} /></Field>
                    {asset.type === 'character' && <Field label={t('editor.acting')}>
                        <TextArea value={acting} maxLength={1000} rows={2} disabled={pending} onChange={setActing}
                            placeholder={t('editor.actingPlaceholder')} />
                    </Field>}
                    {asset.reference_prompt && (
                        <details className="group">
                            <summary className={`${summaryClass} h-7 text-[13px] font-medium`}>
                                <Chevron />
                                <span>{t('editor.viewPrompt')}</span>
                            </summary>
                            <TextArea aria-label={t('editor.promptAria')} value={asset.reference_prompt} readOnly rows={4} />
                        </details>
                    )}
                    <Button size="small" theme="light" disabled={pending || Object.values(changes).every((value) => value === undefined)}
                        loading={save.isPending} onClick={() => save.mutate()}>{t('editor.save')}</Button>
                </div>
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                    <h3 className="m-0 text-[13px] font-semibold">{t('editor.gallery')}</h3>
                    {images.isLoading && (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2" aria-busy="true">
                            {[0, 1, 2].map((index) => <div key={index} className="mf-skeleton aspect-square w-full rounded-md" />)}
                        </div>
                    )}
                    {images.isError && <Banner type="danger" closeIcon={null} description={t('editor.galleryError')} />}
                    {images.data?.items.length === 0 && <p className="m-0 text-[14px] text-[var(--text-secondary)]">{t('editor.galleryEmpty')}</p>}
                    {images.data && images.data.items.length > 0 && (
                        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3 p-0">
                            {images.data.items.map((image, index) => (
                                <li key={image.id} className="min-w-0 space-y-1">
                                    <a href={storageFileUrl(image.image_path)} target="_blank" rel="noreferrer" className="block">
                                        <img src={storageFileUrl(image.image_path)} alt={t('editor.imageAlt', { name: asset.name, number: index + 1 })}
                                            className="aspect-square w-full rounded-md bg-[var(--bg-elevated)] object-contain" loading="lazy" />
                                    </a>
                                    {typeof image.meta?.source_note === 'string' && <p className="m-0 break-words text-[12px] leading-4">{image.meta.source_note}</p>}
                                    {image.meta?.manual_primary
                                        ? <Tag size="small" color="green">{t('editor.primaryTag')}</Tag>
                                        : <Button size="small" theme="light" disabled={pending} aria-label={t('editor.setPrimaryAria', { number: index + 1 })}
                                            onClick={() => choosePrimary.mutate(image.id)}>{t('editor.setPrimary')}</Button>}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                    <Field label={t('editor.uploadField')}>
                        <input key={fileVersion} type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={pending}
                            className="block w-full text-[13px]" onChange={(event) => setFile(event.target.files?.[0])} />
                    </Field>
                    <Field label={t('editor.sourceUrl')}><Input value={sourceUrl} disabled={pending} onChange={setSourceUrl} /></Field>
                    <Field label={t('editor.sourceNote')}><Input value={sourceNote} maxLength={1000} disabled={pending} onChange={setSourceNote} /></Field>
                    <div className="flex flex-wrap items-center gap-3">
                        <Checkbox checked={primary} disabled={pending} onChange={(event) => setPrimary(Boolean(event.target.checked))}>{t('editor.uploadPrimary')}</Checkbox>
                        <Button theme="solid" loading={upload.isPending} disabled={pending || !file}
                            onClick={() => { if (file) upload.mutate(file) }}>{t('editor.upload')}</Button>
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
    const { t } = useTranslation('novelPlanning')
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
    const instruction = suggestions.length ? agentInstruction(t, projectId, sourceSeriesId, scope, suggestions) : ''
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
            Toast.success(t('readiness.toastCopied'))
        } catch {
            const field = document.getElementById(`${headingId}-instruction`)
            if (field instanceof HTMLTextAreaElement) {
                field.focus()
                field.select()
                if (document.execCommand('copy')) {
                    Toast.success(t('readiness.toastCopied'))
                    return
                }
            }
            setShowInstruction(true)
            Toast.info(t('readiness.toastCopyManual'))
        }
    }

    return (
        <section aria-labelledby={headingId} className="space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={headingId} className="m-0 flex flex-wrap items-center gap-2 text-[13px] font-semibold">
                    <span>{t('chapterId' in scope ? 'readiness.chapterTitle' : 'readiness.episodeTitle')}</span>
                    {suggestions.length > 0 && <Tag size="small" color="amber">{t('readiness.pendingTag', { count: suggestions.length })}</Tag>}
                </h3>
                <Button size="small" theme="light" loading={readiness.isFetching} onClick={() => void refresh()}>{t('readiness.refresh')}</Button>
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
            {readiness.isError && <Banner type="danger" closeIcon={null} description={t('readiness.error')} />}
            {readiness.isSuccess && (
                <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                    {readiness.data.basis === 'outline' ? t('readiness.basisOutline')
                        : readiness.data.basis === 'storyboard' ? t('readiness.basisStoryboard') : ''}
                    {suggestions.length === 0 ? t('readiness.noIssues') : t('readiness.hasIssues')}
                </p>
            )}
            {suggestions.length > 0 && (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button size="small" theme="light" onClick={() => void copy()}>{t('readiness.copy')}</Button>
                        <Button size="small" theme="borderless" aria-expanded={showInstruction} onClick={() => setShowInstruction(!showInstruction)}>
                            {showInstruction ? t('readiness.hideInstruction') : t('readiness.showInstruction')}
                        </Button>
                    </div>
                    {showInstruction && <TextArea id={`${headingId}-instruction`} aria-label={t('readiness.instructionAria')} value={instruction} readOnly rows={6} />}
                    <ul className="m-0 list-none p-0">
                        {suggestions.map((asset) => {
                            const typeKey = assetTypeKeys[asset.type as keyof typeof assetTypeKeys]
                            return (
                                <li key={asset.asset_id} className="flex flex-wrap items-start gap-3 border-t border-[var(--border)] py-3 first:border-t-0">
                                    {asset.reference_image_url && (
                                        <img src={asset.reference_image_url} alt={t('readiness.currentRefAlt', { name: asset.name })} loading="lazy"
                                            className="h-14 w-14 shrink-0 rounded-md bg-[var(--bg-elevated)] object-contain" />
                                    )}
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                            <strong className="text-[14px] font-medium">{asset.name}</strong>
                                            <Tag size="small">{typeKey ? t(typeKey) : asset.type}</Tag>
                                            {asset.priority === 'high' && <span className="text-[12px] font-medium text-[var(--text-primary)]">{t('readiness.priority')}</span>}
                                            {asset.issues.map((issue) => <span key={issue} className="text-[12px] text-[var(--status-warn)]">{t(issueLabelKeys[issue])}</span>)}
                                        </div>
                                        <p className="m-0 flex flex-wrap gap-x-3 text-[13px] leading-5 text-[var(--text-secondary)]">
                                            <span>{t(referenceStatusLabelKeys[asset.reference_status])}</span>
                                            {asset.panel_ids.length > 0 && <span><Trans ns="novelPlanning" i18nKey="readiness.linkedPanels" components={{ num: <span className="mf-num" /> }} values={{ count: asset.panel_ids.length }} /></span>}
                                        </p>
                                        <NovelSourceLinks projectId={sourceSeriesId} sources={asset.source_refs} />
                                    </div>
                                    <Button size="small" theme="light" aria-label={t('readiness.supplementAria', { name: asset.name })} onClick={() => setEditing(asset)}>{t('readiness.supplement')}</Button>
                                </li>
                            )
                        })}
                    </ul>
                </>
            )}
            {editing && <AssetEditor projectId={projectId} sourceSeriesId={sourceSeriesId} asset={suggestions.find((asset) => asset.asset_id === editing.asset_id) ?? editing}
                onClose={() => setEditing(undefined)}
                onChange={() => refresh(editing.asset_id)} />}
        </section>
    )
}
