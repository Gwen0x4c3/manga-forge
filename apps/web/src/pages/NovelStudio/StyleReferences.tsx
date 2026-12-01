import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Tag } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { NovelStyleAnalysis, NovelStyleReference, NovelVisualProfile } from '@/services/novel'
import { colorLabels, presetLabels, styleSourceLabels } from './visualLabels'

const maxReferences = 3

export default function StyleReferences({ projectId, selected, onChange, onApply, onApplyColor }: {
    projectId: string
    selected: string[]
    onChange: (ids: string[]) => void
    onApply: (analysis: NovelStyleAnalysis) => void
    onApplyColor: (color: NovelVisualProfile['color_mode']) => void
}) {
    const client = useQueryClient()
    const queryKey = ['novel-style-references', projectId]
    const references = useQuery({ queryKey, queryFn: () => novelService.styleReferences(projectId) })
    const analysis = useMutation({
        mutationFn: (ids: string[]) => novelService.analyzeStyle(projectId, ids),
        onSuccess: () => client.invalidateQueries({ queryKey }),
    })
    const upload = useMutation({
        mutationFn: (file: File) => novelService.uploadStyleReference(projectId, file),
        onSuccess: (reference) => {
            client.setQueryData<NovelStyleReference[]>(queryKey, (previous = []) =>
                previous.some((current) => current.id === reference.id) ? previous : [reference, ...previous],
            )
            client.invalidateQueries({ queryKey })
            if (!selected.includes(reference.id)) {
                analysis.reset()
                onChange([...selected, reference.id])
            }
        },
    })
    const busy = upload.isPending || analysis.isPending
    const suggestion = analysis.data
    const toggle = (id: string) => {
        analysis.reset()
        onChange(selected.includes(id) ? selected.filter((current) => current !== id) : [...selected, id])
    }

    return (
        <section className="space-y-3 border-t border-[var(--border)] pt-4" aria-labelledby="novel-style-references">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 id="novel-style-references" className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                    <span>画风参考图</span>
                    <span className="mf-label mf-num">{selected.length} / {maxReferences}</span>
                </h3>
                <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]">选择原著书封、插图或上传自己的图片。保存后即可用于绘制，也可以先识别画风，再编辑建议。</p>
            </div>
            {references.isLoading && (
                <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3 p-0" aria-busy="true">
                    {[0, 1, 2, 3, 4, 5].map((index) => <li key={index}><div className="mf-skeleton aspect-[3/4] w-full rounded-md" /></li>)}
                </ul>
            )}
            {references.isError && <Banner type="danger" closeIcon={null} description="无法加载画风参考图。" />}
            {references.data && references.data.length > 0 && (
                <ul className="m-0 grid max-h-72 list-none grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3 overflow-auto p-0">
                    {references.data.map((reference) => {
                        const order = selected.indexOf(reference.id) + 1
                        return (
                            <li key={reference.id} className="min-w-0">
                                <button type="button" aria-pressed={order > 0} title={reference.filename}
                                    disabled={busy || (order === 0 && selected.length >= maxReferences)}
                                    onClick={() => toggle(reference.id)}
                                    className={`w-full cursor-pointer rounded-md border p-1 text-left transition-colors disabled:cursor-default ${
                                        order ? 'border-[var(--accent)] bg-[var(--accent-subtle)]' : 'border-[var(--border)] hover:bg-[var(--bg-hover)]'
                                    }`}
                                >
                                    <img src={reference.image_url} alt="" loading="lazy"
                                        className="aspect-[3/4] w-full rounded bg-[var(--bg-panel)] object-contain" />
                                    <span className="block truncate px-1 pt-1 text-[12px] leading-4">{reference.filename}</span>
                                    <span className="flex min-h-5 flex-wrap items-center gap-1 px-1 text-[12px] leading-5 text-[var(--text-muted)]">
                                        <span>{styleSourceLabels[reference.source]}</span>
                                        {order > 0 && <Tag size="small">参考 {order}</Tag>}
                                    </span>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
            <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-0 space-y-1">
                    <span className="block mf-label">上传画风参考图</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="block max-w-full text-[13px]"
                        disabled={busy || selected.length >= maxReferences}
                        onChange={(event) => {
                            const file = event.currentTarget.files?.[0]
                            event.currentTarget.value = ''
                            if (file) upload.mutate(file)
                        }} />
                </label>
                <Button size="small" theme="light" loading={analysis.isPending} disabled={upload.isPending || references.isLoading || (!selected.length && !references.data?.some((reference) => reference.source === 'book'))}
                    onClick={() => analysis.mutate(selected)}>
                    {selected.length ? '识别所选图片的画风' : '从原著图片识别画风'}
                </Button>
            </div>
            {suggestion && (
                <div className="mf-well space-y-2 p-3" aria-label="画风识别建议" aria-live="polite">
                    <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium">
                        <span>建议画风</span>
                        <span>{presetLabels[suggestion.style_preset]}</span>
                    </p>
                    {suggestion.style && <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.7]">{suggestion.style}</p>}
                    {suggestion.tags.length > 0 && <p className="m-0 text-[14px] leading-[1.7]">{suggestion.tags.join('、')}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="small" theme="light" onClick={() => onApply(suggestion)}>采用画风建议</Button>
                        <Button size="small" theme="light" onClick={() => onApplyColor(suggestion.color_mode)}>采用建议色彩（{colorLabels[suggestion.color_mode]}）</Button>
                    </div>
                </div>
            )}
        </section>
    )
}
