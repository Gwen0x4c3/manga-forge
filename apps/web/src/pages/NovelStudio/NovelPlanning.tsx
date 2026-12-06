import { useState } from 'react'
import { Link, useSearchParams, useParams, useNavigate } from 'react-router-dom'
import { queryOptions, useIsMutating, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { Banner, Button, Checkbox, Input, InputNumber, Select, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { NovelPlan, NovelPlanEpisode, NovelSeries, NovelSourceRange } from '@/services/novel'
import { generationService, storageFileUrl } from '@/services/project'
import type { GenerationRun } from '@/services/project'
import { novelLanguageLabel } from '@/utils/novelLanguage'
import { Chevron, Field, summaryClass, TextSkeleton } from './fields'
import { colorLabelKeys, presetLabelKeys } from './visualLabels'
import StoryboardReview from './StoryboardReview'
import AssetReadiness from './AssetReadiness'
import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

const assetTypeKeys = {
    character: 'assetType.character', location: 'assetType.location', item: 'assetType.item', outfit: 'assetType.outfit', style: 'assetType.style',
} as const

const runLabelKeys = { queued: 'run.queued', running: 'run.running', failed: 'run.failed' } as const

export function ProduceNextEpisode({ projectId, series }: { projectId: string; series: NovelSeries }) {
    const { t } = useTranslation('novelPlanning')
    const navigate = useNavigate()
    const client = useQueryClient()
    const chapterCount = series.volumes.reduce((total, v) => total + v.chapters.length, 0)
    const next = useQuery({ queryKey: ['next-production', projectId, chapterCount],
        queryFn: () => novelService.nextProduction(projectId), enabled: chapterCount > 0 })
    const produce = useMutation({
        mutationFn: async (target: NonNullable<typeof next.data>) => {
            if ('source' in target) return (await novelService.produceFirst(projectId, target.source)).episode_id
            if (target.active && target.episode_id) return target.episode_id
            return (await novelService.generate(projectId, target.plan_id, target.index, true, undefined, true)).episode_id
        },
        onSuccess: (id) => {
            void client.invalidateQueries({ queryKey: ['novel-plans', projectId] })
            void client.invalidateQueries({ queryKey: ['episodes', projectId] })
            navigate(`/projects/${projectId}/episodes/${id}/generate`)
        },
    })
    const target = next.data
    if (!target) return null
    return <Button size="small" theme="solid" title={target.title} loading={produce.isPending}
        onClick={() => produce.mutate(target)}>{t('active' in target && target.active ? 'auto.progress' : 'auto.next')}</Button>
}

function ReadingReadiness({ series }: { series: NovelSeries }) {
    const { t } = useTranslation('novelPlanning')
    const [params] = useSearchParams()
    const textVolumes = series.volumes
        .map((volume) => volume.chapters.filter((chapter) => chapter.analysis_status !== 'not_applicable'))
        .filter((chapters) => chapters.length > 0)
    const chapters = textVolumes.flat()
    const understood = chapters.filter((chapter) => chapter.analysis_status === 'completed').length
    const understoodVolumes = textVolumes.filter((items) => items.every((chapter) => chapter.analysis_status === 'completed')).length
    const missing = chapters.find((chapter) => chapter.analysis_status !== 'completed')
    const importParams = new URLSearchParams(params)
    importParams.set('tab', 'source')
    importParams.set('import', 'volume')
    const chapterParams = new URLSearchParams(importParams)
    chapterParams.delete('import')
    chapterParams.delete('paragraph')
    chapterParams.delete('end')
    if (missing) chapterParams.set('chapter', missing.id)

    return (
        <section className="border-b border-[var(--border)] pb-4" aria-labelledby="novel-reading-readiness">
            <h2 id="novel-reading-readiness" className="m-0 text-[13px] font-semibold">{t('readiness.title')}</h2>
            <p className="m-0 mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[14px]">
                <span className="mf-label">{t('readiness.imported')}</span>
                <Trans ns="novelPlanning" i18nKey="readiness.chapters" components={{ num: <span className="mf-num font-medium" /> }} values={{ understood, total: chapters.length }} />
                <Trans ns="novelPlanning" i18nKey="readiness.volumes" components={{ num: <span className="mf-num font-medium" /> }} values={{ understood: understoodVolumes, total: textVolumes.length }} />
            </p>
            <p className="m-0 mt-1.5 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{t('readiness.hint')}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <Link to={{ search: importParams.toString() }} className="mf-link">{t('readiness.importMissing')}</Link>
                {missing && <Link to={{ search: chapterParams.toString() }} className="mf-link">{t('readiness.continueChapter')}</Link>}
            </div>
        </section>
    )
}

function splitEpisode(episode: NovelPlanEpisode, t: TFunction<'novelPlanning'>): NovelPlanEpisode[] {
    const total = episode.sources.reduce((count, range) => count + range.end - range.start + 1, 0)
    if (total <= 1) return [episode]

    let remaining = Math.floor(total / 2)
    const first: NovelSourceRange[] = []
    const second: NovelSourceRange[] = []
    for (const range of episode.sources) {
        const take = Math.min(remaining, range.end - range.start + 1)
        if (take > 0) first.push({ ...range, end: range.start + take - 1 })
        if (range.start + take <= range.end) second.push({ ...range, start: range.start + take })
        remaining -= take
    }

    return [
        { ...episode, page_count: undefined, title: t('split.first', { title: episode.title.slice(0, 252) }), sources: first },
        { ...episode, page_count: undefined, title: t('split.second', { title: episode.title.slice(0, 252) }), synopsis: '', sources: second },
    ]
}

function mergeEpisodes(first: NovelPlanEpisode, second: NovelPlanEpisode): NovelPlanEpisode {
    const sources = [...first.sources]
    for (const range of second.sources) {
        const last = sources.at(-1)
        if (last?.chapter_id === range.chapter_id && last.end + 1 === range.start) {
            sources[sources.length - 1] = { ...last, end: range.end }
        } else {
            sources.push(range)
        }
    }
    return { ...first, page_count: undefined, synopsis: [first.synopsis, second.synopsis].filter(Boolean).join('\n').slice(0, 4000), sources }
}

function planTotal(plan: NovelPlan) {
    return plan.episodes.reduce((sum, ep) => sum + (ep.page_count ?? plan.pages_per_episode), 0)
}

function CreatePlan({ projectId, series, open, primary, onCreated }: {
    projectId: string
    series: NovelSeries
    open: boolean
    primary: boolean
    onCreated: (plan: NovelPlan) => void
}) {
    const { t } = useTranslation('novelPlanning')
    const navigate = useNavigate()
    const client = useQueryClient()
    const [selected, setSelected] = useState<string[]>(() => primary
        ? series.volumes.map(v => v.chapters.filter(ch => ch.analysis_status !== 'not_applicable'))
            .find(chapters => chapters.length)?.slice(0, 250).map(ch => ch.id) ?? [] : [])
    const [manual, setManual] = useState(false)
    const [count, setCount] = useState(1)
    const [pageCount, setPageCount] = useState(32)
    const choices = series.volumes.flatMap((volume) => volume.chapters.filter(
        (chapter) => chapter.analysis_status !== 'not_applicable',
    ).map((chapter) => ({
        value: chapter.id,
        label: t('create.chapterOption', { number: volume.number, title: chapter.title }),
    })))
    const selection = {
        chapter_ids: choices.filter(option => selected.includes(option.value)).map(option => option.value),
        ...(manual ? { episode_count: count, pages_per_episode: pageCount } : {}),
    }
    const understood = new Set(series.volumes.flatMap(v => v.chapters.filter(ch => ch.analysis_status === 'completed').map(ch => ch.id)))
    const create = useMutation({
        mutationFn: () => novelService.plan(projectId, selection),
        onSuccess: onCreated,
    })
    const produce = useMutation({
        mutationFn: () => novelService.produceFirst(projectId, selection),
        onSuccess: (run) => {
            void client.invalidateQueries({ queryKey: ['novel-plans', projectId] })
            void client.invalidateQueries({ queryKey: ['episodes', projectId] })
            navigate(`/projects/${projectId}/episodes/${run.episode_id}/generate`)
        },
    })
    const blocked = !selected.length || (manual && (!count || !pageCount)) || create.isPending || produce.isPending

    return (
        <details open={open} className="group mf-well p-3">
            <summary className={`${summaryClass} text-[13px] font-semibold`}>
                <Chevron />
                <span>{t('create.title')}</span>
            </summary>
            <div className="mt-3 space-y-4">
                <Field label={t('create.sourceField')} labelId="novel-source-selection">
                    <Select aria-labelledby="novel-source-selection" multiple filter max={250} style={{ width: '100%' }} optionList={choices} value={selected}
                        onChange={(value) => setSelected(value as string[])} placeholder={t('create.sourcePlaceholder')} />
                </Field>
                <div className="flex flex-wrap gap-2">
                    {series.volumes.map(volume => {
                        const ids = volume.chapters.filter(ch => ch.analysis_status !== 'not_applicable').map(ch => ch.id)
                        return <Button key={volume.number} size="small" theme="light" disabled={!ids.length || ids.length > 250}
                            onClick={() => setSelected(ids)}>{t('create.selectVolume', { number: volume.number })}</Button>
                    })}
                </div>
                <Checkbox checked={manual} onChange={event => setManual(Boolean(event.target.checked))}>{t('create.manual')}</Checkbox>
                {manual ? (
                    <div className="flex flex-wrap gap-3">
                        <Field label={t('create.episodeCount')}>
                            <InputNumber value={count} min={1} max={100} precision={0} onChange={value => setCount(Number(value))} />
                        </Field>
                        <Field label={t('create.pageCount')}>
                            <InputNumber value={pageCount} min={1} max={50} precision={0} onChange={value => setPageCount(Number(value))} />
                        </Field>
                    </div>
                ) : <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{t('create.autoHint')}</p>}
                <div className="flex flex-wrap items-center gap-2">
                    <Button theme="solid" disabled={blocked} loading={produce.isPending} onClick={() => produce.mutate()}>{t('auto.first')}</Button>
                    <Button theme="light" disabled={blocked || selected.some(id => !understood.has(id))} loading={create.isPending}
                        onClick={() => create.mutate()}>{manual ? t('create.manualButton') : t('create.autoButton')}</Button>
                </div>
                <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('auto.hint')}</p>
            </div>
        </details>
    )
}

function novelRunOptions(episodeId: string | null) {
    return queryOptions({
        queryKey: ['novel-run', episodeId],
        queryFn: async () => {
            const runs = await generationService.listEpisodeRuns(episodeId!)
            return runs.items.filter((item) => item.stage === 'novel_adapt')
        },
        enabled: Boolean(episodeId),
        refetchInterval: (query) => {
            const status = query.state.data?.[0]?.status
            return !status || status === 'queued' || status === 'running' ? 3000 : false
        },
    })
}

/** The run status, page count and actions of one planned episode; sits in the last cell of the episode row */
function GenerateEpisode({ projectId, sourceSeriesId, allowSample, planId, episode, index, run, disabled, onQueued, openEditor }: {
    projectId: string
    sourceSeriesId?: string
    allowSample: boolean
    planId: string
    episode: NovelPlanEpisode
    index: number
    run: UseQueryResult<GenerationRun[]>
    disabled: boolean
    onQueued: (episodeId: string) => void
    openEditor: (episodeId: string) => void
}) {
    const { t } = useTranslation('novelPlanning')
    const [params] = useSearchParams()
    const queryClient = useQueryClient()
    const [checkingAssets, setCheckingAssets] = useState(false)
    const generate = useMutation({
        mutationKey: ['novel-generate', planId],
        mutationFn: (request: { automatic?: boolean; memoryId?: string }) => novelService.generate(
            projectId, planId, index, Boolean(request.automatic || request.memoryId), request.memoryId, request.automatic),
        onSuccess: (result, request) => {
            onQueued(result.episode_id)
            queryClient.invalidateQueries({ queryKey: ['novel-run', result.episode_id] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            if (request.automatic) {
                openEditor(result.episode_id)
            } else if (!request.memoryId) {
                setCheckingAssets(false)
                Toast.success(t('episode.toastSubmitted'))
            }
        },
        onError: () => { queryClient.invalidateQueries({ queryKey: ['novel-plans', projectId] }) },
    })
    const latest = run.data?.[0]
    const active = run.isLoading && Boolean(episode.episode_id) || latest?.status === 'queued' || latest?.status === 'running'
    const hasStoryboard = run.data?.some((item) => item.status === 'succeeded' || item.params?.storyboard_memory_id ||
        item.params?.phase === 'render' || item.params?.phase === 'layout')
    const canGenerate = !episode.episode_id || latest?.status === 'failed' && !hasStoryboard
    const canCompose = latest?.status === 'succeeded' && latest.params?.render === false
        || latest?.status === 'failed' && Boolean(hasStoryboard)
    const pageCount = latest?.params?.page_count
    const pagesCompleted = latest?.params?.pages_completed
    const runKey = latest && latest.status in runLabelKeys ? runLabelKeys[latest.status as keyof typeof runLabelKeys] : undefined
    const statusLabel = latest?.status === 'succeeded'
        ? latest.params?.render ? t('episode.renderDone') : t('episode.storyboardDone')
        : runKey ? t(runKey) : latest?.status ?? ''
    const statusClass = latest?.status === 'failed' ? 'text-[var(--status-danger)]'
        : latest?.status === 'succeeded' ? 'text-[var(--status-ok)]' : 'text-[var(--text-secondary)]'
    const checks = latest?.params?.proof_results as Record<string, { status: string }> | undefined
    const flagged = Object.entries(checks ?? {}).filter(([, p]) => p.status === 'flagged' || p.status === 'unverified')

    return (
        <div className="contents">
            <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 md:col-start-4 md:row-start-1">
                {latest && <span className={`text-[13px] font-medium ${statusClass}`}>{statusLabel}</span>}
                {flagged.length > 0 && episode.episode_id && <Link className="mf-link"
                    to={`/projects/${projectId}/episodes/${episode.episode_id}/generate?step=3`}>
                    {t('auto.flagged', { pages: flagged.map(([n]) => n).join(', ') })}</Link>}
                {!active && !(latest?.status === 'succeeded' && latest.params?.render) && (
                    <Button size="small" theme="solid" disabled={disabled || generate.isPending || run.isError}
                        onClick={() => generate.mutate({ automatic: true })}>
                        {t(latest?.status === 'failed' ? 'auto.resume' : 'auto.episode')}
                    </Button>
                )}
                {episode.episode_id && latest?.status === 'succeeded' && latest.params?.render === true &&
                    <Link className="mf-link" to={`/projects/${projectId}/episodes/${episode.episode_id}`}>{t('auto.read')}</Link>}
                {typeof pageCount === 'number' && (
                    <span className="text-[13px] text-[var(--text-secondary)]">
                        {active && typeof pagesCompleted === 'number'
                            ? <Trans ns="novelPlanning" i18nKey="episode.pagesProgress" components={{ num: <span className="mf-num" /> }} values={{ done: pagesCompleted, total: pageCount }} />
                            : <Trans ns="novelPlanning" i18nKey="episode.pagesTotal" components={{ num: <span className="mf-num" /> }} values={{ count: pageCount }} />}
                    </span>
                )}
                {canGenerate && (checkingAssets ? (
                    <>
                        <Button size="small" theme="light" disabled={disabled || active} loading={generate.isPending}
                            onClick={() => generate.mutate({})}>
                            {episode.episode_id ? t('episode.retry') : t('episode.continue')}
                        </Button>
                        <Button size="small" theme="light" disabled={generate.isPending} onClick={() => setCheckingAssets(false)}>{t('episode.collapseAssets')}</Button>
                    </>
                ) : (
                    <Button size="small" theme="light" disabled={disabled || active} onClick={() => setCheckingAssets(true)}>
                        {t('episode.checkAndGenerate')}
                    </Button>
                ))}
                {episode.episode_id && <Button size="small" theme="light" onClick={() => openEditor(episode.episode_id!)}>{t('episode.openEditor')}</Button>}
            </div>
            {(run.isError || latest?.error) && (
                <div className="col-span-full space-y-2">
                    {run.isError && <Banner type="danger" closeIcon={null} description={t('episode.loadError')} />}
                    {latest?.error && <Banner type="danger" closeIcon={null} description={latest.error} />}
                </div>
            )}
            {canGenerate && checkingAssets && (
                <div className="col-span-full">
                    <AssetReadiness projectId={projectId} sourceSeriesId={sourceSeriesId} scope={{ planId, index, title: episode.title }} />
                </div>
            )}
            {episode.episode_id && hasStoryboard && (
                <div className="col-span-full">
                    <StoryboardReview projectId={projectId} sourceSeriesId={sourceSeriesId} episodeId={episode.episode_id} title={episode.title} disabled={disabled || active}
                        canRender={canCompose} allowSample={allowSample} initiallyOpen={params.get('episode') === episode.episode_id}
                        onRender={(memoryId) => generate.mutateAsync({ memoryId })} />
                </div>
            )}
        </div>
    )
}

function GeneratePlan({ projectId, plan, runs, disabled, onQueued }: {
    projectId: string
    plan: NovelPlan
    runs: UseQueryResult<GenerationRun[]>[]
    disabled: boolean
    onQueued: (episodes: NovelPlanEpisode[]) => void
}) {
    const { t, i18n } = useTranslation('novelPlanning')
    const queryClient = useQueryClient()
    const batch = useMutation({
        mutationKey: ['novel-generate', plan.id],
        mutationFn: async () => {
            let accepted = 0
            const failures: number[] = []
            const episodes = [...plan.episodes]
            for (const [index, episode] of episodes.entries()) {
                const previous = runs[index]?.data?.[0]
                if (episode.episode_id && (
                    previous?.status !== 'failed' || previous.params?.render === true || runs[index].data?.some((item) => item.status === 'succeeded')
                )) {
                    accepted += 1
                    continue
                }
                try {
                    const result = await novelService.generate(projectId, plan.id, index, false)
                    episodes[index] = { ...episode, episode_id: result.episode_id }
                    accepted += 1
                    queryClient.invalidateQueries({ queryKey: ['novel-run', result.episode_id] })
                } catch {
                    failures.push(index + 1)
                }
            }
            return { episodes, accepted, failures }
        },
        onSuccess: ({ episodes }) => onQueued(episodes),
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['novel-plans', projectId] })
        },
    })

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
                <Button size="small" theme="light" disabled={disabled} loading={batch.isPending}
                    onClick={() => batch.mutate()}>{t('batch.button')}</Button>
                <span className="text-[13px] leading-5 text-[var(--text-secondary)]">{t('batch.hint')}</span>
            </div>
            {batch.data && (
                <p className="m-0 flex flex-wrap gap-x-3 text-[13px] leading-5" role="status">
                    <span className="text-[var(--text-secondary)]">
                        <Trans ns="novelPlanning" i18nKey="batch.progress" components={{ num: <span className="mf-num font-medium text-[var(--text-primary)]" /> }} values={{ accepted: batch.data.accepted, total: plan.episodes.length }} />
                    </span>
                    {batch.data.failures.length > 0 && (
                        <span className="text-[var(--status-danger)]">
                            <Trans ns="novelPlanning" i18nKey="batch.failures" components={{ num: <span className="mf-num" /> }} values={{ list: new Intl.ListFormat(i18n.language).format(batch.data.failures.map(String)) }} />
                        </span>
                    )}
                </p>
            )}
        </div>
    )
}

