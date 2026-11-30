import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { queryOptions, useIsMutating, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { Banner, Button, Checkbox, Empty, Input, InputNumber, Select, Spin, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { NovelPlan, NovelPlanEpisode, NovelSeries, NovelSourceRange } from '@/services/novel'
import { generationService } from '@/services/project'
import type { GenerationRun } from '@/services/project'
import { novelLanguageLabel } from '@/utils/novelLanguage'
import { Field, panelClass } from './fields'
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
        <section className={`${panelClass} space-y-2`} aria-labelledby="novel-reading-readiness">
            <h2 id="novel-reading-readiness" className="m-0 text-base">绘制前的原著准备</h2>
            <p className="m-0 text-sm">已导入范围 · 已理解 {understood} / {chapters.length} 章 · 已完整理解 {understoodVolumes} / {textVolumes.length} 卷</p>
            <p className="m-0 text-sm text-[var(--text-secondary)]">绘制前建议补齐相关卷章，便于核对人物关系和伏笔。已理解的章节可以先规划和绘制。</p>
            <div className="flex flex-wrap gap-4 text-sm text-[var(--accent)]">
                <Link to={{ search: importParams.toString() }}>导入缺少的卷</Link>
                {missing && <Link to={{ search: chapterParams.toString() }}>继续理解未完成章节</Link>}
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

function CreatePlan({ projectId, series, open, onCreated }: {
    projectId: string
    series: NovelSeries
    open: boolean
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
        label: `卷 ${volume.number} · ${chapter.title}`,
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
        <details open={open} className={`${panelClass} space-y-3`}>
            <summary className="text-base font-semibold cursor-pointer">创建分话方案</summary>
            <Field label="原著范围（已理解的章节）" labelId="novel-source-selection">
                <Select aria-labelledby="novel-source-selection" multiple filter max={250} style={{ width: '100%' }} optionList={choices} value={selected}
                    onChange={(value) => setSelected(value as string[])} placeholder="选择一章或多章已理解的原著" />
            </Field>
            <div className="flex flex-wrap gap-2">
                {series.volumes.map(volume => {
                    const ids = volume.chapters.filter(ch => ch.analysis_status === 'completed').map(ch => ch.id)
                    return <Button key={volume.number} size="small" disabled={!ids.length || ids.length > 250}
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
            ) : <p className="m-0 text-sm text-[var(--text-secondary)]">自动合并短章、拆分长章，优先在章节或场景结束处分话。每话以 32 页为参考，规划 24–50 页。</p>}
            <Button theme="solid" disabled={!selected.length || manual && (!count || !pageCount)} loading={create.isPending}
                onClick={() => create.mutate()}>{manual ? '创建手动方案' : '自动分话并预览页数'}</Button>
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

function GenerateEpisode({ projectId, planId, episode, index, run, disabled, onQueued, openEditor }: {
    projectId: string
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

    return (
        <div className="space-y-2">
            {run.isError && <Banner type="danger" closeIcon={null} description="无法查询生成进度。" />}
            {latest?.error && <Banner type="danger" closeIcon={null} description={latest.error} />}
            {canGenerate && checkingAssets && (
                <AssetReadiness projectId={projectId} scope={{ planId, index, title: episode.title }} />
            )}
            <div className="flex flex-wrap items-center gap-2">
                {latest && <Tag color={latest.status === 'failed' ? 'red' : latest.status === 'succeeded' ? 'green' : 'blue'}>{statusLabel}</Tag>}
                {typeof pageCount === 'number' && (
                    <span className="text-sm text-[var(--text-secondary)]">
                        {active && typeof pagesCompleted === 'number' ? `${pagesCompleted} / ${pageCount} 页` : `共 ${pageCount} 页`}
                    </span>
                )}
                {canGenerate && (checkingAssets ? (
                    <>
                        <Button size="small" theme="solid" disabled={disabled || active} loading={generate.isPending}
                            onClick={() => generate.mutate(undefined)}>
                            {episode.episode_id ? '重试生成分镜' : '继续生成分镜'}
                        </Button>
                        <Button size="small" disabled={generate.isPending} onClick={() => setCheckingAssets(false)}>收起资产检查</Button>
                    </>
                ) : (
                    <Button size="small" theme="solid" disabled={disabled || active} onClick={() => setCheckingAssets(true)}>
                        检查本话资产并生成分镜
                    </Button>
                ))}
                {episode.episode_id && <Button size="small" onClick={() => openEditor(episode.episode_id!)}>打开漫画编辑器</Button>}
            </div>
            {episode.episode_id && hasStoryboard && (
                <StoryboardReview projectId={projectId} episodeId={episode.episode_id} title={episode.title} disabled={disabled || active}
                    canRender={canCompose} initiallyOpen={params.get('episode') === episode.episode_id}
                    onRender={(memoryId) => generate.mutateAsync(memoryId)} />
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
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" theme="solid" disabled={disabled} loading={batch.isPending}
                    onClick={() => batch.mutate()}>批量生成分镜</Button>
                <span className="text-xs text-[var(--text-secondary)]">分镜生成后，可按每话实际出镜的资产检查并确认绘制。</span>
            </div>
            {batch.data && (
                <p className="m-0 text-xs text-[var(--text-secondary)]" role="status">
                    {batch.data.accepted} / {plan.episodes.length} 话已提交或已有结果。
                    {batch.data.failures.length > 0 && `第 ${batch.data.failures.join('、')} 话提交失败。`}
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
    const hasUnstarted = draft.episodes.some((episode) => !episode.episode_id)
    const visual = useQuery({
        queryKey: ['novel-visual', projectId], queryFn: () => novelService.visual(projectId), enabled: hasUnstarted,
    }).data
    const runs = useQueries({ queries: plan.episodes.map((episode) => novelRunOptions(episode.episode_id)) })
    const generatedPageCounts = runs.map((item) => item.data?.find((run) => run.status === 'succeeded')?.params?.page_count)
    const knownPageCounts = generatedPageCounts.filter((count): count is number => typeof count === 'number')
    const generatedPages = knownPageCounts.reduce((total, count) => total + count, 0)
    const dirty = edits !== null
    const isSubmitting = useIsMutating({ mutationKey: ['novel-generate', plan.id] }) > 0
    const hasGeneratedEpisode = draft.episodes.some((episode) => Boolean(episode.episode_id))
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


    return (
        <div className="space-y-3">
            <div className={`${panelClass} flex flex-wrap items-center justify-between gap-3`}>
                <div className="space-y-1">
                    <h2 className="m-0 text-base">{draft.planning_mode === 'auto' ? '自动分话' : '手动分话'} · {draft.episodes.length} 话 · {
                        draft.planning_mode === 'auto' && draft.episodes.some(ep => !ep.page_count)
                            ? '保存后重新计算页数' : `预计共 ${planTotal(draft)} 页`
                    }</h2>
                    {knownPageCounts.length > 0 && (
                        <p className="m-0 text-sm">已完成 {knownPageCounts.length} / {draft.episodes.length} 话分镜 · 共 {generatedPages} 页</p>
                    )}
                    <p className="m-0 text-xs text-[var(--text-secondary)]">成稿语言 · {novelLanguageLabel(draft.visual_profile?.output_language)}</p>
                    {hasUnstarted && visual?.style_preset && <p className="m-0 text-xs text-[var(--text-secondary)]">
                        未开始分镜的话 · {presetLabels[visual.style_preset]} · {colorLabels[visual.color_mode]} · {visual.style_reference_ids?.length ?? 0} 张画风参考图
                    </p>}
                </div>
                {!hasGeneratedEpisode && <div className="flex gap-2">
                    {dirty && <Button size="small" onClick={() => setDraft(null)}>放弃更改</Button>}
                    <Button size="small" theme="solid" loading={save.isPending} disabled={!dirty || !valid || isSubmitting} onClick={() => save.mutate()}>保存方案与资产</Button>
                </div>}
            </div>
            {draft.episodes.length > 1 && (
                <section className={`${panelClass} flex flex-wrap gap-3 items-start justify-between`}>
                    <h2 className="m-0 text-base">全部漫画话</h2>
                    <GeneratePlan projectId={projectId} plan={plan} runs={runs} disabled={dirty || isSubmitting || save.isPending}
                        onQueued={(episodes) => onSaved({ ...plan, episodes })} />
                </section>
            )}
            <div className="grid gap-3 items-start xl:grid-cols-[minmax(250px,1fr)_minmax(0,2fr)]">
                <section className={`${panelClass} space-y-3`}>
                    <div className="flex flex-wrap justify-between gap-2 items-center">
                        <h2 className="m-0 text-base">资产预设计</h2>
                        <Link to={`/projects/${projectId}?view=assets`} className="text-sm text-[var(--accent)]">打开创作资产库</Link>
                    </div>
                    {draft.assets.length === 0 && <Empty description="此方案暂无关联资产。" />}
                    {!hasGeneratedEpisode && draft.assets.length > 0 && <p className="m-0 text-sm text-[var(--text-secondary)]">画格优先使用在资产库手选的主图，其次采用已确认的原著插图。缺少参考图的锁定资产会在首次出场时生成定稿。</p>}
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-1 max-h-[42vh] overflow-auto">
                        {draft.assets.map((asset, index) => (
                            <div key={asset.id} className="rounded border border-[var(--border)] p-3 space-y-2">
                                <div className="flex items-center gap-2">
                                    <Tag size="small" className="shrink-0">{assetTypes[asset.type] || asset.type}</Tag>
                                    <strong className="text-sm">{asset.name}</strong>
                                </div>
                                {hasGeneratedEpisode ? (
                                    <>
                                        <p className="m-0 text-sm text-[var(--text-secondary)]">{asset.description}</p>
                                        {asset.locked && <Tag size="small" color="green">设计已锁定</Tag>}
                                    </>
                                ) : (
                                    <>
                                        <Field label="造型与识别特征">
                                            <TextArea value={asset.description} rows={3} maxCount={4000}
                                                onChange={(description) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, description } : item) })} />
                                        </Field>
                                        <Checkbox checked={asset.locked}
                                            onChange={(event) => setDraft({ ...draft, assets: draft.assets.map((item, offset) => offset === index ? { ...asset, locked: Boolean(event.target.checked) } : item) })}>
                                            锁定设计
                                        </Checkbox>
                                    </>
                                )}
                            </div>
                        ))}
                    </div>
                </section>
                <div className="space-y-2">
                    {draft.episodes.map((episode, index) => (
                        <section className={`${panelClass} space-y-3`} key={index}>
                            <div className="flex justify-between items-center gap-2">
                                <h3 className="m-0 text-base">第 {index + 1} 话 · {episode.page_count ? `${episode.page_count} 页` :
                                    draft.planning_mode === 'auto' ? '页数待计算' : `目标 ${draft.pages_per_episode} 页`}</h3>
                                {!hasGeneratedEpisode && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="small" disabled={draft.episodes.length >= 100 || !episode.sources.some((range) => range.end > range.start) && episode.sources.length < 2}
                                            onClick={() => updateEpisodes([...draft.episodes.slice(0, index), ...splitEpisode(episode), ...draft.episodes.slice(index + 1)])}>
                                            在中点拆话
                                        </Button>
                                        <Button size="small" disabled={index + 1 === draft.episodes.length}
                                            onClick={() => updateEpisodes([...draft.episodes.slice(0, index), mergeEpisodes(episode, draft.episodes[index + 1]), ...draft.episodes.slice(index + 2)])}>
                                            合并下一话
                                        </Button>
                                    </div>
                                )}
                            </div>
                            {hasGeneratedEpisode ? (
                                <div className="space-y-1">
                                    <p className="m-0 text-sm font-medium">{episode.title}</p>
                                    <p className="m-0 text-sm text-[var(--text-secondary)]">{episode.synopsis}</p>
                                </div>
                            ) : (
                                <>
                                    <Field label="话标题"><Input value={episode.title} maxLength={255} onChange={(title) => changeEpisode(index, { ...episode, title })} /></Field>
                                    <Field label="改编提纲"><TextArea rows={2} value={episode.synopsis} maxCount={4000} onChange={(synopsis) => changeEpisode(index, { ...episode, synopsis })} /></Field>
                                </>
                            )}
                            <div className="space-y-2">
                                {episode.sources.map((range, rangeIndex) => (
                                    <div key={rangeIndex} className="flex flex-wrap items-center gap-2">
                                        <Link to={`/projects/${projectId}/novel?tab=source&chapter=${encodeURIComponent(range.chapter_id)}&paragraph=${range.start}&end=${range.end}`} className="text-sm text-[var(--accent)]">
                                            {chapters.find((chapter) => chapter.id === range.chapter_id)?.title || '原著章节'}
                                        </Link>
                                        {hasGeneratedEpisode ? (
                                            <span className="text-xs text-[var(--text-secondary)]">
                                                {range.start === range.end ? `第 ${range.start} 段` : `第 ${range.start}–${range.end} 段`}
                                            </span>
                                        ) : (
                                            <>
                                                <InputNumber aria-label="起始段" size="small" min={1} value={range.start} precision={0}
                                                    onChange={(value) => updateRange(index, rangeIndex, { ...range, start: Number(value) })} style={{ width: 84 }} />
                                                <span className="text-sm">至</span>
                                                <InputNumber aria-label="结束段" size="small" min={1} value={range.end} precision={0}
                                                    onChange={(value) => updateRange(index, rangeIndex, { ...range, end: Number(value) })} style={{ width: 84 }} />
                                                <span className="text-sm text-[var(--text-muted)]">段</span>
                                            </>
                                        )}
                                    </div>
                                ))}
                            </div>
                            {!dirty && <GenerateEpisode projectId={projectId} planId={plan.id} episode={episode} index={index} run={runs[index]}
                                disabled={isSubmitting || save.isPending} onQueued={(episodeId) => queue(index, episodeId)} openEditor={openEditor} />}
                        </section>
                    ))}
                </div>
            </div>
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
    const items = plans.data || []
    const plan = items.find((item) => item.id === selected) || items[0]
    const save = (next: NovelPlan) => queryClient.setQueryData<NovelPlan[]>(queryKey, (previous = []) =>
        previous.some((item) => item.id === next.id) ? previous.map((item) => item.id === next.id ? next : item) : [next, ...previous],
    )
    return (
        <div className="space-y-4">
            <ReadingReadiness series={series} />
            <CreatePlan
                key={plan ? 'existing' : 'new'}
                projectId={projectId}
                series={series}
                open={!plan}
                onCreated={(next) => {
                    save(next)
                    setSelected(next.id)
                }}
            />
            {plans.isLoading && <Spin />}
            {plans.isError && <Banner type="danger" closeIcon={null} description="无法加载分话方案。" />}
            {items.length > 1 && (
                <Field label="查看方案" labelId="novel-plan-selection">
                    <Select aria-labelledby="novel-plan-selection" value={plan?.id} onChange={(value) => setSelected(String(value))}
                        optionList={items.map((item, index) => ({
                            value: item.id,
                            label: `方案 ${items.length - index} · ${item.episodes.length} 话 · 预计共 ${planTotal(item)} 页`,
                        }))} />
                </Field>
            )}
            {plan && <EditPlan key={plan.id} projectId={projectId} plan={plan} series={series} openEditor={openEditor} onSaved={save} />}
        </div>
    )
}
