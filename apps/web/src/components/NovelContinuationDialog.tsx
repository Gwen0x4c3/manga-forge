import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Checkbox, InputNumber, Modal, Select, Spin, TextArea } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import { storageFileUrl } from '@/services/project'
import type { NovelContinuationSelection, NovelPlan, NovelSourceRange } from '@/services/novel'
import { Field } from '@/pages/NovelStudio/fields'
import UploadNovelVolume from './UploadNovelVolume'
import { Trans, useTranslation } from 'react-i18next'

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
    onPlan: (selection: NovelContinuationSelection, automatic: boolean) => void
    pending: boolean
}) {
    const { t } = useTranslation('novelPlanning')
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
        .map(chapter => ({ value: chapter.id, label: t('range.chapterOption', { number: volume.number, title: chapter.title }), status: chapter.analysis_status }))) || []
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
    const canCreate = Boolean(paragraph && endChapterId && validSkips && validLength)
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
    const submit = (automatic: boolean) => {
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
        }, automatic)
    }

    if (series.isLoading) return <Spin />
    if (series.isError) return <Banner type="danger" closeIcon={null} description={t('range.loadError')} />
    if (!chapterOptions.length) return <p role="status" className="m-0 text-[14px]">{t('range.empty')}</p>

    return (
        <div className="space-y-4">
            {previousChapter && established && (
                <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('range.established', { label: previousChapter.label, end: established.end })}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
                {match.isFetching && !manual && <span role="status" className="text-[13px]"><Spin size="small" /> {t('range.matching')}</span>}
                {match.isError && !manual && <span className="text-[13px] text-[var(--status-danger)]">{t('range.matchError')}</span>}
                {!manual && (match.isSuccess || match.isError) && <Button size="small" theme="light"
                    disabled={pending || match.isFetching} onClick={() => {
                        selectCandidate()
                        void match.refetch()
                    }}>{t('range.relocate')}</Button>}
                {manual ? <Button size="small" theme="light" disabled={pending} onClick={() => selectCandidate()}>{t('range.useAi')}</Button>
                    : <Button size="small" theme="light" disabled={pending} onClick={() => setManual(true)}>{t('range.manual')}</Button>}
            </div>
            {!manual && matchResult && (
                <section aria-label={t('range.resultLabel')} className="space-y-2">
                    <p className="m-0 text-[14px]" role="status">
                        {t(matchResult.status === 'recommended' ? 'range.recommended' : matchResult.status === 'ambiguous' ? 'range.ambiguous' : 'range.none')}
                        {matchResult.note && ` ${matchResult.note}`}
                    </p>
                    {candidates.map((item, index) => (
                        <button key={index} type="button" aria-pressed={candidate === item} disabled={pending} onClick={() => selectCandidate(index)}
                            className={`mf-well block w-full cursor-pointer border p-3 text-left text-[13px] leading-5 ${candidate === item ? '!border-[var(--accent)]' : 'border-[var(--border)]'}`}>
                            <strong className="block">{t('range.candidateHeading', { chapter: chapterOptions.find(option => option.value === item.chapter_id)?.label || t('range.chapterFallback'), start: item.start })}</strong>
                            {item.reason && <span className="block">{item.reason}</span>}
                            {item.base_page_number && <span className="block">{t('range.basePage', { number: item.base_page_number })}</span>}
                            {item.evidence && <span className="block text-[var(--text-secondary)]">{t('range.evidence', { evidence: item.evidence })}</span>}
                            {item.next_action && <span className="block">{t('range.nextAction', { action: item.next_action })}</span>}
                        </button>
                    ))}
                </section>
            )}
            {showRange && (
                <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
                        <Field label={t('range.startChapter')} labelId="continuation-start-chapter">
                            <Select aria-labelledby="continuation-start-chapter" value={chapterId || undefined} optionList={chapterOptions}
                                disabled={pending} onChange={value => {
                                    setChapterOverride(String(value))
                                    setStartOverride(1)
                                    setEndOverride(undefined)
                                    setActionOverride(undefined)
                                    setManualSkips([])
                                }} />
                        </Field>
                        <Field label={t('range.startParagraph')} labelId="continuation-start-paragraph">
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
                                    <img className="mb-1 block h-28 max-w-24 object-contain" alt={t('range.evidenceAlt')}
                                        src={storageFileUrl(candidate.evidence_page.image_path)} />
                                    {t('range.mangaPage', { number: candidate.evidence_page.number })}
                                </a>
                            )}
                            <div className="min-w-0 space-y-1">
                                <Link target="_blank" rel="noreferrer" className="mf-link"
                                    to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(chapterId)}&paragraph=${start}`}>{t('range.verifyParagraph', { number: start })}</Link>
                                <p className="m-0 line-clamp-3 whitespace-pre-wrap text-[var(--text-secondary)]">{paragraph.text}</p>
                            </div>
                        </div>
                    )}
                    {chapter.isError && <Banner type="danger" closeIcon={null} description={t('range.paragraphError')} />}
                    <Field label={t('range.endChapter')} labelId="continuation-end-chapter">
                        <Select aria-labelledby="continuation-end-chapter" value={endChapterId || undefined} optionList={endOptions}
                            disabled={pending || !chapterId} onChange={value => setEndOverride(String(value))} />
                    </Field>
                    {skipRanges.length > 0 && (
                        <div className="space-y-1">
                            <Checkbox checked={skipCovered} disabled={pending} onChange={event => setSkipCovered(Boolean(event.target.checked))}>
                                {t('range.skipCovered')}
                            </Checkbox>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 text-[13px]">
                                {skipRanges.map(range => (
                                    <Link key={`${range.chapter_id}-${range.start}-${range.end}`} target="_blank" rel="noreferrer" className="mf-link"
                                        to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`}>
                                        {t('range.paragraphRange', { chapter: chapterOptions.find(option => option.value === range.chapter_id)?.label, start: range.start, end: range.end })}
                                    </Link>
                                ))}
                            </div>
                        </div>
                    )}
                    {chapterId && (
                        <div className="space-y-2">
                            <Button size="small" theme="light" disabled={pending || !paragraph || manualSkips.length + (skipCovered ? skipRanges.length : 0) >= 100} onClick={() => setManualSkips(ranges => [
                                ...ranges, { chapter_id: chapterId, start, end: start },
                            ])}>{t('range.addSkip')}</Button>
                            {manualSkips.map((range, index) => (
                                <div key={index} className="flex flex-wrap items-center gap-2">
                                    <span id={`continuation-skip-chapter-${index}`} className="sr-only">{t('range.skipChapterAria', { number: index + 1 })}</span>
                                    <Select size="small" aria-labelledby={`continuation-skip-chapter-${index}`} value={range.chapter_id}
                                        optionList={inRange} style={{ minWidth: 180 }} disabled={pending}
                                        onChange={value => updateSkip(index, { chapter_id: String(value) })} />
                                    <InputNumber size="small" aria-label={t('range.skipStartAria', { number: index + 1 })} value={range.start || ''}
                                        min={range.chapter_id === chapterId ? start : 1} precision={0} style={{ width: 86 }} disabled={pending}
                                        onChange={value => updateSkip(index, { start: Number(value) })} />
                                    <span className="text-[13px]">{t('range.to')}</span>
                                    <InputNumber size="small" aria-label={t('range.skipEndAria', { number: index + 1 })} value={range.end || ''}
                                        min={range.start || 1} precision={0} style={{ width: 86 }} disabled={pending}
                                        onChange={value => updateSkip(index, { end: Number(value) })} />
                                    <Button size="small" theme="borderless" aria-label={t('range.removeSkipAria', { number: index + 1 })} disabled={pending}
                                        onClick={() => setManualSkips(ranges => ranges.filter((_, offset) => offset !== index))}>{t('range.remove')}</Button>
                                </div>
                            ))}
                            {!validSkips && <p role="alert" className="m-0 text-[13px] text-[var(--status-danger)]">{t('range.invalidSkips')}</p>}
                        </div>
                    )}
                    <Field label={t('range.firstAction')} labelId="continuation-first-action">
                        <TextArea aria-labelledby="continuation-first-action" rows={2} maxCount={1200} value={firstAction} disabled={pending}
                            onChange={setActionOverride} placeholder={t('range.firstActionPlaceholder')} />
                    </Field>
                    <div className="space-y-2">
                        <Checkbox checked={followMangaStyle} disabled={pending} onChange={event => setFollowMangaStyle(Boolean(event.target.checked))}>
                            {t('range.followStyle')}
                        </Checkbox>
                        <Checkbox checked={manualLength} disabled={pending} onChange={event => setManualLength(Boolean(event.target.checked))}>{t('range.manualLength')}</Checkbox>
                        {manualLength && (
                            <div className="flex flex-wrap gap-3">
                                <Field label={t('range.episodeCount')} labelId="continuation-episode-count">
                                    <InputNumber aria-labelledby="continuation-episode-count" value={episodeCount || ''} min={1} max={100}
                                        precision={0} disabled={pending} onChange={value => setEpisodeCount(Number(value))} />
                                </Field>
                                <Field label={t('range.pageCount')} labelId="continuation-page-count">
                                    <InputNumber aria-labelledby="continuation-page-count" value={pageCount || ''} min={1} max={50}
                                        precision={0} disabled={pending} onChange={value => setPageCount(Number(value))} />
                                </Field>
                            </div>
                        )}
                    </div>
                    {missingAnalysis && (
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">
                            {t('range.missingAnalysis')}<Trans ns="novelPlanning" i18nKey="range.understand" values={{ chapter: missingAnalysis.label }}
                                components={{ link: <Link className="mf-link" target="_blank" rel="noreferrer"
                                    to={`/projects/${sourceId}/novel?tab=source&chapter=${encodeURIComponent(missingAnalysis.value)}`} /> }} />
                        </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('range.confirmHint')}</p>
                        <div className="flex flex-wrap gap-2">
                            <Button theme="solid" disabled={!canCreate || pending} loading={pending} onClick={() => submit(true)}>{t('auto.continue')}</Button>
                            <Button theme="light" disabled={!canCreate || Boolean(missingAnalysis) || pending} onClick={() => submit(false)}>{t('range.create')}</Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

export default function NovelContinuationDialog({ projectId, episodeId, visible, onClose }: Props) {
    const { t } = useTranslation('novelPlanning')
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
    const produce = useMutation({
        mutationFn: (selection: NovelContinuationSelection) => novelService.produceContinuation(episodeId, selection),
        onSuccess: (run) => {
            void client.invalidateQueries({ queryKey: ['novel-plans', projectId] })
            void client.invalidateQueries({ queryKey: ['branches', projectId] })
            void client.invalidateQueries({ queryKey: ['episodes', projectId] })
            onClose()
            navigate(`/projects/${projectId}/episodes/${run.episode_id}/generate`)
        },
    })
    const pending = plan.isPending || produce.isPending

    return (
        <>
            <Modal title={t('dialog.title')} visible={visible} footer={null} width={680}
                onCancel={() => { if (!pending && !importTarget) onClose() }}>
                <div className="max-h-[70vh] space-y-4 overflow-y-auto">
                    {options.isLoading && <Spin />}
                    {options.isError && <Banner type="danger" closeIcon={null} description={t('dialog.loadError')} />}
                    {options.data && (
                        <>
                            <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                                <Field label={t('dialog.source')} labelId="continuation-source">
                                    <Select aria-labelledby="continuation-source" value={current} disabled={pending || Boolean(importTarget)}
                                        placeholder={t('dialog.sourcePlaceholder')} onChange={value => setSelected(value ? String(value) : undefined)}
                                        optionList={sourceList.map(item => ({ value: item.id, label: item.title }))} />
                                </Field>
                                <Button theme="light" disabled={pending || Boolean(importTarget)} onClick={() => setImportTarget(projectId)}>{t('dialog.import')}</Button>
                            </div>
                            {!current && <p className="m-0 text-[14px] text-[var(--text-secondary)]">
                                {t(sourceList.length ? 'dialog.selectHint' : 'dialog.importHint')}
                            </p>}
                            {current && current !== projectId && (
                                <Button size="small" theme="light" disabled={pending || Boolean(importTarget)} onClick={() => setImportTarget(current)}>{t('dialog.addVolumes')}</Button>
                            )}
                            {visible && current && <ContinuationRange key={current} episodeId={episodeId} sourceId={current}
                                established={current === options.data.source_series_id ? options.data.previous_end : null}
                                onPlan={(selection, automatic) => automatic ? produce.mutate(selection) : plan.mutate(selection)} pending={pending} />}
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