function EditPlan({ projectId, plan, series, openEditor, onSaved }: {
    projectId: string
    plan: NovelPlan
    series: NovelSeries
    openEditor: (episodeId: string) => void
    onSaved: (next: NovelPlan) => void
}) {
    const { t } = useTranslation(['novelPlanning', 'common'])
    const assetTypeLabel = (type: string) => {
        const key = assetTypeKeys[type as keyof typeof assetTypeKeys]
        return key ? t(key) : type
    }
    const queryClient = useQueryClient()
    const [edits, setDraft] = useState<NovelPlan | null>(null)
    const draft = edits || plan
    const linked = Boolean(plan.source_series_id || plan.continuation)
    const sourceSeriesId = series.id
    const hasUnstarted = !linked && draft.episodes.some((episode) => !episode.episode_id)
    const visual = useQuery({
        queryKey: ['novel-visual', projectId], queryFn: () => novelService.visual(projectId), enabled: hasUnstarted,
    }).data
    const runs = useQueries({ queries: plan.episodes.map((episode) => novelRunOptions(episode.episode_id)) })
    const generatedPageCounts = runs.map((item) => item.data?.find((run) => run.status === 'succeeded')?.params?.page_count)
    const knownPageCounts = generatedPageCounts.filter((count): count is number => typeof count === 'number')
    const generatedPages = knownPageCounts.reduce((total, count) => total + count, 0)
    const dirty = edits !== null
    const isSubmitting = useIsMutating({ mutationKey: ['novel-generate', plan.id] }) > 0
    const hasGenerated = draft.episodes.some((episode) => Boolean(episode.episode_id))
    const readonly = hasGenerated
    const canEditMappings = Boolean(plan.continuation) && !hasGenerated && draft.assets.some((asset) => asset.type === 'character')
    const characterOptions = useQuery({
        queryKey: ['continuation-manga-characters', projectId, plan.id],
        queryFn: () => novelService.mangaCharacters(projectId, plan.id),
        enabled: canEditMappings,
    })
    const chapters = series.volumes.flatMap((volume) => volume.chapters)
    const save = useMutation({
        mutationFn: () => novelService.savePlan(projectId, draft),
        onSuccess: (result) => {
            setDraft(null)
            onSaved(result)
            void queryClient.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId, 'plan', plan.id] })
            Toast.success(t('plan.toastSaved'))
        },
    })
    const updateEpisodes = (next: NovelPlanEpisode[]) => setDraft({ ...draft, episodes: next })
    const changeEpisode = (index: number, next: NovelPlanEpisode) =>
        updateEpisodes(draft.episodes.map((episode, offset) => offset === index ? next : episode))
    const updateRange = (episodeIndex: number, rangeIndex: number, next: NovelSourceRange) => {
        const episode = draft.episodes[episodeIndex]
        changeEpisode(episodeIndex, { ...episode, page_count: undefined, sources: episode.sources.map((range, offset) => rangeIndex === offset ? next : range) })
    }
    const queue = (index: number, episodeId: string) => {
        const next = {
            ...plan,
            episodes: plan.episodes.map((episode, offset) => offset === index ? { ...episode, episode_id: episodeId } : episode),
        }
        onSaved(next)
    }
    const valid = draft.episodes.every((episode) => episode.title.trim() && episode.sources.every((range) => range.start > 0 && range.end >= range.start))
    const pagesText = (episode: NovelPlanEpisode) => episode.page_count ? t('plan.pagesCount', { count: episode.page_count })
        : draft.planning_mode === 'auto' ? t('plan.pagesPending') : t('plan.pagesTarget', { count: draft.pages_per_episode })

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                    <h2 className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[16px] font-semibold">
                        <span>{linked ? t('plan.modeContinuation') : draft.planning_mode === 'auto' ? t('plan.modeAuto') : t('plan.modeManual')}</span>
                        <span><Trans ns="novelPlanning" i18nKey="plan.episodeCount" components={{ num: <span className="mf-num" /> }} values={{ count: draft.episodes.length }} /></span>
                        <span className="text-[var(--text-secondary)]">
                            {draft.planning_mode === 'auto' && draft.episodes.some(ep => !ep.page_count)
                                ? t('plan.pagesRecalc') : <Trans ns="novelPlanning" i18nKey="plan.pagesEstimate" components={{ num: <span className="mf-num" /> }} values={{ count: planTotal(draft) }} />}
                        </span>
                    </h2>
                    {knownPageCounts.length > 0 && (
                        <p className="m-0 flex flex-wrap gap-x-3 text-[14px]">
                            <span><Trans ns="novelPlanning" i18nKey="plan.storyboardDone" components={{ num: <span className="mf-num font-medium" /> }} values={{ done: knownPageCounts.length, total: draft.episodes.length }} /></span>
                            <span><Trans ns="novelPlanning" i18nKey="plan.pagesTotal" components={{ num: <span className="mf-num font-medium" /> }} values={{ count: generatedPages }} /></span>
                        </p>
                    )}
                    <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('plan.outputLanguage', { language: novelLanguageLabel(draft.visual_profile?.output_language) })}</p>
                    {linked && <p className="m-0 text-[13px] text-[var(--text-secondary)]">
                        {draft.visual_profile?.follow_manga_style ? t('plan.styleManga') : t('plan.styleNovel')}
                    </p>}
                    {hasUnstarted && visual?.style_preset && (
                        <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[var(--text-secondary)]">
                            <span>{t('plan.unstarted')}</span>
                            <span>{t('plan.preset', { preset: t(presetLabelKeys[visual.style_preset]) })}</span>
                            <span>{t(colorLabelKeys[visual.color_mode])}</span>
                            <span><Trans ns="novelPlanning" i18nKey="plan.styleRefs" components={{ num: <span className="mf-num" /> }} values={{ count: visual.style_reference_ids?.length ?? 0 }} /></span>
                        </p>
                    )}
                </div>
                {(!readonly || canEditMappings) && <div className="flex flex-wrap gap-2">
                    {dirty && <Button size="small" theme="light" onClick={() => setDraft(null)}>{t('plan.discard')}</Button>}
                    <Button size="small" theme={dirty ? 'solid' : 'light'} loading={save.isPending} disabled={!dirty || !valid || isSubmitting} onClick={() => save.mutate()}>{t('plan.save')}</Button>
                </div>}
            </div>
            <section aria-labelledby="novel-plan-episodes">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-2">
                    <h3 id="novel-plan-episodes" className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                        <span>{t('plan.allEpisodes')}</span>
                        <span className="mf-label mf-num">{draft.episodes.length}</span>
                    </h3>
                    {draft.episodes.length > 1 && (
                        <GeneratePlan projectId={projectId} plan={plan} runs={runs} disabled={dirty || isSubmitting || save.isPending}
                            onQueued={(episodes) => onSaved({ ...plan, episodes })} />
                    )}
                </div>
                {draft.episodes.map((episode, index) => (
                    <section key={index}
                        className="grid grid-cols-[56px_minmax(0,1fr)] items-start gap-x-4 gap-y-3 border-b border-[var(--border)] py-4 md:grid-cols-[56px_minmax(0,1fr)_minmax(0,2fr)_auto]">
                        <div className="space-y-0.5">
                            <h4 className="m-0 text-[13px] font-semibold leading-5"><Trans ns="novelPlanning" i18nKey="plan.episodeHeading" components={{ num: <span className="mf-num" /> }} values={{ number: index + 1 }} /></h4>
                            <span className="mf-label block mf-num">{pagesText(episode)}</span>
                        </div>
                        {readonly ? (
                            <>
                                <p className="m-0 truncate text-[14px] font-medium leading-5">{episode.title}</p>
                                <p className="col-start-2 m-0 line-clamp-2 text-[14px] leading-[1.6] text-[var(--text-secondary)] md:col-start-auto">{episode.synopsis}</p>
                                <div className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5">
                                    {episode.sources.map((range, rangeIndex) => (
                                        <span key={rangeIndex} className="flex flex-wrap items-center gap-2">
                                            <Link to={`/projects/${sourceSeriesId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`} className="mf-link text-[13px]">
                                                {chapters.find((chapter) => chapter.id === range.chapter_id)?.title || t('plan.sourceChapter')}
                                            </Link>
                                            <span className="text-[var(--text-secondary)]">
                                                {range.start === range.end
                                                    ? <Trans ns="novelPlanning" i18nKey="plan.paragraph" components={{ num: <span className="mf-num" /> }} values={{ number: range.start }} />
                                                    : <Trans ns="novelPlanning" i18nKey="plan.paragraphRange" components={{ num: <span className="mf-num" /> }} values={{ start: range.start, end: range.end }} />}
                                            </span>
                                        </span>
                                    ))}
                                </div>
                            </>
                        ) : (
                            <div className="mf-well space-y-3 p-3 md:col-span-2">
                                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                                    <Field label={t('plan.titleField')}><Input value={episode.title} maxLength={255} onChange={(title) => changeEpisode(index, { ...episode, title })} /></Field>
                                    <Field label={t('plan.synopsisField')}><TextArea rows={2} value={episode.synopsis} maxCount={4000} onChange={(synopsis) => changeEpisode(index, { ...episode, synopsis })} /></Field>
                                </div>
                                <div className="space-y-2">
                                    {episode.sources.map((range, rangeIndex) => (
                                        <div key={rangeIndex} className="flex flex-wrap items-center gap-2">
                                            <Link to={`/projects/${sourceSeriesId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`} className="mf-link text-[13px]">
                                                {chapters.find((chapter) => chapter.id === range.chapter_id)?.title || t('plan.sourceChapter')}
                                            </Link>
                                            <InputNumber aria-label={t('plan.startParagraph')} size="small" min={1} value={range.start} precision={0}
                                                onChange={(value) => updateRange(index, rangeIndex, { ...range, start: Number(value) })} style={{ width: 84 }} />
                                            <span className="text-[13px]">{t('plan.to')}</span>
                                            <InputNumber aria-label={t('plan.endParagraph')} size="small" min={1} value={range.end} precision={0}
                                                onChange={(value) => updateRange(index, rangeIndex, { ...range, end: Number(value) })} style={{ width: 84 }} />
                                            <span className="text-[13px] text-[var(--text-muted)]">{t('plan.paragraphUnit')}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button size="small" theme="light" disabled={draft.episodes.length >= 100 || !episode.sources.some((range) => range.end > range.start) && episode.sources.length < 2}
                                        onClick={() => updateEpisodes([...draft.episodes.slice(0, index), ...splitEpisode(episode, t), ...draft.episodes.slice(index + 1)])}>
                                        {t('plan.split')}
                                    </Button>
                                    <Button size="small" theme="light" disabled={index + 1 === draft.episodes.length}
                                        onClick={() => updateEpisodes([...draft.episodes.slice(0, index), mergeEpisodes(episode, draft.episodes[index + 1]), ...draft.episodes.slice(index + 2)])}>
                                        {t('plan.merge')}
                                    </Button>
                                </div>
                            </div>
                        )}
                        <GenerateEpisode projectId={projectId} sourceSeriesId={sourceSeriesId} allowSample={linked} planId={plan.id} episode={episode} index={index} run={runs[index]}
                            disabled={(linked && dirty) || isSubmitting || save.isPending} onQueued={(episodeId) => queue(index, episodeId)} openEditor={openEditor} />
                    </section>
                ))}
            </section>
            <section aria-labelledby="novel-plan-assets">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                    <h3 id="novel-plan-assets" className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                        <span>{t('plan.assetPreset')}</span>
                        <span className="mf-label mf-num">{draft.assets.length}</span>
                    </h3>
                    <Link to={`/projects/${projectId}?view=assets`} className="mf-link text-[13px]">{t('plan.openAssets')}</Link>
                </div>
                {draft.assets.length === 0 && (
                    <div className="mf-empty py-8"><p className="m-0 text-[13px]">{t('plan.noAssets')}</p></div>
                )}
                {canEditMappings && (
                    <p className="m-0 pt-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{t('plan.mappingHint')}</p>
                )}
                {characterOptions.isError && <Banner type="warning" closeIcon={null} description={t('plan.charactersError')} />}
                {!readonly && draft.assets.length > 0 && (
                    <p className="m-0 pt-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{t('plan.assetsHint')}</p>
                )}
                {draft.assets.length > 0 && (
                    <ul className={`m-0 list-none p-0 ${readonly ? '' : 'mt-3 mf-well p-3'}`}>
                        {draft.assets.map((asset, index) => {
                            const options = characterOptions.data || []
                            const selected = options.find(item => item.id === asset.manga_asset_id)
                            return <li key={asset.id}
                                className="grid grid-cols-[48px_minmax(0,1fr)] items-start gap-x-4 gap-y-2 border-t border-[var(--border)] py-3 first:border-t-0 first:pt-0 last:pb-0 md:grid-cols-[48px_10rem_minmax(0,1fr)_auto]">
                                <Tag size="small" className="justify-self-start">{assetTypeLabel(asset.type)}</Tag>
                                <strong className="text-[14px] font-medium leading-6">{asset.name}</strong>
                                {readonly ? (
                                    <>
                                        <p className="col-start-2 m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)] md:col-start-auto">{asset.description}</p>
                                        <span className="col-start-2 md:col-start-auto">{asset.locked && <Tag size="small" color="green">{t('plan.designLocked')}</Tag>}</span>
                                    </>
                                ) : (
                                    <>
                                        <Field label={t('plan.lookField')} className="col-start-2 md:col-start-auto">
                                            <TextArea value={asset.description} rows={3} maxCount={4000}
                                                onChange={(description) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, description } : item) })} />
                                        </Field>
                                        <Checkbox className="col-start-2 md:col-start-auto" checked={asset.locked}
                                            onChange={(event) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, locked: Boolean(event.target.checked) } : item) })}>
                                            {t('plan.lockDesign')}
                                        </Checkbox>
                                    </>
                                )}
                                {linked && asset.type === 'character' && (
                                    <div className="col-start-2 flex flex-wrap items-end gap-2 md:col-start-3 md:col-span-2">
                                        {canEditMappings ? (
                                            <Field label={t('plan.mangaMapping')} labelId={`manga-character-${asset.id}`} className="w-full max-w-xs">
                                                <Select aria-labelledby={`manga-character-${asset.id}`} filter loading={characterOptions.isFetching}
                                                    style={{ width: '100%' }} disabled={isSubmitting || save.isPending}
                                                    value={asset.manga_asset_id || ''}
                                                    optionList={[
                                                        { value: '', label: t('plan.noMangaMapping') },
                                                        ...options.map(item => ({
                                                            value: item.id,
                                                            label: t('plan.mangaCharacterOption', { name: item.name, label: item.episode_label }),
                                                            disabled: draft.assets.some(other =>
                                                                other.id !== asset.id && other.manga_asset_id === item.id),
                                                        })),
                                                        ...(!selected && asset.manga_asset_id
                                                            ? [{ value: asset.manga_asset_id, label: asset.manga_asset_name || t('plan.currentMangaCharacter') }] : []),
                                                    ]}
                                                    onChange={(value) => {
                                                        const mapping = typeof value === 'string' && value ? value : null
                                                        const name = options.find(item => item.id === mapping)?.name
                                                        setDraft({ ...draft, assets: draft.assets.map((item, offset) =>
                                                            offset === index ? { ...asset, manga_asset_id: mapping, manga_asset_name: name } : item) })
                                                    }} />
                                            </Field>
                                        ) : (
                                            <span className="text-[13px] text-[var(--text-secondary)]">
                                                {asset.manga_asset_id ? t(asset.manga_asset_name ? 'plan.mangaMapped' : 'plan.mangaMappedNameless', { name: asset.manga_asset_name }) : t('plan.mangaUnmapped')}
                                            </span>
                                        )}
                                        {selected && <img src={storageFileUrl(selected.image_path)} alt={t('plan.mangaRefAlt', { name: selected.name })}
                                            className="size-9 rounded border border-[var(--border)] object-contain" />}
                                    </div>
                                )}
                            </li>
                        })}
                    </ul>
                )}
            </section>
        </div>
    )
}

