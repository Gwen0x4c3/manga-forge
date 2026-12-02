import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Input, InputNumber, Modal, Select, Toast } from '@douyinfe/semi-ui'
import { IconPlus } from '@/components/StudioIcons'
import { novelService } from '@/services/novel'
import type { NovelIllustration } from '@/services/novel'
import { assetService } from '@/services/project'
import type { Asset } from '@/services/project'
import { Field } from './fields'

const illustrationStatusKeys = {
    pending: 'illustration.status.pending', running: 'illustration.status.running', assigned: 'illustration.status.assigned',
    unassigned: 'illustration.status.unassigned', failed: 'illustration.status.failed',
} as const satisfies Record<NovelIllustration['status'], string>

function IllustrationCard({ item, characters, onChange, onJump }: {
    item: NovelIllustration
    characters: Asset[]
    onChange: () => void
    onJump: (paragraph: number) => void
}) {
    const { t } = useTranslation('novel')
    const labelId = useId()
    const [choice, setChoice] = useState<string>()
    const label = item.caption || item.alt || (item.role === 'cover' ? t('illustration.cover') : item.filename)
    const current = item.asset_id || ''
    const selected = choice ?? current
    const assign = useMutation({
        mutationFn: (assetId: string | null) => novelService.assignIllustration(item.id, assetId),
        onSuccess: () => {
            setChoice(undefined)
            onChange()
        },
    })
    const understand = useMutation({
        mutationFn: () => novelService.understandIllustration(item.id),
        onSettled: onChange,
    })
    const busy = item.status === 'running' || assign.isPending || understand.isPending
    const suggestions = item.suggestions || []
    const statusText = item.status === 'assigned' && item.assignment === 'manual' ? t('illustration.status.manual')
        : item.status === 'assigned' && item.assignment === 'vision' ? t('illustration.status.vision') : t(illustrationStatusKeys[item.status])
    const statusClass = item.status === 'failed' ? 'text-[var(--status-danger)]'
        : item.status === 'assigned' ? 'text-[var(--status-ok)]' : 'text-[var(--text-muted)]'

    return (
        <article className="flex min-w-0 flex-col gap-2">
            <img
                src={item.image_url}
                alt={item.alt || label}
                loading="lazy"
                className="aspect-[3/4] w-full rounded-lg bg-[var(--bg-elevated)] object-contain"
            />
            <div className="space-y-0.5">
                <p className="m-0 break-all text-[12px] leading-4 text-[var(--text-primary)]">{label}</p>
                <p className={`m-0 text-[12px] leading-4 ${statusClass}`}>{statusText}</p>
            </div>
            {item.paragraph_number && (
                <button
                    type="button"
                    className="mf-link inline-flex h-8 cursor-pointer items-center self-start border-0 bg-transparent p-0 text-[13px]"
                    onClick={() => onJump(item.paragraph_number!)}
                >
                    {t('illustration.source')}<span className="ml-1">{t('paragraph.numbered', { number: item.paragraph_number })}</span>
                </button>
            )}
            {suggestions.length > 0 && (
                <ul className="m-0 list-none space-y-1 p-0 text-[12px] leading-4 text-[var(--text-secondary)]">
                    {suggestions.map((suggestion) => (
                        <li key={suggestion.asset_id} className="flex flex-wrap items-baseline gap-x-1">
                            <button
                                type="button"
                                disabled={busy}
                                className="mf-link inline-flex h-8 cursor-pointer items-center border-0 bg-transparent p-0 text-[12px] disabled:cursor-default disabled:opacity-50"
                                onClick={() => setChoice(suggestion.asset_id)}
                            >
                                {suggestion.name}
                            </button>
                            {suggestion.reason && <span>{suggestion.reason}</span>}
                        </li>
                    ))}
                </ul>
            )}
            {item.error && <p className="m-0 text-[12px] leading-4 text-[var(--status-danger)]">{item.error}</p>}
            {characters.length > 0 && (
                <Field label={t('illustration.character')} labelId={labelId}>
                    <Select
                        aria-labelledby={labelId}
                        filter
                        disabled={busy}
                        style={{ width: '100%' }}
                        placeholder={t('illustration.characterPlaceholder')}
                        value={selected || undefined}
                        onChange={(value) => setChoice(String(value))}
                        optionList={characters.map((character) => ({ value: character.id, label: character.name }))}
                    />
                </Field>
            )}
            <div className="mt-auto flex flex-wrap gap-2">
                {item.role !== 'cover' && item.assignment !== 'manual' && (
                    <Button size="small" theme="light" disabled={busy} onClick={() => understand.mutate()}>
                        {busy && !assign.isPending ? t('illustration.identifying') : item.status === 'pending' ? t('illustration.identify') : t('illustration.reidentify')}
                    </Button>
                )}
                {selected && (selected !== current || item.assignment !== 'manual') && (
                    <Button size="small" theme="light" disabled={busy} onClick={() => assign.mutate(selected)}>{t('illustration.confirm')}</Button>
                )}
                {current && <Button size="small" theme="light" disabled={busy} onClick={() => assign.mutate(null)}>{t('illustration.clear')}</Button>}
            </div>
        </article>
    )
}

