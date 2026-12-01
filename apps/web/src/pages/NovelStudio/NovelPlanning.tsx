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
import { colorLabels, presetLabels } from './visualLabels'
import StoryboardReview from './StoryboardReview'
import AssetReadiness from './AssetReadiness'

const assetTypes: Record<string, string> = { character: '人物', location: '场景', item: '道具', outfit: '服装', style: '画风' }

const runLabels: Record<string, string> = {
    queued: '已排队', running: '生成中', failed: '生成失败',
}

function ReadingReadiness({ series }: { series: NovelSeries }) {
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
            <h2 id="novel-reading-readiness" className="m-0 text-[13px] font-semibold">绘制前的原著准备</h2>
            <p className="m-0 mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[14px]">
                <span className="mf-label">已导入范围</span>
                <span>已理解 <span className="mf-num font-medium">{understood} / {chapters.length}</span> 章</span>
                <span>已完整理解 <span className="mf-num font-medium">{understoodVolumes} / {textVolumes.length}</span> 卷</span>
            </p>
            <p className="m-0 mt-1.5 text-[14px] leading-[1.7] text-[var(--text-secondary)]">绘制前建议补齐相关卷章，便于核对人物关系和伏笔。已理解的章节可以先规划和绘制。</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <Link to={{ search: importParams.toString() }} className="mf-link">导入缺少的卷</Link>
                {missing && <Link to={{ search: chapterParams.toString() }} className="mf-link">继续理解未完成章节</Link>}
            </div>
        </section>
    )
}