export default function NovelPlanning({ projectId, series, openEditor }: {
    projectId: string
    series: NovelSeries
    openEditor: (episodeId: string) => void
}) {
    const { t } = useTranslation('novelPlanning')
    const [params, setParams] = useSearchParams()
    const selected = params.get('plan')
    const setSelected = (id: string) => {
        const next = new URLSearchParams(params)
        next.set('plan', id)
        setParams(next, { replace: true })
    }
    const queryClient = useQueryClient()
    const queryKey = ['novel-plans', projectId]
    const plans = useQuery({ queryKey, queryFn: () => novelService.plans(projectId), staleTime: 30_000 })
    const items = plans.data?.filter(item => !item.source_series_id && !item.continuation) || []
    const plan = items.find((item) => item.id === selected) || items[0]
    const save = (next: NovelPlan) => queryClient.setQueryData<NovelPlan[]>(queryKey, (previous = []) =>
        previous.some((item) => item.id === next.id) ? previous.map((item) => item.id === next.id ? next : item) : [next, ...previous],
    )
    return (
        <div className="space-y-6">
            <ReadingReadiness series={series} />
            <CreatePlan
                key={plan ? 'existing' : 'new'}
                projectId={projectId}
                series={series}
                open={!plan}
                primary={!plan}
                onCreated={(next) => {
                    save(next)
                    setSelected(next.id)
                }}
            />
            {plans.isLoading && (
                <div className="space-y-4" aria-busy="true">
                    <div className="mf-skeleton h-5 w-1/3" />
                    <TextSkeleton lines={[100, 70]} />
                    <div className="mf-skeleton h-24" />
                    <div className="mf-skeleton h-24" />
                </div>
            )}
            {plans.isError && <Banner type="danger" closeIcon={null} description={t('page.loadError')} />}
            {items.length > 1 && (
                <Field label={t('page.viewPlan')} labelId="novel-plan-selection" className="max-w-[480px]">
                    <Select aria-labelledby="novel-plan-selection" value={plan?.id} onChange={(value) => setSelected(String(value))}
                        optionList={items.map((item, index) => ({
                            value: item.id,
                            label: t('page.planOption', { index: items.length - index, episodes: item.episodes.length, pages: planTotal(item) }),
                        }))} />
                </Field>
            )}
            {plan && <EditPlan key={plan.id} projectId={projectId} plan={plan} series={series} openEditor={openEditor} onSaved={save} />}
        </div>
    )
}