export default function Illustrations({ projectId, chapterId, count, items, onJump }: {
    projectId: string
    chapterId: string
    count: number
    items: NovelIllustration[]
    onJump: (paragraph: number) => void
}) {
    const { t } = useTranslation('novel')
    const [showUpload, setShowUpload] = useState(false)
    const [file, setFile] = useState<File>()
    const [fileInputVersion, setFileInputVersion] = useState(0)
    const [anchor, setAnchor] = useState<number>()
    const [caption, setCaption] = useState('')
    const queryClient = useQueryClient()
    const characters = useQuery({
        queryKey: ['novel-character-assets', projectId],
        queryFn: async () => {
            const first = await assetService.list(projectId, 'character', { page: 1, page_size: 100 })
            const assets = [...first.items]
            for (let page = 2; (page - 1) * 100 < first.total; page += 1) {
                assets.push(...(await assetService.list(projectId, 'character', { page, page_size: 100 })).items)
            }
            return assets
        },
        enabled: items.length > 0,
    })
    const invalidate = () => {
        queryClient.invalidateQueries({ queryKey: ['novel-chapter', chapterId] })
        queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
        queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
        queryClient.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId] })
    }
    const upload = useMutation({
        mutationFn: () => {
            const body = new FormData()
            body.set('file', file!)
            if (anchor) body.set('paragraph_number', String(anchor))
            if (caption.trim()) body.set('caption', caption.trim())
            return novelService.uploadIllustration(chapterId, body)
        },
        onSuccess: () => {
            invalidate()
            Toast.success(t('illustration.added'))
            setShowUpload(false)
            setFile(undefined)
            setCaption('')
            setAnchor(undefined)
            setFileInputVersion((version) => version + 1)
        },
    })

    return (
        <section className="space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                    <span>{t('illustration.title')}</span>
                    <span className="mf-label mf-num">{items.length}</span>
                </h3>
                <Button size="small" theme="light" icon={<IconPlus size={14} />} onClick={() => setShowUpload(true)}>{t('illustration.add')}</Button>
            </div>
            {items.length === 0 && (
                <div className="mf-empty py-6">
                    <p className="m-0 text-[13px]">{t('illustration.empty')}</p>
                </div>
            )}
            {items.length > 0 && !characters.isLoading && (characters.data || []).length === 0 && (
                <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]">
                    {count > 0 ? t('illustration.matchChapterHint') : t('illustration.matchVolumeHint')}{t('illustration.matchLead')} <Link to={`/projects/${projectId}?view=assets`} className="mf-link">{t('illustration.matchLink')}</Link> {t('illustration.matchTrail')}
                </p>
            )}
            {items.length > 0 && (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4 gap-y-6">
                    {items.map((item) => (
                        <IllustrationCard key={item.id} item={item} characters={characters.data || []} onChange={invalidate} onJump={onJump} />
                    ))}
                </div>
            )}
            <Modal
                title={t('illustration.uploadTitle')}
                visible={showUpload}
                onCancel={() => { if (!upload.isPending) setShowUpload(false) }}
                confirmLoading={upload.isPending}
                okText={t('illustration.uploadOk')}
                okButtonProps={{ 'aria-label': t('illustration.uploadOkAria'), disabled: !file }}
                onOk={() => upload.mutate()}
            >
                <div className="space-y-4">
                    <Field label={t('illustration.file')}>
                        <input key={fileInputVersion} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={(event) => setFile(event.target.files?.[0])} className="block w-full text-[13px]" />
                    </Field>
                    {count > 0 && (
                        <Field label={t('illustration.paragraph')}>
                            <InputNumber min={1} max={count} precision={0} value={anchor ?? ''}
                                onChange={(value) => setAnchor(value ? Number(value) : undefined)} />
                        </Field>
                    )}
                    <Field label={t('illustration.caption')}><Input value={caption} maxLength={500} onChange={setCaption} /></Field>
                </div>
            </Modal>
        </section>
    )
}
