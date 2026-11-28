import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Spin, Tag } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { NovelStyleAnalysis, NovelStyleReference, NovelVisualProfile } from '@/services/novel'
import { colorLabels, presetLabels } from './visualLabels'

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
        <section className="rounded-md border border-[var(--border)] p-3 space-y-3" aria-labelledby="novel-style-references">
            <div>
                <h3 id="novel-style-references" className="m-0 text-sm font-medium">画风参考图 · {selected.length} / {maxReferences}</h3>
                <p className="m-0 mt-1 text-sm text-[var(--text-secondary)]">选择原著书封、插图或上传自己的图片。保存后即可用于绘制，也可以先识别画风，再编辑建议。</p>
            </div>
            {references.isLoading && <Spin />}
            {references.isError && <Banner type="danger" closeIcon={null} description="无法加载画风参考图。" />}
            {references.data && references.data.length > 0 && (
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0 max-h-60 overflow-auto">
                    {references.data.map((reference) => {
                        const order = selected.indexOf(reference.id) + 1
                        return (
                            <li key={reference.id} className="w-32">
                                <button type="button" aria-pressed={order > 0} title={reference.filename}
                                    disabled={busy || (order === 0 && selected.length >= maxReferences)}
                                    onClick={() => toggle(reference.id)}
                                    className={`w-full rounded border p-1 text-left cursor-pointer disabled:cursor-default ${order ? 'border-[var(--accent)]' : 'border-[var(--border)]'}`}>
                                    <img src={reference.image_url} alt="" className="h-20 w-full rounded object-contain bg-[var(--bg-elevated)]" loading="lazy" />
                                    <span className="block truncate px-1 text-xs">{reference.filename}</span>
                                    <span className="flex flex-wrap items-center gap-1 px-1">
                                        <Tag size="small">{reference.source === 'book' ? '原著' : '上传'}</Tag>
                                        {order > 0 && <Tag size="small" color="blue">参考 {order}</Tag>}
                                    </span>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
            <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-0 space-y-1">
                    <span className="block text-sm font-medium">上传画风参考图</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="block max-w-full text-sm"
                        disabled={busy || selected.length >= maxReferences}
                        onChange={(event) => {
                            const file = event.currentTarget.files?.[0]
                            event.currentTarget.value = ''
                            if (file) upload.mutate(file)
                        }} />
                </label>
                <Button size="small" loading={analysis.isPending} disabled={upload.isPending || references.isLoading || (!selected.length && !references.data?.some((reference) => reference.source === 'book'))}
                    onClick={() => analysis.mutate(selected)}>
                    {selected.length ? '识别所选图片的画风' : '从原著图片识别画风'}
                </Button>
            </div>
            {suggestion && (
                <section className="space-y-2 rounded-md bg-[var(--bg-elevated)] p-3" aria-label="画风识别建议" aria-live="polite">
                    <p className="m-0 text-sm font-medium">建议 · {presetLabels[suggestion.style_preset]}</p>
                    {suggestion.style && <p className="m-0 whitespace-pre-wrap text-sm">{suggestion.style}</p>}
                    {suggestion.tags.length > 0 && <p className="m-0 text-sm">{suggestion.tags.join('、')}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="small" onClick={() => onApply(suggestion)}>采用画风建议</Button>
                        <Button size="small" onClick={() => onApplyColor(suggestion.color_mode)}>采用建议色彩 · {colorLabels[suggestion.color_mode]}</Button>
                    </div>
                </section>
            )}
        </section>
    )
}