export function NovelContinuationPlans() {
    const { t } = useTranslation('novelPlanning')
    const { projectId } = useParams<{ projectId: string }>()
    const [params, setParams] = useSearchParams()
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const queryKey = ['novel-plans', projectId]
    const plans = useQuery({
        queryKey,
        queryFn: () => novelService.plans(projectId!),
        enabled: Boolean(projectId),
    })
    const items = plans.data?.filter(item => item.source_series_id || item.continuation) || []
    const selected = params.get('plan')
    const plan = selected ? items.find(item => item.id === selected) : items[0]
    const sourceId = plan?.source_series_id || plan?.continuation?.series_id
    const baseEpisodeId = plan?.continuation?.parent_episode_id || plan?.base_episode_id || plan?.continuation?.base_episode_id
    const source = useQuery({
        queryKey: ['novel', sourceId],
        queryFn: () => novelService.get(sourceId!),
        enabled: Boolean(sourceId),
    })
    const save = (next: NovelPlan) => queryClient.setQueryData<NovelPlan[]>(queryKey, (previous = []) =>
        previous.map(item => item.id === next.id ? next : item),
    )
    if (!projectId) return null
    return (
        <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="mf-content space-y-5">
                <header className="mf-page-heading flex flex-wrap items-baseline gap-x-4 gap-y-2">
                    <h1 className="mf-title m-0 text-[20px]">{t('cont.title')}</h1>
                    <Link to={`/projects/${projectId}?view=episodes&source=linked${plan?.continuation?.branch_id ? `&branch=${encodeURIComponent(plan.continuation.branch_id)}` : ''}`}
                        className="mf-link text-[13px]">{t('cont.viewCatalog')}</Link>
                    {baseEpisodeId && <Link to={`/projects/${projectId}/episodes/${baseEpisodeId}`}
                        className="mf-link text-[13px]">{t('cont.backToBase')}</Link>}
                    {sourceId && <Link to={`/projects/${sourceId}/novel?tab=source`} className="mf-link text-[13px]">
                        {source.data?.title || t('cont.viewSource')}
                    </Link>}
                </header>
                {(plans.isLoading || source.isLoading) && <TextSkeleton lines={[40, 100, 90]} />}
                {(plans.isError || source.isError) && <Banner type="danger" closeIcon={null} description={t('cont.loadError')} />}
                {plans.isSuccess && items.length === 0 && <div className="mf-empty">{t('cont.empty')}</div>}
                {items.length > 0 && (items.length > 1 || !plan) && (
                    <Field label={t('cont.viewPlan')} labelId="continuation-plan-selection" className="max-w-[480px]">
                        <Select aria-labelledby="continuation-plan-selection" value={plan?.id}
                            onChange={value => setParams({ plan: String(value) }, { replace: true })}
                            optionList={items.map(item => ({
                                value: item.id, label: item.episodes[0]?.title || t('cont.episodeCountOption', { count: item.episodes.length }),
                            }))} />
                    </Field>
                )}
                {plan && source.data && (
                    <>
                        {plan.continuation?.first_action && <p className="m-0 text-[14px]">{t('cont.firstAction', { action: plan.continuation.first_action })}</p>}
                        {plan.continuation?.base_page_number && <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('cont.basePage', { number: plan.continuation.base_page_number })}</p>}
                        {plan.continuation?.evidence && <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('cont.evidence', { evidence: plan.continuation.evidence })}</p>}
                        <EditPlan key={plan.id} projectId={projectId} plan={plan} series={source.data} onSaved={save}
                            openEditor={episodeId => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)} />
                    </>
                )}
            </div>
        </div>
    )
}
