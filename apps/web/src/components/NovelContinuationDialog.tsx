import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Checkbox, InputNumber, Modal, Select, Spin, TextArea } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import { storageFileUrl } from '@/services/project'
import type { NovelContinuationSelection, NovelPlan, NovelSourceRange } from '@/services/novel'
import { Field } from '@/pages/NovelStudio/fields'
import UploadNovelVolume from './UploadNovelVolume'

interface Props {
    projectId: string
    episodeId: string
    visible: boolean
    onClose: () => void
}

function ContinuationRange({ episodeId, sourceId, established, onPlan, pending }: {
    episodeId: string
    sourceId: string
    established?: { chapter_id: string; end: number } | null
    onPlan: (selection: NovelContinuationSelection) => void
    pending: boolean
}) {
    const [candidateIndex, setCandidateIndex] = useState<number>()
    const [manual, setManual] = useState(false)
    const [chapterOverride, setChapterOverride] = useState<string>()
    const [startOverride, setStartOverride] = useState<number>()
    const [endOverride, setEndOverride] = useState<string>()
    const [actionOverride, setActionOverride] = useState<string>()
    const [skipCovered, setSkipCovered] = useState(true)
    const [manualSkips, setManualSkips] = useState<NovelSourceRange[]>([])
    const [manualLength, setManualLength] = useState(false)
    const [followMangaStyle, setFollowMangaStyle] = useState(true)
    const [episodeCount, setEpisodeCount] = useState(1)
    const [pageCount, setPageCount] = useState(8)
    const series = useQuery({
        queryKey: ['novel', sourceId],
        queryFn: () => novelService.get(sourceId),
        refetchOnWindowFocus: true,
    })
    const chapterOptions = series.data?.volumes.flatMap(volume => volume.chapters
        .filter(chapter => chapter.analysis_status !== 'not_applicable')
        .map(chapter => ({ value: chapter.id, label: `卷 ${volume.number} · ${chapter.title}`, status: chapter.analysis_status }))) || []
    const match = useQuery({
        queryKey: ['novel-continuation-match', episodeId, sourceId],
        queryFn: () => novelService.matchContinuation(episodeId, sourceId),
        enabled: chapterOptions.length > 0 && !manual,
        retry: false,
        retryOnMount: false,
        staleTime: Infinity,
        gcTime: 30 * 60 * 1000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
    const matchResult = match.isFetching && !manual ? undefined : match.data
    const candidates = matchResult?.candidates ?? []
    const candidate = candidateIndex !== undefined ? candidates[candidateIndex]
        : matchResult?.status === 'recommended' ? candidates[0] : undefined
    const showRange = manual || Boolean(candidate)
    const chapterId = chapterOverride || candidate?.chapter_id || ''
    const firstIndex = chapterOptions.findIndex(item => item.value === chapterId)
    const endOptions = firstIndex >= 0 ? chapterOptions.slice(firstIndex, firstIndex + 250) : []
    const endChapterId = endOptions.some(item => item.value === endOverride) ? endOverride! : chapterId
    const start = startOverride ?? candidate?.start ?? 1
    const hasCandidateEvidence = candidate?.chapter_id === chapterId && candidate.start === start
    const endIndex = chapterOptions.findIndex(item => item.value === endChapterId)
    const inRange = endOptions.slice(0, endIndex - firstIndex + 1)
    const missingAnalysis = inRange.find(item => item.status !== 'completed')
    const validSkips = manualSkips.every(range =>
        inRange.some(item => item.value === range.chapter_id)
        && range.start >= (range.chapter_id === chapterId ? start : 1)
        && range.end >= range.start
    )
    const validLength = !manualLength || episodeCount >= 1 && episodeCount <= 100 && pageCount >= 1 && pageCount <= 50
    const skipRanges = hasCandidateEvidence ? candidate?.skip_ranges?.flatMap(range => {
        const index = chapterOptions.findIndex(item => item.value === range.chapter_id)
        if (index < firstIndex || index > endIndex) return []
        const rangeStart = index === firstIndex ? Math.max(range.start, start) : range.start
        return rangeStart <= range.end ? [{ ...range, start: rangeStart }] : []
    }) || [] : []
    const skipped = [...(skipCovered ? skipRanges : []), ...manualSkips]
    const skipsStart = skipped.some(range => range.chapter_id === chapterId && range.start <= start && range.end >= start)
    const firstAction = actionOverride ?? (hasCandidateEvidence && !skipsStart ? candidate?.next_action : '') ?? ''
    const chapter = useQuery({
        queryKey: ['novel-chapter', chapterId],
        queryFn: () => novelService.chapter(chapterId),
        enabled: showRange && firstIndex >= 0,
    })
    const paragraph = chapter.data?.paragraphs.find(item => item.number === start)
    const lastParagraph = chapter.data?.paragraphs.at(-1)?.number
    const previousChapter = chapterOptions.find(item => item.value === established?.chapter_id)
    const canCreate = Boolean(paragraph && endChapterId && !missingAnalysis && validSkips && validLength)
    const updateSkip = (index: number, patch: Partial<NovelSourceRange>) =>
        setManualSkips(ranges => ranges.map((range, offset) => offset === index ? { ...range, ...patch } : range))
    const selectCandidate = (index?: number) => {
        setCandidateIndex(index)
        setChapterOverride(undefined)
        setStartOverride(undefined)
        setEndOverride(undefined)
        setActionOverride(undefined)
        setManual(false)
        setSkipCovered(true)
        setManualSkips([])
    }
    const submit = () => {
        if (!canCreate) return
        onPlan({
            series_id: sourceId,
            chapter_id: chapterId,
            start,
            end_chapter_id: endChapterId,
            first_action: firstAction.trim() || undefined,
            matched_evidence: hasCandidateEvidence ? candidate?.evidence : undefined,
            base_page_number: hasCandidateEvidence ? candidate?.base_page_number : undefined,
            skip_ranges: skipped.length ? skipped : undefined,
            follow_manga_style: followMangaStyle,
            episode_count: manualLength ? episodeCount : undefined,
            pages_per_episode: manualLength ? pageCount : undefined,
        })
    }

    if (series.isLoading) return <Spin />
    if (series.isError) return <Banner type="danger" closeIcon={null} description="无法读取原著章节。" />
    if (!chapterOptions.length) return <p role="status" className="m-0 text-[14px]">这部原著还没有正文。导入章节后即可定位。</p>

    return (
        <div className="space-y-4">
            {previousChapter && established && (
                <p className="m-0 text-[13px] text-[var(--text-secondary)]">已画至 {previousChapter.label} 第 {established.end} 段。</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
                {match.isFetching && !manual && <span role="status" className="text-[13px]"><Spin size="small" /> 正在匹配漫画结尾与原著…</span>}
                {match.isError && !manual && <span className="text-[13px] text-[var(--status-danger)]">自动定位失败，可重试或手动选择。</span>}
                {!manual && (match.isSuccess || match.isError) && <Button size="small" theme="light"
                    disabled={pending || match.isFetching} onClick={() => {
                        selectCandidate()
                        void match.refetch()
                    }}>重新定位</Button>}
                {manual ? <Button size="small" theme="light" disabled={pending} onClick={() => selectCandidate()}>使用 AI 定位</Button>
                    : <Button size="small" theme="light" disabled={pending} onClick={() => setManual(true)}>手动选择章节与段落</Button>}
            </div>
            {!manual && matchResult && (
                <section aria-label="自动定位结果" className="space-y-2">
                    <p className="m-0 text-[14px]" role="status">
                        {matchResult.status === 'recommended' ? '已推荐接续位置。' : matchResult.status === 'ambiguous' ? '找到多个可能的接续位置，请核对依据。' : '暂无可靠的接续位置，请手动选择。'}
                        {matchResult.note && ` ${matchResult.note}`}
                    </p>
                    {candidates.map((item, index) => (
                        <button key={index} type="button" aria-pressed={candidate === item} disabled={pending} onClick={() => selectCandidate(index)}
                            className={`mf-well block w-full cursor-pointer border p-3 text-left text-[13px] leading-5 ${candidate === item ? '!border-[var(--accent)]' : 'border-[var(--border)]'}`}>
                            <strong className="block">{chapterOptions.find(option => option.value === item.chapter_id)?.label || '原著章节'} 第 {item.start} 段</strong>
                            {item.reason && <span className="block">{item.reason}</span>}
                            {item.base_page_number && <span className="block">漫画依据 · 第 {item.base_page_number} 页</span>}
                            {item.evidence && <span className="block text-[var(--text-secondary)]">原文依据 · {item.evidence}</span>}
                            {item.next_action && <span className="block">接续情节 · {item.next_action}</span>}
                        </button>
                    ))}
                </section>
            )}
            {showRange && (
                <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
                        <Field label="起始章节" labelId="continuation-start-chapter">
                            <Select aria-labelledby="continuation-start-chapter" value={chapterId || undefined} optionList={chapterOptions}
                                disabled={pending} onChange={value => {
                                    setChapterOverride(String(value))
                                    setStartOverride(1)
                                    setEndOverride(undefined)
                                    setActionOverride(undefined)
                                    setManualSkips([])
                                }} />
                        </Field>
                        <Field label="从第几段开始" labelId="continuation-start-paragraph">
                            <InputNumber aria-labelledby="continuation-start-paragraph" min={1} max={lastParagraph} precision={0}
                                value={start || ''} disabled={pending || !chapterId} onChange={value => {
                                    setStartOverride(Number(value))
                                    setActionOverride(undefined)
                                }} />
                        </Field>
                    </div>
                    {paragraph && (
                        <div className="mf-well flex items-start gap-3 p-3 text-[13px]">
                            {hasCandidateEvidence && candidate?.evidence_page && (
                                <a className="mf-link shrink-0 text-center" href={storageFileUrl(candidate.evidence_page.image_path)}
                                    target="_blank" rel="noreferrer">
                                    <img className="mb-1 block h-28 max-w-24 object-contain" alt="用于定位接续点的漫画原稿"
                                        src={storageFileUrl(candidate.evidence_page.image_path)} />
                                    漫画第 {candidate.evidence_page.number} 页
                                </a>
                            )}
                            <div className="min-w-0 space-y-1">
                                <Link target="_blank" rel="noreferrer" className="mf-link"
                                    to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(chapterId)}&paragraph=${start}`}>核对第 {start} 段原文</Link>
                                <p className="m-0 line-clamp-3 whitespace-pre-wrap text-[var(--text-secondary)]">{paragraph.text}</p>
                            </div>
                        </div>
                    )}
                    {chapter.isError && <Banner type="danger" closeIcon={null} description="无法读取起始章节的段落。" />}
                    <Field label="截止章节（到章末）" labelId="continuation-end-chapter">
                        <Select aria-labelledby="continuation-end-chapter" value={endChapterId || undefined} optionList={endOptions}
                            disabled={pending || !chapterId} onChange={value => setEndOverride(String(value))} />
                    </Field>
                    {skipRanges.length > 0 && (
                        <div className="space-y-1">
                            <Checkbox checked={skipCovered} disabled={pending} onChange={event => setSkipCovered(Boolean(event.target.checked))}>
                                跳过 AI 标记为已画过的段落
                            </Checkbox>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 text-[13px]">
                                {skipRanges.map(range => (
                                    <Link key={`${range.chapter_id}-${range.start}-${range.end}`} target="_blank" rel="noreferrer" className="mf-link"
                                        to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`}>
                                        {chapterOptions.find(option => option.value === range.chapter_id)?.label} 第 {range.start}–{range.end} 段
                                    </Link>
                                ))}
                            </div>
                        </div>
                    )}
                    {chapterId && (
                        <div className="space-y-2">
                            <Button size="small" theme="light" disabled={pending || !paragraph || manualSkips.length + (skipCovered ? skipRanges.length : 0) >= 100} onClick={() => setManualSkips(ranges => [
                                ...ranges, { chapter_id: chapterId, start, end: start },
                            ])}>添加跳过段落</Button>
                            {manualSkips.map((range, index) => (
                                <div key={index} className="flex flex-wrap items-center gap-2">
                                    <span id={`continuation-skip-chapter-${index}`} className="sr-only">第 {index + 1} 个跳过范围的章节</span>
                                    <Select size="small" aria-labelledby={`continuation-skip-chapter-${index}`} value={range.chapter_id}
                                        optionList={inRange} style={{ minWidth: 180 }} disabled={pending}
                                        onChange={value => updateSkip(index, { chapter_id: String(value) })} />
                                    <InputNumber size="small" aria-label={`第 ${index + 1} 个跳过范围起始段`} value={range.start || ''}
                                        min={range.chapter_id === chapterId ? start : 1} precision={0} style={{ width: 86 }} disabled={pending}
                                        onChange={value => updateSkip(index, { start: Number(value) })} />
                                    <span className="text-[13px]">至</span>
                                    <InputNumber size="small" aria-label={`第 ${index + 1} 个跳过范围结束段`} value={range.end || ''}
                                        min={range.start || 1} precision={0} style={{ width: 86 }} disabled={pending}
                                        onChange={value => updateSkip(index, { end: Number(value) })} />
                                    <Button size="small" theme="borderless" aria-label={`移除第 ${index + 1} 个跳过范围`} disabled={pending}
                                        onClick={() => setManualSkips(ranges => ranges.filter((_, offset) => offset !== index))}>移除</Button>
                                </div>
                            ))}
                            {!validSkips && <p role="alert" className="m-0 text-[13px] text-[var(--status-danger)]">跳过范围须在选定章节与段落内。</p>}
                        </div>
                    )}
                    <Field label="原文中第一个未画的动作（可选）" labelId="continuation-first-action">
                        <TextArea aria-labelledby="continuation-first-action" rows={2} maxCount={1200} value={firstAction} disabled={pending}
                            onChange={setActionOverride} placeholder="同一段只画了一部分时，说明从哪个动作开始" />
                    </Field>
                    <div className="space-y-2">
                        <Checkbox checked={followMangaStyle} disabled={pending} onChange={event => setFollowMangaStyle(Boolean(event.target.checked))}>
                            沿用漫画原稿的线条与配色
                        </Checkbox>
                        <Checkbox checked={manualLength} disabled={pending} onChange={event => setManualLength(Boolean(event.target.checked))}>手动设置分话篇幅</Checkbox>
                        {manualLength && (
                            <div className="flex flex-wrap gap-3">
                                <Field label="目标话数" labelId="continuation-episode-count">
                                    <InputNumber aria-labelledby="continuation-episode-count" value={episodeCount || ''} min={1} max={100}
                                        precision={0} disabled={pending} onChange={value => setEpisodeCount(Number(value))} />
                                </Field>
                                <Field label="每话页数" labelId="continuation-page-count">
                                    <InputNumber aria-labelledby="continuation-page-count" value={pageCount || ''} min={1} max={50}
                                        precision={0} disabled={pending} onChange={value => setPageCount(Number(value))} />
                                </Field>
                            </div>
                        )}
                    </div>
                    {missingAnalysis && (
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">
                            完成所选原著章节的理解后即可创建方案。<Link className="mf-link" target="_blank" rel="noreferrer"
                                to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(missingAnalysis.value)}`}>去理解「{missingAnalysis.label}」</Link>
                        </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">确认范围后生成分话方案，成稿保存在独立分支。</p>
                        <Button theme="solid" disabled={!canCreate || pending} loading={pending} onClick={submit}>创建续画方案</Button>
                    </div>
                </div>
            )}
        </div>
    )
}

export default function NovelContinuationDialog({ projectId, episodeId, visible, onClose }: Props) {
    const navigate = useNavigate()
    const client = useQueryClient()
    const [selected, setSelected] = useState<string>()
    const [importTarget, setImportTarget] = useState<string>()
    const options = useQuery({
        queryKey: ['novel-continuation', episodeId],
        queryFn: () => novelService.continuation(episodeId),
        enabled: visible,
    })
    const sourceList = options.data?.series || []
    const current = selected || options.data?.source_series_id || (sourceList.length === 1 ? sourceList[0].id : undefined)
    const plan = useMutation({
        mutationFn: (selection: NovelContinuationSelection) => novelService.planContinuation(episodeId, selection),
        onSuccess: (result) => {
            client.setQueryData<NovelPlan[]>(['novel-plans', projectId], (items = []) => [
                result, ...items.filter(item => item.id !== result.id),
            ])
            void client.invalidateQueries({ queryKey: ['novel-plans', projectId] })
            void client.invalidateQueries({ queryKey: ['branches', projectId] })
            onClose()
            navigate(`/projects/${projectId}/continuations?plan=${encodeURIComponent(result.id)}`)
        },
    })

    return (
        <>
            <Modal title="按原著续画" visible={visible} footer={null} width={680}
                onCancel={() => { if (!plan.isPending && !importTarget) onClose() }}>
                <div className="max-h-[70vh] space-y-4 overflow-y-auto">
                    {options.isLoading && <Spin />}
                    {options.isError && <Banner type="danger" closeIcon={null} description="无法读取可用的原著。" />}
                    {options.data && (
                        <>
                            <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                                <Field label="原著小说" labelId="continuation-source">
                                    <Select aria-labelledby="continuation-source" value={current} disabled={plan.isPending || Boolean(importTarget)}
                                        placeholder="选择已导入的小说" onChange={value => setSelected(value ? String(value) : undefined)}
                                        optionList={sourceList.map(item => ({ value: item.id, label: item.title }))} />
                                </Field>
                                <Button theme="light" disabled={plan.isPending || Boolean(importTarget)} onClick={() => setImportTarget(projectId)}>导入原著</Button>
                            </div>
                            {!current && <p className="m-0 text-[14px] text-[var(--text-secondary)]">
                                {sourceList.length ? '选定原著后，自动定位当前漫画的接续位置。' : '先导入小说正文，再定位漫画接续位置。'}
                            </p>}
                            {current && current !== projectId && (
                                <Button size="small" theme="light" disabled={plan.isPending || Boolean(importTarget)} onClick={() => setImportTarget(current)}>给所选原著补卷</Button>
                            )}
                            {visible && current && <ContinuationRange key={current} episodeId={episodeId} sourceId={current}
                                established={current === options.data.source_series_id ? options.data.previous_end : null}
                                onPlan={selection => plan.mutate(selection)} pending={plan.isPending} />}
                        </>
                    )}
                </div>
            </Modal>
            {importTarget && <UploadNovelVolume projectId={importTarget} visible createSeries={!sourceList.some(item => item.id === importTarget)} onClose={() => setImportTarget(undefined)}
                onUploaded={() => {
                    setSelected(importTarget)
                    void options.refetch()
                    void client.invalidateQueries({ queryKey: ['novel-continuation-match', episodeId, importTarget] })
                }} />}
        </>
    )
}
