import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Input, InputNumber, Modal, Select, Toast } from '@douyinfe/semi-ui'
import { IconPlus } from '@/components/StudioIcons'
import { novelService } from '@/services/novel'
import type { NovelIllustration } from '@/services/novel'
import { assetService } from '@/services/project'
import type { Asset } from '@/services/project'
import { Field } from './fields'

const illustrationStatuses: Record<NovelIllustration['status'], string> = {
    pending: '待识别', running: '识别中', assigned: '已关联角色', unassigned: '待确认角色', failed: '识别失败',
}

function IllustrationCard({ item, characters, onChange, onJump }: {
    item: NovelIllustration
    characters: Asset[]
    onChange: () => void
    onJump: (paragraph: number) => void
}) {
    const labelId = useId()
    const [choice, setChoice] = useState<string>()
    const label = item.caption || item.alt || (item.role === 'cover' ? '原著封面' : item.filename)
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
    const statusText = item.status === 'assigned' && item.assignment === 'manual' ? '已人工确认'
        : item.status === 'assigned' && item.assignment === 'vision' ? '已自动匹配' : illustrationStatuses[item.status]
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
                    原文依据<span className="ml-1">第 <span className="mf-num">{item.paragraph_number}</span> 段</span>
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
                <Field label="关联角色" labelId={labelId}>
                    <Select
                        aria-labelledby={labelId}
                        filter
                        disabled={busy}
                        style={{ width: '100%' }}
                        placeholder="选择人物资产"
                        value={selected || undefined}
                        onChange={(value) => setChoice(String(value))}
                        optionList={characters.map((character) => ({ value: character.id, label: character.name }))}
                    />
                </Field>
            )}
            <div className="mt-auto flex flex-wrap gap-2">
                {item.role !== 'cover' && item.assignment !== 'manual' && (
                    <Button size="small" theme="light" disabled={busy} onClick={() => understand.mutate()}>
                        {busy && !assign.isPending ? '正在识别' : item.status === 'pending' ? '识别图中角色' : '重新识别图中角色'}
                    </Button>
                )}
                {selected && (selected !== current || item.assignment !== 'manual') && (
                    <Button size="small" theme="light" disabled={busy} onClick={() => assign.mutate(selected)}>确认角色关联</Button>
                )}
                {current && <Button size="small" theme="light" disabled={busy} onClick={() => assign.mutate(null)}>清除关联</Button>}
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
            Toast.success('已添加原著插图')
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
                    <span>原著插图</span>
                    <span className="mf-label mf-num">{items.length}</span>
                </h3>
                <Button size="small" theme="light" icon={<IconPlus size={14} />} onClick={() => setShowUpload(true)}>添加插图</Button>
            </div>
            {items.length === 0 && (
                <div className="mf-empty py-6">
                    <p className="m-0 text-[13px]">本章暂无原著插图，可用「添加插图」上传书内彩页。</p>
                </div>
            )}
            {items.length > 0 && !characters.isLoading && (characters.data || []).length === 0 && (
                <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]">
                    {count > 0 ? '理解本章后可匹配人物。' : '理解本卷的正文章节后可匹配人物。'}也可在 <Link to={`/projects/${projectId}?view=assets`} className="mf-link">创作资产库</Link> 添加人物。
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
                title="添加原著插图"
                visible={showUpload}
                onCancel={() => { if (!upload.isPending) setShowUpload(false) }}
                confirmLoading={upload.isPending}
                okText="添加插图"
                okButtonProps={{ 'aria-label': '添加原著插图', disabled: !file }}
                onOk={() => upload.mutate()}
            >
                <div className="space-y-4">
                    <Field label="插图文件">
                        <input key={fileInputVersion} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={(event) => setFile(event.target.files?.[0])} className="block w-full text-[13px]" />
                    </Field>
                    {count > 0 && (
                        <Field label="对应原文段落（可选）">
                            <InputNumber min={1} max={count} precision={0} value={anchor ?? ''}
                                onChange={(value) => setAnchor(value ? Number(value) : undefined)} />
                        </Field>
                    )}
                    <Field label="插图说明（可选）"><Input value={caption} maxLength={500} onChange={setCaption} /></Field>
                </div>
            </Modal>
        </section>
    )
}