function splitEpisode(episode: NovelPlanEpisode): NovelPlanEpisode[] {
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
        { ...episode, page_count: undefined, title: `${episode.title.slice(0, 252)}（上）`, sources: first },
        { ...episode, page_count: undefined, title: `${episode.title.slice(0, 252)}（下）`, synopsis: '', sources: second },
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
    const [selected, setSelected] = useState<string[]>([])
    const [manual, setManual] = useState(false)
    const [count, setCount] = useState(1)
    const [pageCount, setPageCount] = useState(32)
    const choices = series.volumes.flatMap((volume) => volume.chapters.filter(
        (chapter) => chapter.analysis_status !== 'not_applicable',
    ).map((chapter) => ({
        value: chapter.id,
        label: `卷 ${volume.number} ${chapter.title}`,
        disabled: chapter.analysis_status !== 'completed',
    })))
    const create = useMutation({
        mutationFn: () => novelService.plan(projectId, {
            chapter_ids: choices.filter((option) => selected.includes(option.value)).map((option) => option.value),
            ...(manual ? { episode_count: count, pages_per_episode: pageCount } : {}),
        }),
        onSuccess: onCreated,
    })

    return (
        <details open={open} className="group mf-well p-3">
            <summary className={`${summaryClass} text-[13px] font-semibold`}>
                <Chevron />
                <span>创建分话方案</span>
            </summary>
            <div className="mt-3 space-y-4">
                <Field label="原著范围（已理解的章节）" labelId="novel-source-selection">
                    <Select aria-labelledby="novel-source-selection" multiple filter max={250} style={{ width: '100%' }} optionList={choices} value={selected}
                        onChange={(value) => setSelected(value as string[])} placeholder="选择一章或多章已理解的原著" />
                </Field>
                <div className="flex flex-wrap gap-2">
                    {series.volumes.map(volume => {
                        const ids = volume.chapters.filter(ch => ch.analysis_status === 'completed').map(ch => ch.id)
                        return <Button key={volume.number} size="small" theme="light" disabled={!ids.length || ids.length > 250}
                            onClick={() => setSelected(ids)}>选第 {volume.number} 卷已理解正文</Button>
                    })}
                </div>
                <Checkbox checked={manual} onChange={event => setManual(Boolean(event.target.checked))}>手动指定话数和页数</Checkbox>
                {manual ? (
                    <div className="flex flex-wrap gap-3">
                        <Field label="目标漫画话数">
                            <InputNumber value={count} min={1} max={100} precision={0} onChange={value => setCount(Number(value))} />
                        </Field>
                        <Field label="目标每话页数">
                            <InputNumber value={pageCount} min={1} max={50} precision={0} onChange={value => setPageCount(Number(value))} />
                        </Field>
                    </div>
                ) : <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">自动合并短章、拆分长章，优先在章节或场景结束处分话。每话以 32 页为参考，规划 24 至 50 页。</p>}
                <Button theme={primary ? 'solid' : 'light'} disabled={!selected.length || manual && (!count || !pageCount)} loading={create.isPending}
                    onClick={() => create.mutate()}>{manual ? '创建手动方案' : '自动分话并预览页数'}</Button>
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
    const [params] = useSearchParams()
    const queryClient = useQueryClient()
    const [checkingAssets, setCheckingAssets] = useState(false)
    const generate = useMutation({
        mutationKey: ['novel-generate', planId],
        mutationFn: (storyboardMemoryId?: string) => novelService.generate(projectId, planId, index, Boolean(storyboardMemoryId), storyboardMemoryId),
        onSuccess: (result, storyboardMemoryId) => {
            onQueued(result.episode_id)
            queryClient.invalidateQueries({ queryKey: ['novel-run', result.episode_id] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            if (!storyboardMemoryId) {
                setCheckingAssets(false)
                Toast.success('已提交分镜生成任务')
            }
        },
        onError: () => { queryClient.invalidateQueries({ queryKey: ['novel-plans', projectId] }) },
    })
    const latest = run.data?.[0]
    const active = run.isLoading && Boolean(episode.episode_id) || latest?.status === 'queued' || latest?.status === 'running'
    const hasStoryboard = run.data?.some((item) => item.status === 'succeeded' || item.params?.render === true)
    const canGenerate = !episode.episode_id || latest?.status === 'failed' && !hasStoryboard
    const canCompose = latest?.status === 'succeeded' && latest.params?.render === false
        || latest?.status === 'failed' && Boolean(hasStoryboard)
    const pageCount = latest?.params?.page_count
    const pagesCompleted = latest?.params?.pages_completed
    const statusLabel = latest?.status === 'succeeded'
        ? latest.params?.render ? '成稿已生成' : '分镜已生成'
        : latest ? runLabels[latest.status] || latest.status : ''
    const statusClass = latest?.status === 'failed' ? 'text-[var(--status-danger)]'
        : latest?.status === 'succeeded' ? 'text-[var(--status-ok)]' : 'text-[var(--text-secondary)]'

    return (
        <div className="contents">
            <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 md:col-start-4 md:row-start-1">
                {latest && <span className={`text-[13px] font-medium ${statusClass}`}>{statusLabel}</span>}
                {typeof pageCount === 'number' && (
                    <span className="text-[13px] text-[var(--text-secondary)]">
                        {active && typeof pagesCompleted === 'number'
                            ? <><span className="mf-num">{pagesCompleted} / {pageCount}</span> 页</>
                            : <>共 <span className="mf-num">{pageCount}</span> 页</>}
                    </span>
                )}
                {canGenerate && (checkingAssets ? (
                    <>
                        <Button size="small" theme="light" disabled={disabled || active} loading={generate.isPending}
                            onClick={() => generate.mutate(undefined)}>
                            {episode.episode_id ? '重试生成分镜' : '继续生成分镜'}
                        </Button>
                        <Button size="small" theme="light" disabled={generate.isPending} onClick={() => setCheckingAssets(false)}>收起资产检查</Button>
                    </>
                ) : (
                    <Button size="small" theme="light" disabled={disabled || active} onClick={() => setCheckingAssets(true)}>
                        检查本话资产并生成分镜
                    </Button>
                ))}
                {episode.episode_id && <Button size="small" theme="light" onClick={() => openEditor(episode.episode_id!)}>打开漫画编辑器</Button>}
            </div>
            {(run.isError || latest?.error) && (
                <div className="col-span-full space-y-2">
                    {run.isError && <Banner type="danger" closeIcon={null} description="无法查询生成进度。" />}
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
                        onRender={(memoryId) => generate.mutateAsync(memoryId)} />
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
                    onClick={() => batch.mutate()}>批量生成分镜</Button>
                <span className="text-[13px] leading-5 text-[var(--text-secondary)]">分镜生成后，可按每话实际出镜的资产检查并确认绘制。</span>
            </div>
            {batch.data && (
                <p className="m-0 flex flex-wrap gap-x-3 text-[13px] leading-5" role="status">
                    <span className="text-[var(--text-secondary)]">
                        <span className="mf-num font-medium text-[var(--text-primary)]">{batch.data.accepted} / {plan.episodes.length}</span> 话已提交或已有结果。
                    </span>
                    {batch.data.failures.length > 0 && (
                        <span className="text-[var(--status-danger)]">第 <span className="mf-num">{batch.data.failures.join('、')}</span> 话提交失败。</span>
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
            Toast.success('方案已保存')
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
    const pagesText = (episode: NovelPlanEpisode) => episode.page_count ? `${episode.page_count} 页`
        : draft.planning_mode === 'auto' ? '页数待计算' : `目标 ${draft.pages_per_episode} 页`

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                    <h2 className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[16px] font-semibold">
                        <span>{linked ? '续画分话' : draft.planning_mode === 'auto' ? '自动分话' : '手动分话'}</span>
                        <span><span className="mf-num">{draft.episodes.length}</span> 话</span>
                        <span className="text-[var(--text-secondary)]">
                            {draft.planning_mode === 'auto' && draft.episodes.some(ep => !ep.page_count)
                                ? '保存后重新计算页数' : <>预计共 <span className="mf-num">{planTotal(draft)}</span> 页</>}
                        </span>
                    </h2>
                    {knownPageCounts.length > 0 && (
                        <p className="m-0 flex flex-wrap gap-x-3 text-[14px]">
                            <span>已完成 <span className="mf-num font-medium">{knownPageCounts.length} / {draft.episodes.length}</span> 话分镜</span>
                            <span>共 <span className="mf-num font-medium">{generatedPages}</span> 页</span>
                        </p>
                    )}
                    <p className="m-0 text-[13px] text-[var(--text-secondary)]">成稿语言：{novelLanguageLabel(draft.visual_profile?.output_language)}</p>
                    {linked && <p className="m-0 text-[13px] text-[var(--text-secondary)]">
                        {draft.visual_profile?.follow_manga_style ? '画风与配色沿用漫画原稿' : '画风与配色沿用小说设定'}
                    </p>}
                    {hasUnstarted && visual?.style_preset && (
                        <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[var(--text-secondary)]">
                            <span>未开始分镜的话</span>
                            <span>画风：{presetLabels[visual.style_preset]}</span>
                            <span>{colorLabels[visual.color_mode]}</span>
                            <span><span className="mf-num">{visual.style_reference_ids?.length ?? 0}</span> 张画风参考图</span>
                        </p>
                    )}
                </div>
                {(!readonly || canEditMappings) && <div className="flex flex-wrap gap-2">
                    {dirty && <Button size="small" theme="light" onClick={() => setDraft(null)}>放弃更改</Button>}
                    <Button size="small" theme={dirty ? 'solid' : 'light'} loading={save.isPending} disabled={!dirty || !valid || isSubmitting} onClick={() => save.mutate()}>保存方案与资产</Button>
                </div>}
            </div>
            <section aria-labelledby="novel-plan-episodes">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-2">
                    <h3 id="novel-plan-episodes" className="m-0 flex items-baseline gap-2 text-[13px] font-semibold">
                        <span>全部漫画话</span>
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
                            <h4 className="m-0 text-[13px] font-semibold leading-5">第 <span className="mf-num">{index + 1}</span> 话</h4>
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
                                                {chapters.find((chapter) => chapter.id === range.chapter_id)?.title || '原著章节'}
                                            </Link>
                                            <span className="text-[var(--text-secondary)]">
                                                {range.start === range.end
                                                    ? <>第 <span className="mf-num">{range.start}</span> 段</>
                                                    : <>第 <span className="mf-num">{range.start}</span> 至 <span className="mf-num">{range.end}</span> 段</>}
                                            </span>
                                        </span>
                                    ))}
                                </div>
                            </>
                        ) : (
                            <div className="mf-well space-y-3 p-3 md:col-span-2">
                                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                                    <Field label="话标题"><Input value={episode.title} maxLength={255} onChange={(title) => changeEpisode(index, { ...episode, title })} /></Field>
                                    <Field label="改编提纲"><TextArea rows={2} value={episode.synopsis} maxCount={4000} onChange={(synopsis) => changeEpisode(index, { ...episode, synopsis })} /></Field>
                                </div>
                                <div className="space-y-2">
                                    {episode.sources.map((range, rangeIndex) => (
                                        <div key={rangeIndex} className="flex flex-wrap items-center gap-2">
                                            <Link to={`/projects/${sourceSeriesId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`} className="mf-link text-[13px]">
                                                {chapters.find((chapter) => chapter.id === range.chapter_id)?.title || '原著章节'}
                                            </Link>
                                            <InputNumber aria-label="起始段" size="small" min={1} value={range.start} precision={0}
                                                onChange={(value) => updateRange(index, rangeIndex, { ...range, start: Number(value) })} style={{ width: 84 }} />
                                            <span className="text-[13px]">至</span>
                                            <InputNumber aria-label="结束段" size="small" min={1} value={range.end} precision={0}
                                                onChange={(value) => updateRange(index, rangeIndex, { ...range, end: Number(value) })} style={{ width: 84 }} />
                                            <span className="text-[13px] text-[var(--text-muted)]">段</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button size="small" theme="light" disabled={draft.episodes.length >= 100 || !episode.sources.some((range) => range.end > range.start) && episode.sources.length < 2}
                                        onClick={() => updateEpisodes([...draft.episodes.slice(0, index), ...splitEpisode(episode), ...draft.episodes.slice(index + 1)])}>
                                        在中点拆话
                                    </Button>
                                    <Button size="small" theme="light" disabled={index + 1 === draft.episodes.length}
                                        onClick={() => updateEpisodes([...draft.episodes.slice(0, index), mergeEpisodes(episode, draft.episodes[index + 1]), ...draft.episodes.slice(index + 2)])}>
                                        合并下一话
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
                        <span>资产预设计</span>
                        <span className="mf-label mf-num">{draft.assets.length}</span>
                    </h3>
                    <Link to={`/projects/${projectId}?view=assets`} className="mf-link text-[13px]">打开创作资产库</Link>
                </div>
                {draft.assets.length === 0 && (
                    <div className="mf-empty py-8"><p className="m-0 text-[13px]">此方案暂无关联资产。</p></div>
                )}
                {canEditMappings && (
                    <p className="m-0 pt-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]">为小说角色选用所读漫画版本交接点之前的造型参考。更改仅用于此方案。</p>
                )}
                {characterOptions.isError && <Banner type="warning" closeIcon={null} description="暂时无法载入漫画角色参考。" />}
                {!readonly && draft.assets.length > 0 && (
                    <p className="m-0 pt-3 text-[14px] leading-[1.7] text-[var(--text-secondary)]">画格优先使用在资产库手选的主图，其次采用已确认的原著插图。缺少参考图的锁定资产会在首次出场时生成定稿。</p>
                )}
                {draft.assets.length > 0 && (
                    <ul className={`m-0 list-none p-0 ${readonly ? '' : 'mt-3 mf-well p-3'}`}>
                        {draft.assets.map((asset, index) => {
                            const options = characterOptions.data || []
                            const selected = options.find(item => item.id === asset.manga_asset_id)
                            return <li key={asset.id}
                                className="grid grid-cols-[48px_minmax(0,1fr)] items-start gap-x-4 gap-y-2 border-t border-[var(--border)] py-3 first:border-t-0 first:pt-0 last:pb-0 md:grid-cols-[48px_10rem_minmax(0,1fr)_auto]">
                                <Tag size="small" className="justify-self-start">{assetTypes[asset.type] || asset.type}</Tag>
                                <strong className="text-[14px] font-medium leading-6">{asset.name}</strong>
                                {readonly ? (
                                    <>
                                        <p className="col-start-2 m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)] md:col-start-auto">{asset.description}</p>
                                        <span className="col-start-2 md:col-start-auto">{asset.locked && <Tag size="small" color="green">设计已锁定</Tag>}</span>
                                    </>
                                ) : (
                                    <>
                                        <Field label="造型与识别特征" className="col-start-2 md:col-start-auto">
                                            <TextArea value={asset.description} rows={3} maxCount={4000}
                                                onChange={(description) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, description } : item) })} />
                                        </Field>
                                        <Checkbox className="col-start-2 md:col-start-auto" checked={asset.locked}
                                            onChange={(event) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, locked: Boolean(event.target.checked) } : item) })}>
                                            锁定设计
                                        </Checkbox>
                                    </>
                                )}
                                {linked && asset.type === 'character' && (
                                    <div className="col-start-2 flex flex-wrap items-end gap-2 md:col-start-3 md:col-span-2">
                                        {canEditMappings ? (
                                            <Field label="漫画角色对应" labelId={`manga-character-${asset.id}`} className="w-full max-w-xs">
                                                <Select aria-labelledby={`manga-character-${asset.id}`} filter loading={characterOptions.isFetching}
                                                    style={{ width: '100%' }} disabled={isSubmitting || save.isPending}
                                                    value={asset.manga_asset_id || ''}
                                                    optionList={[
                                                        { value: '', label: '不使用漫画角色参考' },
                                                        ...options.map(item => ({
                                                            value: item.id,
                                                            label: `${item.name} · 第 ${item.episode_label} 话`,
                                                            disabled: draft.assets.some(other =>
                                                                other.id !== asset.id && other.manga_asset_id === item.id),
                                                        })),
                                                        ...(!selected && asset.manga_asset_id
                                                            ? [{ value: asset.manga_asset_id, label: asset.manga_asset_name || '当前漫画角色' }] : []),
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
                                                {asset.manga_asset_id ? `漫画角色 · ${asset.manga_asset_name || '已对应'}` : '未对应漫画角色'}
                                            </span>
                                        )}
                                        {selected && <img src={storageFileUrl(selected.image_path)} alt={`${selected.name}的漫画参考`}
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
            {plans.isError && <Banner type="danger" closeIcon={null} description="无法加载分话方案。" />}
            {items.length > 1 && (
                <Field label="查看方案" labelId="novel-plan-selection" className="max-w-[480px]">
                    <Select aria-labelledby="novel-plan-selection" value={plan?.id} onChange={(value) => setSelected(String(value))}
                        optionList={items.map((item, index) => ({
                            value: item.id,
                            label: `方案 ${items.length - index}，${item.episodes.length} 话，预计共 ${planTotal(item)} 页`,
                        }))} />
                </Field>
            )}
            {plan && <EditPlan key={plan.id} projectId={projectId} plan={plan} series={series} openEditor={openEditor} onSaved={save} />}
        </div>
    )
}

export function NovelContinuationPlans() {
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
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 lg:px-6 lg:py-6">
            <div className="mx-auto max-w-[1200px] space-y-5">
                <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--border)] pb-3">
                    <h1 className="mf-title m-0 text-[20px]">原著续画方案</h1>
                    <Link to={`/projects/${projectId}?view=episodes&source=linked${plan?.continuation?.branch_id ? `&branch=${encodeURIComponent(plan.continuation.branch_id)}` : ''}`}
                        className="mf-link text-[13px]">查看续画目录</Link>
                    {baseEpisodeId && <Link to={`/projects/${projectId}/episodes/${baseEpisodeId}`}
                        className="mf-link text-[13px]">返回接续起点</Link>}
                    {sourceId && <Link to={`/projects/${sourceId}/novel?tab=source`} className="mf-link text-[13px]">
                        {source.data?.title || '查看原著'}
                    </Link>}
                </header>
                {(plans.isLoading || source.isLoading) && <TextSkeleton lines={[40, 100, 90]} />}
                {(plans.isError || source.isError) && <Banner type="danger" closeIcon={null} description="无法加载原著续画方案。" />}
                {plans.isSuccess && items.length === 0 && <div className="mf-empty">暂无方案。可从漫画阅读页发起按原著续画。</div>}
                {items.length > 0 && (items.length > 1 || !plan) && (
                    <Field label="查看续画方案" labelId="continuation-plan-selection" className="max-w-[480px]">
                        <Select aria-labelledby="continuation-plan-selection" value={plan?.id}
                            onChange={value => setParams({ plan: String(value) }, { replace: true })}
                            optionList={items.map(item => ({
                                value: item.id, label: item.episodes[0]?.title || `${item.episodes.length} 话`,
                            }))} />
                    </Field>
                )}
                {plan && source.data && (
                    <>
                        {plan.continuation?.first_action && <p className="m-0 text-[14px]">接续情节 · {plan.continuation.first_action}</p>}
                        {plan.continuation?.base_page_number && <p className="m-0 text-[13px] text-[var(--text-secondary)]">漫画依据 · 原稿第 {plan.continuation.base_page_number} 页</p>}
                        {plan.continuation?.evidence && <p className="m-0 text-[13px] text-[var(--text-secondary)]">定位依据 · {plan.continuation.evidence}</p>}
                        <EditPlan key={plan.id} projectId={projectId} plan={plan} series={source.data} onSaved={save}
                            openEditor={episodeId => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)} />
                    </>
                )}
            </div>
        </div>
    )
}
